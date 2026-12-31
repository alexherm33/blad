// Documents that are pinned to the home screen.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { launch } from './app.mjs';

let t;
afterEach(async () => {
  await t?.stop();
  t = null;
});
after(() => t?.stop());

const names = (page) => page.locator('#pins .pin-open strong').allTextContents();
const pin = (...files) => t.page.evaluate(async (paths) => { for (const file of paths) await window.blad.pins.add(file); }, files.map((name) => t.doc(name)));
const home = () => t.page.click('#home-button');
/** The pictures come one by one. A tile that is replaced while the mouse grabs it can't be dragged. */
const settled = () =>
  t.page.evaluate(
    () =>
      new Promise((resolve) => {
        const rest = () => setTimeout(resolve, 500);
        let timer = rest();
        new MutationObserver(() => {
          clearTimeout(timer);
          timer = rest();
        }).observe(document.querySelector('#pins'), { childList: true, subtree: true });
      }),
  );
const refresh = async () => {
  const { dir } = t;
  const gone = t.app.waitForEvent('close');
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await gone;
  t = await launch([], { from: dir });
};

test('pinning from the recent list, the tab and the document, and letting go again', async () => {
  t = await launch(['report.pdf', 'form.pdf']);
  await t.page.waitForSelector('.tab.active:has-text("form.pdf")');
  const frame = await t.frame();
  await frame.click('#more-menu');
  await frame.click('.menu:popover-open button:has-text("Pinned to the home screen")');
  await t.page.locator('.tab', { hasText: 'report.pdf' }).click({ button: 'right' });
  await t.page.click('.menu:popover-open button:has-text("Pinned to the home screen")');
  await home();
  await t.page.waitForSelector('#pins li:nth-child(2)');
  assert.deepEqual(await names(t.page), ['form.pdf', 'report.pdf']);
  const row = t.page.locator('#recents tr', { hasText: 'report.pdf' });
  assert.equal(await row.locator('[aria-pressed]').getAttribute('aria-pressed'), 'true');
  await row.locator('[aria-pressed]').click();
  await t.page.waitForSelector('#pins li:nth-child(2)', { state: 'detached' });
  assert.deepEqual(await names(t.page), ['form.pdf']);
  // Clearing what was opened leaves the pins, and closing a document too.
  await t.page.click('#clear-recents');
  assert.deepEqual(await names(t.page), ['form.pdf']);
  assert.deepEqual(t.problems, []);
});

test('no doubles, whatever way the path is written', async () => {
  t = await launch([]);
  await pin('report.pdf');
  const file = t.doc('report.pdf');
  const added = await t.page.evaluate(async (all) => { const out = []; for (const one of all) out.push(await window.blad.pins.add(one)); return out; }, [file.toUpperCase(), file.replaceAll('\\', '/'), `\\\\?\\${file}`]);
  assert.deepEqual(added, [false, false, false]);
});

test('a picture of the first page is made once, and again when the file changes', async () => {
  t = await launch([]);
  await pin('report.pdf', 'locked.pdf');
  await refresh();
  await t.page.waitForSelector('#pins li:nth-child(1) img');
  const folder = path.join(t.dir, 'user', 'thumbnails');
  const [picture] = await fs.readdir(folder);
  const first = await fs.readFile(path.join(folder, picture));
  assert.equal(first.toString('latin1', 8, 12), 'WEBP');
  await t.page.waitForTimeout(600);
  assert.equal((await fs.readdir(folder)).length, 1, 'none of a protected document');
  await fs.copyFile(t.doc('form.pdf'), t.doc('report.pdf'));
  await fs.utimes(t.doc('report.pdf'), new Date(), new Date(Date.now() + 60_000));
  await refresh();
  for (let tries = 0; tries < 50 && first.equals(await fs.readFile(path.join(folder, picture))); tries++) await t.page.waitForTimeout(100);
  assert.ok(!first.equals(await fs.readFile(path.join(folder, picture))));
  await t.page.evaluate(() => window.blad.setSettings({ pinnedPreviews: false }));
  await t.page.waitForTimeout(300);
  assert.deepEqual(await fs.readdir(folder), []);
});

test('the order is one’s own, with the mouse and with the keys, and stays', async () => {
  t = await launch([]);
  await pin('report.pdf', 'form.pdf', 'secret.pdf');
  await refresh();
  await t.page.locator('#pins li:nth-child(3) .pin-open').focus();
  await t.page.keyboard.press('Alt+ArrowLeft');
  assert.deepEqual(await names(t.page), ['report.pdf', 'secret.pdf', 'form.pdf']);
  await settled();
  await t.page.locator('#pins li:nth-child(1)').dragTo(t.page.locator('#pins li:nth-child(3)'), { targetPosition: { x: 130, y: 40 } });
  assert.deepEqual(await names(t.page), ['secret.pdf', 'form.pdf', 'report.pdf']);
  await refresh();
  await t.page.waitForSelector('#pins li:nth-child(3)');
  assert.deepEqual(await names(t.page), ['secret.pdf', 'form.pdf', 'report.pdf']);
  await t.page.selectOption('#pins-sort', 'name');
  await t.page.waitForFunction(() => document.querySelector('#pins strong').textContent === 'form.pdf');
  assert.deepEqual(await names(t.page), ['form.pdf', 'report.pdf', 'secret.pdf']);
  await t.page.selectOption('#pins-sort', 'own');
  await t.page.waitForFunction(() => document.querySelector('#pins strong').textContent === 'secret.pdf');
});

test('a list, a name of one’s own, and folding it away', async () => {
  t = await launch([]);
  await pin('report.pdf');
  await refresh();
  await t.page.locator('#pins li .pin-open').focus();
  await t.page.keyboard.press('F2');
  await t.page.fill('dialog[open] input', 'Course book');
  await t.page.keyboard.press('Enter');
  await t.page.waitForSelector('#pins strong:has-text("Course book")');
  assert.ok(await fs.stat(t.doc('report.pdf')));
  await t.page.click('#pins-layout');
  await t.page.waitForSelector('#pins.list');
  await t.page.click('#pins-toggle');
  await t.page.waitForSelector('#pins-body', { state: 'hidden' });
  await refresh();
  assert.equal(await t.page.getAttribute('#pins-toggle', 'aria-expanded'), 'false');
  await t.page.click('#pins-toggle');
  await t.page.waitForSelector('#pins.list strong:has-text("Course book")');
});

test('a pinned document opens where it was left', async () => {
  t = await launch(['report.pdf']);
  const frame = await t.frame();
  await pin('report.pdf');
  await frame.evaluate(() => {
    viewer.pdfViewer.currentPageNumber = 3;
    document.querySelector('#container').scrollBy({ top: 200, behavior: 'instant' });
  });
  await t.page.waitForTimeout(1100);
  const { y } = await frame.evaluate(() => viewer.api.viewState());
  await t.page.keyboard.press('Control+w');
  await t.page.waitForSelector('#pins .stamp:has-text("3 / ")');
  await t.page.click('#clear-recents');
  await t.page.click('#pins .pin-open');
  const next = await t.frame();
  const now = await next.evaluate(() => viewer.pdfViewer.pagesPromise.then(() => viewer.api.viewState()));
  assert.equal(now.page, 3);
  assert.ok(Math.abs(now.y - y) < 0.01, `${now.y} instead of ${y}`);
});

test('a pinned file that is gone says so, and can be found again or let go', async () => {
  t = await launch([]);
  await pin('report.pdf', 'form.pdf');
  await fs.rename(t.doc('report.pdf'), t.doc('elsewhere.pdf'));
  await refresh();
  await t.page.waitForSelector('#pins .gone');
  await t.page.click('#pins .gone .pin-open');
  await t.answer('open', [t.doc('elsewhere.pdf')]);
  await t.page.click('dialog button:has-text("Show where it is")');
  await t.page.waitForSelector('#pins .gone', { state: 'detached' });
  assert.deepEqual(await names(t.page), ['elsewhere.pdf', 'form.pdf']);
  await t.page.click('#pins-all');
  await t.page.waitForFunction(() => document.querySelectorAll('.tab').length === 2);
});

test('Blad can start with the pinned documents', async () => {
  t = await launch([], { settings: { startup: 'pinned' } });
  await pin('report.pdf', 'form.pdf');
  await refresh();
  await t.frame();
  assert.deepEqual(await t.page.locator('.tab-name').allTextContents(), ['report.pdf', 'form.pdf']);
  assert.equal(await t.page.locator('iframe[src]').count(), 1);
});
