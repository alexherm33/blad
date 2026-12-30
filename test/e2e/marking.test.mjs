import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { PNG } from './fixtures.mjs';
import { drag, inspect, save, until } from './helpers.mjs';

let t, frame;
before(async () => {
  t = await launch(['report.pdf']);
  frame = await t.frame();
  await frame.selectOption('#zoom', 'page-fit');
});
after(() => t?.stop());
const editors = (kind) => frame.locator(`.page[data-page-number="1"] .${kind}`);

test('text is highlighted by selecting it', async () => {
  await frame.click('button[data-tool=highlight]');
  await frame.click('#strip [aria-label=Green]');
  const line = await frame.locator('.page[data-page-number="1"] .textLayer span').nth(4).boundingBox();
  await t.page.mouse.move(line.x + 4, line.y + line.height / 2);
  await t.page.mouse.down();
  await t.page.mouse.move(line.x + line.width - 6, line.y + line.height / 2, { steps: 8 });
  await t.page.mouse.up();
  await editors('highlightEditor').waitFor();
  await until(frame, 'unsaved changes', () => viewer.dirty);
  await t.page.waitForSelector('.tab.dirty');
});

test('a note can be hung on the highlight', async () => {
  await editors('highlightEditor').click({ force: true });
  await frame.click('.editToolbar button.comment');
  await frame.fill('.note-dialog textarea', 'Check this figure');
  // Backspace must edit the note, not delete the highlight under it.
  await t.page.keyboard.press('Backspace');
  await t.page.keyboard.type('e!');
  await frame.click('.note-dialog .primary');
  assert.equal(await editors('highlightEditor').count(), 1);
  await frame.click('[data-panel=notes]');
  await frame.waitForSelector('.note-text:text("Check this figure!")');
  await frame.click('[data-panel=pages]');
});

test('drawing, typing and pictures land on the page', async () => {
  await t.page.keyboard.press('Escape');
  await frame.click('button[data-tool=draw]');
  await until(frame, 'the draw tool', () => viewer.tools.current === 'draw');
  await drag(t, frame, [0.6, 0.72], [0.8, 0.78]);
  await frame.click('button[data-tool=text]');
  await until(frame, 'the text tool', () => viewer.tools.current === 'text');
  const box = await (await frame.$('.page[data-page-number="1"]')).boundingBox();
  await t.page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.86);
  await t.page.waitForTimeout(100);
  await t.page.keyboard.type('Approved v2', { delay: 25 });
  await t.page.keyboard.press('Escape');
  const image = path.join(t.dir, 'dot.png');
  await fs.writeFile(image, PNG);
  await frame.locator('input[type=file]').first().setInputFiles(image);
  await editors('stampEditor').waitFor();
  assert.equal(await editors('inkEditor').count(), 1);
  assert.equal(await editors('freeTextEditor').count(), 1);
});

test('undo and redo work on marks', async () => {
  await t.page.keyboard.press('Control+z');
  await until(frame, 'the image to go', () => !document.querySelector('.stampEditor'));
  await t.page.keyboard.press('Control+y');
  await editors('stampEditor').waitFor();
});

test('everything is in the saved file, for any other reader', async () => {
  await save(t, frame);
  assert.equal(await t.page.locator('.tab.dirty').count(), 0);
  const { pages, info, outline } = await inspect(t.doc('report.pdf'));
  const kinds = pages[0].kinds.filter((kind) => kind !== 'Link' && kind !== 'Popup').sort();
  assert.deepEqual(kinds, ['FreeText', 'Highlight', 'Ink', 'Stamp']);
  const highlight = pages[0].annotations.find(({ subtype }) => subtype === 'Highlight');
  assert.equal(highlight.contentsObj.str, 'Check this figure!');
  assert.deepEqual([...highlight.color], [0x9b, 0xe5, 0x8b]);
  assert.match(pages[0].annotations.find(({ subtype }) => subtype === 'FreeText').contentsObj.str, /Approved v2/);
  assert.equal(info.Title, 'Desk report');
  assert.equal(outline.length, 4);
});

test('more marks after saving are noticed and saved too', async () => {
  await frame.click('button[data-tool=draw]');
  await until(frame, 'the draw tool', () => viewer.tools.current === 'draw');
  await drag(t, frame, [0.3, 0.72], [0.5, 0.78]);
  await frame.click('button[data-tool=select]');
  await until(frame, 'unsaved changes', () => viewer.dirty);
  await save(t, frame);
  const { pages } = await inspect(t.doc('report.pdf'));
  assert.equal(pages[0].kinds.filter((kind) => kind === 'Ink').length, 2);
  assert.equal(pages[0].kinds.filter((kind) => kind === 'Highlight').length, 1);
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
