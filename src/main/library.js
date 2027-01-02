'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { JsonStore, writeAtomic } = require('./files.js');

/**
 * What Blad remembers about documents, apart from the documents themselves: which were open, which were
 * closed, which are pinned, and where someone was in them. Only paths and numbers, never what is in a PDF.
 * Everything that comes from a file or from the window is checked here before it is used.
 */

const VERSION = 1;
const MOST_TABS = 200;
const MOST_CLOSED = 200;
const MOST_PINS = 200;
const MOST_POSITIONS = 300;
const MOST_COMMANDS = 200;
/** After so many starts that didn't get through opening the session, Blad asks first. */
const TRIES = 2;

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const within = (value, low, high) => typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;
const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;

/** One name for one file: without the prefix for long paths, with the same slashes, and capitals don't count. */
function fileKey(file) {
  const plain = path.win32.normalize(String(file)).replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
  return plain.toLowerCase();
}
const sameFile = (a, b) => fileKey(a) === fileKey(b);
const isPdfPath = (file) => typeof file === 'string' && file.length < 32_768 && path.win32.isAbsolute(file) && /\.pdf$/i.test(file);

/** Also the same when it was reached through a link or a short name. */
async function realKey(file) {
  return fileKey(await fs.realpath(file).catch(() => file));
}

const SCALES = ['auto', 'page-width', 'page-fit', 'page-actual'];
const PANELS = /^[a-z]{1,20}$/;
const COMMAND = /^[a-z][\w.-]{0,59}$/i;

/** How a document was shown. Whatever isn't right is left out, and then has its usual value. */
function cleanView(view) {
  if (!isObject(view)) return null;
  const clean = {};
  if (whole(view.page, 1, 1e6)) clean.page = view.page;
  if (whole(view.pages, 1, 1e6)) clean.pages = view.pages;
  if (within(view.scale, 0.05, 50) || SCALES.includes(view.scale)) clean.scale = view.scale;
  // Parts of the page, so that they are right on any screen.
  for (const side of ['x', 'y']) if (within(view[side], -20, 20)) clean[side] = view[side];
  if ([0, 90, 180, 270].includes(view.rotation)) clean.rotation = view.rotation;
  if (whole(view.spread, 0, 2)) clean.spread = view.spread;
  if (whole(view.scroll, 0, 3)) clean.scroll = view.scroll;
  if (isObject(view.rail)) {
    clean.rail = { open: Boolean(view.rail.open) };
    if (typeof view.rail.panel === 'string' && PANELS.test(view.rail.panel)) clean.rail.panel = view.rail.panel;
  }
  return Object.keys(clean).length ? clean : null;
}

/** What was open, or null when there is nothing in it to open. */
function cleanSession(state) {
  if (!isObject(state) || !Array.isArray(state.tabs)) return null;
  const tabs = [], places = new Map(), known = new Set();
  state.tabs.slice(0, MOST_TABS).forEach((tab, index) => {
    if (!isObject(tab) || !isPdfPath(tab.path) || known.has(fileKey(tab.path))) return;
    known.add(fileKey(tab.path));
    places.set(index, tabs.length);
    tabs.push({ path: tab.path, view: cleanView(tab.view) });
  });
  if (!tabs.length) return null;
  const place = (index) => places.get(index) ?? null;
  const split = isObject(state.split) ? { left: place(state.split.left), right: place(state.split.right), last: state.split.last === 'left' ? 'left' : 'right' } : null;
  return {
    tabs,
    active: place(state.active),
    split: split && split.left !== null && split.right !== null && split.left !== split.right ? split : null,
    savedAt: within(state.savedAt, 0, 1e15) ? state.savedAt : 0,
  };
}

/**
 * A store with a version. A newer Blad may have written it: then it is left alone and nothing is kept,
 * so that going back to an older version loses nothing.
 */
class VersionedStore extends JsonStore {
  #file;
  #foreign = false;

  constructor(file, defaults) {
    super(file, { version: VERSION, ...defaults });
    this.#file = file;
    this.defaults = structuredClone(this.data);
  }

  async load() {
    await super.load();
    if (this.data.version > VERSION) {
      this.#foreign = true;
      this.data = structuredClone(this.defaults);
    }
    this.data.version = VERSION;
    return this;
  }

  /** Don't write the file, for a list that is only kept while Blad runs. */
  keep = true;

  flush() {
    return this.#foreign || !this.keep ? Promise.resolve() : super.flush();
  }

  /** `asked` is when the user wants it gone. Then a file from a newer Blad goes too. */
  async remove({ asked = false } = {}) {
    this.data = structuredClone(this.defaults);
    if (this.#foreign && !asked) return;
    this.#foreign = false;
    await super.flush();
    if (!this.keep) await fs.rm(this.#file, { force: true });
  }
}

/**
 * What is open now, and what was open the last time. `previous` stays until there is something newer that isn't
 * empty. A copy of the file is made at every start, for when the file itself turns out to be damaged.
 */
class SessionStore {
  #store;
  #file;
  #copy;

  constructor(file) {
    this.#file = file;
    this.#copy = file.replace(/\.json$/, '.previous.json');
    this.#store = new VersionedStore(file, { current: null, previous: null, emptied: false, tries: 0 });
  }

  async load() {
    const readable = await fs.readFile(this.#file, 'utf8').then((text) => isObject(JSON.parse(text)), (error) => error.code === 'ENOENT' && 'none').catch(() => false);
    if (readable === false) await fs.copyFile(this.#copy, this.#file).catch(() => {});
    else if (readable === true) await fs.copyFile(this.#file, this.#copy).catch(() => {});
    await this.#store.load();
    const { data } = this.#store;
    data.previous = cleanSession(data.previous);
    data.current = cleanSession(data.current);
    data.emptied = data.emptied === true && !data.current;
    this.turn();
    data.tries = whole(data.tries, 0, 100) ? data.tries : 0;
    return this;
  }

  /** The window starts, or starts again after a problem: what was open is now what was open before. */
  turn() {
    const { data } = this.#store;
    data.previous = data.current ?? data.previous;
    data.current = null;
  }

  /** The last time everything was closed on purpose. What was open before that is still there for who asks. */
  get emptied() {
    return this.#store.data.emptied;
  }

  get previous() {
    return this.#store.data.previous;
  }

  save(state) {
    this.#store.data.current = cleanSession({ ...state, savedAt: Date.now() });
    this.#store.data.emptied = !this.#store.data.current;
    this.#store.changed();
  }

  /** Written down before the documents are opened, so that one that crashes Blad can't do so for ever. */
  async begin() {
    const { data } = this.#store;
    const tired = data.tries >= TRIES;
    data.tries = tired ? 0 : data.tries + 1;
    await this.#store.flush();
    return !tired;
  }

  settled() {
    if (!this.#store.data.tries) return;
    this.#store.data.tries = 0;
    this.#store.changed();
  }

  relink(from, to) {
    for (const state of [this.#store.data.current, this.#store.data.previous]) {
      for (const tab of state?.tabs ?? []) if (sameFile(tab.path, from)) tab.path = to;
    }
    this.#store.changed();
  }

  async clear() {
    Object.assign(this.#store.data, { previous: null, tries: 0 });
    await this.#store.flush();
    await fs.rm(this.#copy, { force: true });
  }

  flush() {
    return this.#store.flush();
  }
}

/** The tabs that were closed, the last one first. */
class ClosedTabs {
  #store;
  #limit = 25;

  constructor(file) {
    this.#store = new VersionedStore(file, { files: [] });
  }

  async load({ remember, limit }) {
    await this.#store.load();
    const files = Array.isArray(this.#store.data.files) ? this.#store.data.files : [];
    this.#store.data.files = remember ? files.map((entry) => this.#clean(entry)).filter(Boolean) : [];
    this.set({ remember, limit });
    return this;
  }

  #clean(entry) {
    if (!isObject(entry) || !isPdfPath(entry.path)) return null;
    return {
      id: typeof entry.id === 'string' && /^[\w-]{8,40}$/.test(entry.id) ? entry.id : crypto.randomUUID(),
      path: entry.path,
      at: whole(entry.at, 0, 1000) ? entry.at : null,
      view: cleanView(entry.view),
      beside: isPdfPath(entry.beside) ? entry.beside : null,
      side: entry.side === 'left' ? 'left' : 'right',
      closed: within(entry.closed, 0, 1e15) ? entry.closed : 0,
    };
  }

  /** Without `remember` the list lasts as long as Blad runs, and what was written down goes. */
  set({ remember, limit }) {
    if (whole(limit, 1, MOST_CLOSED)) this.#limit = limit;
    this.#store.data.files.length = Math.min(this.#store.data.files.length, this.#limit);
    const forget = this.#store.keep && !remember;
    this.#store.keep = Boolean(remember);
    if (forget) {
      const { files } = this.#store.data;
      this.#store.remove().catch(() => {});
      this.#store.data.files = files;
    } else this.#store.changed();
  }

  get files() {
    return this.#store.data.files;
  }

  add(entry) {
    const clean = this.#clean({ ...entry, id: undefined, closed: Date.now() });
    if (!clean) return;
    this.#store.data.files = [clean, ...this.files.filter((other) => !sameFile(other.path, clean.path))].slice(0, this.#limit);
    this.#store.changed();
  }

  remove(id) {
    this.#store.data.files = this.files.filter((entry) => entry.id !== id);
    this.#store.changed();
  }

  relink(from, to) {
    for (const entry of this.files) if (sameFile(entry.path, from)) entry.path = to;
    this.#store.changed();
  }

  async clear() {
    await this.#store.remove({ asked: true });
  }

  flush() {
    return this.#store.flush();
  }
}

/** The documents that someone wants at hand, in their own order. */
class Pins {
  #store;

  constructor(file) {
    this.#store = new VersionedStore(file, { files: [] });
  }

  async load() {
    await this.#store.load();
    const known = new Set();
    this.#store.data.files = (Array.isArray(this.#store.data.files) ? this.#store.data.files : []).slice(0, MOST_PINS).flatMap((entry) => {
      if (!isObject(entry) || !isPdfPath(entry.path)) return [];
      const key = typeof entry.key === 'string' ? entry.key : fileKey(entry.path);
      if (known.has(key)) return [];
      known.add(key);
      return [{
        path: entry.path,
        key,
        label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim().slice(0, 200) : null,
        view: cleanView(entry.view),
        opened: within(entry.opened, 0, 1e15) ? entry.opened : null,
        pinned: within(entry.pinned, 0, 1e15) ? entry.pinned : 0,
      }];
    });
    return this;
  }

  get files() {
    return this.#store.data.files;
  }

  find(file) {
    const key = fileKey(file);
    return this.files.find((entry) => entry.key === key || fileKey(entry.path) === key) ?? null;
  }

  /** False when it was pinned already, also under another name for the same file. */
  async add(file, { view, opened } = {}) {
    if (!isPdfPath(file) || this.files.length >= MOST_PINS) return false;
    const key = await realKey(file);
    if (this.find(file) || this.files.some((entry) => entry.key === key)) return false;
    this.files.push({ path: file, key, label: null, view: cleanView(view), opened: opened ?? null, pinned: Date.now() });
    this.#store.changed();
    return true;
  }

  remove(file) {
    const entry = this.find(file);
    if (!entry) return;
    this.files.splice(this.files.indexOf(entry), 1);
    this.#store.changed();
  }

  /** `paths` in the new order. What isn't in it keeps its place at the end. */
  order(paths) {
    if (!Array.isArray(paths)) return;
    const place = new Map(paths.filter((file) => typeof file === 'string').map((file, index) => [fileKey(file), index]));
    const at = (entry) => place.get(fileKey(entry.path)) ?? paths.length;
    this.files.sort((a, b) => at(a) - at(b));
    this.#store.changed();
  }

  rename(file, label) {
    const entry = this.find(file);
    if (!entry) return;
    entry.label = typeof label === 'string' && label.trim() ? label.trim().slice(0, 200) : null;
    this.#store.changed();
  }

  /** Where someone is in it. `opened` is set when it is opened. */
  note(file, { view, opened }) {
    const entry = this.find(file);
    if (!entry) return;
    const clean = cleanView(view);
    if (clean) entry.view = clean;
    if (opened) entry.opened = opened;
    this.#store.changed();
  }

  /** Someone went on reading on another computer. Null when the place was forgotten there. */
  turnTo(file, page) {
    const entry = this.find(file);
    if (!entry) return;
    const { x, y, page: _page, ...rest } = entry.view ?? {};
    entry.view = cleanView(page ? { ...rest, page } : { pages: rest.pages });
    this.#store.changed();
  }

  async relink(from, to) {
    const entry = this.find(from);
    if (!entry) return;
    const key = await realKey(to);
    if (this.files.some((other) => other !== entry && other.key === key)) this.files.splice(this.files.indexOf(entry), 1);
    else Object.assign(entry, { path: to, key });
    this.#store.changed();
  }

  forgetPlaces() {
    for (const entry of this.files) entry.view = entry.view?.pages ? { pages: entry.view.pages } : null;
    return this.#store.flush();
  }

  flush() {
    return this.#store.flush();
  }
}

/** Where reading aloud stopped, per document, and which commands are used most. */
class Habits {
  #store;

  constructor(file) {
    this.#store = new VersionedStore(file, { spoken: [], commands: {} });
  }

  async load() {
    await this.#store.load();
    const { data } = this.#store;
    data.spoken = (Array.isArray(data.spoken) ? data.spoken : []).filter((entry) => isObject(entry) && isPdfPath(entry.path) && whole(entry.page, 1, 1e6) && whole(entry.sentence, 0, 1e6)).slice(0, MOST_POSITIONS);
    data.commands = Object.fromEntries(Object.entries(isObject(data.commands) ? data.commands : {}).filter(([id, use]) => COMMAND.test(id) && isObject(use) && whole(use.count, 1, 1e9) && within(use.last, 0, 1e15)).slice(0, MOST_COMMANDS));
    return this;
  }

  spokenIn(file) {
    const found = this.#store.data.spoken.find((entry) => sameFile(entry.path, file));
    return found ? { page: found.page, sentence: found.sentence } : null;
  }

  speak(file, place) {
    const rest = this.#store.data.spoken.filter((entry) => !sameFile(entry.path, file));
    const kept = isPdfPath(file) && place && whole(place.page, 1, 1e6) && whole(place.sentence, 0, 1e6);
    this.#store.data.spoken = kept ? [{ path: file, page: place.page, sentence: place.sentence }, ...rest].slice(0, MOST_POSITIONS) : rest;
    this.#store.changed();
  }

  get commands() {
    return this.#store.data.commands;
  }

  use(id) {
    if (typeof id !== 'string' || !COMMAND.test(id)) return;
    const { commands } = this.#store.data;
    commands[id] = { count: (commands[id]?.count ?? 0) + 1, last: Date.now() };
    const ids = Object.keys(commands);
    if (ids.length > MOST_COMMANDS) delete commands[ids.reduce((a, b) => (commands[a].last < commands[b].last ? a : b))];
    this.#store.changed();
  }

  clear(what) {
    this.#store.data[what] = what === 'spoken' ? [] : {};
    return this.#store.flush();
  }

  flush() {
    return this.#store.flush();
  }
}

/** Small pictures of first pages. One belongs to a file as it was at that time. */
class Thumbnails {
  #dir;

  constructor(dir) {
    this.#dir = dir;
  }

  #file(file) {
    return path.join(this.#dir, `${crypto.createHash('sha256').update(fileKey(file)).digest('hex').slice(0, 32)}.webp`);
  }

  /** The picture, or null when there is none or the file was changed since. */
  async get(file, mtimeMs) {
    try {
      const picture = this.#file(file);
      const { mtimeMs: made } = await fs.stat(picture);
      return Math.abs(made - mtimeMs) < 2000 ? await fs.readFile(picture) : null;
    } catch {
      return null;
    }
  }

  async set(file, mtimeMs, data) {
    const bytes = Buffer.from(data);
    if (bytes.length > 400_000 || bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WEBP') return;
    await fs.mkdir(this.#dir, { recursive: true });
    const picture = this.#file(file);
    await writeAtomic(picture, bytes);
    await fs.utimes(picture, new Date(), new Date(mtimeMs));
  }

  remove(file) {
    return fs.rm(this.#file(file), { force: true });
  }

  async clear() {
    for (const name of await fs.readdir(this.#dir).catch(() => [])) if (/^[0-9a-f]{32}\.webp$/.test(name)) await fs.rm(path.join(this.#dir, name), { force: true });
  }
}

/** Is the file there? A drive or a server that is gone may take very long to say so. */
async function statOf(file, patience = 2500) {
  let timer;
  const late = new Promise((resolve) => (timer = setTimeout(resolve, patience, null)));
  try {
    const stats = await Promise.race([fs.stat(file), late]);
    return stats?.isFile() ? stats : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { VersionedStore, fileKey, sameFile, isPdfPath, cleanView, cleanSession, SessionStore, ClosedTabs, Pins, Habits, Thumbnails, statOf };
