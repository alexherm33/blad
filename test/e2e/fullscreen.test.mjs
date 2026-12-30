import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { until } from './helpers.mjs';

let t, frame;
before(async () => {
  t = await launch(['report.pdf']);
  frame = await t.frame();
  // Don't take over the real screen: announce full screen without doing it.
  await t.app.evaluate(({ BrowserWindow }) => {
    const [win] = BrowserWindow.getAllWindows();
    win.setFullScreen = (on) => win.emit(on ? 'enter-full-screen' : 'leave-full-screen');
  });
});
after(() => t?.stop());

test('full screen shows one whole page, keys turn it, Escape goes back', async () => {
  await frame.selectOption('#zoom', '1.5');
  await t.page.keyboard.press('F11');
  await until(frame, 'full screen', () => document.body.classList.contains('presenting'));
  assert.ok(await frame.isHidden('.toolbar'));
  assert.ok(await t.page.isHidden('.titlebar'));
  for (const key of ['ArrowRight', ' ', 'PageDown', 'ArrowLeft']) await t.page.keyboard.press(key);
  await until(frame, 'page 3', () => viewer.pdfViewer.currentPageNumber === 3);
  const page = await (await frame.waitForSelector('.page[data-page-number="3"]')).boundingBox();
  const { innerWidth, innerHeight } = await t.page.evaluate(() => ({ innerWidth, innerHeight }));
  assert.ok(page.x >= 0 && page.y >= 0 && page.x + page.width <= innerWidth && page.y + page.height <= innerHeight, JSON.stringify(page));
  await t.page.keyboard.press('Escape');
  await until(frame, 'the normal window', () => !document.body.classList.contains('presenting'));
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentScale), 1.5);
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentPageNumber), 3);
  assert.ok(await frame.isVisible('.toolbar'));
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
