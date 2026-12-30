import assert from 'node:assert/strict';
import test from 'node:test';
import module from '../src/main/timer.js';

const { FocusTimer, timerNews, timerOptions } = module;
const MINUTE = 60_000;

/** A timer on a clock that only moves when the test says so. */
function setUp(t, options) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const rang = [];
  const timer = new FocusTimer(options, (state, ended) => ended && rang.push([ended, state.phase]), Date.now);
  const pass = (minutes) => t.mock.timers.tick(minutes * MINUTE);
  const left = () => timer.state.left / MINUTE;
  return { timer, rang, pass, left };
}

test('four rounds with breaks, and then a long break', (t) => {
  const { timer, rang, pass, left } = setUp(t);
  assert.equal(left(), 25);
  for (let round = 1; round <= 4; round++) {
    timer.start();
    pass(25);
    assert.equal(timer.state.done, round);
    assert.equal(timer.state.waiting, true, 'the break waits for the user');
    assert.equal(left(), round === 4 ? 15 : 5);
    timer.start();
    pass(round === 4 ? 15 : 5);
  }
  assert.deepEqual(rang.map(([ended]) => ended), ['focus', 'short', 'focus', 'short', 'focus', 'short', 'focus', 'long']);
  assert.equal(timer.state.done, 0, 'a new set');
  assert.equal(timer.state.phase, 'focus');
});

test('by itself it stops after the long break', (t) => {
  const { timer, rang, pass } = setUp(t, { auto: true, rounds: 2 });
  timer.start();
  for (let i = 0; i < 40; i++) pass(5);
  assert.deepEqual(rang.map(([ended]) => ended), ['focus', 'short', 'focus', 'long']);
  assert.equal(timer.state.running, false);
  assert.equal(timer.state.waiting, true);
});

test('pausing keeps the time, reset gives it back', (t) => {
  const { timer, rang, pass, left } = setUp(t);
  timer.start();
  pass(10);
  timer.pause();
  pass(60);
  assert.equal(left(), 15);
  assert.equal(timer.state.used, true);
  timer.start();
  pass(5);
  assert.equal(left(), 10);
  timer.start();
  assert.equal(left(), 10, 'starting twice changes nothing');
  timer.reset();
  pass(60);
  assert.equal(left(), 25);
  assert.equal(timer.state.used, false);
  assert.deepEqual(rang, []);
});

test('another phase starts at once when the timer was running', (t) => {
  const { timer, rang, pass, left } = setUp(t);
  timer.choose('long');
  assert.equal(timer.state.running, false);
  assert.equal(left(), 15);
  timer.choose('focus');
  timer.start();
  pass(20);
  timer.choose('short');
  assert.equal(timer.state.running, true);
  assert.equal(left(), 5);
  assert.equal(timer.state.done, 0, 'a round that was cut short does not count');
  pass(5);
  assert.deepEqual(rang, [['short', 'focus']]);
  for (const odd of ['rounds', 'toString', undefined, null]) timer.choose(odd);
  assert.equal(timer.state.phase, 'focus');
});

test('after sleep it rings late, once, and the next phase is complete', (t) => {
  const { timer, rang, left } = setUp(t, { auto: true });
  timer.start();
  t.mock.timers.setTime(1_000_000 + 300 * MINUTE); // The clock moves on, the alarm does not.
  if (!rang.length) timer.check();
  timer.check();
  assert.deepEqual(rang, [['focus', 'short']]);
  assert.equal(left(), 5);
});

test('checking early changes nothing', (t) => {
  const { timer, rang, pass, left } = setUp(t);
  timer.check();
  timer.start();
  pass(24);
  timer.check();
  assert.equal(left(), 1);
  assert.deepEqual(rang, []);
  pass(1);
  assert.equal(rang.length, 1);
});

test('a new length counts at once, with the time that has passed', (t) => {
  const { timer, rang, pass, left } = setUp(t);
  timer.set({ focus: 50 });
  assert.equal(left(), 50);
  timer.start();
  pass(20);
  timer.set({ focus: 30 });
  assert.equal(left(), 10);
  timer.set({ focus: 15 });
  assert.equal(left(), 10, 'already past that: this round runs on');
  timer.set({ short: 7, sound: false });
  assert.equal(left(), 10);
  pass(10);
  assert.deepEqual(rang, [['focus', 'short']]);
  assert.equal(left(), 7);
  timer.choose('focus');
  assert.equal(left(), 15);
  timer.start();
  pass(5);
  timer.pause();
  timer.set({ focus: 20 });
  assert.equal(left(), 15);
});

test('fewer rounds than are done', (t) => {
  const { timer, pass } = setUp(t);
  for (let round = 0; round < 3; round++) {
    timer.choose('focus');
    timer.start();
    pass(25);
  }
  assert.equal(timer.state.done, 3);
  timer.set({ rounds: 2 });
  assert.equal(timer.state.done, 2);
  timer.choose('focus');
  assert.equal(timer.state.done, 0);
  timer.clearRounds();
  assert.equal(timer.state.done, 0);
});

test('setting the clock of the computer changes nothing', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000_000 });
  const timer = new FocusTimer({});
  timer.start();
  t.mock.timers.setTime(5_000_000_000);
  timer.check();
  assert.equal(timer.state.phase, 'focus');
  assert.ok(Math.abs(timer.state.left - 25 * MINUTE) < 1000);
  timer.pause();
});

test('odd options become usable ones', () => {
  const standard = { focus: 25, short: 5, long: 15, rounds: 4, auto: false, sound: true };
  for (const odd of [null, undefined, 'x', 5, [], {}, { focus: '30', short: NaN, auto: 1, other: true }]) assert.deepEqual(timerOptions(odd), standard);
  assert.deepEqual(timerOptions({ focus: 0, short: 1000, long: 7.6, rounds: Infinity, auto: true }), { ...standard, focus: 1, short: 60, long: 8, rounds: 8, auto: true });
});

test('the news says what comes next', (t) => {
  const { timer } = setUp(t, { long: 20 });
  const state = timer.state;
  const say = (ended, changes) => Object.values(timerNews(ended, { ...state, ...changes })).join('. ');
  assert.equal(say('focus', { phase: 'short', done: 1 }), 'Focus round done. Time for a 5-minute break.');
  assert.equal(say('focus', { phase: 'long', done: 4, running: true }), 'Focus round done. Your 20-minute break has started.');
  assert.equal(say('short', { done: 1 }), 'Break over. Ready for round 2?');
  assert.equal(say('short', { done: 1, running: true }), 'Break over. Round 2 has started.');
  assert.equal(say('long', {}), 'Long break over. Ready for a new set of rounds?');
});
