'use strict';
// New versions of Blad, from its releases on GitHub. Everything it touches is handed in, so it can be tested without Electron.
const { createHash } = require('node:crypto');
const path = require('node:path');

const LATEST = 'https://api.github.com/repos/alexherm33/blad/releases/latest';
const DOWNLOADS = 'https://github.com/alexherm33/blad/releases/download/';
const OWN = /^Blad-Setup-(\d+\.\d+\.\d+)\.exe(\.part)?$/;
const MB = 1024 * 1024;
/** What the installer of electron-builder calls an update: it ends the old Blad without asking, and starts the new one. */
const ARGUMENTS = ['--updated', '--force-run'];
/** What Windows says while a virus scanner holds on to a new file. */
const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RETRY = 5_000;
const PATIENCE = 60_000;
const FIRST_LOOK = 20_000;
const NEXT_LOOK = 6 * 60 * 60_000;

const SCANNING = 'Your virus scanner is still checking the new version…';
const UNREACHABLE = 'Blad can’t reach GitHub right now. Check your internet connection and try again.';
const STOPPED = 'The download stopped before it was done. Check your internet connection and try again.';
const DAMAGED = 'The download was damaged, so Blad threw it away. Try again later.';
const CHANGED = 'The downloaded file has changed since it arrived, so Blad won’t run it. Check for updates again.';

const numbers = (version) => version.split('.').map(Number);
/** 1.10.0 comes after 1.9.9. */
function isNewer(version, than) {
  const [a, b] = [numbers(version), numbers(than)];
  const at = a.findIndex((part, i) => part !== b[i]);
  return at >= 0 && a[at] > b[at];
}

/** What can be installed from this release, or null. Only the version numbers of the server end up in a path. */
function offer(release, running) {
  if (!release || release.draft || release.prerelease) return null;
  const tag = /^v(\d+)\.(\d+)\.(\d+)$/.exec(release.tag_name);
  if (!tag) return null;
  const version = tag.slice(1).join('.');
  if (!isNewer(version, running)) return null;
  const name = `Blad-Setup-${version}.exe`;
  const asset = Array.isArray(release.assets) && release.assets.find((one) => one?.name === name);
  if (!asset || asset.state !== 'uploaded') return null;
  const { size, digest, browser_download_url: url } = asset;
  if (!Number.isInteger(size) || size <= MB || size >= 400 * MB) return null;
  if (typeof digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(digest)) return null;
  if (typeof url !== 'string' || !url.startsWith(DOWNLOADS)) return null;
  return { version, name, size, sha256: digest.slice(7), url };
}

/** Give up on waiting when the signal says so, also where the request itself doesn't listen to it any more. */
function within(promise, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** An error with words for the user. */
const failure = (words, cause) => Object.assign(new Error(words, { cause }), { words });

class Updater {
  #options;
  #fs;
  #timer = null;
  #checking = null;
  #installing = null;
  #tidying = Promise.resolve();
  /** Somebody is waiting for the answer, so say what is wrong. */
  #byHand = false;
  /** The installer that is complete. */
  #ready = null;

  constructor({ folder, version, fetch, spawn, fs = require('node:fs/promises'), onChange = () => {}, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), silence = 60_000 }) {
    this.#options = { folder, version, fetch, spawn, onChange, wait, silence };
    this.#fs = fs;
    this.state = { status: 'idle', version: null, progress: 0, message: '' };
  }

  #set(changes) {
    this.state = { status: 'idle', version: null, progress: 0, message: '', ...changes };
    this.#options.onChange(this.state);
  }

  /** Look a while after the start, and then now and again. */
  automatic(on) {
    clearTimeout(this.#timer);
    this.#timer = null;
    const turn = (delay) => {
      this.#timer = setTimeout(() => {
        turn(NEXT_LOOK);
        this.check();
      }, delay);
    };
    if (on) turn(FIRST_LOOK);
  }

  /** Remove installers that are of no use any more. */
  tidy() {
    this.#tidying = this.#remove((name, version, part) => part || !isNewer(version, this.#options.version));
    return this.#tidying;
  }

  async #remove(unwanted) {
    const { folder } = this.#options;
    for (const name of await this.#fs.readdir(folder).catch(() => [])) {
      const own = OWN.exec(name);
      // One that is still in use goes the next time.
      if (own && unwanted(name, own[1], Boolean(own[2]))) await this.#fs.rm(path.join(folder, name), { force: true }).catch(() => {});
    }
  }

  check({ byHand = false } = {}) {
    this.#byHand ||= byHand;
    this.#checking ??= this.#check().finally(() => {
      this.#checking = null;
      this.#byHand = false;
    });
    return this.#checking;
  }

  async #check() {
    if (this.#installing) return this.state;
    // A version that is ready stays on offer while Blad looks for an even newer one.
    const had = this.#ready;
    const tell = (changes) => !had && this.#set(changes);
    try {
      tell({ status: 'checking' });
      await this.#tidying;
      const found = offer(await this.#latest(), had?.version ?? this.#options.version);
      if (!found) {
        tell({ status: 'latest' });
        return this.state;
      }
      await this.#download(found, tell);
      if (this.#installing) return this.state;
      this.#ready = found;
      await this.#remove((name) => name !== found.name);
      this.#set({ status: 'ready', version: found.version, progress: 1 });
    } catch (error) {
      console.warn('No update:', error.cause?.message ?? error.message);
      tell(this.#byHand ? { status: 'failed', message: error.words ?? `Blad can’t store the new version on this computer: ${error.message}` } : {});
    }
    return this.state;
  }

  async #latest() {
    const signal = AbortSignal.timeout(20_000);
    try {
      const response = await within(this.#options.fetch(LATEST, { headers: { accept: 'application/vnd.github+json' }, signal }), signal);
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
      return await within(response.json(), signal);
    } catch (error) {
      throw failure(UNREACHABLE, error);
    }
  }

  async #download(found, tell) {
    const fs = this.#fs;
    const { folder } = this.#options;
    const file = path.join(folder, found.name);
    await fs.mkdir(folder, { recursive: true });
    if (await this.#matches(file, found).catch(() => false)) return;
    const part = `${file}.part`;
    let shown = 0;
    tell({ status: 'loading', version: found.version });
    try {
      const handle = await fs.open(part, 'w');
      try {
        const sha256 = await this.#receive(found, async (chunk, got) => {
          await handle.writeFile(chunk);
          const percent = Math.floor((100 * got) / found.size);
          if (percent > shown) tell({ status: 'loading', version: found.version, progress: (shown = percent) / 100 });
        });
        if (sha256 !== found.sha256) throw failure(DAMAGED);
      } finally {
        await handle.close();
      }
      await fs.rename(part, file);
    } catch (error) {
      await fs.rm(part, { force: true }).catch(() => {});
      throw error;
    }
  }

  /** Hand on the download piece by piece, and resolve with its fingerprint. */
  async #receive({ url, size }, take) {
    const abort = new AbortController();
    let quiet;
    // No limit on the whole download: only on how long nothing arrives.
    const alive = () => {
      clearTimeout(quiet);
      quiet = setTimeout(() => abort.abort(), this.#options.silence);
    };
    const arrives = (promise) => within(promise, abort.signal).catch((error) => {
      throw failure(STOPPED, error);
    });
    const hash = createHash('sha256');
    let reader;
    let got = 0;
    try {
      alive();
      const response = await arrives(this.#options.fetch(url, { cache: 'no-store', signal: abort.signal }));
      if (!response.ok || !response.body) throw failure(STOPPED, new Error(`GitHub answered ${response.status}`));
      reader = response.body.getReader();
      for (;;) {
        alive();
        const { done, value } = await arrives(reader.read());
        if (done) break;
        got += value.length;
        if (got > size) throw failure(DAMAGED);
        hash.update(value);
        await take(value, got);
      }
      if (got !== size) throw failure(STOPPED);
      return hash.digest('hex');
    } finally {
      clearTimeout(quiet);
      reader?.cancel().catch(() => {});
    }
  }

  async #matches(file, { size, sha256 }) {
    const handle = await this.#fs.open(file, 'r');
    try {
      if ((await handle.stat()).size !== size) return false;
      const hash = createHash('sha256');
      const buffer = Buffer.alloc(MB);
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
        if (!bytesRead) return hash.digest('hex') === sha256;
        hash.update(buffer.subarray(0, bytesRead));
      }
    } finally {
      await handle.close();
    }
  }

  /** Start the installer. It closes Blad and opens it again. */
  install() {
    if (!this.#ready) return Promise.resolve({ ok: false, message: 'There is no new version to install yet.' });
    this.#installing ??= this.#install(this.#ready).finally(() => (this.#installing = null));
    return this.#installing;
  }

  async #install(found) {
    const file = path.join(this.#options.folder, found.name);
    const ready = { status: 'ready', version: found.version, progress: 1 };
    for (let waited = 0; ; waited += RETRY) {
      try {
        // Right before starting it: it has been lying on the disk for a while.
        if (!(await this.#matches(file, found))) break;
        await this.#start(file);
        return { ok: true };
      } catch (error) {
        if (error.code === 'ENOENT') break;
        const held = HELD.has(error.code);
        if (held && waited < PATIENCE) {
          this.#set({ ...ready, message: SCANNING });
          await this.#options.wait(RETRY);
          continue;
        }
        this.#set(ready);
        return { ok: false, message: held ? 'Your virus scanner hasn’t let the new version through yet. Try again in a few minutes.' : `Windows couldn’t start the installer: ${error.message}` };
      }
    }
    this.#ready = null;
    await this.#fs.rm(file, { force: true }).catch(() => {});
    this.#set({ status: 'failed', message: CHANGED });
    return { ok: false, message: CHANGED };
  }

  #start(file) {
    return new Promise((resolve, reject) => {
      const child = this.#options.spawn(file, ARGUMENTS, { detached: true, stdio: 'ignore' });
      child.once('error', reject);
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    });
  }
}

module.exports = { Updater, isNewer, offer, failure, within };
