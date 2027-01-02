'use strict';
// Keeps two computers alike through a folder that another program syncs, such as OneDrive. Blad itself never
// uses the internet for it. Every computer writes only its own file there, so no two ever write the same one.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { writeAtomic } = require('./files.js');
const { VersionedStore, isPdfPath } = require('./library.js');
const { cleanBoxes, MAX_BOXES } = require('./covers.js');

const VERSION = 1;
const FOLDER = 'Blad sync';
const OWN_FILE = /^[0-9a-f]{16}\.json$/;
const LOOK_EVERY = 20_000;
/** Study time changes all the time. This often is enough for the other computer. */
const STUDY_EVERY = 60_000;
const SOON = 1500;
const MOST_ITEMS = 1000;
const MOST_COMPUTERS = 20;
const MOST_BYTES = 20 * 1024 * 1024;
const MOST_DAYS = 400;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A computer whose clock is further ahead than this may not win from everything that is done after it. */
const AHEAD = 86_400_000;

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isTime = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1e15;
const isName = (value) => typeof value === 'string' && value.length > 0 && value.length <= 300;
const text = (value) => JSON.stringify(value);

/** A place within the folder, such as Biology/Chapter 3.pdf. It can never lead out of it. */
const isInside = (value) =>
  typeof value === 'string' && value.length <= 1000 && /\.pdf$/i.test(value) && !/[\\:\u0000-\u001f]/.test(value) && value.split('/').every((part) => part && part !== '.' && part !== '..');

/** What is kept per document. Null is what someone took away, which the other computer must know too. */
const KINDS = {
  places: (value) => (isObject(value) && Number.isInteger(value.page) && value.page >= 1 && value.page <= 1e6 ? { page: value.page } : undefined),
  pins: (value) => (isObject(value) ? { label: typeof value.label === 'string' && value.label.trim() ? value.label.trim().slice(0, 200) : null } : undefined),
  covers(value) {
    if (!isObject(value) || !Number.isSafeInteger(value.pages) || value.pages < 1) return undefined;
    const boxes = cleanBoxes(value.boxes);
    return boxes.length ? { pages: value.pages, boxes } : undefined;
  },
};

function cleanItems(items) {
  const clean = {};
  for (const [kind, right] of Object.entries(KINDS)) {
    clean[kind] = {};
    for (const item of Object.values(isObject(items?.[kind]) ? items[kind] : {}).slice(0, MOST_ITEMS)) {
      if (!isObject(item) || !isInside(item.path) || !isTime(item.at)) continue;
      const value = item.value === null ? null : right(item.value);
      if (value !== undefined) clean[kind][item.path.toLowerCase()] = { path: item.path, at: item.at, value, ...(item.mine === false ? { mine: false } : {}) };
    }
  }
  return clean;
}

function cleanDays(days) {
  const entries = Object.entries(isObject(days) ? days : {}).filter(([day, list]) => DAY.test(day) && Array.isArray(list)).slice(0, MOST_DAYS);
  return Object.fromEntries(
    entries.map(([day, list]) => [
      day,
      list.slice(0, 501).flatMap((entry) => {
        if (!isObject(entry) || typeof entry.ms !== 'number' || !(entry.ms > 0 && entry.ms < 1e8)) return [];
        const name = isName(entry.name) ? entry.name : null;
        return [{ path: name && isInside(entry.path) ? entry.path : null, name, ms: Math.round(entry.ms) }];
      }),
    ]),
  );
}

/** The file of another computer, or null when it isn't one. A newer Blad may write files this one can't read. */
function cleanComputer(data) {
  if (!isObject(data) || data.version !== VERSION) return null;
  return { savedAt: isTime(data.savedAt) ? data.savedAt : 0, cleared: isTime(data.cleared) ? data.cleared : 0, days: cleanDays(data.days), items: cleanItems(data.items) };
}

const byPlace = (a, b) => a.page - b.page || a.y - b.y || a.x - b.x || a.w - b.w || a.h - b.h;

/**
 * What both computers should have, or null when this one has it already. The newest change wins. Boxes from
 * before the two knew each other have no time, so then nobody loses any: both get all of them.
 */
function choose(kind, mine, theirs) {
  if (!mine || theirs.at > mine.at) return theirs;
  if (theirs.at < mine.at || text(mine.value) === text(theirs.value)) return null;
  if (kind === 'covers' && mine.value && theirs.value?.pages === mine.value.pages) {
    const boxes = [...new Map([...mine.value.boxes, ...theirs.value.boxes].map((box) => [text(box), box])).values()].sort(byPlace).slice(0, MAX_BOXES);
    const value = { pages: mine.value.pages, boxes };
    return text(value) === text(mine.value) ? null : { ...mine, value };
  }
  return text(theirs.value) > text(mine.value) ? theirs : null; // The same choice on both computers.
}

/**
 * `local` is the rest of Blad:
 * - `seed()` gives what there is when someone begins: { places, pins, covers }, each a list of { file, value, at }.
 * - `apply(kind, file, value)` takes over a change. False when that can't be done yet.
 * - `days()` is the study time of this computer, and `forgetDays(day)` forgets it up to that day.
 * `changed(what)` hears about news: the kinds that changed, with the files.
 */
class Sync {
  #store;
  #local;
  #changed;
  #now;
  #others = new Map();
  #turn = Promise.resolve();
  #ticker = null;
  #soon = null;
  #written = { text: null, lasting: null, at: -Infinity };
  #problem = null;
  #roots = [];

  constructor(file, local, { changed = () => {}, now = Date.now } = {}) {
    this.#store = new VersionedStore(file, { id: null, folder: null, cleared: 0, items: { places: {}, pins: {}, covers: {} } });
    this.#local = local;
    this.#changed = changed;
    this.#now = now;
  }

  async load() {
    await this.#store.load();
    const { data } = this.#store;
    if (typeof data.id !== 'string' || !OWN_FILE.test(`${data.id}.json`)) data.id = crypto.randomBytes(8).toString('hex');
    if (typeof data.folder !== 'string' || !path.win32.isAbsolute(data.folder)) data.folder = null;
    if (!isTime(data.cleared)) data.cleared = 0;
    data.items = cleanItems(data.items);
    if (data.folder) await this.#begin();
    return this;
  }

  get state() {
    const others = [...this.#others.values()].filter(({ data }) => data);
    return { folder: this.#store.data.folder, problem: this.#problem, others: others.length, seen: Math.max(0, ...others.map(({ data }) => data.savedAt)) || null };
  }

  /** From now on through this folder. What both computers have is put together. */
  async join(folder) {
    if (path.basename(folder).toLowerCase() === FOLDER.toLowerCase()) folder = path.dirname(folder);
    const { data } = this.#store;
    if (folder === data.folder) return this.look().then(() => this.state);
    await this.leave();
    data.folder = folder;
    await this.#findRoots();
    for (const [kind, list] of Object.entries(this.#local.seed())) {
      for (const { file, value, at } of list) {
        const place = this.#placeOf(file);
        const clean = KINDS[kind](value);
        if (place && clean !== undefined) data.items[kind][place.toLowerCase()] = { path: place, at: Math.min(isTime(at) ? at : 1, this.#now()), value: clean };
      }
      this.#prune(kind);
    }
    await this.#queue(async () => {
      if (!(await this.#there())) return;
      await this.#read();
      // Time that was forgotten elsewhere was not this time.
      data.cleared = Math.max(0, ...this.#computers().map(({ cleared }) => cleared));
    });
    await this.#begin();
    await this.#store.flush();
    return this.state;
  }

  /** Stop, and take what this computer wrote out of the folder. What was taken over from the other one stays. */
  async leave() {
    const { data } = this.#store;
    clearInterval(this.#ticker);
    clearTimeout(this.#soon);
    this.#ticker = this.#soon = null;
    const { folder } = data;
    if (!folder) return this.state;
    data.folder = null; // At once, so that nothing that is still waiting writes it again.
    await this.#queue(() => fs.rm(path.join(folder, FOLDER, `${data.id}.json`), { force: true }).catch((error) => console.warn('Could not clean up the sync folder:', error.message)));
    Object.assign(data, { cleared: 0, items: { places: {}, pins: {}, covers: {} } });
    this.#others.clear();
    this.#written = { text: null, lasting: null, at: -Infinity };
    this.#problem = null;
    await this.#store.flush();
    return this.state;
  }

  /** Someone did this here, just now. */
  note(kind, file, value) {
    const place = this.#store.data.folder && this.#placeOf(file);
    const clean = value === null ? null : KINDS[kind](value);
    if (!place || clean === undefined) return;
    const items = this.#store.data.items[kind];
    const key = place.toLowerCase();
    const had = items[key];
    if (text(had?.value ?? null) === text(clean)) return;
    // Later than what was known, also when the clock of the other computer runs ahead.
    items[key] = { path: place, at: Math.max(this.#now(), (had?.at ?? 0) + 1), value: clean };
    this.#prune(kind);
    this.#store.changed();
    this.#hurry();
  }

  /** The page where the other computer was last, if that was later than here. */
  pageElsewhere(file) {
    const place = this.#store.data.folder && this.#placeOf(file);
    const item = place && this.#store.data.items.places[place.toLowerCase()];
    return item?.mine === false && item.value ? item.value.page : null;
  }

  forgetPlaces() {
    for (const { path: place } of Object.values(this.#store.data.items.places)) this.note('places', this.#fileAt(place), null);
  }

  /** The study time was cleared here, so it goes on the other computers too. */
  forgetStudy() {
    if (!this.#store.data.folder) return;
    this.#store.data.cleared = Math.max(this.#now(), this.#store.data.cleared + 1);
    this.#store.changed();
    this.#hurry();
  }

  /** The study time of this computer with that of the others. */
  withOthers(days) {
    const all = structuredClone(days);
    if (!this.#store.data.folder) return all;
    for (const { cleared, days: theirs } of this.#computers()) {
      if (cleared < this.#store.data.cleared) continue; // From before it was cleared. That computer doesn't know yet.
      for (const [day, entries] of Object.entries(theirs)) (all[day] ??= []).push(...entries.map((entry) => ({ ...entry, path: entry.path && this.#fileAt(entry.path) })));
    }
    return all;
  }

  /** Look at the folder now. */
  look() {
    return this.#queue(() => this.#round());
  }

  /** Before Blad closes: only hand over what is new. Taking over is for the next time. */
  async flush() {
    clearTimeout(this.#soon);
    await this.#queue(async () => {
      if (this.#store.data.folder && (await this.#there())) await this.#write(true);
    });
    await this.#store.flush();
  }

  async #begin() {
    await this.#findRoots();
    clearInterval(this.#ticker);
    this.#ticker = setInterval(() => this.look(), LOOK_EVERY);
    this.#ticker.unref?.();
    await this.look();
  }

  #hurry() {
    clearTimeout(this.#soon);
    this.#soon = setTimeout(() => this.look(), SOON);
    this.#soon.unref?.();
  }

  /** One thing at a time, and a failure never stops what comes after it. */
  #queue(job) {
    const turn = this.#turn.then(job);
    this.#turn = turn.catch((error) => console.warn('Sync:', error.message));
    return this.#turn;
  }

  #computers() {
    return [...this.#others.values()].flatMap(({ data }) => data ?? []);
  }

  /** The folder can have two names: a short one, or one through a link. */
  async #findRoots() {
    const { folder } = this.#store.data;
    this.#roots = [...new Set([folder, await fs.realpath(folder).catch(() => folder)])];
  }

  /** Where a document is within the folder. Null when it is somewhere else, where the other computer can't see it. */
  #placeOf(file) {
    if (!isPdfPath(file)) return null;
    for (const root of this.#roots) {
      const place = path.win32.relative(root, file).replaceAll('\\', '/');
      if (isInside(place)) return place;
    }
    return null;
  }

  #fileAt(place) {
    return path.win32.join(this.#store.data.folder, place);
  }

  #prune(kind) {
    const all = Object.entries(this.#store.data.items[kind]);
    if (all.length > MOST_ITEMS) this.#store.data.items[kind] = Object.fromEntries(all.sort(([, a], [, b]) => b.at - a.at).slice(0, MOST_ITEMS));
  }

  /** Never make the folder itself: if it is gone, the drive may be out or OneDrive may be gone. */
  async #there() {
    const { folder } = this.#store.data;
    const there = await fs.stat(folder).then((stats) => stats.isDirectory(), () => false);
    if (!there) this.#say('gone');
    else if (this.#problem === 'gone') this.#say(null);
    return there;
  }

  #say(problem) {
    if (problem === this.#problem) return;
    this.#problem = problem;
    this.#changed({});
  }

  async #round() {
    if (!this.#store.data.folder || !(await this.#there())) return;
    const known = text(this.state);
    await this.#read();
    const news = await this.#take();
    await this.#write();
    if (Object.keys(news).length || text(this.state) !== known) this.#changed(news);
  }

  /** What the others wrote. A file that can't be read now, half downloaded for example, counts as it was. */
  async #read() {
    const dir = path.join(this.#store.data.folder, FOLDER);
    const names = (await fs.readdir(dir).catch(() => [])).filter((name) => OWN_FILE.test(name) && name !== `${this.#store.data.id}.json`).slice(0, MOST_COMPUTERS);
    for (const name of this.#others.keys()) if (!names.includes(name)) this.#others.delete(name);
    for (const name of names) {
      const file = path.join(dir, name);
      const had = this.#others.get(name);
      try {
        const { mtimeMs, size } = await fs.stat(file);
        if ((had?.mtimeMs === mtimeMs && had.size === size) || size > MOST_BYTES) continue;
        this.#others.set(name, { mtimeMs, size, data: cleanComputer(JSON.parse(await fs.readFile(file, 'utf8'))), fresh: true });
      } catch (error) {
        console.warn('Sync: could not read the file of another computer:', error.message);
      }
    }
  }

  /** Take over what is newer there. Returns which files have news, per kind. */
  async #take() {
    const { data } = this.#store;
    const news = {};
    const latest = Math.min(this.#now() + AHEAD, Math.max(0, ...this.#computers().map(({ cleared }) => cleared)));
    if (latest > data.cleared) {
      data.cleared = latest;
      const day = new Date(latest);
      this.#local.forgetDays([day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-'));
    }
    for (const [name, other] of this.#others) {
      if (!other.fresh && !other.again) continue;
      if (other.fresh) news.study = [];
      other.fresh = other.again = false;
      if (!other.data) continue;
      for (const kind of Object.keys(KINDS)) {
        for (const [key, theirs] of Object.entries(other.data.items[kind])) {
          if (theirs.at > this.#now() + AHEAD) continue;
          const mine = data.items[kind][key];
          const best = choose(kind, mine, theirs);
          if (!best) continue;
          const file = this.#fileAt(theirs.path);
          const done = await this.#local.apply(kind, file, best.value).catch((error) => console.warn(`Sync: ${kind} from ${name}:`, error.message));
          if (!done) other.again = true; // For example a document that hasn't arrived yet.
          if (!done || data.items[kind][key] !== mine) continue; // Or someone did something here meanwhile.
          data.items[kind][key] = { path: theirs.path, at: best.at, value: best.value, mine: false };
          (news[kind] ??= []).push(file);
          this.#store.changed();
        }
        this.#prune(kind);
      }
    }
    return news;
  }

  async #write(now = false) {
    const { id, folder, cleared, items } = this.#store.data;
    if (!folder) return;
    const plain = Object.fromEntries(Object.entries(items).map(([kind, all]) => [kind, Object.fromEntries(Object.entries(all).map(([key, { path: place, at, value }]) => [key, { path: place, at, value }]))]));
    const days = Object.fromEntries(Object.entries(this.#local.days()).map(([day, entries]) => [day, entries.map((entry) => ({ path: this.#placeOf(entry.path), name: entry.name, ms: entry.ms }))]));
    const lasting = text([cleared, plain]);
    const all = text([lasting, days]);
    const last = this.#written;
    if (all === last.text || (!now && lasting === last.lasting && this.#now() - last.at < STUDY_EVERY && this.#now() >= last.at)) return;
    const dir = path.join(folder, FOLDER);
    try {
      await fs.mkdir(dir, { recursive: true });
      await writeAtomic(path.join(dir, `${id}.json`), text({ version: VERSION, savedAt: this.#now(), cleared, days, items: plain }));
      this.#written = { text: all, lasting, at: this.#now() };
      this.#say(null);
    } catch (error) {
      console.warn('Sync: could not write:', error.message);
      this.#say('write');
    }
  }
}

module.exports = { Sync, FOLDER, isInside, cleanComputer, choose };
