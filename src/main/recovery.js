'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { writeAtomic } = require('./files.js');
const { cleanBoxes } = require('./covers.js');

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Copies of documents with unsaved changes, so a crash or power cut doesn't lose them.
 * Every document has <id>.pdf and <id>.json. They go as soon as the user saves or discards.
 */
class RecoveryStore {
  #dir;
  #queues = new Map();

  constructor(dir) {
    this.#dir = dir;
  }

  #file(id, extension) {
    if (!ID.test(id)) throw new Error('Unknown recovery copy');
    return path.join(this.#dir, `${id}.${extension}`);
  }

  /** Writing and removing one copy never overlap, whatever order the answers come in. */
  #inTurn(id, job) {
    const turn = (this.#queues.get(id) ?? Promise.resolve()).then(job);
    const settled = turn.catch(() => {}).then(() => this.#queues.get(id) === settled && this.#queues.delete(id));
    this.#queues.set(id, settled);
    return turn;
  }

  write({ id, data, name, path: source, mtimeMs, page, scale, covers }) {
    const [pdf, json] = [this.#file(id, 'pdf'), this.#file(id, 'json')];
    return this.#inTurn(id, async () => {
      await fs.mkdir(this.#dir, { recursive: true });
      await writeAtomic(pdf, data);
      // Where the answers are covered, as it fits these pages.
      const boxes = covers && { pages: covers.pages, boxes: cleanBoxes(covers.boxes) };
      await writeAtomic(json, JSON.stringify({ name, path: source ?? null, mtimeMs, page, scale, covers: boxes, savedAt: Date.now() }));
    });
  }

  remove(id) {
    const files = [this.#file(id, 'json'), this.#file(id, 'pdf')];
    return this.#inTurn(id, async () => {
      for (const file of files) await fs.rm(file, { force: true });
    });
  }

  async #about(id) {
    const { mtimeMs } = await fs.stat(this.#file(id, 'pdf'));
    try {
      const saved = JSON.parse(await fs.readFile(this.#file(id, 'json'), 'utf8'));
      if (typeof saved?.name === 'string') return { savedAt: mtimeMs, ...saved, id };
    } catch {
      // The crash came between the two files. The document itself is what counts.
    }
    return { id, name: 'Recovered document.pdf', path: null, savedAt: mtimeMs };
  }

  /** What was left behind, newest first. */
  async list() {
    const names = await fs.readdir(this.#dir).catch(() => []);
    const found = [];
    for (const name of names) {
      const id = path.basename(name, '.pdf');
      if (name.endsWith('.pdf') && ID.test(id)) found.push(await this.#about(id));
      else if (name.endsWith('.tmp')) await fs.rm(path.join(this.#dir, name), { force: true });
    }
    return found.sort((a, b) => b.savedAt - a.savedAt);
  }

  async read(id) {
    const file = this.#file(id, 'pdf');
    return { ...(await this.#about(id)), data: await fs.readFile(file) };
  }
}

module.exports = { RecoveryStore };
