import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import syncing from '../src/main/sync.js';
import { perDocument } from '../src/renderer/study-time.mjs';

const { Sync, FOLDER, isInside, choose } = syncing;
const MINUTE = 60_000;
const box = (page, x = 0.1) => ({ page, x, y: 0.1, w: 0.2, h: 0.1 });

async function shared(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'blad-sync-'));
  const all = [];
  t.after(async () => {
    for (const pc of all) await pc.sync.leave();
    await fs.rm(dir, { recursive: true, force: true });
  });
  await fs.mkdir(path.join(dir, 'cloud', 'School'), { recursive: true });
  const clock = { time: new Date(2027, 0, 4, 12).getTime() };
  let count = 0;
  /** A computer with its own path to the same folder, and the simplest Blad there can be. */
  return {
    dir,
    clock,
    files: () => fs.readdir(path.join(dir, 'cloud', FOLDER)),
    async computer({ seed = {}, days = {}, ahead = 0 } = {}) {
      const name = `pc${++count}`;
      const folder = path.join(dir, name);
      await fs.symlink(path.join(dir, 'cloud'), folder, 'junction');
      const has = { places: {}, pins: {}, covers: {} };
      const pdf = (place) => path.join(folder, place);
      const short = (file) => path.relative(folder, file).replaceAll('\\', '/');
      const news = [];
      const pc = { name, folder, pdf, has, days, news, missing: new Set() };
      const local = {
        seed: () => Object.fromEntries(Object.entries({ places: [], pins: [], covers: [], ...seed }).map(([kind, list]) => [kind, list.map(([place, value, at]) => ((has[kind][place] = value), { file: pdf(place), value, at }))])),
        days: () => pc.days,
        forgetDays: (day) => (pc.days = Object.fromEntries(Object.entries(pc.days).filter(([one]) => one > day))),
        async apply(kind, file, value) {
          if (pc.missing.has(short(file))) return false;
          if (value) has[kind][short(file)] = value;
          else delete has[kind][short(file)];
          return true;
        },
      };
      pc.start = async () => (pc.sync = await new Sync(path.join(dir, `${name}.json`), local, { now: () => clock.time + ahead, changed: (what) => news.push(what) }).load());
      await pc.start();
      pc.note = (kind, place, value) => {
        if (value) has[kind][place] = value;
        else delete has[kind][place];
        pc.sync.note(kind, pdf(place), value);
      };
      all.push(pc);
      return pc;
    },
  };
}
const later = (s, minutes = 2) => (s.clock.time += minutes * MINUTE);
/** Both look a few times, as they do all day. */
async function settle(...pcs) {
  for (let i = 0; i < 2; i++) for (const pc of pcs) await pc.sync.look();
}

test('what one computer does comes to the other, whatever its path is', async (t) => {
  const s = await shared(t);
  const [a, b] = [await s.computer(), await s.computer()];
  await a.sync.join(a.folder);
  await b.sync.join(path.join(b.folder, FOLDER));
  a.note('places', 'School/Bio.pdf', { page: 40 });
  a.note('pins', 'School/Bio.pdf', { label: 'Biology' });
  a.note('covers', 'School/Bio.pdf', { pages: 50, boxes: [box(3)] });
  await settle(a, b);
  assert.deepEqual(b.has, a.has);
  assert.equal(b.sync.pageElsewhere(b.pdf('School/Bio.pdf')), 40);
  assert.equal(a.sync.pageElsewhere(a.pdf('School/Bio.pdf')), null, 'it was this one');
  later(s);
  b.note('places', 'School/Bio.pdf', { page: 44 });
  b.note('pins', 'School/Bio.pdf', null);
  b.note('covers', 'School/Bio.pdf', null);
  await settle(a, b);
  assert.deepEqual(a.has, { places: { 'School/Bio.pdf': { page: 44 } }, pins: {}, covers: {} });
  assert.equal(a.sync.pageElsewhere(a.pdf('School/Bio.pdf')), 44);
  assert.equal(b.sync.pageElsewhere(b.pdf('School/Bio.pdf')), null);
  assert.equal((await s.files()).length, 2, 'each has its own file, and nothing else is left behind');
  assert.equal(a.sync.state.others, 1);
});

test('the newest change wins, also when both were offline and a clock is wrong', async (t) => {
  const s = await shared(t);
  const [a, b] = [await s.computer(), await s.computer({ ahead: 3 * 3600_000 })];
  await a.sync.join(a.folder);
  await b.sync.join(b.folder);
  b.note('places', 'x.pdf', { page: 5 });
  await settle(b, a);
  assert.equal(a.has.places['x.pdf'].page, 5);
  a.note('places', 'x.pdf', { page: 9 });
  await settle(a, b);
  assert.equal(b.has.places['x.pdf'].page, 9, 'done after it was seen, so it is newer than a clock that runs ahead');
});

test('what both had before they met is put together, and no boxes are lost', async (t) => {
  const s = await shared(t);
  const day = new Date(2027, 0, 1).getTime();
  const a = await s.computer({ seed: { pins: [['a.pdf', { label: null }, day]], places: [['x.pdf', { page: 3 }, day]], covers: [['x.pdf', { pages: 9, boxes: [box(1), box(2)] }], ['y.pdf', { pages: 4, boxes: [box(0)] }]] } });
  const b = await s.computer({ seed: { pins: [['b.pdf', { label: 'B' }, day]], places: [['x.pdf', { page: 8 }, day + 5]], covers: [['x.pdf', { pages: 9, boxes: [box(2), box(7)] }], ['y.pdf', { pages: 5, boxes: [box(4)] }]] } });
  await a.sync.join(a.folder);
  await b.sync.join(b.folder);
  await settle(a, b);
  assert.deepEqual(a.has, b.has);
  assert.deepEqual(a.has.pins, { 'a.pdf': { label: null }, 'b.pdf': { label: 'B' } });
  assert.equal(a.has.places['x.pdf'].page, 8);
  assert.deepEqual(a.has.covers['x.pdf'].boxes.map(({ page }) => page), [1, 2, 7]);
  const before = await fs.readFile(path.join(s.dir, 'cloud', FOLDER, (await s.files())[0]), 'utf8');
  later(s, 10);
  await settle(a, b);
  assert.equal(await fs.readFile(path.join(s.dir, 'cloud', FOLDER, (await s.files())[0]), 'utf8'), before, 'they agree, so nothing is written over and over');
});

test('study time is added up, and the same document is one line', async (t) => {
  const s = await shared(t);
  const a = await s.computer();
  const b = await s.computer();
  a.days = { '2027-01-04': [{ path: a.pdf('School/Bio.pdf'), name: 'Bio.pdf', ms: 60 * MINUTE }, { path: 'C:\\elsewhere\\Notes.pdf', name: 'Notes.pdf', ms: 5 * MINUTE }] };
  b.days = { '2027-01-04': [{ path: b.pdf('School/Bio.pdf'), name: 'Bio.pdf', ms: 30 * MINUTE }, { path: null, name: null, ms: 25 * MINUTE }, { path: 'D:\\mine\\Notes.pdf', name: 'Notes.pdf', ms: MINUTE }], '2027-01-03': [{ path: null, name: null, ms: MINUTE }] };
  await a.sync.join(a.folder);
  await b.sync.join(b.folder);
  await settle(a, b);
  const all = a.sync.withOthers(a.days);
  assert.deepEqual(perDocument([all['2027-01-04']]).documents.map(({ name, ms }) => [name, ms / MINUTE]), [['Bio.pdf', 90], [null, 25], ['Notes.pdf', 6]]);
  assert.equal(all['2027-01-03'].length, 1);
  assert.equal(a.days['2027-01-04'].length, 2, 'only shown together, never mixed');
  const text = await Promise.all((await s.files()).map((name) => fs.readFile(path.join(s.dir, 'cloud', FOLDER, name), 'utf8')));
  assert.doesNotMatch(text.join(), /elsewhere|mine|pc1|pc2/, 'no folders of this computer are given away');
});

test('study time is written once a minute, and before closing', async (t) => {
  const s = await shared(t);
  const a = await s.computer();
  await a.sync.join(a.folder);
  const stored = async () => JSON.parse(await fs.readFile(path.join(s.dir, 'cloud', FOLDER, (await s.files())[0]), 'utf8')).days['2027-01-04']?.[0].ms;
  a.days = { '2027-01-04': [{ path: null, name: null, ms: 1000 }] };
  s.clock.time += 20_000;
  await a.sync.look();
  assert.equal(await stored(), undefined);
  s.clock.time += 45_000;
  await a.sync.look();
  assert.equal(await stored(), 1000);
  a.days['2027-01-04'][0].ms = 9000;
  await a.sync.flush();
  assert.equal(await stored(), 9000);
});

test('clearing study time and places goes for both, and what comes later counts', async (t) => {
  const s = await shared(t);
  const [a, b] = [await s.computer(), await s.computer()];
  const time = (ms) => [{ path: null, name: null, ms }];
  a.days = { '2027-01-03': time(1000) };
  b.days = { '2027-01-03': time(2000), '2027-01-04': time(3000) };
  await a.sync.join(a.folder);
  await b.sync.join(b.folder);
  a.note('places', 'x.pdf', { page: 4 });
  await settle(a, b);
  a.sync.forgetStudy();
  a.days = {};
  a.sync.forgetPlaces();
  assert.deepEqual(a.sync.withOthers(a.days), {}, 'at once, before the other knows');
  b.days['2027-01-05'] = time(7000);
  await settle(a, b);
  assert.deepEqual(b.days, { '2027-01-05': time(7000) });
  assert.deepEqual(b.has.places, {});
  assert.deepEqual(a.sync.withOthers(a.days), { '2027-01-05': time(7000) });
  const c = await s.computer({ days: { '2026-12-01': time(4000) } });
  await c.sync.join(c.folder);
  await settle(a, b, c);
  assert.deepEqual(Object.keys(c.days), ['2026-12-01'], 'who joins later keeps its own');
  assert.deepEqual(Object.keys(a.sync.withOthers(a.days)).sort(), ['2026-12-01', '2027-01-05']);
});

test('a pin waits for a document that has not arrived yet', async (t) => {
  const s = await shared(t);
  const [a, b] = [await s.computer(), await s.computer()];
  await a.sync.join(a.folder);
  await b.sync.join(b.folder);
  b.missing.add('new.pdf');
  a.note('pins', 'new.pdf', { label: null });
  await settle(a, b);
  assert.deepEqual(b.has.pins, {});
  b.missing.clear();
  await b.sync.look();
  assert.deepEqual(b.has.pins, { 'new.pdf': { label: null } });
});

test('leaving takes the own file away and keeps everything here', async (t) => {
  const s = await shared(t);
  const [a, b] = [await s.computer(), await s.computer()];
  b.days = { '2027-01-04': [{ path: null, name: null, ms: 5000 }] };
  await a.sync.join(a.folder);
  await b.sync.join(b.folder);
  a.note('pins', 'x.pdf', { label: null });
  await settle(a, b);
  await b.sync.leave();
  b.note('pins', 'x.pdf', null);
  await b.sync.look();
  await b.sync.flush();
  assert.equal((await s.files()).length, 1);
  await a.sync.look();
  assert.deepEqual(a.sync.withOthers({}), {});
  assert.deepEqual([a.sync.state.others, b.sync.state.folder], [0, null]);
  assert.deepEqual(a.has.pins, { 'x.pdf': { label: null } });
});

test('it goes on after a restart, with the same file', async (t) => {
  const s = await shared(t);
  const [a, b] = [await s.computer(), await s.computer()];
  await a.sync.join(a.folder);
  await b.sync.join(b.folder);
  b.note('places', 'x.pdf', { page: 7 });
  await settle(b, a);
  await a.sync.flush();
  later(s);
  await a.start();
  assert.equal(a.sync.state.others, 1);
  assert.equal(a.sync.pageElsewhere(a.pdf('x.pdf')), 7);
  assert.equal((await s.files()).length, 2);
});

test('a folder that is gone is never made again, and comes back by itself', async (t) => {
  const s = await shared(t);
  const a = await s.computer();
  await a.sync.join(a.folder);
  const cloud = path.join(s.dir, 'cloud');
  await fs.rename(cloud, `${cloud}-away`);
  a.note('places', 'x.pdf', { page: 2 });
  await a.sync.look();
  assert.equal(a.sync.state.problem, 'gone');
  assert.equal(await fs.stat(cloud).catch(() => null), null);
  await fs.rename(`${cloud}-away`, cloud);
  await a.sync.look();
  assert.equal(a.sync.state.problem, null);
  const [name] = await s.files();
  assert.equal(JSON.parse(await fs.readFile(path.join(cloud, FOLDER, name), 'utf8')).items.places['x.pdf'].value.page, 2);
});

test('a damaged, strange or hostile file changes nothing', async (t) => {
  const s = await shared(t);
  const a = await s.computer();
  await a.sync.join(a.folder);
  a.note('places', 'x.pdf', { page: 2 });
  await a.sync.look();
  const other = path.join(s.dir, 'cloud', FOLDER, '0123456789abcdef.json');
  const at = s.clock.time + MINUTE;
  const evil = (place, value = { page: 9 }) => ({ version: 1, savedAt: at, items: { places: { [place]: { path: place, at, value } } } });
  const wrong = ['', '{"version":1,', '[]', 'null', { version: 2, items: evil('x.pdf').items }, { version: 1, items: [], days: 7 }, evil('../../x.pdf'), evil('C:/x.pdf'), evil('/x.pdf'), evil('..\\x.pdf'), evil('a//x.pdf'), evil('x.exe'), evil('x.pdf', { page: -1 }), evil('x.pdf', 'page'), { ...evil('x.pdf'), items: { places: { x: { path: 'x.pdf', at: at + 9e9, value: { page: 9 } } } } }, { version: 1, days: { '2027-01-04': [{ ms: '5' }, { ms: -1 }, null], '__proto__': [] } }];
  for (const [index, content] of wrong.entries()) {
    await fs.writeFile(other, typeof content === 'string' ? content : JSON.stringify(content));
    await fs.utimes(other, index + 1, index + 1);
    await a.sync.look();
    assert.deepEqual(a.has.places, { 'x.pdf': { page: 2 } }, JSON.stringify(content));
    assert.equal(Object.values(a.sync.withOthers({})).flat().length, 0);
  }
  await fs.writeFile(other, JSON.stringify(evil('x.pdf')));
  await a.sync.look();
  assert.deepEqual(a.has.places, { 'x.pdf': { page: 9 } }, 'and a good one still does');
  await fs.writeFile(other, '{"version":1,"sav');
  await a.sync.look();
  assert.equal(a.sync.state.others, 1, 'half a file counts as it was before');
  await fs.writeFile(path.join(s.dir, 'cloud', FOLDER, '0123456789abcdef-LAPTOP.json'), JSON.stringify(evil('copy.pdf')));
  await a.sync.look();
  assert.equal(a.has.places['copy.pdf'], undefined, 'a conflict copy is not a computer');
});

test('only documents in the folder go along', async (t) => {
  const s = await shared(t);
  const a = await s.computer();
  await a.sync.join(a.folder);
  a.sync.note('places', path.join(s.dir, 'private.pdf'), { page: 3 });
  a.sync.note('places', 'D:\\private.pdf', { page: 3 });
  a.sync.note('places', null, { page: 3 });
  a.sync.note('places', a.pdf('A Ü.PDF'), { page: 3 });
  await a.sync.look();
  const data = JSON.parse(await fs.readFile(path.join(s.dir, 'cloud', FOLDER, (await s.files())[0]), 'utf8'));
  assert.deepEqual(Object.keys(data.items.places), ['a ü.pdf']);
  assert.equal(data.items.places['a ü.pdf'].path, 'A Ü.PDF');
});

test('three computers that do things in any order end up the same', async (t) => {
  const s = await shared(t);
  const pcs = [await s.computer(), await s.computer({ ahead: 50_000 }), await s.computer({ ahead: -50_000 })];
  for (const pc of pcs) await pc.sync.join(pc.folder);
  let seed = 11;
  const random = (n) => Math.floor(((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * n);
  for (let i = 0; i < 300; i++) {
    const pc = pcs[random(3)];
    const file = `f${random(4)}.pdf`;
    s.clock.time += random(5) * 1000;
    if (random(3) === 0) await pc.sync.look();
    else if (random(4) === 0) pc.note(['pins', 'covers'][random(2)], file, null);
    else {
      const kind = ['places', 'pins', 'covers'][random(3)];
      pc.note(kind, file, { places: { page: 1 + random(9) }, pins: { label: `L${random(5)}` }, covers: { pages: 9, boxes: [box(random(9))] } }[kind]);
    }
  }
  await settle(...pcs, ...pcs);
  assert.deepEqual(pcs[1].has, pcs[0].has);
  assert.deepEqual(pcs[2].has, pcs[0].has);
  for (const kind of ['places', 'pins', 'covers']) assert.ok(Object.keys(pcs[0].has[kind]).length, kind);
});

test('which path is inside, and a draw is decided the same way on both sides', () => {
  assert.equal(isInside('a/b.pdf'), true);
  for (const wrong of ['', 'a', '../b.pdf', 'a/../b.pdf', './b.pdf', '/b.pdf', 'C:b.pdf', 'a\\b.pdf', 'a\u0000.pdf', null, 5]) assert.equal(isInside(wrong), false, String(wrong));
  const [x, y] = [{ at: 1, value: { page: 2 } }, { at: 1, value: { page: 3 } }];
  assert.equal([choose('places', x, y), choose('places', y, x)].filter(Boolean).length, 1);
});
