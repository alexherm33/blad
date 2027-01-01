// The small bar that appears with selected text: a note, or only a highlight.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { launch } from './app.mjs';
import { inspect, save, selectText, until } from './helpers.mjs';

let t, frame;
before(async () => {
  t = await launch(['report.pdf']);
  frame = await t.frame();
});
after(() => t?.stop());
beforeEach(async () => {
  await frame.evaluate(() => viewer.tools.current !== 'select' && viewer.tools.use('select'));
  await until(frame, 'reading', () => viewer.tools.current === 'select');
});

const BAR = '.textLayer .editToolbar';
/** Select most of a line of text, and wait for the bar. */
async function pick(line) {
  const box = await frame.locator('.page[data-page-number="1"] .textLayer > span').nth(line).boundingBox();
  const y = box.y + box.height / 2;
  await selectText(t, [box.x + 20, y], [box.x + box.width - 5, y]);
  await frame.locator(BAR).waitFor();
}
const marks = () => frame.evaluate(() => [...viewer.tools.ui.getEditors(0)].map((mark) => mark.comment?.text ?? ''));
async function write(text) {
  await frame.locator('.note-dialog').waitFor();
  await t.page.keyboard.type(text);
  await frame.click('.note-dialog .primary');
  await frame.locator('.note-dialog').waitFor({ state: 'hidden' });
}

test('the note button marks the selected text and lets you write', async () => {
  await pick(4);
  await frame.click(`${BAR} .commentButton`);
  await write('Written with the mouse');
  assert.deepEqual(await marks(), ['Written with the mouse']);
});

test('the bar has the colours of the theme, also on a white page', async () => {
  await pick(4);
  const colours = () => frame.evaluate((bar) => {
    const probe = document.body.appendChild(Object.assign(document.createElement('i'), { style: 'background: var(--bar); color: var(--ink)' }));
    const of = (element) => { const { backgroundColor, color } = getComputedStyle(element); return [backgroundColor, color]; };
    const [there, wanted] = [[getComputedStyle(document.querySelector(bar)).backgroundColor, getComputedStyle(document.querySelector(`${bar} .commentButton`), '::before').backgroundColor], of(probe)];
    probe.remove();
    return { there, wanted };
  }, BAR);
  const before = await frame.evaluate(() => document.documentElement.dataset.theme);
  const seen = new Set();
  for (const theme of ['neon', 'paper', 'black']) {
    await frame.evaluate((id) => (document.documentElement.dataset.theme = id), theme);
    const { there, wanted } = await colours();
    assert.deepEqual(there, wanted, theme);
    seen.add(there[0]);
  }
  assert.equal(seen.size, 3);
  await frame.evaluate((id) => (document.documentElement.dataset.theme = id), before);
});

test('the same with the keyboard', async () => {
  await pick(6);
  await frame.focus(`${BAR} .commentButton`);
  await t.page.keyboard.press('Enter');
  await write('Written with the keyboard');
  assert.deepEqual(await marks(), ['Written with the mouse', 'Written with the keyboard']);
});

test('the highlight button only marks the text, and a note can follow', async () => {
  await pick(8);
  await frame.click(`${BAR} .highlightButton`);
  await until(frame, 'a third mark', () => [...viewer.tools.ui.getEditors(0)].length === 3);
  assert.equal(await frame.locator('.note-dialog').isVisible(), false);
  await frame.click('.selectedEditor .editToolbar button.comment');
  await write('Added later');
  assert.deepEqual(await marks(), ['Written with the mouse', 'Written with the keyboard', 'Added later']);
});

test('the notes are in the list and in the file', async () => {
  await frame.click('[data-panel=notes]');
  await until(frame, 'three notes', () => ['with the mouse', 'with the keyboard', 'Added later'].every((text) => document.querySelector('#rail').innerText.includes(text)));
  await save(t, frame);
  const { annotations } = (await inspect(t.doc('report.pdf'))).pages[0];
  assert.deepEqual(annotations.filter(({ subtype }) => subtype === 'Highlight').map(({ contentsObj }) => contentsObj.str), ['Written with the mouse', 'Written with the keyboard', 'Added later']);
});

test('a click beside the bar still lets go of the text', async () => {
  await pick(10);
  const box = await frame.locator(BAR).boundingBox();
  await t.page.mouse.click(box.x + box.width + 60, box.y + box.height + 60);
  await frame.locator(BAR).waitFor({ state: 'detached' });
  assert.equal(await frame.evaluate(() => String(getSelection())), '');
  assert.deepEqual(t.problems, []);
});

test('a mark for a page that is gone gives a message, one for a page drawn anew arrives', async () => {
  const add = () => frame.evaluate(() => window.old.createAndAddNewEditor({ x: 0, y: 0 }, false, { boxes: [{ x: 0.2, y: 0.5, width: 0.2, height: 0.02 }], text: 'late' }) !== null);
  await frame.evaluate(() => viewer.tools.use('marker'));
  await frame.evaluate(() => (window.old = viewer.tools.ui.getLayer(0)));
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 12));
  // PDF.js clears pages that are far away.
  await frame.evaluate(() => viewer.pdfViewer.getPageView(0).reset());
  await until(frame, 'the first page to go', () => !window.old.div);
  assert.equal(await add(), false);
  await until(frame, 'a message', () => /Try again once the page is shown/.test(document.querySelector('#toast').textContent));
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await until(frame, 'the first page to be drawn again', () => viewer.tools.ui.getLayer(0)?.div && viewer.tools.ui.getLayer(0) !== window.old);
  const before = await frame.evaluate(() => [...viewer.tools.ui.getEditors(0)].length);
  assert.equal(await add(), true);
  assert.equal(await frame.evaluate(() => [...viewer.tools.ui.getEditors(0)].length), before + 1);
});

test('a page change while a note is open does no harm', async () => {
  await pick(12);
  await frame.click(`${BAR} .commentButton`);
  await frame.locator('.note-dialog').waitFor();
  await frame.evaluate(() => document.querySelector('#turn-right').click());
  await until(frame, 'the page to turn', () => /Turned/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'));
  await frame.locator('.note-dialog').waitFor({ state: 'hidden' });
  await frame.waitForTimeout(100);
  assert.deepEqual(t.problems, []);
});

test('a text box is in the list at once, not only after opening the file again', async () => {
  const listed = (text, there = true) => until(frame, `“${text}” ${there ? 'in' : 'out of'} the list`, ([words, wanted]) => document.querySelector('#notes-list').innerText.includes(words) === wanted, [text, there]);
  await frame.click('[data-panel=notes]');
  await frame.evaluate(() => viewer.tools.use('text'));
  await until(frame, 'the text tool', () => viewer.tools.current === 'text' && document.querySelector('.page[data-page-number="1"] .annotationEditorLayer.freetextEditing'));
  const { x, y, width, height } = await frame.locator('.page[data-page-number="1"]').boundingBox();
  await t.page.mouse.click(x + width * 0.6, y + Math.min(height, 700) * 0.8);
  await until(frame, 'the box', () => document.activeElement.isContentEditable);
  await t.page.keyboard.type('Exam on Friday');
  await t.page.keyboard.press('Escape');
  await listed('Exam on Friday');
  await t.page.keyboard.press('Control+z');
  await listed('Exam on Friday', false);
  await t.page.keyboard.press('Control+y');
  await listed('Exam on Friday');
  assert.deepEqual(t.problems, []);
});
