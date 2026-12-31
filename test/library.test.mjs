import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import library from '../src/main/library.js';

const { fileKey, sameFile, isPdfPath, cleanView, cleanSession, SessionStore, ClosedTabs, Pins, Habits, Thumbnails, statOf } = library;
const [A, B, C] = ['C:\\docs\\a.pdf', 'C:\\docs\\b.pdf', 'C:\\docs\\c.pdf'];
const temp = async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'blad-library-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
};
const tabs = (...paths) => ({ tabs: paths.map((file) => ({ path: file })) });
const paths = (list) => list.map((entry) => entry.path);
const read = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));
/** Forgetting the file is not waited for by the store, so the test waits. */
const gone = async (file) => {
  for (let i = 0; i < 200; i++) {
    if (!(await fs.stat(file).catch(() => null))) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
};

test('one file has one name, however it is written', () => {
  assert.equal(fileKey('C:\\Docs\\A.PDF'), 'c:\\docs\\a.pdf');
  assert.ok(sameFile(A, 'c:/DOCS/a.pdf'));
  assert.ok(sameFile(A, '\\\\?\\C:\\docs\\a.pdf'));
  assert.ok(sameFile(A, 'C:\\docs\\old\\..\\a.pdf'));
  assert.ok(sameFile('\\\\server\\share\\a.pdf', '\\\\?\\UNC\\server\\share\\a.pdf'));
  assert.ok(sameFile('\\\\server\\share\\a.pdf', '//SERVER/share/a.pdf'));
  assert.ok(!sameFile(A, B));
  assert.ok(!sameFile(A, 'D:\\docs\\a.pdf'));
});

test('only full paths of PDF files are PDF paths', () => {
  for (const file of [A, 'c:/docs/a.PDF', '\\\\server\\share\\a.pdf', '\\\\?\\C:\\a.pdf']) assert.ok(isPdfPath(file), file);
  for (const file of ['a.pdf', '.\\a.pdf', '..\\a.pdf', 'C:a.pdf', 'C:\\a.txt', 'C:\\a.pdf.exe', 'C:\\apdf', '', `C:\\${'a'.repeat(33_000)}.pdf`]) {
    assert.ok(!isPdfPath(file), file.slice(0, 40));
  }
  for (const file of [null, undefined, 1, {}, [A]]) assert.ok(!isPdfPath(file));
});

test('a good view is kept as it is', () => {
  const view = { page: 3, pages: 10, scale: 1.5, x: -0.5, y: 2, rotation: 270, spread: 2, scroll: 3, rail: { open: true, panel: 'outline' } };
  assert.deepEqual(cleanView(view), view);
  for (const scale of ['auto', 'page-width', 'page-fit', 'page-actual', 0.05, 50]) assert.deepEqual(cleanView({ scale }), { scale });
  for (const rotation of [0, 90, 180]) assert.deepEqual(cleanView({ rotation }), { rotation });
});

test('what is wrong in a view is left out', () => {
  const wrong = {
    page: [NaN, Infinity, '3', 0, 1.5, 1e7], pages: [NaN, Infinity, '3', 0], scale: [NaN, Infinity, '1', 'huge', 0, 1000],
    x: [NaN, Infinity, '0', 21], y: [NaN, -Infinity, '0', -21], rotation: [45, 360, '90', NaN], spread: [3, -1, '1'], scroll: [4, -1, '1'], rail: [null, 'open', []],
  };
  for (const [key, values] of Object.entries(wrong)) {
    for (const value of values) assert.deepEqual(cleanView({ [key]: value, ...(key === 'page' ? { pages: 2 } : { page: 2 }) }), key === 'page' ? { pages: 2 } : { page: 2 }, `${key} ${String(value)}`);
  }
  for (const panel of ['<b>', 'Outline', '', 'a'.repeat(21), 5]) assert.deepEqual(cleanView({ rail: { open: 0, panel } }), { rail: { open: false } });
});

test('a view with nothing right in it is null', () => {
  for (const view of [null, undefined, 'x', 3, [], {}, { page: 0, rotation: 45, other: 1 }]) assert.equal(cleanView(view), null);
});

test('a session drops doubles and bad tabs, and still points at the right ones', () => {
  const state = { tabs: [null, { path: 'x.pdf' }, { path: A }, { path: A.toUpperCase() }, { path: B, view: { page: 2 } }], active: 4, split: { left: 4, right: 2, last: 'left' }, savedAt: 7 };
  assert.deepEqual(cleanSession(state), { tabs: [{ path: A, view: null }, { path: B, view: { page: 2 } }], active: 1, split: { left: 1, right: 0, last: 'left' }, savedAt: 7 });
});

test('a split with a half missing is no split', () => {
  const state = tabs(A, 'bad', B);
  for (const split of [{ left: 0, right: 1 }, { left: 0 }, { left: 9, right: 0 }, { left: 0, right: 0 }, 'left']) {
    assert.equal(cleanSession({ ...state, split }).split, null);
  }
  assert.equal(cleanSession({ ...state, split: { left: 0, right: 2 } }).split.last, 'right');
  const loose = cleanSession({ ...state, active: 1, savedAt: -1 });
  assert.deepEqual([loose.active, loose.savedAt], [null, 0]);
});

test('a session without tabs is no session', () => {
  for (const state of [null, {}, { tabs: 'x' }, { tabs: [] }, tabs('a.pdf')]) assert.equal(cleanSession(state), null);
});

test('no more than 200 tabs are kept', () => {
  const many = cleanSession(tabs(...Array.from({ length: 205 }, (_, i) => `C:\\${i}.pdf`)));
  assert.equal(many.tabs.length, 200);
  assert.equal(many.tabs.at(-1).path, 'C:\\199.pdf');
});

test('what was open comes back the next time', async (t) => {
  const file = path.join(await temp(t), 'session.json');
  const first = await new SessionStore(file).load();
  assert.equal(first.previous, null);
  first.save({ ...tabs(A, B), active: 1 });
  await first.flush();
  const next = await new SessionStore(file).load();
  assert.deepEqual(paths(next.previous.tabs), [A, B]);
  assert.equal(next.previous.active, 1);
  assert.ok(next.previous.savedAt > 0);
  assert.equal(next.emptied, false);
});

test('closing everything keeps what was open before and remembers that it was on purpose', async (t) => {
  const file = path.join(await temp(t), 'session.json');
  const first = await new SessionStore(file).load();
  first.save(tabs(A));
  await first.flush();
  const second = await new SessionStore(file).load();
  second.save({ tabs: [] });
  assert.equal(second.emptied, true);
  await second.flush();
  const third = await new SessionStore(file).load();
  assert.equal(third.emptied, true);
  assert.deepEqual(paths(third.previous.tabs), [A]);
});

test('a damaged session falls back to the copy, and two damaged ones give nothing', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const dir = await temp(t);
  const file = path.join(dir, 'session.json');
  const copy = path.join(dir, 'session.previous.json');
  const first = await new SessionStore(file).load();
  first.save(tabs(A));
  await first.flush();
  await new SessionStore(file).load();
  await fs.writeFile(file, '{ broken');
  assert.deepEqual(paths((await new SessionStore(file).load()).previous.tabs), [A]);
  await fs.writeFile(file, '{ broken');
  await fs.writeFile(copy, '{ broken too');
  assert.equal((await new SessionStore(file).load()).previous, null);
});

test('a session of a newer Blad is left alone', async (t) => {
  const file = path.join(await temp(t), 'session.json');
  const newer = `{"version":999,  "current":${JSON.stringify(tabs(A))}, "new": true}\n`;
  await fs.writeFile(file, newer);
  const store = await new SessionStore(file).load();
  assert.equal(store.previous, null);
  store.save(tabs(B));
  await store.begin();
  await store.flush();
  assert.equal(await fs.readFile(file, 'utf8'), newer);
});

test('a session that never gets through opening is asked about', async (t) => {
  const file = path.join(await temp(t), 'session.json');
  const start = async () => (await new SessionStore(file).load()).begin();
  assert.equal(await start(), true);
  assert.equal(await start(), true);
  assert.equal(await start(), false);
  const store = await new SessionStore(file).load();
  assert.equal(await store.begin(), true);
  assert.equal(await store.begin(), true);
  store.settled();
  assert.equal(await store.begin(), true);
  await store.flush();
});

test('a session is turned, relinked and cleared', async (t) => {
  const dir = await temp(t);
  const file = path.join(dir, 'session.json');
  const store = await new SessionStore(file).load();
  store.save(tabs(A));
  assert.equal(store.previous, null);
  store.turn();
  assert.deepEqual(paths(store.previous.tabs), [A]);
  store.save(tabs(A));
  store.relink(A.toUpperCase(), B);
  assert.deepEqual(paths(store.previous.tabs), [B]);
  store.turn();
  assert.deepEqual(paths(store.previous.tabs), [B]);
  await store.flush();
  await new SessionStore(file).load();
  const again = await new SessionStore(file).load();
  await again.clear();
  assert.equal(again.previous, null);
  assert.deepEqual(await fs.readdir(dir), ['session.json']);
  assert.equal((await read(file)).previous, null);
});

test('closed tabs are listed newest first, once each, up to the limit', async (t) => {
  const file = path.join(await temp(t), 'closed.json');
  const closed = await new ClosedTabs(file).load({ remember: true, limit: 2 });
  closed.add({ path: A });
  closed.add({ path: B });
  closed.add({ path: A.toUpperCase(), side: 'left', beside: B, at: 1 });
  closed.add({ path: 'no.pdf' });
  assert.deepEqual(paths(closed.files), [A.toUpperCase(), B]);
  assert.deepEqual([closed.files[0].side, closed.files[0].beside, closed.files[0].at], ['left', B, 1]);
  closed.add({ path: C });
  assert.deepEqual(paths(closed.files), [C, A.toUpperCase()]);
  closed.remove(closed.files[0].id);
  assert.deepEqual(paths(closed.files), [A.toUpperCase()]);
  closed.relink(A, B);
  assert.deepEqual(paths(closed.files), [B]);
  await closed.flush();
  const again = await new ClosedTabs(file).load({ remember: true, limit: 2 });
  assert.deepEqual(paths(again.files), [B]);
  await again.flush();
  await closed.clear();
  assert.deepEqual(closed.files, []);
  assert.deepEqual((await read(file)).files, []);
});

test('closed tabs that are not to be remembered last only while Blad runs', async (t) => {
  const file = path.join(await temp(t), 'closed.json');
  const closed = await new ClosedTabs(file).load({ remember: true, limit: 5 });
  closed.add({ path: A });
  await closed.flush();
  closed.set({ remember: false, limit: 5 });
  assert.ok(await gone(file));
  closed.add({ path: B });
  await closed.flush();
  assert.deepEqual(paths(closed.files), [B, A]);
  assert.ok(await gone(file));
  await closed.clear();
  assert.deepEqual(closed.files, []);
  assert.ok(await gone(file));
});

test('pins are not doubled and keep their order', async (t) => {
  const file = path.join(await temp(t), 'pins.json');
  const pins = await new Pins(file).load();
  assert.equal(await pins.add(A, { view: { page: 4 }, opened: 9 }), true);
  assert.equal(await pins.add(A.toUpperCase()), false);
  assert.equal(await pins.add('a.pdf'), false);
  await pins.add(B);
  await pins.add(C);
  pins.order([C, 'C:\\unknown.pdf', 5, A.toUpperCase()]);
  assert.deepEqual(paths(pins.files), [C, A, B]);
  pins.order('nonsense');
  await pins.flush();
  const again = await new Pins(file).load();
  assert.deepEqual(paths(again.files), [C, A, B]);
  assert.deepEqual([again.find(A).view, again.find(A).opened], [{ page: 4 }, 9]);
  again.remove(A.toUpperCase());
  again.remove('C:\\unknown.pdf');
  assert.deepEqual(paths(again.files), [C, B]);
  await again.flush();
});

test('a pin is renamed, noted and forgotten', async (t) => {
  const file = path.join(await temp(t), 'pins.json');
  const pins = await new Pins(file).load();
  await pins.add(A);
  pins.rename(A, '  Taxes  ');
  assert.equal(pins.find(A).label, 'Taxes');
  pins.rename(A, '   ');
  assert.equal(pins.find(A).label, null);
  pins.note(B, { view: { page: 2 }, opened: 5 });
  assert.equal(pins.files.length, 1);
  pins.note(A, { view: { page: 2, pages: 8 }, opened: 5 });
  pins.note(A, { view: { page: 0 } });
  assert.deepEqual([pins.find(A).view, pins.find(A).opened], [{ page: 2, pages: 8 }, 5]);
  await pins.forgetPlaces();
  assert.deepEqual((await read(file)).files[0].view, { pages: 8 });
});

test('a pin that moves to a pinned file disappears', async (t) => {
  const pins = await new Pins(path.join(await temp(t), 'pins.json')).load();
  await pins.add(A);
  await pins.add(B);
  await pins.relink(A, C);
  assert.deepEqual(paths(pins.files), [C, B]);
  await pins.relink(C, B.toUpperCase());
  assert.deepEqual(paths(pins.files), [B]);
  await pins.flush();
});

test('reading places and used commands are remembered', async (t) => {
  const file = path.join(await temp(t), 'habits.json');
  const habits = await new Habits(file).load();
  habits.speak(A, { page: 2, sentence: 0 });
  habits.speak(B, { page: 1, sentence: 3 });
  assert.deepEqual(habits.spokenIn(A.toUpperCase()), { page: 2, sentence: 0 });
  habits.speak(A, null);
  assert.equal(habits.spokenIn(A), null);
  for (const place of [{ page: 0, sentence: 0 }, { page: 1, sentence: -1 }, { page: '1', sentence: 0 }]) habits.speak(C, place);
  habits.speak('c.pdf', { page: 1, sentence: 0 });
  assert.equal(habits.spokenIn(C), null);
  habits.use('zoom.in');
  habits.use('zoom.in');
  for (const id of ['<b>', '', 'a'.repeat(61), 5]) habits.use(id);
  assert.deepEqual(Object.keys(habits.commands), ['zoom.in']);
  assert.equal(habits.commands['zoom.in'].count, 2);
  await habits.flush();
  const again = await new Habits(file).load();
  assert.deepEqual(again.spokenIn(B), { page: 1, sentence: 3 });
  await again.clear('spoken');
  assert.equal(again.spokenIn(B), null);
  assert.equal(again.commands['zoom.in'].count, 2);
  again.speak(B, { page: 1, sentence: 3 });
  await again.clear('commands');
  assert.deepEqual(again.commands, {});
  assert.deepEqual(again.spokenIn(B), { page: 1, sentence: 3 });
});

const webp = (size = 12) => {
  const data = Buffer.alloc(size);
  data.write('RIFF', 0);
  data.write('WEBP', 8);
  return data;
};

test('only small webp pictures are kept', async (t) => {
  const dir = path.join(await temp(t), 'thumbs');
  const thumbs = new Thumbnails(dir);
  for (const data of [Buffer.from('%PDF-1.7 and more'), Buffer.from('RIFF0000WAVE'), Buffer.from('JUNK0000WEBP'), Buffer.alloc(0), webp(400_001)]) await thumbs.set(A, 1000, data);
  assert.equal(await thumbs.get(A, 1000), null);
  await thumbs.set(A, 1_700_000_000_000, webp(400_000));
  assert.equal((await thumbs.get(A.toUpperCase(), 1_700_000_000_000)).length, 400_000);
  assert.equal(await thumbs.get(A, 1_700_000_010_000), null);
  await thumbs.remove(A);
  assert.equal(await thumbs.get(A, 1_700_000_000_000), null);
});

test('clearing the pictures leaves other files alone', async (t) => {
  const dir = await temp(t);
  const thumbs = new Thumbnails(dir);
  await thumbs.set(A, 1_700_000_000_000, webp());
  await fs.writeFile(path.join(dir, 'mine.webp'), 'x');
  await fs.writeFile(path.join(dir, 'notes.txt'), 'x');
  await thumbs.clear();
  assert.deepEqual((await fs.readdir(dir)).sort(), ['mine.webp', 'notes.txt']);
  await new Thumbnails(path.join(dir, 'missing')).clear();
});

test('only a file that answers in time is there', async (t) => {
  const dir = await temp(t);
  const file = path.join(dir, 'a.pdf');
  await fs.writeFile(file, '%PDF-');
  assert.equal((await statOf(file)).size, 5);
  assert.equal(await statOf(dir), null);
  assert.equal(await statOf(path.join(dir, 'missing.pdf')), null);
  t.mock.method(fs, 'stat', () => new Promise(() => {}));
  assert.equal(await statOf(file, 20), null);
});

test('a list from a newer Blad only goes when the user clears it', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'blad-library-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'closed.json');
  await fs.writeFile(file, '{"version":999,"files":[1]}');
  const closed = await new ClosedTabs(file).load({ remember: false, limit: 5 });
  await closed.flush();
  assert.equal(await fs.readFile(file, 'utf8'), '{"version":999,"files":[1]}');
  await closed.clear();
  await assert.rejects(fs.stat(file));
});

test('a path that is named twice doesn’t upset the order of the pins', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'blad-library-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const pins = await new Pins(path.join(dir, 'pinned.json')).load();
  for (const name of ['c', 'a', 'b']) await pins.add(`C:\\x\\${name}.pdf`);
  pins.order(['C:\\x\\a.pdf', 'C:\\x\\a.pdf', 'C:\\x\\b.pdf']);
  assert.deepEqual(pins.files.map((entry) => entry.path.at(5)), ['a', 'b', 'c']);
  await pins.flush();
});

test('a command can’t have a name that means something to JavaScript', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'blad-library-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const habits = await new Habits(path.join(dir, 'habits.json')).load();
  habits.use('__proto__');
  assert.equal(habits.commands.count, undefined);
  await habits.flush();
});
