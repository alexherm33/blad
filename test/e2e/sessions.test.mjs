// What was open comes back, and tabs that were closed too.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { launch } from './app.mjs';
import { until } from './helpers.mjs';

let t;
afterEach(async () => {
  await t?.stop();
  t = null;
});
after(() => t?.stop());

const tabNames = (page) => page.locator('#tabs .tab-name').allTextContents();
const stored = async (file) => JSON.parse(await fs.readFile(path.join(t.dir, 'user', file), 'utf8'));
/** How many documents were really opened. */
const awake = (page) => page.locator('iframe[src]').count();
const views = (page) => page.evaluate(() => [...document.querySelectorAll('iframe[src]')].map((frame) => frame.contentWindow.viewer?.api.viewState()));

/** Close the window the usual way, and start again in the same folder. */
async function again(files = [], options = {}) {
  const { dir } = t;
  const gone = t.app.waitForEvent('close');
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await gone;
  t = await launch(files, { from: dir, ...options });
  return t;
}
const more = (name, count) => Promise.all(Array.from({ length: count }, (_, index) => fs.copyFile(t.doc('report.pdf'), t.doc(`${name} ${index + 1}.pdf`))));
const session = (tabs, rest = {}) => fs.writeFile(path.join(t.dir, 'user', 'session.json'), JSON.stringify({ version: 1, current: { tabs, active: 0, split: null, savedAt: 1, ...rest }, previous: null }));

test('Blad goes on where it stopped, in the same place', async () => {
  t = await launch(['report.pdf', 'form.pdf'], { settings: { startup: 'continue' } });
  let frame = await t.frame();
  await t.page.click('.tab-name:has-text("report.pdf")');
  frame = await t.frame();
  await frame.evaluate(() => {
    viewer.pdfViewer.currentScaleValue = '1.5';
    viewer.pdfViewer.pagesRotation = 90;
    viewer.pdfViewer.currentPageNumber = 2;
    document.querySelector('#container').scrollBy({ top: 123, left: 40, behavior: 'instant' });
    viewer.rail.show('outline');
  });
  await t.page.waitForTimeout(300);
  const before = await frame.evaluate(() => viewer.api.viewState());
  assert.equal(before.rotation, 90);
  await again();
  assert.deepEqual(await tabNames(t.page), ['report.pdf', 'form.pdf']);
  frame = await t.frame();
  assert.equal(await awake(t.page), 1, 'the other document waits until it is needed');
  await until(frame, 'the page to be back', () => viewer.pdfViewer.pagesRotation === 90 && document.querySelector('#panel-outline').hidden === false);
  const now = await frame.evaluate(() => viewer.pdfViewer.pagesPromise.then(() => viewer.api.viewState()));
  for (const key of ['page', 'scale', 'rotation', 'spread', 'scroll']) assert.equal(now[key], before[key], key);
  assert.deepEqual(now.rail, before.rail);
  for (const key of ['x', 'y']) assert.ok(Math.abs(now[key] - before[key]) < 0.01, `${key}: ${now[key]} instead of ${before[key]}`);
  assert.deepEqual(t.problems, []);
});

test('the home screen stays the start until someone chooses otherwise, and the last session is one click away', async () => {
  t = await launch(['report.pdf', 'form.pdf']);
  await t.frame();
  await again();
  assert.deepEqual(await tabNames(t.page), []);
  await t.page.click('#restore');
  assert.deepEqual(await tabNames(t.page), ['report.pdf', 'form.pdf']);
  await t.frame();
  await t.page.click('#home-button');
  assert.equal(await t.page.isHidden('#restore'), true);
});

test('asking first', async () => {
  t = await launch(['report.pdf', 'form.pdf'], { settings: { startup: 'ask' } });
  await t.frame();
  await again();
  await t.page.waitForSelector('dialog[open]:has-text("Go on where you stopped?")');
  await t.page.click('dialog button:has-text("home screen")');
  assert.deepEqual(await tabNames(t.page), []);
  await again();
  await t.page.click('dialog button:has-text("Open them")', { timeout: 5000 });
  assert.deepEqual(await tabNames(t.page), ['report.pdf', 'form.pdf']);
});

test('side by side comes back, and a file from Explorer is on top without a double tab', async () => {
  t = await launch(['report.pdf', 'form.pdf'], { settings: { startup: 'continue' } });
  await t.frame();
  await t.page.keyboard.press('F8');
  await t.page.click('.choices button:has-text("report.pdf")');
  await t.page.waitForSelector('iframe.shown');
  await again();
  await t.page.waitForSelector('iframe.shown');
  assert.equal(await t.page.locator('iframe[data-side=left]').getAttribute('title'), 'form.pdf');
  assert.equal(await t.page.locator('iframe[data-side=right].active').getAttribute('title'), 'report.pdf');
  assert.equal(await awake(t.page), 2);
  await again(['report.pdf']);
  await t.frame();
  await t.page.waitForTimeout(300);
  assert.deepEqual(await tabNames(t.page), ['report.pdf', 'form.pdf']);
});

test('closing everything on purpose means starting empty, but nothing is lost', async () => {
  t = await launch(['report.pdf'], { settings: { startup: 'continue' } });
  await t.frame();
  await again();
  await t.frame();
  await t.page.keyboard.press('Control+w');
  await t.page.waitForSelector('#home:not([hidden])');
  await again();
  assert.deepEqual(await tabNames(t.page), []);
  assert.equal(await t.page.isVisible('#restore'), true);
});

test('fifty documents open at once, and only the one on screen is read', async () => {
  t = await launch([], { settings: { startup: 'continue' } });
  await more('Lesson', 50);
  await session(Array.from({ length: 50 }, (_, index) => ({ path: t.doc(`Lesson ${index + 1}.pdf`), view: { page: 2 } })), { active: 30 });
  const { dir } = t;
  await t.kill();
  t = await launch([], { from: dir });
  const frame = await t.frame();
  assert.equal(await t.page.locator('.tab').count(), 50);
  assert.equal(await awake(t.page), 1);
  assert.equal(await t.page.locator('.tab.active').textContent(), 'Lesson 31.pdf');
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentPageNumber), 2);
  await t.page.keyboard.press('Control+Tab');
  await t.frame();
  assert.equal(await awake(t.page), 2);
});

test('a document that is gone keeps its tab, and can be found again', async () => {
  t = await launch([], { settings: { startup: 'continue' } });
  await session([{ path: t.doc('moved.pdf'), view: { page: 3, scale: 0.75 } }, { path: t.doc('form.pdf') }]);
  const { dir } = t;
  await t.kill();
  t = await launch([], { from: dir });
  const state = t.page.frameLocator('iframe.active').locator('#state');
  await state.locator('strong:has-text("moved.pdf isn’t available")').waitFor();
  assert.equal(await state.locator('button').count(), 3);
  assert.deepEqual(await tabNames(t.page), ['moved.pdf', 'form.pdf']);
  // Not there yet.
  await state.locator('button:has-text("Try again")').click();
  await state.locator('strong:has-text("moved.pdf isn’t available")').waitFor();
  await fs.copyFile(t.doc('report.pdf'), t.doc('new name.pdf'));
  await t.answer('open', [t.doc('new name.pdf')]);
  await state.locator('button:has-text("Show where it is")').click();
  const frame = await t.frame();
  assert.deepEqual(await tabNames(t.page), ['new name.pdf', 'form.pdf']);
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentPageNumber), 3);
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentScale), 0.75);
});

test('a protected document asks again, and its password is written nowhere', async () => {
  t = await launch(['locked.pdf'], { settings: { startup: 'continue' } });
  const frame = t.page.frameLocator('iframe.active');
  await frame.locator('input[type=password]').fill('letmein');
  await t.page.keyboard.press('Enter');
  await t.frame();
  await again();
  const next = t.page.frameLocator('iframe.active');
  await next.locator('input[type=password]').waitFor();
  await t.page.keyboard.press('Escape');
  await next.locator('strong:has-text("locked.pdf is protected")').waitFor();
  assert.deepEqual(await tabNames(t.page), ['locked.pdf']);
  await next.locator('button:has-text("Enter the password")').click();
  await next.locator('input[type=password]').fill('letmein');
  await t.page.keyboard.press('Enter');
  await t.frame();
  for (const file of await fs.readdir(path.join(t.dir, 'user'))) {
    if (file.endsWith('.json')) assert.ok(!(await fs.readFile(path.join(t.dir, 'user', file), 'utf8')).includes('letmein'), file);
  }
});

test('a damaged session doesn’t keep Blad from starting', async () => {
  t = await launch([], { settings: { startup: 'continue' } });
  for (const text of ['{"version":1,"current":{"tabs":[{"pa', '[]', '{"version":1,"current":{"tabs":"x","active":{}}}']) {
    const { dir } = t;
    await t.kill();
    await fs.writeFile(path.join(dir, 'user', 'session.json'), text);
    await fs.rm(path.join(dir, 'user', 'session.previous.json'), { force: true });
    t = await launch([], { from: dir });
    await t.page.waitForSelector('#home:not([hidden])');
    assert.deepEqual(t.problems, []);
  }
});

test('Ctrl+Shift+T brings tabs back in the other order, in their old place', async () => {
  t = await launch(['report.pdf', 'form.pdf', 'secret.pdf']);
  await t.page.click('.tab-name:has-text("report.pdf")');
  const frame = await t.frame();
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 3));
  await t.page.keyboard.press('Control+w');
  await t.page.locator('.tab', { hasText: 'form.pdf' }).locator('.tab-close').click();
  assert.deepEqual(await tabNames(t.page), ['secret.pdf']);
  // Also while the one that is left asks for its password.
  await t.page.frameLocator('iframe.active').locator('dialog[open] input').waitFor();
  await t.page.keyboard.press('Control+Shift+t');
  await t.page.waitForSelector('.tab:has-text("form.pdf")');
  await t.page.keyboard.press('Control+Shift+t');
  await t.page.waitForSelector('.tab:has-text("report.pdf")');
  assert.deepEqual(await tabNames(t.page), ['report.pdf', 'form.pdf', 'secret.pdf']);
  const back = await t.frame();
  assert.equal(await back.evaluate(() => viewer.pdfViewer.currentPageNumber), 3);
  // Nothing left: that does nothing.
  await t.page.keyboard.press('Control+Shift+t');
  await t.page.waitForTimeout(200);
  assert.equal((await tabNames(t.page)).length, 3);
  assert.deepEqual(t.problems, []);
});

test('the list of closed tabs is remembered, or not', async () => {
  t = await launch(['report.pdf', 'form.pdf']);
  await t.frame();
  await t.page.keyboard.press('Control+w');
  await t.page.keyboard.press('Control+w');
  await t.page.click('#show-closed');
  assert.deepEqual(await t.page.locator('.menu:popover-open .noted b').allTextContents(), ['report.pdf', 'form.pdf']);
  assert.match(await t.page.locator('.menu:popover-open .noted small').first().textContent(), /^Page 1 · closed just now$/);
  await t.page.keyboard.press('Escape');
  await again();
  await t.page.click('#show-closed');
  await t.page.click('.menu:popover-open .noted:has-text("form.pdf")');
  await t.frame();
  assert.deepEqual((await t.page.evaluate(() => window.blad.closed.list())).map(({ name }) => name), ['report.pdf']);
  await t.page.evaluate(() => window.blad.setSettings({ rememberClosed: false }));
  await again();
  assert.equal(await t.page.isHidden('#show-closed'), true);
  assert.deepEqual((await stored('closed.json').catch(() => ({ files: [] }))).files, []);
});

test('closing the window is not closing tabs', async () => {
  t = await launch(['report.pdf', 'form.pdf']);
  await t.frame();
  await again();
  assert.deepEqual(await t.page.evaluate(() => window.blad.closed.list()), []);
});
