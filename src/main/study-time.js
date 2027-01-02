'use strict';
const { VersionedStore, fileKey, isPdfPath } = require('./library.js');

/** Reading a page takes a while without touching anything. After this long, nobody is there any more. */
const IDLE = 5 * 60_000;
const TICK = 10_000;
/** More than this between two looks at the clock: the computer slept, or stood still. */
const MOST_BETWEEN = 60_000;
const SAVE_EVERY = 60_000;
const MOST_DAYS = 400;
const MOST_IN_A_DAY = 500;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** The day on the calendar of this computer, as 2027-01-31. */
function dayOf(date) {
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

/** A document as it is kept. One that isn't saved yet only has a name. */
function cleanDocument(value) {
  if (!isObject(value) || typeof value.name !== 'string' || !value.name) return null;
  return { path: isPdfPath(value.path) ? value.path : null, name: value.name.slice(0, 300) };
}

/** Time without a document has no name: a focus round next to a book. */
function cleanEntry(entry) {
  if (!isObject(entry) || typeof entry.ms !== 'number' || !(entry.ms > 0 && entry.ms < 1e8)) return null;
  return { ...(cleanDocument(entry) ?? { path: null, name: null }), ms: Math.round(entry.ms) };
}

/**
 * How long someone really studied, per day and per document. Time counts while
 * - a round of the focus timer runs, also when the work is on paper or in another program;
 * - Blad reads aloud;
 * - a document is in front and was used in the last few minutes.
 * A break never counts. There is only one clock, so no minute is counted twice.
 * `now` may not care when someone sets the time of the computer; `date` gives the day.
 */
class StudyTime {
  #store;
  #now;
  #date;
  #on = true;
  #shown = null;
  #voice = null;
  #front = false;
  #usedAt = -Infinity;
  #round = null;
  /** Up to where the time has been counted. */
  #mark;
  #ticker = null;
  #savedAt = 0;

  constructor(file, { now = () => performance.now(), date = () => new Date() } = {}) {
    this.#store = new VersionedStore(file, { days: {} });
    this.#now = now;
    this.#date = date;
    this.#mark = now();
  }

  async load({ on = true } = {}) {
    this.#on = on;
    await this.#store.load();
    const { data } = this.#store;
    const days = Object.entries(isObject(data.days) ? data.days : {}).filter(([day, entries]) => DAY.test(day) && Array.isArray(entries));
    data.days = Object.fromEntries(days.map(([day, entries]) => [day, entries.map(cleanEntry).filter(Boolean).slice(0, MOST_IN_A_DAY + 1)]).filter(([, entries]) => entries.length));
    return this;
  }

  /** Everything that was counted, up to this moment. */
  get state() {
    this.#settle();
    return { on: this.#on, today: dayOf(this.#date()), days: structuredClone(this.#store.data.days) };
  }

  set(on) {
    this.#change(() => (this.#on = on));
  }

  /** What is on screen, what is read aloud, and whether the user just did something. */
  at({ shown, voice, used } = {}) {
    this.#change(() => {
      this.#shown = cleanDocument(shown);
      this.#voice = cleanDocument(voice);
      if (used) this.#usedAt = this.#now();
    });
  }

  /** Whether Blad is the program in front. */
  look(front) {
    this.#change(() => (this.#front = front));
  }

  /** What the focus timer does. Only a round that runs is work. */
  timer({ phase, running }) {
    const round = running ? (phase === 'focus' ? 'focus' : 'break') : null;
    if (round !== this.#round) this.#change(() => (this.#round = round));
  }

  /** For when the window is gone: nothing is shown or read any more. */
  leave() {
    this.#change(() => (this.#shown = this.#voice = null));
  }

  tick() {
    this.#change(() => {});
  }

  /** Up to and with this day, for when it was cleared on another computer. */
  forgetDays(last) {
    this.#settle();
    const { days } = this.#store.data;
    for (const day of Object.keys(days)) if (day <= last) delete days[day];
    this.#store.changed();
  }

  clear() {
    this.#settle();
    return this.#store.remove({ asked: true });
  }

  flush() {
    this.#settle();
    return this.#store.flush();
  }

  #change(how) {
    this.#settle();
    how();
    const counts = this.#counting(this.#mark) !== null;
    if (counts === Boolean(this.#ticker)) return;
    if (counts) {
      this.#ticker = setInterval(() => this.tick(), TICK);
      this.#ticker.unref?.();
    } else {
      clearInterval(this.#ticker);
      this.#ticker = null;
      this.#store.changed();
    }
  }

  /** For which document time counts from this moment, and until when if nothing changes. */
  #counting(from) {
    if (!this.#on || this.#round === 'break') return null;
    const inFront = this.#front ? this.#shown : null;
    if (this.#round === 'focus' || this.#voice) return { document: this.#voice ?? inFront, until: Infinity };
    const until = this.#usedAt + IDLE;
    return inFront && from < until ? { document: inFront, until } : null;
  }

  /** Count the time since the last look. Everything that changes comes here first, so nothing changed in between. */
  #settle() {
    const from = this.#mark;
    const now = (this.#mark = this.#now());
    const counting = this.#counting(from);
    if (!counting || now - from > MOST_BETWEEN) return;
    const time = Math.min(now, counting.until) - from;
    if (time > 0) this.#add(counting.document, time);
  }

  #add(document, time) {
    const { days } = this.#store.data;
    const day = dayOf(this.#date());
    if (!days[day]) {
      days[day] = [];
      for (const old of Object.keys(days).filter((other) => other !== day).sort().slice(0, 1 - MOST_DAYS)) delete days[old];
    }
    const entries = days[day];
    const path = document?.path ?? null;
    let name = document?.name ?? null;
    const same = (entry) => (path ? entry.path !== null && fileKey(entry.path) === fileKey(path) : entry.path === null && entry.name === name);
    let entry = entries.find(same);
    if (!entry && entries.length >= MOST_IN_A_DAY) {
      name = null;
      entry = entries.find((other) => other.path === null && other.name === null);
    }
    if (!entry) entries.push((entry = { path: name && path, name, ms: 0 }));
    entry.ms = Math.round(entry.ms + time);
    if (this.#now() - this.#savedAt < SAVE_EVERY) return;
    this.#savedAt = this.#now();
    this.#store.changed();
  }
}

module.exports = { StudyTime, dayOf, IDLE };
