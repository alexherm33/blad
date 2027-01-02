import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import studyTime from '../src/main/study-time.js';
import { duration, perDocument, totalOf, weekOf, weeksBack } from '../src/renderer/study-time.mjs';

const { StudyTime, dayOf } = studyTime;
const MINUTE = 60_000;
const A = { path: 'C:\\docs\\a.pdf', name: 'a.pdf' };
const B = { path: 'C:\\docs\\b.pdf', name: 'b.pdf' };
const DAY = '2027-01-04';

/** A study clock with a time of its own. `pass` goes on in small steps, as the real one does. */
async function start(t, { saved, on } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'blad-study-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'study.json');
  if (saved !== undefined) await fs.writeFile(file, typeof saved === 'string' ? saved : JSON.stringify(saved));
  let time = 1000;
  let date = new Date(2027, 0, 4, 12, 0, 0).getTime();
  const study = await new StudyTime(file, { now: () => time, date: () => new Date(date) }).load({ on });
  const jump = (ms) => ((time += ms), (date += ms));
  return {
    study,
    file,
    jump,
    setDate: (...parts) => (date = new Date(...parts).getTime()),
    pass(minutes) {
      for (let left = minutes * MINUTE; left > 0; left -= 10_000) {
        jump(Math.min(left, 10_000));
        study.tick();
      }
    },
    /** Minutes per document on a day. */
    on: (day = DAY) => Object.fromEntries((study.state.days[day] ?? []).map(({ name, ms }) => [name, ms / MINUTE])),
  };
}

test('a document in front counts until five minutes after it was used', async (t) => {
  const s = await start(t);
  s.study.look(true);
  s.study.at({ shown: A, used: true });
  s.pass(3);
  s.study.at({ shown: A, used: true });
  s.pass(60);
  assert.deepEqual(s.on(), { 'a.pdf': 8 });
  s.study.at({ shown: A, used: true });
  s.pass(1);
  assert.deepEqual(s.on(), { 'a.pdf': 9 }, 'what passed in between stays out');
});

test('another program in front, or the home screen, does not count', async (t) => {
  const s = await start(t);
  s.study.at({ shown: A, used: true });
  s.pass(2);
  assert.deepEqual(s.on(), {});
  s.study.look(true);
  s.pass(1);
  s.study.look(false);
  s.pass(2);
  s.study.look(true);
  s.study.at({ shown: null, used: true });
  s.pass(2);
  assert.deepEqual(s.on(), { 'a.pdf': 1 });
});

test('every document gets its own time, whatever capitals its path has', async (t) => {
  const s = await start(t);
  s.study.look(true);
  s.study.at({ shown: A, used: true });
  s.pass(2);
  s.study.at({ shown: B, used: true });
  s.pass(3);
  s.study.at({ shown: { ...A, path: A.path.toUpperCase() }, used: true });
  s.pass(1);
  s.study.at({ shown: { path: null, name: 'New.pdf' }, used: true });
  s.pass(1);
  assert.deepEqual(s.on(), { 'a.pdf': 3, 'b.pdf': 3, 'New.pdf': 1 });
});

test('listening counts for the document that is read, also in the background', async (t) => {
  const s = await start(t);
  s.study.at({ shown: A, voice: B, used: true });
  s.pass(20);
  s.study.at({ shown: A, voice: null });
  s.pass(20);
  assert.deepEqual(s.on(), { 'b.pdf': 20 });
});

test('a focus round counts without a document, and nothing counts twice', async (t) => {
  const s = await start(t);
  s.study.timer({ phase: 'focus', running: true });
  s.pass(10);
  s.study.look(true);
  s.study.at({ shown: A, voice: A, used: true });
  s.pass(15);
  assert.deepEqual(s.on(), { null: 10, 'a.pdf': 15 });
  s.study.at({ shown: A, voice: null });
  s.study.timer({ phase: 'focus', running: false });
  s.pass(10);
  assert.equal(totalOf(s.study.state.days[DAY]), 25 * MINUTE, 'the last use is longer ago than five minutes');
});

test('a break never counts', async (t) => {
  const s = await start(t);
  s.study.look(true);
  s.study.at({ shown: A, voice: A, used: true });
  s.study.timer({ phase: 'short', running: true });
  s.pass(5);
  assert.deepEqual(s.on(), {});
  s.study.timer({ phase: 'focus', running: false });
  s.pass(1);
  assert.deepEqual(s.on(), { 'a.pdf': 1 });
});

test('sleep does not count, not even in a focus round', async (t) => {
  const s = await start(t);
  s.study.timer({ phase: 'focus', running: true });
  s.pass(2);
  s.jump(8 * 60 * MINUTE);
  s.study.tick();
  s.pass(1);
  assert.deepEqual(s.on(), { null: 3 });
});

test('after midnight it is another day', async (t) => {
  const s = await start(t);
  s.setDate(2027, 0, 4, 23, 58);
  s.study.timer({ phase: 'focus', running: true });
  s.pass(5);
  const { days } = s.study.state;
  assert.deepEqual(Object.keys(days), ['2027-01-04', '2027-01-05']);
  assert.equal(totalOf([...days['2027-01-04'], ...days['2027-01-05']]), 5 * MINUTE);
});

test('it can be turned off, cleared and read back', async (t) => {
  const s = await start(t);
  s.study.timer({ phase: 'focus', running: true });
  s.pass(2);
  s.study.set(false);
  s.pass(5);
  assert.deepEqual(s.on(), { null: 2 }, 'what was there stays');
  assert.equal(s.study.state.on, false);
  await s.study.flush();
  const again = await new StudyTime(s.file).load({ on: false });
  assert.deepEqual(again.state.days, { [DAY]: [{ path: null, name: null, ms: 2 * MINUTE }] });
  await s.study.clear();
  assert.deepEqual(s.on(), {});
  assert.deepEqual(JSON.parse(await fs.readFile(s.file, 'utf8')).days, {});
  s.study.set(true);
  s.pass(1);
  assert.deepEqual(s.on(), { null: 1 }, 'and it goes on from nothing');
  s.study.leave();
  s.study.timer({ phase: 'focus', running: false });
});

test('after a crash of the window it goes on with the next document', async (t) => {
  const s = await start(t);
  s.study.look(true);
  s.study.at({ shown: A, voice: A, used: true });
  s.pass(1);
  s.study.leave();
  s.pass(3);
  s.study.at({ shown: B, used: true });
  s.pass(1);
  assert.deepEqual(s.on(), { 'a.pdf': 1, 'b.pdf': 1 });
});

test('a damaged or strange file does no harm', async (t) => {
  for (const saved of ['{"days":', [], { days: [] }, { days: { yesterday: [{ ms: 5 }], [DAY]: 'x' } }, { days: { [DAY]: [null, { ms: -4 }, { ms: '9' }, { ms: 1e12 }, { name: 'a.pdf', path: 'no path', ms: 60_000.4 }] } }]) {
    const s = await start(t, { saved });
    s.study.timer({ phase: 'focus', running: true });
    s.pass(1);
    assert.equal(s.on().null, 1);
    assert.deepEqual(Object.keys(s.study.state.days), [DAY]);
  }
  const s = await start(t, { saved: { version: 1, days: { [DAY]: [{ name: 'a.pdf', path: 'no path', ms: 60_000 }] } } });
  assert.deepEqual(s.study.state.days[DAY], [{ path: null, name: 'a.pdf', ms: 60_000 }]);
  for (const wrong of [undefined, { shown: 5, voice: [] }, { shown: { name: '' } }, { shown: { path: 7, name: {} }, used: 'yes' }]) s.study.at(wrong);
  s.study.look(true);
  s.pass(1);
  assert.deepEqual(s.on(), { 'a.pdf': 1 });
});

test('the oldest days make room, also when the clock of the computer is wrong', async (t) => {
  const days = Object.fromEntries(Array.from({ length: 450 }, (_, i) => [dayOf(new Date(2028, 0, 1 + i)), [{ path: null, name: null, ms: MINUTE }]]));
  const s = await start(t, { saved: { version: 1, days } });
  s.study.timer({ phase: 'focus', running: true });
  s.pass(1);
  const kept = Object.keys(s.study.state.days).sort();
  assert.equal(kept.length, 400);
  assert.equal(kept[0], DAY);
  assert.equal(s.on().null, 1);
});

test('times are said in whole minutes', () => {
  const said = [0, 1, 59_999, MINUTE, 59.9 * MINUTE, 60 * MINUTE, 72 * MINUTE, 600 * MINUTE].map(duration);
  assert.deepEqual(said, ['0 min', 'under a minute', 'under a minute', '1 min', '59 min', '1 h', '1 h 12 min', '10 h']);
});

test('a week goes from Monday to Sunday, also over the new year', () => {
  assert.deepEqual([weekOf('2027-01-02')[0], weekOf('2027-01-02')[6]], ['2026-12-28', '2027-01-03']);
  assert.deepEqual([weekOf('2027-01-04')[0], weekOf('2027-01-03')[0]], ['2027-01-04', '2026-12-28']);
  assert.equal(weekOf('2027-03-31', 1)[6], '2027-03-28', 'the day on which summer time starts');
  assert.equal(weeksBack({}, '2027-01-04'), 0);
  assert.equal(weeksBack({ '2027-01-03': [], '2027-01-04': [] }, '2027-01-04'), 1);
  assert.equal(weeksBack({ '2028-01-03': [] }, '2027-01-04'), 0);
});

test('documents are added up over the days, the most first', () => {
  const entry = (from, minutes) => ({ ...from, ms: minutes * MINUTE });
  const { documents, short } = perDocument([[entry(A, 5), entry(B, 20)], [entry({ ...A, path: A.path.toUpperCase() }, 30), entry({ path: null, name: null }, 10), entry({ path: null, name: 'x.pdf' }, 0.5), entry({ path: null, name: 'passed.pdf' }, 0.05)], []]);
  assert.deepEqual(documents.map(({ name, ms }) => [name, ms / MINUTE]), [['a.pdf', 35], ['b.pdf', 20], [null, 10]]);
  assert.equal(short, 1);
});
