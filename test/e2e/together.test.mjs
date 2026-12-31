// The things that Blad remembers, together with unsaved work, a crash, a very long document, and a long day of opening and closing.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { report } from './fixtures.mjs';
import { launch } from './app.mjs';
import { inspect, openWith, save, scribble, until } from './helpers.mjs';

let t;
afterEach(async () => {
  await t?.stop();
  t = null;
});
after(() => t?.stop());

const names = () => t.page.locator('#tabs .tab-name').allTextContents();
const gone = (count) => t.page.waitForFunction((left) => document.querySelectorAll('.tab').length === left, count);
const marks = async (frame) => frame.evaluate(() => viewer.doc.getPage(1).then((page) => page.getAnnotations()).then((all) => all.filter(({ subtype }) => subtype === 'Ink').length));
const editors = (frame) => frame.evaluate(() => [...viewer.tools.ui.getEditors(0)].length);

test('a tab that is closed without saving comes back without the changes, one that was saved with them', async () => {
  t = await launch(['report.pdf']);
  let frame = await t.frame();
  const original = await fs.readFile(t.doc('report.pdf'));
  await scribble(t, frame);
  await t.page.keyboard.press('Control+w');
  await t.page.click('dialog[open] button:text("Cancel")');
  await t.page.keyboard.press('Control+Shift+t');
  await t.page.waitForTimeout(200);
  assert.deepEqual(await names(), ['report.pdf'], 'nothing was closed, so nothing comes back');
  await t.page.keyboard.press('Control+w');
  await t.page.click('dialog[open] button:text("Don’t save")');
  await gone(0);
  await t.page.keyboard.press('Control+Shift+t');
  frame = await t.frame();
  assert.deepEqual([await marks(frame), await editors(frame)], [0, 0]);
  assert.equal(await t.page.locator('.tab.dirty').count(), 0);
  assert.deepEqual(await fs.readFile(t.doc('report.pdf')), original);
  await scribble(t, frame);
  await t.page.keyboard.press('Control+w');
  await t.page.click('dialog[open] button:text-is("Save")');
  await gone(0);
  await t.page.keyboard.press('Control+Shift+t');
  frame = await t.frame();
  assert.equal(await marks(frame), 1);
  assert.deepEqual(t.problems, []);
});

test('after a crash the unsaved work comes first, and there are no double tabs', async () => {
  t = await launch(['form.pdf', 'report.pdf'], { settings: { startup: 'continue' } });
  await t.page.waitForSelector('.tab.active:has-text("report.pdf")');
  const frame = await t.frame();
  await scribble(t, frame);
  for (let wait = 0; wait < 60 && !(await t.copies()).some((name) => name.endsWith('.pdf')); wait++) await t.page.waitForTimeout(100);
  await t.page.waitForTimeout(900);
  await t.kill();
  t = await launch([], { from: t.dir });
  await t.page.click('dialog[open]:has(.copies) .primary');
  const back = await t.frame();
  await t.page.waitForSelector('.tab.dirty:has-text("report.pdf")');
  assert.deepEqual((await names()).sort(), ['form.pdf', 'report.pdf']);
  assert.ok((await editors(back)) + (await marks(back)) >= 1, 'the mark is there');
  await save(t, back);
  assert.ok((await inspect(t.doc('report.pdf'))).pages[0].kinds.includes('Ink'));
  assert.deepEqual(t.problems, []);
});

test('a document of a thousand pages comes back at its place, without drawing the rest', async () => {
  t = await launch([], { settings: { startup: 'continue' } });
  await fs.writeFile(t.doc('long.pdf'), await report(1000));
  await openWith(t, 'long.pdf');
  let frame = await t.frame();
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 731));
  await until(frame, 'page 731', () => document.querySelector('.page[data-page-number="731"][data-loaded="true"]'));
  await t.page.waitForTimeout(700);
  const closed = t.app.waitForEvent('close');
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await closed;
  t = await launch([], { from: t.dir });
  frame = await t.frame();
  await until(frame, 'page 731 again', () => viewer.pdfViewer.currentPageNumber === 731 && document.querySelector('.page[data-page-number="731"][data-loaded="true"]'));
  assert.ok((await frame.locator('.page canvas').count()) < 15);
  await t.page.keyboard.press('Control+k');
  await t.page.fill('.palette-input', ':888');
  await t.page.waitForTimeout(120);
  await t.page.keyboard.press('Enter');
  await until(frame, 'page 888', () => viewer.pdfViewer.currentPageNumber === 888);
  assert.deepEqual(t.problems, []);
});

test('opening and closing all day doesn’t pile anything up', async () => {
  t = await launch(['form.pdf']);
  await t.frame();
  await t.answer('open', [t.doc('report.pdf')]);
  const probe = await t.app.context().newCDPSession(t.page);
  const weigh = async () => {
    for (let round = 0; round < 3; round++) await probe.send('HeapProfiler.collectGarbage');
    const { documents, nodes } = await probe.send('Memory.getDOMCounters');
    const { usedSize } = await probe.send('Runtime.getHeapUsage');
    return { documents, nodes, size: usedSize / 1e6 };
  };
  // From inside the window: the test tool itself holds on to every frame it has looked at.
  const round = (count) => t.page.evaluate(async (times) => {
    const wait = async (check) => {
      while (!check()) await new Promise((done) => setTimeout(done, 30));
    };
    for (let time = 0; time < times; time++) {
      document.querySelector('#open').click();
      await wait(() => document.querySelectorAll('.tab').length === 2 && document.querySelector('iframe.active')?.contentDocument.querySelector('.page[data-loaded="true"] .endOfContent'));
      document.querySelector('.tab.active .tab-close').click();
      await wait(() => document.querySelectorAll('.tab').length === 1);
    }
  }, count);
  await round(4);
  const before = await weigh();
  await round(16);
  const now = await weigh();
  assert.ok(now.documents - before.documents <= 2, `${before.documents} → ${now.documents} documents`);
  assert.ok(now.size - before.size < 8, `${before.size} → ${now.size} MB`);
  assert.deepEqual(t.problems, []);
});
