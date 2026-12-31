'use strict';
// The files of the natural voices. They are too large for the installer, so they come from GitHub when someone asks for them.
const { createHash } = require('node:crypto');
const path = require('node:path');
const { failure, within } = require('./updates.js');

const DOWNLOADS = 'https://github.com/alexherm33/blad/releases/download/';
const ROOM = 100 * 1024 * 1024;

const STOPPED = 'The download stopped. Check your internet connection, and then go on with it.';
const DAMAGED = 'Part of the download was damaged, so Blad threw that away. Try again.';

class VoiceFiles {
  #options;
  #fs;
  #running = null;
  #abort = null;

  /** `list` is { release, files: [{ name, size, sha256 }] }. */
  constructor({ folder, list, fetch, fs = require('node:fs/promises'), onChange = () => {}, silence = 60_000 }) {
    this.#options = { folder, list, fetch, onChange, silence };
    this.#fs = fs;
    this.size = list.files.reduce((sum, { size }) => sum + size, 0);
    this.state = { status: 'none', progress: 0, message: '', size: this.size };
  }

  #set(changes) {
    this.state = { status: 'none', progress: 0, message: '', size: this.size, ...changes };
    this.#options.onChange(this.state);
  }

  #path(name) {
    return path.join(this.#options.folder, name);
  }

  async #sizeOf(name) {
    return (await this.#fs.stat(this.#path(name)).catch(() => null))?.size ?? 0;
  }

  /** See what is there. Resolves with whether a download was cut off, by closing Blad for example. */
  async look() {
    const { files } = this.#options.list;
    const sizes = await Promise.all(files.map(({ name }) => this.#sizeOf(name)));
    if (files.every(({ size }, index) => sizes[index] === size)) {
      this.#set({ status: 'ready', progress: 1 });
      return false;
    }
    const parts = await Promise.all(files.map(({ name }) => this.#sizeOf(`${name}.part`)));
    return [...sizes, ...parts].some(Boolean);
  }

  download() {
    if (this.state.status === 'ready') return Promise.resolve(this.state);
    this.#running ??= this.#download().finally(() => (this.#running = null));
    return this.#running;
  }

  async #download() {
    const fs = this.#fs;
    const { folder, list } = this.#options;
    this.#abort = new AbortController();
    const { signal } = this.#abort;
    this.#set({ status: 'loading' });
    try {
      await fs.mkdir(folder, { recursive: true });
      let had = 0;
      for (const { name } of list.files) had += (await this.#sizeOf(name)) || (await this.#sizeOf(`${name}.part`));
      const { bavail, bsize } = (await fs.statfs?.(folder).catch(() => null)) ?? {};
      if (bavail * bsize < this.size - had + ROOM) throw failure(`There is not enough room on this computer. The voices need ${Math.ceil((this.size - had + ROOM) / 1e6)} MB.`);
      let done = 0;
      let shown = -1;
      for (const file of list.files) {
        await this.#get(file, signal, (got) => {
          const percent = Math.min(99, Math.floor((100 * (done + got)) / this.size));
          if (percent > shown) this.#set({ status: 'loading', progress: (shown = percent) / 100 });
        });
        done += file.size;
      }
      this.#set({ status: 'ready', progress: 1 });
    } catch (error) {
      if (signal.aborted) {
        await this.#clear();
        this.#set({});
      } else {
        console.warn('No voices:', error.cause?.message ?? error.message);
        // What came in stays, so that the next try goes on from there.
        this.#set({ status: 'failed', message: error.words ?? `Blad can’t store the voices on this computer: ${error.message}` });
      }
    }
    return this.state;
  }

  async #get({ name, size, sha256 }, signal, onProgress) {
    const fs = this.#fs;
    const file = this.#path(name);
    if ((await this.#sizeOf(name)) === size) return onProgress(size);
    const part = `${file}.part`;
    const hash = createHash('sha256');
    let handle = await fs.open(part, 'a+');
    try {
      let got = (await handle.stat()).size;
      if (got > size) {
        await handle.truncate(0);
        got = 0;
      }
      const buffer = Buffer.alloc(1024 * 1024);
      for (let at = 0; at < got; ) {
        const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, got - at), at);
        if (!bytesRead) throw failure(STOPPED);
        hash.update(buffer.subarray(0, bytesRead));
        at += bytesRead;
      }
      onProgress(got);
      if (got < size) got = await this.#receive(name, got, size, signal, async (chunk, now) => {
        hash.update(chunk);
        await handle.appendFile(chunk);
        onProgress(now);
      });
      await handle.close();
      handle = null;
      if (hash.digest('hex') !== sha256) {
        await fs.rm(part, { force: true });
        throw failure(DAMAGED);
      }
      await fs.rename(part, file);
    } finally {
      await handle?.close();
    }
  }

  /** From `got` on, piece by piece. */
  async #receive(name, got, size, signal, take) {
    const { fetch, list, silence } = this.#options;
    const quiet = new AbortController();
    const either = AbortSignal.any([signal, quiet.signal]);
    let timer;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => quiet.abort(new Error('Nothing came in any more')), silence);
    };
    const arrives = (promise) => within(promise, either).catch((error) => {
      throw failure(STOPPED, error);
    });
    let reader;
    try {
      alive();
      const response = await arrives(fetch(`${DOWNLOADS}${list.release}/${name}`, { cache: 'no-store', signal: either, headers: got ? { range: `bytes=${got}-` } : {} }));
      if (!response.body || (got ? response.status !== 206 : !response.ok)) throw failure(STOPPED, new Error(`GitHub answered ${response.status}`));
      reader = response.body.getReader();
      while (got < size) {
        alive();
        const { done, value } = await arrives(reader.read());
        if (done) throw failure(STOPPED, new Error('The connection was closed'));
        got += value.length;
        if (got > size) throw failure(DAMAGED);
        await take(value, got);
      }
      return got;
    } finally {
      clearTimeout(timer);
      reader?.cancel().catch(() => {});
    }
  }

  /** Stop a download, and don't keep half of it. */
  async stop() {
    this.#abort?.abort(new Error('Stopped'));
    await this.#running;
  }

  /** Only the files of the voices themselves. */
  async #clear() {
    for (const { name } of this.#options.list.files) for (const one of [name, `${name}.part`]) await this.#fs.rm(this.#path(one), { force: true });
  }

  async remove() {
    await this.stop();
    await this.#clear();
    this.#set({});
  }
}

module.exports = { VoiceFiles };
