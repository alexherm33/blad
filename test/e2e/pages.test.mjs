import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { PNG } from './fixtures.mjs';
import { chapters, inspect, save, scribble, settled, titles, until } from './helpers.mjs';

let t, frame;
const count = (number) => until(frame, `${number} pages`, (wanted) => viewer.doc.numPages === wanted && !document.body.classList.contains('busy'), number);
const sheet = (index) => frame.locator(`#sheets li[data-index="${index}"]`);
before(async () => {
  t = await launch(['report.pdf']);
  frame = await t.frame();
});
after(() => t?.stop());

test('selected pages are deleted, and undo brings them back', async () => {
  await sheet(1).click();
  await sheet(3).click({ modifiers: ['Shift'] });
  assert.equal(await frame.textContent('#sheet-tally'), '3 pages');
  await t.page.keyboard.press('Delete');
  await count(9);
  assert.deepEqual((await titles(frame)).slice(0, 3), chapters(1, 5, 6));
  await frame.click('.toast button');
  await count(12);
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  await sheet(11).click();
  await frame.click('#remove');
  await count(11);
  await t.page.keyboard.press('Control+z');
  await count(12);
});

test('clicks during a page change never act on the wrong page', async () => {
  await sheet(1).click();
  await frame.click('#remove');
  await count(11);
  // Chapter 2 is about to return, so the selected sheet is about to be another page.
  await frame.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true }));
    document.querySelector('#remove').click();
    document.querySelector('#sheets li[data-index="6"]').click();
  });
  await t.page.waitForTimeout(600);
  await settled(frame);
  assert.deepEqual(await titles(frame), chapters(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12));
  assert.equal(await frame.textContent('#sheet-tally'), `Page ${await frame.evaluate(() => viewer.pdfViewer.currentPageNumber)}`);
});

test('pages move with the keyboard and by dragging', async () => {
  await sheet(0).click();
  await t.page.keyboard.press('Alt+ArrowDown');
  await until(frame, 'the move', () => viewer.dirty && !document.body.classList.contains('busy'));
  assert.deepEqual((await titles(frame)).slice(0, 3), chapters(2, 1, 3));
  await sheet(0).dragTo(sheet(2), { targetPosition: { x: 60, y: 120 } });
  await until(frame, 'the drop', () => /moved/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'));
  await t.page.waitForTimeout(300);
  await settled(frame);
  assert.deepEqual((await titles(frame)).slice(0, 4), chapters(1, 3, 2, 4));
});

test('pages turn, and the file on disk agrees after saving', async () => {
  await sheet(1).click();
  await frame.click('#turn-right');
  await until(frame, 'the turn', () => /Turned/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'));
  await save(t, frame);
  const saved = await inspect(t.doc('report.pdf'));
  assert.deepEqual(saved.pages.slice(0, 4).map(({ title }) => title), chapters(1, 3, 2, 4));
  assert.deepEqual(saved.pages.slice(0, 4).map(({ rotate }) => rotate), [0, 90, 0, 0]);
  assert.equal(saved.outline.length, 4);
  assert.equal(saved.info.Title, 'Desk report');
});

test('marks made before a page change are kept', async () => {
  await sheet(0).click();
  await scribble(t, frame);
  await sheet(11).click();
  await frame.click('#remove');
  await count(11);
  await save(t, frame);
  const saved = await inspect(t.doc('report.pdf'));
  assert.equal(saved.pages[0].kinds.filter((kind) => kind === 'Ink').length, 1);
});

test('blank pages, pictures and other PDFs can be added', async () => {
  await sheet(0).click();
  await frame.click('#put-in');
  await frame.click('.menu:popover-open button:has-text("Add a blank page")');
  await count(12);
  assert.deepEqual((await titles(frame)).slice(0, 3), chapters(1, null, 3));
  const image = path.join(t.dir, 'dot.png');
  await fs.writeFile(image, PNG);
  await t.answer('open', [t.doc('form.pdf'), image]);
  await sheet(0).click();
  await frame.click('#put-in');
  await frame.click('.menu:popover-open button:has-text("Add PDFs or images")');
  await count(14);
  const now = await titles(frame);
  assert.deepEqual([now[0], now[1], now[2], now[3], now[4]], ['Chapter 1', 'Registration', '', '', 'Chapter 3']);
});

test('pages are copied to a new document', async () => {
  await sheet(0).click();
  await sheet(4).click({ modifiers: ['Control'] });
  await frame.click('#pull-out');
  await t.page.waitForSelector('.tab.active.dirty:has-text("report, page 1, 5.pdf")');
  const copy = await t.frame();
  assert.deepEqual(await titles(copy), chapters(1, 3));
  const target = path.join(t.dir, 'copy');
  await t.answer('save', target);
  await t.page.keyboard.press('Control+s');
  await until(copy, 'the copy to be saved', () => !viewer.dirty);
  assert.equal((await inspect(`${target}.pdf`)).pages.length, 2);
});

test('the last page can’t be deleted', async () => {
  const copy = await t.frame();
  await copy.click('#sheets li[data-index="0"]');
  await t.page.keyboard.press('Control+a');
  await t.page.keyboard.press('Delete');
  await until(copy, 'an explanation', () => /at least one page/.test(document.querySelector('#toast').textContent));
  assert.equal(await copy.evaluate(() => viewer.doc.numPages), 2);
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
