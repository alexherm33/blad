'use strict';
// Starts the process of the natural voices when it is needed, and ends it when it hasn't been for a while: it takes much memory.

const IDLE = 3 * 60_000;
const LANGUAGE = /^[a-z]{2}$/;
const MOST = 20_000;

class Speaker {
  #start;
  #idle;
  #child = null;
  #waiting = new Map();
  #count = 0;
  #timer;

  /** `start` gives a new process of voice-process.js. */
  constructor({ start, idle = IDLE }) {
    this.#start = start;
    this.#idle = idle;
  }

  /** { samples, rate, words }, or null when it was hushed before it was ready. */
  say({ text, language } = {}) {
    if (typeof text !== 'string' || !text || text.length > MOST || !LANGUAGE.test(language)) return Promise.reject(new Error('That can’t be said'));
    clearTimeout(this.#timer);
    const child = this.#process();
    return new Promise((resolve, reject) => {
      const id = ++this.#count;
      this.#waiting.set(id, { resolve, reject });
      child.postMessage({ id, text: { text, language } });
    });
  }

  /** What isn't ready yet, isn't needed any more. */
  hush() {
    this.#child?.postMessage({ hush: true, id: this.#count });
  }

  #process() {
    if (this.#child) return this.#child;
    const child = this.#start();
    this.#child = child;
    child.on('message', ({ id, sound, error }) => {
      const one = this.#waiting.get(id);
      this.#waiting.delete(id);
      if (error) one?.reject(new Error(error));
      else one?.resolve(sound);
      if (!this.#waiting.size && this.#child === child) {
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => this.end(), this.#idle);
      }
    });
    child.on('exit', () => {
      if (this.#child !== child) return;
      this.#child = null;
      for (const { reject } of this.#waiting.values()) reject(new Error('The voices stopped'));
      this.#waiting.clear();
    });
    return child;
  }

  /** Resolves when it has let go of its files. */
  async end() {
    clearTimeout(this.#timer);
    const child = this.#child;
    if (!child) return;
    this.#child = null;
    for (const { resolve } of this.#waiting.values()) resolve(null);
    this.#waiting.clear();
    const gone = new Promise((resolve) => {
      child.once('exit', resolve);
      setTimeout(resolve, 3000);
    });
    child.kill();
    await gone;
  }
}

module.exports = { Speaker };
