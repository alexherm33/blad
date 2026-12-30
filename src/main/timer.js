'use strict';

const MINUTE = 60_000;
/** Lengths are in minutes. `rounds` is the number of focus rounds before the long break. */
const DEFAULTS = { focus: 25, short: 5, long: 15, rounds: 4, auto: false, sound: true };
const PHASES = ['focus', 'short', 'long'];
const LIMITS = { focus: [1, 180], short: [1, 60], long: [1, 120], rounds: [1, 8] };

/** The saved options, with `base` for whatever is missing or makes no sense. */
function timerOptions(saved, base = DEFAULTS) {
  const options = {};
  for (const key of Object.keys(DEFAULTS)) {
    const value = saved?.[key];
    const [least, most] = LIMITS[key] ?? [];
    if (typeof value !== typeof DEFAULTS[key] || Number.isNaN(value)) options[key] = base[key];
    else options[key] = LIMITS[key] ? Math.min(most, Math.max(least, Math.round(value))) : value;
  }
  return options;
}

/**
 * Focus rounds with breaks in between, after the Pomodoro technique. It lives in the main process,
 * because Windows slows down the clocks of a window that is minimised.
 * `changed(state, ended)` is called after every change; `ended` is the phase that just ran out, if one did.
 * `now` is a clock that runs on during sleep, but doesn't care when someone sets the time of the computer.
 */
class FocusTimer {
  #options;
  #changed;
  #now;
  #alarm = null;
  #phase = 'focus';
  #full;
  /** What is left while the timer stands still. While it runs, the end time counts. */
  #left;
  #endsAt = null;
  #done = 0;
  /** A phase ran out, and the next one waits for the user. */
  #waiting = false;

  constructor(saved, changed = () => {}, now = () => performance.now()) {
    this.#now = now;
    this.#options = timerOptions(saved);
    this.#changed = changed;
    this.#enter('focus');
  }

  get options() {
    return this.#options;
  }

  get state() {
    return {
      phase: this.#phase,
      running: this.#endsAt !== null,
      left: this.#remaining,
      used: this.#used,
      done: this.#done,
      waiting: this.#waiting,
      options: this.#options,
    };
  }

  get #remaining() {
    return this.#endsAt === null ? this.#left : this.#endsAt - this.#now();
  }

  get #used() {
    return this.#endsAt !== null || this.#left !== this.#full;
  }

  start() {
    if (this.#endsAt === null) this.#run();
    this.#tell();
  }

  pause() {
    if (this.#endsAt === null) return;
    const left = this.#remaining;
    if (left <= 0) return this.check();
    this.#stand(left);
    this.#tell();
  }

  /** This phase from the start again. The rounds that are done stay. */
  reset() {
    this.#enter(this.#phase);
    this.#tell();
  }

  /** Go to another phase now. A running timer keeps running. */
  choose(phase) {
    if (!PHASES.includes(phase) || phase === this.#phase) return;
    const running = this.#endsAt !== null;
    this.#enter(phase);
    if (running) this.#run();
    this.#tell();
  }

  clearRounds() {
    this.#done = 0;
    this.#tell();
  }

  set(changes) {
    this.#options = timerOptions({ ...this.#options, ...changes }, this.#options);
    const { rounds } = this.#options;
    this.#done = Math.min(this.#done, this.#phase === 'focus' ? rounds - 1 : rounds);
    // The time that has passed stays passed. A length that is over already only counts from the next time.
    const more = this.#options[this.#phase] * MINUTE - this.#full;
    const left = this.#remaining + more;
    if (more && left > 0) {
      this.#full += more;
      if (this.#endsAt === null) this.#left = left;
      else this.#run(left);
    }
    this.#tell();
  }

  /** Ring if it is time. Also needed after the computer slept, when clocks may be late. */
  check() {
    if (this.#endsAt === null) return;
    const left = this.#remaining;
    if (left > 0) return this.#run(left);
    const ended = this.#phase;
    if (ended === 'focus') this.#done++;
    if (ended === 'long') this.#done = 0;
    this.#enter(ended !== 'focus' ? 'focus' : this.#done >= this.#options.rounds ? 'long' : 'short');
    // Never on and on by itself: after the long break it waits, in case nobody is there any more.
    if (this.#options.auto && ended !== 'long') this.#run();
    else this.#waiting = true;
    this.#tell(ended);
  }

  #enter(phase) {
    if (phase === 'focus' && this.#done >= this.#options.rounds) this.#done = 0;
    this.#phase = phase;
    this.#full = this.#options[phase] * MINUTE;
    this.#stand(this.#full);
  }

  #stand(left) {
    clearTimeout(this.#alarm);
    this.#endsAt = null;
    this.#left = left;
    this.#waiting = false;
  }

  #run(left = this.#left) {
    clearTimeout(this.#alarm);
    this.#endsAt = this.#now() + left;
    this.#waiting = false;
    this.#alarm = setTimeout(() => this.check(), left);
  }

  #tell(ended = null) {
    this.#changed(this.state, ended);
  }
}

/** What to say when `ended` has run out and `state` is what comes next. */
function timerNews(ended, { phase, running, done, options }) {
  const minutes = options[phase];
  if (ended === 'focus') {
    const pause = `${minutes}-minute break`;
    return { title: 'Focus round done', body: running ? `Your ${pause} has started.` : `Time for a ${pause}.` };
  }
  if (ended === 'long') return { title: 'Long break over', body: 'Ready for a new set of rounds?' };
  return { title: 'Break over', body: running ? `Round ${done + 1} has started.` : `Ready for round ${done + 1}?` };
}

module.exports = { FocusTimer, timerOptions, timerNews };
