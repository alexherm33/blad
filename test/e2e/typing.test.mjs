import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { until } from './helpers.mjs';

let t, frame;
before(async () => {
  t = await launch(['report.pdf']);
  frame = await t.frame();
});
after(() => t?.stop());

test('opening the tool options doesn’t redraw the page under a text box', async () => {
  await frame.selectOption('#zoom', 'page-fit');
  await until(frame, 'page 1 drawn', () => document.querySelector('.page[data-page-number="1"][data-loaded="true"]'));
  await t.page.waitForTimeout(400);
  await frame.evaluate(() => {
    window.scales = 0;
    viewer.eventBus.on('scalechanging', () => window.scales++);
  });
  await frame.click('button[data-tool=text]');
  await until(frame, 'the text tool', () => viewer.tools.current === 'text' && !document.querySelector('#strip').hidden);
  const box = await (await frame.$('.page[data-page-number="1"]')).boundingBox();
  await t.page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.86);
  await t.page.waitForTimeout(80);
  // v, h, d, t and s are tool shortcuts and must stay letters here.
  await t.page.keyboard.type('the vast dishes shed', { delay: 15 });
  assert.equal(await frame.evaluate(() => document.querySelector('.freeTextEditor .internal').innerText), 'the vast dishes shed');
  assert.equal(await frame.evaluate(() => viewer.tools.current), 'text');
  assert.equal(await frame.evaluate(() => window.scales), 0);
});

test('a text box that gets its place between other marks while someone types keeps every letter in order', async () => {
  const words = () => frame.evaluate(() => document.activeElement.innerText.trim());
  const put = async (y) => {
    const box = await frame.locator('.page[data-page-number="1"]').boundingBox();
    await t.page.keyboard.press('Escape');
    await t.page.mouse.click(box.x + box.width * 0.6, box.y + box.height * y);
    await until(frame, 'the cursor in a new box', () => document.activeElement.isContentEditable && !document.activeElement.innerText.trim());
  };
  await put(0.75);
  await t.page.keyboard.type('Below', { delay: 15 });
  await put(0.55);
  await t.page.keyboard.type('Exam', { delay: 15 });
  // On a slow computer PDF.js only gets to this after the first letters.
  const move = () => frame.evaluate(() => viewer.tools.ui.getLayer(0).moveEditorInDOM(viewer.tools.ui.getEditors(0).find(({ div }) => div.contains(document.activeElement))));
  for (const word of [' on', ' Friday']) {
    await move();
    await t.page.keyboard.type(word); // Without waiting.
  }
  assert.equal(await words(), 'Exam on Friday');
  assert.equal(await frame.evaluate(() => viewer.tools.current), 'text');
  const order = await frame.evaluate(() => [...document.querySelectorAll('.page[data-page-number="1"] .freeTextEditor')].map((box) => box.innerText.trim()));
  assert.ok(order.indexOf('Exam on Friday') < order.indexOf('Below'), `in reading order: ${order}`);
  for (let left = 2; left; left--) {
    await t.page.keyboard.press('Escape');
    await t.page.keyboard.press('Control+z');
    await until(frame, 'a box to go', (count) => document.querySelectorAll('.freeTextEditor').length === count, left);
  }
});

test('a page still fits after the window changes size', async () => {
  await frame.click('button[data-tool=select]');
  const scale = () => frame.evaluate(() => viewer.pdfViewer.currentScale);
  const before = await scale();
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 600));
  await until(frame, 'a smaller page', (old) => viewer.pdfViewer.currentScale < old, before);
});

test('colour and size of a selected mark change that mark only', async () => {
  await frame.click('button[data-tool=text]');
  await until(frame, 'the text tool', () => viewer.tools.current === 'text');
  await frame.locator('.freeTextEditor').click();
  await until(frame, 'the mark to be selected', () => document.querySelector('.freeTextEditor.selectedEditor'));
  await frame.click('#strip [aria-label=Blue]');
  const color = () => frame.evaluate(() => getComputedStyle(document.querySelector('.freeTextEditor .internal')).color);
  assert.equal(await color(), 'rgb(31, 79, 168)');
  await t.page.keyboard.press('Escape');
  await t.page.keyboard.press('Escape');
  await frame.click('button[data-tool=select]');
  await frame.click('button[data-tool=text]');
  await until(frame, 'the text tool', () => viewer.tools.current === 'text');
  assert.equal(await frame.getAttribute('#strip [aria-label=Black]', 'aria-checked'), 'true');
  assert.equal(await color(), 'rgb(31, 79, 168)');
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
