import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { createRequire } from 'node:module';

const { RecoveryStore } = createRequire(import.meta.url)('../src/main/recovery.js');
const [A, B] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
let dir, store;
before(async () => {
  dir = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'blad-recovery-')), 'recovery');
  store = new RecoveryStore(dir);
});
after(() => fs.rm(path.dirname(dir), { recursive: true, force: true }));

test('nothing is left when there never was a copy', async () => assert.deepEqual(await store.list(), []));

test('a copy comes back with where it belongs', async () => {
  await store.write({ id: A, data: Buffer.from('%PDF-1'), name: 'a.pdf', path: 'C:\\a.pdf', mtimeMs: 5, page: 3, scale: '1.5' });
  const [found] = await store.list();
  assert.deepEqual([found.id, found.name, found.path, found.mtimeMs, found.page], [A, 'a.pdf', 'C:\\a.pdf', 5, 3]);
  assert.equal((await store.read(A)).data.toString(), '%PDF-1');
});

test('the last of many quick writes wins, and a removal after them holds', async () => {
  const writes = Array.from({ length: 8 }, (_, i) => store.write({ id: B, data: Buffer.from(`%PDF-${i}`), name: 'b.pdf' }));
  await Promise.all(writes);
  assert.equal((await store.read(B)).data.toString(), '%PDF-7');
  store.write({ id: B, data: Buffer.from('%PDF-late'), name: 'b.pdf' });
  await store.remove(B);
  assert.deepEqual((await store.list()).map(({ id }) => id), [A]);
});

test('a copy whose details are missing or damaged is still offered', async () => {
  await fs.writeFile(path.join(dir, `${A}.json`), '{"name": "a.p');
  await fs.writeFile(path.join(dir, '.half.pdf.0123.tmp'), 'x');
  const [found] = await store.list();
  assert.equal(found.name, 'Recovered document.pdf');
  assert.deepEqual((await fs.readdir(dir)).filter((name) => name.endsWith('.tmp')), []);
});

test('names that are not ours are refused', () => {
  for (const id of ['../settings', 'a', '', `${A}/..`]) {
    assert.throws(() => store.remove(id), /Unknown/);
    assert.throws(() => store.write({ id, data: Buffer.from('') }), /Unknown/);
  }
});
