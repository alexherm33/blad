import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import folder from '../src/main/folder.js';
import { findOnPage, fold, foldMapped, longEnough, pageText, snippet } from '../src/renderer/matching.mjs';

const { listFolder, readInFolder, isInside, onlineOnly } = folder;
const temp = () => fs.mkdtemp(path.join(os.tmpdir(), 'blad-folder-'));
const put = async (root, name, text = '%PDF-1.7\n') => {
  await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
  await fs.writeFile(path.join(root, name), text);
};
const names = (found) => found.files.map((file) => path.join(file.folder, file.name));

test('the PDFs of a folder are listed in natural order, hidden places are not', async (t) => {
  const root = await temp();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const name of ['b.pdf', 'a10.pdf', 'a2.PDF', 'notes.txt', '.hidden.pdf', '$x.pdf', 'Week 10/c.pdf', 'Week 2/c.pdf', 'node_modules/n.pdf', '.git/g.pdf', '$RECYCLE.BIN/r.pdf']) await put(root, name);
  const found = await listFolder(root);
  assert.deepEqual(names(found), ['a2.PDF', 'a10.pdf', 'b.pdf', path.join('Week 2', 'c.pdf'), path.join('Week 10', 'c.pdf')]);
  assert.equal(found.name, path.basename(root));
  assert.ok(found.files[0].size > 0 && found.files[0].mtimeMs > 0);
  assert.deepEqual([found.unreadable, found.online, found.capped], [[], [], false]);
});

test('there is a limit on files and depth, and a folder that can’t be read is counted', async (t) => {
  const root = await temp();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const name of ['1.pdf', '2.pdf', 'a/3.pdf', 'a/b/4.pdf', 'a/b/c/5.pdf', 'shut/6.pdf']) await put(root, name);
  const few = await listFolder(root, { maxFiles: 2 });
  assert.equal(few.files.length, 2);
  assert.ok(few.capped);
  assert.ok(!(await listFolder(root, { maxFiles: 6 })).capped);
  assert.deepEqual(names(await listFolder(root, { maxDepth: 1 })), ['1.pdf', '2.pdf', path.join('a', '3.pdf'), path.join('shut', '6.pdf')]);
  const readdir = (dir, options) => (path.basename(dir) === 'shut' ? Promise.reject(Object.assign(new Error('no'), { code: 'EPERM' })) : fs.readdir(dir, options));
  const found = await listFolder(root, { readdir });
  assert.deepEqual(found.unreadable, ['shut']);
  assert.equal(found.files.length, 5);
  assert.ok((await listFolder(path.join(root, 'gone'))).missing);
});

test('a file that is only online is seen by the room it takes, not read in passing', () => {
  assert.ok(onlineOnly({ size: 100_000, blocks: 0 }));
  assert.ok(!onlineOnly({ size: 100_000, blocks: 200 }));
  assert.ok(!onlineOnly({ size: 500, blocks: 0 })); // Windows keeps small files in its index.
});

test('only a PDF really inside the folder is read', async (t) => {
  const base = await temp();
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'a');
  await put(root, 'in.pdf', '%PDF-1.7 inside');
  await put(root, 'sub/deep.pdf', '%PDF-1.7 deep');
  await put(root, 'fake.pdf', 'hello');
  await put(root, 'text.txt', '%PDF-1.7');
  await put(base, 'out.pdf', '%PDF-1.7 outside');
  await put(path.join(base, 'ab'), 'near.pdf', '%PDF-1.7 near');
  const read = (file) => readInFolder(root, file);
  assert.equal((await read(path.join(root, 'in.pdf'))).data.toString(), '%PDF-1.7 inside');
  assert.ok((await read(path.join(root, 'sub', 'deep.pdf'))).ok);
  assert.ok((await read(path.join(root.toUpperCase(), 'IN.pdf'))).ok || process.platform !== 'win32');
  for (const file of [path.join(base, 'out.pdf'), `${root}${path.sep}..${path.sep}out.pdf`, path.join(base, 'ab', 'near.pdf'), path.join(root, 'text.txt'), 7, undefined]) {
    assert.deepEqual(await read(file), { ok: false, reason: 'refused' }, String(file));
  }
  assert.deepEqual(await readInFolder(null, path.join(root, 'in.pdf')), { ok: false, reason: 'refused' });
  assert.equal((await read(path.join(root, 'fake.pdf'))).reason, 'damaged');
  assert.equal((await read(path.join(root, 'none.pdf'))).reason, 'gone');
  assert.ok(!isInside(path.resolve('/a'), path.resolve('/ab/x.pdf')));
  assert.ok(isInside(path.parse(root).root, root));
});

test('a junction that leads out of the folder is neither listed nor followed', async (t) => {
  const base = await temp();
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'course');
  await put(root, 'in.pdf');
  await put(path.join(base, 'secret'), 'out.pdf');
  // A junction needs no special rights on Windows.
  await fs.symlink(path.join(base, 'secret'), path.join(root, 'link'), 'junction');
  assert.deepEqual(names(await listFolder(root)), ['in.pdf']);
  assert.equal((await readInFolder(root, path.join(root, 'link', 'out.pdf'))).reason, 'refused');
});

const lines = (...all) => all.map((str) => ({ str, hasEOL: true }));

test('the text of a page is one line, with split words whole again', () => {
  assert.equal(pageText(lines('The exam-', 'ple of a Sint-', 'Niklaas and 10-', '12 days,', '  twice  ')), 'The example of a Sint-Niklaas and 10-12 days, twice');
  assert.equal(pageText(lines('東京', '大学')), '東京大学');
  assert.equal(pageText([{ str: 'cafe\u0301' }, { type: 'marked' }]), 'café');
  assert.equal(pageText(lines('os\u00ad', 'mosis')), 'osmosis');
});

const found = (text, words, options) => findOnPage(text, words, options)?.match;

test('case, accents, ligatures, quotes and soft hyphens don’t count', () => {
  assert.equal(found('Een CAFÉ hier', 'cafe'), 'CAFÉ');
  assert.equal(found('the cafe', 'Café'), 'cafe');
  assert.equal(found('an ofﬁce', 'office'), 'ofﬁce');
  assert.equal(found('the ﬁrst', 'irs'), 'ﬁrs');
  assert.equal(found('it’s “so”', 'it\'s "so"'), 'it’s “so”');
  assert.equal(found('os\u00admosis', 'osmosis'), 'os\u00admosis');
  assert.equal(found('two   words', ' two words '), undefined); // The page text has single spaces already.
  assert.equal(found('two words', ' two   words '), 'two words');
  assert.equal(found('がっこう', 'かっこう'), undefined);
});

test('the places are right when folding changes the length', () => {
  assert.equal(found('İstanbul is big', 'istanbul'), 'İstanbul');
  assert.equal(found('İİİ then cat', 'cat'), 'cat');
  assert.equal(found('Straße und Fuß', 'fuß'), 'Fuß');
  assert.equal(found('😀 𝐀bc 😀 end', 'abc'), '𝐀bc');
  assert.equal(found('x\u0301\u0323 x', 'x x'), 'x\u0301\u0323 x');
  const { folded, starts, ends } = foldMapped('ﬁ😀');
  assert.equal(folded, 'fi😀');
  assert.deepEqual([starts, ends], [[0, 0, 1, 1], [1, 1, 3, 3]]);
  assert.equal(fold('ΟΔΟΣ οδος'), 'οδοσ οδοσ');
});

test('whole words go by letters and digits of any script', () => {
  const whole = (text, words) => findOnPage(text, words, { wholeWords: true })?.count ?? 0;
  assert.equal(whole('cat concat cat2 cat, (cat) écat', 'cat'), 3);
  assert.equal(findOnPage('cat concat', 'cat').count, 2);
  assert.equal(whole('𝐀cat cat😀', 'cat'), 1);
  assert.equal(whole('use c++ now', 'c++'), 1);
});

test('a snippet is cut between words and never through a letter', () => {
  const short = findOnPage('one two', 'one');
  assert.deepEqual([short.before, short.match, short.after, short.count], ['', 'one', ' two', 1]);
  const long = `${'word '.repeat(30)}needle ${'more '.repeat(30)}end`;
  const piece = findOnPage(long, 'needle');
  assert.ok(piece.before.startsWith('…word ') && piece.after.endsWith('more…') && piece.before.length < 50 && piece.after.length < 80, JSON.stringify(piece));
  const faces = `${'😀'.repeat(60)}x${'😀'.repeat(60)}`;
  for (const at of [120, 119]) {
    const { before, after } = snippet(faces.slice(120 - at), at, at + 1);
    assert.ok((before + after).isWellFormed(), `${at}`);
  }
});

test('one letter is too little to look for, but not in Chinese or Japanese', () => {
  assert.ok(!longEnough('a'));
  assert.ok(!longEnough('  '));
  assert.ok(!longEnough('\u00ad\u00ad'));
  assert.ok(longEnough('ab'));
  assert.ok(longEnough('水'));
  assert.ok(longEnough('の'));
});

test('a file that another program holds is not called damaged', async (t) => {
  const root = await temp();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await put(root, 'held.pdf');
  const held = t.mock.method(fs, 'readFile', async () => {
    throw Object.assign(new Error('held'), { code: 'EBUSY' });
  });
  assert.deepEqual(await readInFolder(root, path.join(root, 'held.pdf')), { ok: false, reason: 'unread' });
  held.mock.restore();
  assert.equal((await readInFolder(root, path.join(root, 'held.pdf'))).ok, true);
});
