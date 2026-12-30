import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const { Updater, isNewer, offer } = require('../src/main/updates.js');
const { pdfPathsFromArgv } = require('../src/main/files.js');

const BODY = Buffer.alloc(1.5 * 1024 * 1024, 'not a program ');
const NAME = 'Blad-Setup-1.7.0.exe';
const folders = [];
after(() => Promise.all(folders.map((folder) => fs.rm(folder, { recursive: true, force: true }))));

const sha = (data) => createHash('sha256').update(data).digest('hex');
const release = (asset = {}, more = {}) => ({
  tag_name: 'v1.7.0',
  draft: false,
  prerelease: false,
  assets: [{ name: NAME, state: 'uploaded', size: BODY.length, digest: `sha256:${sha(BODY)}`, browser_download_url: `https://github.com/alexherm33/blad/releases/download/v1.7.0/${NAME}`, ...asset }],
  ...more,
});

const code = (name) => Object.assign(new Error(`spawn ${name}`), { code: name });

/** `starts` says per start what Windows answers: an error code, or nothing for success. */
async function make({ found = release(), body = () => new Response(BODY), starts = [], ...options } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'blad-updates-'));
  folders.push(root);
  const folder = path.join(root, 'updates');
  const log = { fetched: [], started: [], states: [], waits: [] };
  const updater = new Updater({
    folder,
    version: '1.6.1',
    async fetch(url, init) {
      log.fetched.push([url, init]);
      return url.includes('api.github.com') ? Response.json(found) : body();
    },
    spawn(file, args, how) {
      log.started.push([file, args, how]);
      const answer = starts.shift();
      if (answer) throw code(answer);
      const child = new EventEmitter();
      child.unref = () => (log.unref = true);
      setImmediate(() => child.emit('spawn'));
      return child;
    },
    onChange: (state) => log.states.push(state),
    wait: async (ms) => log.waits.push(ms),
    ...options,
  });
  return { updater, folder, log, list: () => fs.readdir(folder).catch(() => []) };
}

test('versions are compared as numbers', () => {
  assert.equal(isNewer('1.10.0', '1.9.9'), true);
  assert.equal(isNewer('2.0.0', '1.99.99'), true);
  assert.equal(isNewer('1.6.1', '1.6.1'), false);
  assert.equal(isNewer('1.9.9', '1.10.0'), false);
});

test('only a complete, newer release from this repository is accepted', () => {
  assert.equal(offer(release(), '1.6.1').version, '1.7.0');
  const refused = {
    draft: release({}, { draft: true }),
    prerelease: release({}, { prerelease: true }),
    'odd tag': release({}, { tag_name: 'v1.7.0-beta' }),
    'tag with a path': release({}, { tag_name: 'v1.7.0/../..' }),
    'not newer': release({}, { tag_name: 'v1.6.1' }),
    'no assets': release({}, { assets: undefined }),
    'other name': release({ name: 'Blad-Setup-1.7.1.exe' }),
    'still uploading': release({ state: 'starter' }),
    'too small': release({ size: 1024 }),
    'too large': release({ size: 500 * 1024 * 1024 }),
    'no digest': release({ digest: null }),
    'other digest': release({ digest: 'md5:abc' }),
    'other place': release({ browser_download_url: `https://example.com/${NAME}` }),
    'other repository': release({ browser_download_url: `https://github.com/someone/blad/releases/download/v1.7.0/${NAME}` }),
  };
  for (const [why, one] of Object.entries(refused)) assert.equal(offer(one, '1.6.1'), null, why);
  assert.equal(offer(null, '1.6.1'), null);
});

test('a new version is downloaded, checked and offered; a second time it is not fetched again', async () => {
  const { updater, log, list } = await make();
  const [one, two] = [updater.check(), updater.check()];
  assert.equal(one, two, 'checks at the same time share one');
  assert.deepEqual(await one, { status: 'ready', version: '1.7.0', progress: 1, message: '' });
  assert.deepEqual(await list(), [NAME]);
  assert.deepEqual(log.fetched[0][1].headers, { accept: 'application/vnd.github+json' });
  assert.ok(log.states.some(({ status }) => status === 'loading'));
  assert.ok(log.states.length < 110);
  log.states.length = log.fetched.length = 0;
  await updater.check();
  assert.equal(updater.state.status, 'ready');
  assert.deepEqual([log.fetched.length, log.states.filter(({ status }) => status !== 'ready').length], [1, 0], 'the offer stays while looking again');
});

test('a file that is there already is not downloaded', async () => {
  const { updater, folder, log } = await make();
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, NAME), BODY);
  await updater.check();
  assert.equal(updater.state.status, 'ready');
  assert.equal(log.fetched.length, 1);
});

test('a wrong, too long or broken download is thrown away', async () => {
  const wrong = Buffer.from(BODY);
  wrong[100] ^= 1;
  const broken = () => {
    let sent = false;
    return new Response(new ReadableStream({
      pull(controller) {
        if (sent) controller.error(new Error('connection lost'));
        else controller.enqueue(new Uint8Array(1000));
        sent = true;
      },
    }));
  };
  const silent = () => new Response(new ReadableStream({ start: (controller) => controller.enqueue(new Uint8Array(1000)) }));
  const cases = {
    'wrong hash': [() => new Response(wrong), /damaged/],
    'too long': [() => new Response(Buffer.concat([BODY, BODY])), /damaged/],
    'too short': [() => new Response(BODY.subarray(0, 5000)), /stopped/],
    interrupted: [broken, /stopped/],
    'nothing arrives': [silent, /stopped/],
  };
  for (const [why, [body, words]] of Object.entries(cases)) {
    const { updater, list } = await make({ body, silence: 100 });
    await updater.check({ byHand: true });
    assert.equal(updater.state.status, 'failed', why);
    assert.match(updater.state.message, words, why);
    assert.deepEqual(await list(), [], why);
  }
});

test('only a check by hand says that something is wrong', async () => {
  const fetch = async () => {
    throw new Error('offline');
  };
  const { updater } = await make({ fetch });
  assert.equal((await updater.check()).status, 'idle');
  const automatic = updater.check();
  updater.check({ byHand: true });
  assert.match((await automatic).message, /can’t reach GitHub/);
  assert.equal((await updater.check()).status, 'idle');
});

test('cleaning up only touches Blad’s own installers in its own folder', async () => {
  const { updater, folder, list } = await make();
  const keep = ['Blad-Setup-1.8.0.exe', 'Blad-Setup-1.0.0.exe.txt', 'other.exe', 'other.part', 'my-Blad-Setup-1.0.0.exe'];
  const old = ['Blad-Setup-1.6.0.exe', 'Blad-Setup-1.6.1.exe', 'Blad-Setup-1.9.0.exe.part'];
  await fs.mkdir(folder);
  for (const name of [...keep, ...old]) await fs.writeFile(path.join(folder, name), 'x');
  await updater.tidy();
  assert.deepEqual((await list()).sort(), keep.toSorted());
  await updater.check();
  assert.deepEqual((await list()).sort(), [...keep.slice(1), NAME].sort(), 'after a download only the new one stays');
});

test('installing starts exactly the checked file', async () => {
  const { updater, folder, log } = await make();
  assert.equal((await updater.install()).ok, false);
  await updater.check();
  const [one, two] = [updater.install(), updater.install()];
  assert.deepEqual([await one, await two], [{ ok: true }, { ok: true }]);
  assert.deepEqual(log.started, [[path.join(folder, NAME), ['--updated', '--force-run'], { detached: true, stdio: 'ignore' }]]);
  assert.equal(log.unref, true);
});

test('a virus scanner that holds the file is waited for', async () => {
  const { updater, log } = await make({ starts: ['EPERM', 'EBUSY'] });
  await updater.check();
  assert.deepEqual(await updater.install(), { ok: true });
  assert.deepEqual(log.waits, [5000, 5000]);
  assert.ok(log.states.some(({ message }) => /still checking/.test(message)));
});

test('but not for ever, and the update stays ready', async () => {
  const { updater, log } = await make({ starts: Array(100).fill('EPERM') });
  await updater.check();
  assert.deepEqual(await updater.install(), { ok: false, message: 'Your virus scanner hasn’t let the new version through yet. Try again in a few minutes.' });
  assert.equal(log.waits.reduce((sum, ms) => sum + ms, 0), 60_000);
  assert.deepEqual([updater.state.status, updater.state.message], ['ready', '']);
});

test('another error is told at once', async () => {
  const { updater, log } = await make({ starts: ['UNKNOWN'] });
  await updater.check();
  const result = await updater.install();
  assert.match(result.message, /spawn UNKNOWN/);
  assert.deepEqual([result.ok, log.waits.length, updater.state.status], [false, 0, 'ready']);
});

test('a file that changed after the download is never started', async () => {
  const { updater, folder, log, list } = await make();
  await updater.check();
  const changed = Buffer.from(BODY);
  changed[0] ^= 1;
  await fs.writeFile(path.join(folder, NAME), changed);
  const result = await updater.install();
  assert.equal(result.ok, false);
  assert.match(result.message, /changed/);
  assert.deepEqual([log.started, await list(), updater.state.status], [[], [], 'failed']);
});

test('the argument of the installer is not taken for a document', () => {
  assert.deepEqual(pdfPathsFromArgv(['--updated'], 'C:\\'), []);
});
