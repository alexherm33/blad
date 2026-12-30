import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { PDFDocument, PDFHexString, PDFName } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { launch } from './app.mjs';
import { PNG, report } from './fixtures.mjs';
import { chapters, inspect, openWith, save, scribble, settled, titles, until } from './helpers.mjs';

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

/** report.pdf with page numbers of its own: i, ii, 12, 13, … */
async function numbered(pages, nums, password) {
  const doc = await PDFDocument.load(await report(pages));
  // An object of its own, so that it can be read back when the file is encrypted.
  doc.catalog.set(PDFName.of('PageLabels'), doc.context.register(doc.context.obj({ Nums: nums })));
  if (password) doc.encrypt({ userPassword: password, ownerPassword: password, permissions: { modifying: true, documentAssembly: true } });
  return doc.save();
}
async function labelsIn(file, password) {
  const task = pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(file)), password, verbosity: 0 });
  const found = await (await task.promise).getPageLabels();
  await task.destroy();
  return found;
}

test('printed page numbers stay when pages are added', async () => {
  await fs.writeFile(t.doc('numbered.pdf'), await numbered(5, [0, { S: 'r' }, 2, { S: 'D', St: 12 }]));
  await openWith(t, 'numbered.pdf');
  const view = await t.frame();
  const labels = () => view.evaluate(() => viewer.doc.getPageLabels());
  const has = (number) => until(view, `${number} pages`, (wanted) => viewer.doc.numPages === wanted && !document.body.classList.contains('busy'), number);
  const stamps = () => view.locator('#sheets .stamp').allTextContents();
  const addAfter = async (index, total) => {
    await view.click(`#sheets li[data-index="${index}"]`);
    await view.click('#put-in');
    await view.click('.menu:popover-open button:has-text("Add a blank page")');
    await has(total);
  };
  await addAfter(2, 6);
  const now = ['i', 'ii', '12', '12a', '13', '14'];
  assert.deepEqual(await labels(), now);
  assert.deepEqual(await stamps(), now);
  assert.equal(await view.inputValue('#page'), '12a');
  assert.equal(await view.textContent('#sheet-tally'), 'Page 12a');
  await view.fill('#page', '13');
  await view.press('#page', 'Enter');
  assert.equal(await view.evaluate(() => viewer.pdfViewer.currentPageNumber), 5);
  await t.page.keyboard.press('Control+z');
  await has(5);
  assert.deepEqual(await stamps(), ['i', 'ii', '12', '13', '14']);
  await t.page.keyboard.press('Control+y');
  await has(6);
  assert.deepEqual(await labels(), now);

  // Another PDF after the last page: its page gets a letter too.
  await t.answer('open', [t.doc('form.pdf')]);
  await view.click('#sheets li[data-index="5"]');
  await view.click('#put-in');
  await view.click('.menu:popover-open button:has-text("Add PDFs or images")');
  await has(7);
  assert.deepEqual((await labels()).slice(5), ['14', '14a']);

  // Turning, deleting, reading scans, writing anew and copying keep them.
  await view.click('#sheets li[data-index="0"]');
  await view.click('#turn-right');
  await until(view, 'the turn', () => /Turned/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'));
  const kept = [...now, '14a'];
  assert.deepEqual(await labels(), kept);
  const others = await view.evaluate(async () => {
    const { addHiddenText } = await import('./pages.js');
    const { openPdf } = await import('./pdf.js');
    const read = async (bytes) => {
      const task = openPdf(bytes);
      const found = await (await task.promise).getPageLabels();
      await task.destroy();
      return found;
    };
    return [await read(await addHiddenText(await viewer.doc.getData(), [], null)), await read(await viewer.doc.extractPages([{ document: null }]))];
  });
  assert.deepEqual(others, [kept, kept]);
  await view.click('#sheets li[data-index="0"]');
  await t.page.keyboard.press('Delete');
  await has(6);
  assert.deepEqual(await labels(), kept.slice(1));
  await view.click('#sheets li[data-index="0"]');
  await t.page.keyboard.press('Alt+ArrowDown');
  await until(view, 'the move', () => /moved/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'));
  const moved = ['12', 'ii', '12a', '13', '14', '14a'];
  assert.deepEqual(await labels(), moved);
  await save(t, view);
  assert.deepEqual(await labelsIn(t.doc('numbered.pdf')), moved);
  await view.click('#sheets li[data-index="2"]');
  await view.click('#pull-out');
  await t.page.waitForSelector('.tab.active.dirty:has-text("numbered, page")');
  const copy = await t.frame();
  assert.deepEqual(await copy.evaluate(() => viewer.doc.getPageLabels()), ['12a']);
});

test('a protected file keeps its numbers, in any letters, and its password', async () => {
  await fs.writeFile(t.doc('sealed.pdf'), await numbered(3, [0, { S: 'D', P: PDFHexString.fromText('Прил-'), St: 7 }], 'letmein'));
  await openWith(t, 'sealed.pdf');
  await t.page.waitForTimeout(500);
  const asking = await (await t.page.$('iframe.active')).contentFrame();
  await asking.fill('dialog[open] input', 'letmein');
  await t.page.keyboard.press('Enter');
  const view = await t.frame();
  await view.click('#put-in');
  await view.click('.menu:popover-open button:has-text("Add a blank page")');
  await until(view, '4 pages', () => viewer.doc.numPages === 4 && !document.body.classList.contains('busy'));
  await save(t, view);
  assert.deepEqual(await labelsIn(t.doc('sealed.pdf'), 'letmein'), ['Прил-7', 'Прил-7a', 'Прил-8', 'Прил-9']);
  await assert.rejects(labelsIn(t.doc('sealed.pdf')), { name: 'PasswordException' });
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
