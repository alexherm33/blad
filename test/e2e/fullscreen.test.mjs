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

const presenting = (view) => until(view, 'full screen', () => document.body.classList.contains('presenting'));
const normal = () => t.page.waitForFunction(() => !document.body.classList.contains('fullscreen'));
const shown = async (name) => (await t.page.waitForSelector(`iframe.active[title="${name}"]`)).contentFrame();

/** As helpers.openWith, but in full screen there are no tabs to wait for. */
const openWith = async (t, name) => {
  await t.answer('open', [t.doc(name)]);
  await t.page.keyboard.press('Control+o');
};

test('what is opened in full screen is presented too, and there is always a way back', async () => {
  for (const open of [(name) => openWith(t, name), (name) => t.app.evaluate(({ app }, file) => app.emit('second-instance', {}, ['blad', file], process.cwd()), t.doc(name))]) {
    await t.page.keyboard.press('F11');
    await presenting(frame);
    await open('form.pdf');
    const form = await shown('form.pdf');
    await presenting(form);
    await t.page.keyboard.press('Escape');
    await normal();
    assert.ok(await form.isVisible('.toolbar'));
    await t.page.keyboard.press('Control+w');
    await shown('report.pdf');
  }

  // A password is asked first, and then the pages are presented.
  await t.page.keyboard.press('F11');
  await openWith(t, 'secret.pdf');
  const secret = await shown('secret.pdf');
  await secret.fill('dialog[open] input[type=password]', 'letmein');
  await t.page.keyboard.press('Enter');
  await presenting(secret);
  // A damaged file has no page to present, but Escape still works.
  await openWith(t, 'broken.pdf');
  const broken = await shown('broken.pdf');
  await broken.waitForSelector('.failed #state button');
  await broken.focus('.failed #state button');
  await t.page.keyboard.press('Escape');
  await normal();
  t.problems.length = 0; // The damaged file is logged.

  // Closing the last document leaves full screen: the home screen has no way out of it.
  await t.page.keyboard.press('F11');
  for (let left = 3; left; left--) {
    await t.page.keyboard.press('Control+w');
    await t.page.waitForFunction((count) => document.querySelectorAll('.tab').length < count, left);
  }
  await normal();
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
