import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import files from '../src/main/files.js';

const { JsonStore, explain, looksLikePdf, pdfPathsFromArgv, readPdf, writeAtomic } = files;
const temp = () => fs.mkdtemp(path.join(os.tmpdir(), 'blad-files-'));

test('only files with a PDF header are accepted', () => {
  assert.ok(looksLikePdf(Buffer.from('%PDF-1.7\n')));
  assert.ok(looksLikePdf(Buffer.concat([Buffer.alloc(300, 10), Buffer.from('%PDF-1.4')])));
  assert.ok(!looksLikePdf(Buffer.from('PK\x03\x04')));
  assert.ok(!looksLikePdf(Buffer.concat([Buffer.alloc(2000), Buffer.from('%PDF-1.4')])));
  assert.ok(!looksLikePdf(Buffer.alloc(0)));
});

test('PDF paths are taken from a command line, switches are not', () => {
  const cwd = path.resolve('/work');
  assert.deepEqual(pdfPathsFromArgv(['--x=a.pdf', 'a.PDF', '.', 'b.txt'], cwd), [path.join(cwd, 'a.PDF')]);
});

test('saving replaces the file and leaves nothing behind', async () => {
  const dir = await temp();
  const file = path.join(dir, 'a b é.pdf');
  await fs.writeFile(file, '%PDF-old');
  const mtime = await writeAtomic(file, Buffer.from('%PDF-new'));
  assert.equal(await fs.readFile(file, 'utf8'), '%PDF-new');
  assert.equal((await fs.stat(file)).mtimeMs, mtime);
  assert.deepEqual(await fs.readdir(dir), ['a b é.pdf']);
  await fs.rm(dir, { recursive: true });
});

test('a failed save keeps the original', async () => {
  const dir = await temp();
  const file = path.join(dir, 'locked.pdf');
  await fs.writeFile(file, '%PDF-old');
  await fs.chmod(file, 0o444);
  const replaced = await writeAtomic(file, Buffer.from('%PDF-new')).then(() => true, () => false);
  if (!replaced) assert.equal(await fs.readFile(file, 'utf8'), '%PDF-old');
  assert.deepEqual(await fs.readdir(dir), ['locked.pdf']);
  await fs.chmod(file, 0o666);
  await assert.rejects(writeAtomic(path.join(dir, 'missing', 'x.pdf'), Buffer.from('x')), { code: 'ENOENT' });
  await fs.rm(dir, { recursive: true });
});

test('reading refuses other files and explains why', async () => {
  const dir = await temp();
  const file = path.join(dir, 'fake.pdf');
  await fs.writeFile(file, 'hello');
  await assert.rejects(readPdf(file), { code: 'NOT_PDF' });
  assert.match(explain({ code: 'EBUSY' }), /in use/);
  await fs.rm(dir, { recursive: true });
});

test('settings survive a damaged file', async () => {
  const dir = await temp();
  const file = path.join(dir, 'settings.json');
  await fs.writeFile(file, '{ broken');
  const store = await new JsonStore(file, { theme: 'system' }).load();
  assert.equal(store.data.theme, 'system');
  store.data.theme = 'dark';
  await store.flush();
  assert.equal((await new JsonStore(file, { theme: 'system' }).load()).data.theme, 'dark');
  await fs.rm(dir, { recursive: true });
});
