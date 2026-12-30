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
