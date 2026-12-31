import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { inspect, scribble, until } from './helpers.mjs';

let t;
/** The version that runs, and one that is newer than it. */
let CURRENT, NEXT, NAME;

/** No network and no installer: both are replaced before anything is clicked. */
async function fake() {
  CURRENT = await t.app.evaluate(({ app }) => app.getVersion());
  NEXT = `${Number(CURRENT.split('.')[0]) + 1}.0.0`;
  NAME = `Blad-Setup-${NEXT}.exe`;
  await t.app.evaluate(({ net }, { name, log, current, next }) => {
    const body = Buffer.alloc(1.5 * 1024 * 1024, 'not a program ');
    const { createHash } = process.getBuiltinModule('node:crypto');
    const { EventEmitter } = process.getBuiltinModule('node:events');
    const { appendFileSync } = process.getBuiltinModule('node:fs');
    globalThis.tag = `v${current}`;
    globalThis.offline = false;
    /** What Windows answers to the next starts. */
    globalThis.starts = [];
    net.fetch = async (url) => {
      if (globalThis.offline) throw new Error('offline');
      if (!url.startsWith('https://api.github.com/')) return new Response(body);
      const asset = { name, state: 'uploaded', size: body.length, digest: `sha256:${createHash('sha256').update(body).digest('hex')}`, browser_download_url: `https://github.com/alexherm33/blad/releases/download/v${next}/${name}` };
      return Response.json({ tag_name: globalThis.tag, assets: [asset] });
    };
    process.getBuiltinModule('node:child_process').spawn = (file, args, options) => {
      const code = globalThis.starts.shift();
      if (code) throw Object.assign(new Error(`spawn ${code}`), { code });
      appendFileSync(log, `${JSON.stringify([file, args, options])}\n`);
      const child = new EventEmitter();
      child.unref = () => {};
      setImmediate(() => child.emit('spawn'));
      return child;
    };
  }, { name: NAME, log: path.join(t.dir, 'started.txt'), current: CURRENT, next: NEXT });
}

before(async () => {
  t = await launch(['report.pdf', 'form.pdf']);
  await fake();
});
after(() => t?.stop());

const started = () => fs.readFile(path.join(t.dir, 'started.txt'), 'utf8').then((text) => text.trim().split('\n').map((line) => JSON.parse(line)), () => []);
const stored = async () => JSON.parse(await fs.readFile(path.join(t.dir, 'user', 'settings.json'), 'utf8'));
const set = (values) => t.app.evaluate((_electron, changes) => Object.assign(globalThis, changes), values);
const reads = (selector, text) => t.page.waitForSelector(`${selector}:has-text("${text}")`, { timeout: 10_000 });
const press = (label) => t.page.click(`dialog[open] button:text-is("${label}")`);
const noDialog = () => t.page.waitForFunction(() => !document.querySelector('dialog'));

test('nothing shows until a new version is there', async () => {
  await t.frame();
  await t.page.click('#home-button');
  assert.equal(await t.page.isVisible('#update'), false);
  assert.match(await t.page.textContent('#version'), /^Blad \d+\.\d+\.\d+$/);
  assert.equal(await t.page.textContent('#update-check'), 'Check for updates');
  assert.equal(await t.page.isChecked('#auto-update'), true);
  await t.page.uncheck('#auto-update');

  await t.page.click('#update-check');
  await reads('#update-check', 'Blad is up to date');
  await set({ offline: true });
  await t.page.click('#update-check');
  await reads('#update-check', 'Blad can’t reach GitHub right now. Check your internet connection and try again.');
  assert.equal(await t.page.isVisible('#update'), false);

  await set({ offline: false, tag: `v${NEXT}` });
  await t.page.click('#update-check');
  await reads('#update-check', `Install ${NEXT}`);
  assert.equal(await t.page.textContent('#update'), `Update to ${NEXT}`);
  assert.equal(await t.page.isVisible('#update'), true);
  assert.equal(await t.page.textContent('#update-news'), `Blad ${NEXT} is ready to install.`);
  assert.equal(await t.page.locator('dialog').count(), 0, 'nothing opens by itself');
});

test('the button fits in the smallest window, with tabs and a running timer', async () => {
  // Inside exactly this wide, however large the frame of Windows is.
  const resize = (width) => t.app.evaluate(({ BrowserWindow }, to) => {
    const [win] = BrowserWindow.getAllWindows();
    win.setMinimumSize(1, 1); // Windows may take some of the 480 for its frame.
    win.setContentSize(to, 600);
    win.setContentSize(2 * to - win.getContentSize()[0], 600);
  }, width);
  await t.page.evaluate(() => window.blad.timer('start'));
  await resize(464);
  await t.page.waitForFunction(() => innerWidth <= 464);
  const boxes = await t.page.evaluate(() => ['#tabs', '#new-tab', '#update', '#timer'].map((selector) => document.querySelector(selector).getBoundingClientRect().toJSON()));
  const free = await t.page.evaluate(() => navigator.windowControlsOverlay.getTitlebarAreaRect().width || innerWidth);
  for (const [i, box] of boxes.entries()) assert.ok(box.width > 20 && box.right <= (boxes[i + 1]?.left ?? free) + 0.5, JSON.stringify(boxes));
  assert.equal(await t.page.isVisible('#update span'), false);
  assert.equal(await t.page.getAttribute('#update', 'aria-label'), `Update to ${NEXT}`);
  await resize(1280);
  await t.page.evaluate(() => window.blad.timer('reset'));
});

test('Later leaves everything as it was, and so does Cancel at unsaved changes', async () => {
  await t.page.click('.tab-name:has-text("report.pdf")');
  await scribble(t, await t.frame());
  await t.page.click('#update');
  await press('Later');
  await noDialog();

  await t.page.click('#update');
  await press('Install and restart');
  await press('Cancel');
  await noDialog();
  assert.equal(await t.page.locator('.tab').count(), 2);
  assert.equal(await t.page.locator('.tab.dirty').count(), 1);
  assert.deepEqual(await started(), []);
  assert.ok(!(await stored()).reopen);
});

test('when the installer doesn’t start, Blad stays open and nothing is lost', async () => {
  // The note of a copy is written last.
  for (let tries = 0; !(await t.copies()).some((name) => name.endsWith('.json')) && tries < 80; tries++) await t.page.waitForTimeout(100);
  const copies = await t.copies();
  assert.ok(copies.length, 'there is a safety copy');
  await set({ starts: ['EPERM', 'UNKNOWN'] });
  await t.page.click('#update');
  await press('Install and restart');
  await press('Don’t save');
  await reads('dialog[open] p', 'Your virus scanner is still checking the new version…');
  assert.equal(await t.page.locator('dialog button').count(), 0);
  await t.page.keyboard.press('Escape');
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await reads('dialog[open] h2', 'isn’t installed yet');
  await reads('dialog[open] p', 'spawn UNKNOWN');
  await press('OK');
  await noDialog();
  assert.equal(await t.page.locator('.tab').count(), 2);
  assert.equal(await t.page.locator('.tab.dirty').count(), 1);
  assert.deepEqual(await t.copies(), copies);
  assert.deepEqual(await started(), []);
  assert.ok(!(await stored()).reopen);
  assert.equal(await t.page.isVisible('#update'), true);
});

test('installing closes Blad, and the next start opens the documents again', async () => {
  const gone = t.app.waitForEvent('close');
  await t.page.click('#update');
  await press('Install and restart');
  await press('Don’t save');
  await gone;
  assert.deepEqual(await started(), [[path.join(t.dir, 'user', 'updates', NAME), ['--updated', '--force-run'], { detached: true, stdio: 'ignore' }]]);
  assert.deepEqual((await stored()).reopen, [t.doc('report.pdf'), t.doc('form.pdf')]);
  assert.deepEqual(await t.copies(), []);

  t = await launch([], { from: t.dir });
  await t.page.waitForFunction(() => document.querySelectorAll('.tab').length === 2);
  await t.frame();
  assert.ok(!(await stored()).reopen);
  assert.equal((await stored()).autoUpdate, false);
  assert.equal(await t.page.isChecked('#auto-update'), false);
  assert.equal(await t.page.isVisible('#update'), false);
  assert.deepEqual(t.problems, []);
});

const frameOf = async (name) => (await t.page.$(`iframe[title="${name}"]`)).contentFrame();
const tab = (name) => t.page.click(`.tab-name:text-is("${name}")`);
const visible = () => t.page.$$eval('.frames iframe', (all) => all.filter((frame) => getComputedStyle(frame).visibility === 'visible').map((frame) => frame.title));
const question = (name) => t.page.waitForSelector(`dialog[open] h2:text("Save changes to ${name}?")`);
const focused = () => t.page.evaluate(() => `${document.activeElement.tagName} ${document.activeElement.title || document.activeElement.textContent}`);
/** Hold the answer of the server back until `release`. */
const holdBack = () => t.app.evaluate(({ net }) => {
  const { fetch } = net;
  const gate = new Promise((resolve) => (globalThis.release = resolve));
  net.fetch = async (...args) => {
    await gate;
    return fetch(...args);
  };
});
const release = () => t.app.evaluate(() => globalThis.release());

test('side by side: a check that ends takes no keys, and an install that is stopped or fails loses nothing', async () => {
  await fake();
  await fs.rm(path.join(t.dir, 'started.txt'));
  await set({ tag: `v${NEXT}` });
  await tab('report.pdf');
  await t.page.keyboard.press('F8');
  await t.page.click('.choices button:has-text("form.pdf")');
  await t.page.waitForSelector('.frames iframe.shown');
  await tab('report.pdf');
  await t.frame();
  const [report, form] = [await frameOf('report.pdf'), await frameOf('form.pdf')];
  await scribble(t, form);

  // The check ends while someone types in a text box.
  await report.selectOption('#zoom', 'page-fit');
  await report.click('button[data-tool=text]');
  await until(report, 'the text tool', () => viewer.tools.current === 'text');
  const box = await (await report.$('.page[data-page-number="1"]')).boundingBox();
  await holdBack();
  await t.page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.86);
  await t.page.keyboard.type('still ');
  await t.page.evaluate(() => void window.blad.update.check());
  await release();
  await t.page.waitForSelector('#update:visible');
  await t.page.keyboard.type('typing');
  assert.equal(await report.evaluate(() => document.querySelector('.freeTextEditor .internal').innerText), 'still typing');
  const unchanged = async () => {
    assert.deepEqual(await visible(), ['report.pdf', 'form.pdf']);
    assert.equal(await t.page.locator('.tab.dirty').count(), 2);
    assert.deepEqual(await started(), []);
    assert.ok(!(await stored()).reopen);
  };

  // Cancel at the second question.
  await t.page.click('#update');
  await press('Install and restart');
  await question('report.pdf');
  await press('Don’t save');
  await question('form.pdf');
  await press('Cancel');
  await noDialog();
  await unchanged();

  // The installer doesn't start.
  const finished = async () => (await t.copies()).filter((name) => !name.endsWith('.tmp')).length;
  for (let tries = 0; (await finished()) < 4 && tries < 150; tries++) await t.page.waitForTimeout(100);
  const copies = await t.copies();
  assert.equal(copies.length, 4, 'two safety copies, each with its note');
  await set({ starts: ['EACCES', 'UNKNOWN'] });
  await t.page.click('#update');
  await press('Install and restart');
  for (const name of ['report.pdf', 'form.pdf']) {
    await question(name);
    await press('Don’t save');
  }
  await reads('dialog[open] h2', 'isn’t installed yet');
  await press('OK');
  await noDialog();
  await unchanged();
  assert.deepEqual(await t.copies(), copies);
  await report.click('#container', { position: { x: 5, y: 200 } });
  await t.page.keyboard.press('F6');
  await t.page.waitForSelector('iframe.active[title="form.pdf"]');
});

test('side by side: one saved and one not, the installer starts once and both are opened again', async () => {
  // A check that ends behind a question leaves the keys on its button.
  await holdBack();
  await t.page.evaluate(() => void window.blad.update.check());
  await t.page.click('.tab:has-text("report.pdf") .tab-close');
  await question('report.pdf');
  const before = await focused();
  await release();
  await t.page.waitForTimeout(300);
  assert.equal(await focused(), before);
  await press('Cancel');

  const gone = t.app.waitForEvent('close');
  await set({ starts: ['EACCES'] });
  await t.page.click('#update');
  await press('Install and restart');
  await question('report.pdf');
  await press('Save');
  await question('form.pdf');
  await press('Don’t save');
  await reads('dialog[open] p', 'Your virus scanner is still checking the new version…');
  // Closing the window now asks nothing more.
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  assert.equal(await t.page.locator('dialog').count(), 1);
  await gone;
  assert.equal((await started()).length, 1);
  assert.deepEqual((await stored()).reopen, [t.doc('report.pdf'), t.doc('form.pdf')]);
  assert.deepEqual(await t.copies(), []);
  assert.ok((await inspect(t.doc('report.pdf'))).pages[0].kinds.includes('FreeText'));
  assert.ok(!(await inspect(t.doc('form.pdf'))).pages[0].kinds.includes('Ink'));
});
