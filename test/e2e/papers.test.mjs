// Note pages: lined or squared paper to write on, next to the pages of a document.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFArray, PDFDocument, decodePDFRawStream } from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { inspect, openWith, save, scribble, settled, until } from './helpers.mjs';

let t, frame;
const sheet = (index) => frame.locator(`#sheets li[data-index="${index}"]`);
const count = (number) => until(frame, `${number} pages`, (wanted) => viewer.doc.numPages === wanted && !document.body.classList.contains('busy'), number);
const size = (number) => frame.evaluate(async (at) => {
  const { width, height } = (await viewer.doc.getPage(at)).getViewport({ scale: 1 });
  return [Math.round(width), Math.round(height)];
}, number);
const item = (text) => frame.locator(`.menu:popover-open button:has-text("${text}")`);
async function ask() {
  await frame.click('#more-menu');
  await item('Add a note page…').click();
  await frame.waitForSelector('dialog[open] .paper-tiles');
}
const checked = () => frame.evaluate(() => document.querySelector('input[name=paper]:checked').value);
async function add(paper) {
  const before = await frame.evaluate(() => viewer.doc.numPages);
  await ask();
  if (paper) await frame.click(`.theme-tile:has(input[value=${paper}])`);
  await frame.click('dialog[open] .primary');
  await count(before + 1);
}
/** How many lines a saved page draws: one "move to" for each. */
async function lines(file, number, password) {
  const doc = await PDFDocument.load(await fs.readFile(file), password ? { password } : {});
  const contents = doc.getPage(number - 1).node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => doc.context.lookup(ref)) : [contents];
  const text = streams.map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString()).join('\n');
  return { lines: text.match(/ m$/gm)?.length ?? 0, strokes: text.match(/^S$/gm)?.length ?? 0 };
}

before(async () => {
  t = await launch(['report.pdf']);
  frame = await t.frame();
});
after(() => t?.stop());

test('the dialog works with the keyboard and the page comes after the current one', async () => {
  await ask();
  assert.equal(await frame.textContent('dialog[open] h2'), 'Add a note page');
  assert.equal(await frame.textContent('dialog[open] p'), 'It comes after page 1.');
  assert.equal(await checked(), 'lined');
  assert.equal(await frame.evaluate(() => document.activeElement.value), 'lined');
  await t.page.keyboard.press('Escape');
  await frame.waitForSelector('dialog:not(.note-dialog)', { state: 'detached' });
  assert.equal(await frame.evaluate(() => viewer.doc.numPages), 12);
  await ask();
  await t.page.keyboard.press('ArrowRight');
  assert.equal(await checked(), 'squared');
  await t.page.keyboard.press('ArrowLeft');
  await t.page.keyboard.press('Enter');
  await count(13);
  assert.equal(await frame.textContent('#toast'), 'Added a note pageUndo');
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentPageNumber), 2);
  assert.deepEqual(await size(2), [595, 842]);
  await frame.click('#toast button');
  await count(12);
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
});

test('it takes the shown size of a landscape and a turned page', async () => {
  await sheet(3).click();
  await add('squared');
  assert.deepEqual(await size(5), [842, 595]);
  await t.page.keyboard.press('Control+z');
  await count(12);
  await sheet(1).click();
  await frame.click('#turn-right');
  await until(frame, 'the turn', () => /Turned/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'));
  await ask();
  assert.equal(await checked(), 'squared'); // The last choice.
  await frame.click('dialog[open] .primary');
  await count(13);
  assert.deepEqual(await size(3), [842, 595]);
  assert.equal(await frame.evaluate(async () => (await viewer.doc.getPage(3)).rotate), 0);
  await t.page.keyboard.press('Control+z');
  await count(12);
  await t.page.keyboard.press('Control+z');
  await count(12);
});

test('the rail’s menus offer it too', async () => {
  await frame.click('#put-in');
  await item('Add a note page…').click();
  await frame.click('dialog[open] .button:text-is("Cancel")');
  await sheet(0).click({ button: 'right' });
  await item('Add a note page after…').click();
  await frame.click('dialog[open] .button:text-is("Cancel")');
  assert.equal(await frame.evaluate(() => viewer.doc.numPages), 12);
});

test('lines are drawn into the page, and it can be written on', async () => {
  await sheet(0).click();
  await add('lined');
  await sheet(2).click();
  await add('squared');
  assert.equal(await frame.evaluate(async () => (await (await viewer.doc.getPage(2)).getTextContent()).items.length), 0);
  await frame.selectOption('#zoom', 'page-fit');
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 2));
  await frame.waitForTimeout(500);
  await frame.click('button[data-tool=draw]');
  await until(frame, 'the draw tool', () => viewer.tools.current === 'draw');
  const box = await frame.locator('.page[data-page-number="2"]').boundingBox();
  await t.page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await t.page.waitForTimeout(50);
  await t.page.mouse.down();
  await t.page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 8 });
  await t.page.mouse.up();
  await t.page.keyboard.press('Escape');
  await t.page.keyboard.press('Escape');
  await save(t, frame);
  const saved = await inspect(t.doc('report.pdf'));
  assert.deepEqual(saved.pages[1].kinds, ['Ink']);
  assert.deepEqual(saved.pages[3].kinds, []);
  assert.deepEqual(await lines(t.doc('report.pdf'), 2), { lines: 35, strokes: 1 });
  assert.deepEqual(await lines(t.doc('report.pdf'), 4), { lines: 103, strokes: 1 });
});

test('a very large or small page gets spacing to match', async () => {
  const counts = await frame.evaluate(async () => {
    const { notePdf } = await import('./pages.js');
    const { PDFDocument } = await import('/pdf-lib/dist/pdf-lib.esm.min.js');
    const { decodePDFRawStream, PDFArray } = await import('/pdf-lib/dist/pdf-lib.esm.min.js');
    const found = [];
    for (const [width, height] of [[595.28, 841.89], [2381.12, 3367.56], [148.82, 210.47]]) {
      const doc = await PDFDocument.load(await notePdf(width, height, 'squared'));
      const contents = doc.getPage(0).node.Contents();
      const stream = contents instanceof PDFArray ? doc.context.lookup(contents.get(0)) : contents;
      found.push(new TextDecoder().decode(decodePDFRawStream(stream).decode()).match(/ m$/gm).length);
    }
    return found;
  });
  for (const found of counts) assert.ok(Math.abs(found - 103) <= 2, String(counts));
});

test('the choice is remembered after a restart', async () => {
  await t.page.waitForTimeout(800);
  await t.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  const { dir } = t;
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'user', 'settings.json'), 'utf8')).paper, 'squared');
  t = await launch(['report.pdf'], { from: dir });
  frame = await t.frame();
  await ask();
  assert.equal(await checked(), 'squared');
  await t.page.keyboard.press('Escape');
});

test('what is filled into a form stays', async () => {
  await openWith(t, 'form.pdf');
  frame = await t.frame();
  await frame.fill('input[name="person.name"]', 'Ada');
  await add('lined');
  await save(t, frame);
  const saved = await inspect(t.doc('form.pdf'));
  assert.equal(saved.pages.length, 2);
  assert.equal(saved.pages[0].annotations.find(({ fieldName }) => fieldName === 'person.name').fieldValue, 'Ada');
});

test('a protected file gets one and stays protected', async () => {
  await openWith(t, 'secret.pdf');
  await t.page.waitForTimeout(500);
  const locked = await (await t.page.$('iframe.active')).contentFrame();
  await locked.fill('dialog[open] input', 'letmein');
  await t.page.keyboard.press('Enter');
  frame = await t.frame();
  await add('lined');
  await settled(frame);
  await save(t, frame);
  const saved = await inspect(t.doc('secret.pdf'), 'letmein');
  assert.equal(saved.pages.length, 6);
  await assert.rejects(inspect(t.doc('secret.pdf')), { name: 'PasswordException' });
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
