// Every change after saving must count as unsaved, or closing would throw it away in silence.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { inspect, save, scribble, until } from './helpers.mjs';

let t, frame;
before(async () => {
  t = await launch(['report.pdf']);
  frame = await t.frame();
  await scribble(t, frame);
  await save(t, frame);
});
after(() => t?.stop());
const ink = async () => (await inspect(t.doc('report.pdf'))).pages[0].annotations.find(({ subtype }) => subtype === 'Ink');
const noticed = (what) => until(frame, `${what} to count as a change`, () => viewer.dirty);

test('moving a mark that was already saved', async () => {
  const before = await ink();
  await frame.evaluate(() => viewer.tools.ui.setSelected([...viewer.tools.ui.getEditors(0)][0]));
  assert.equal(await frame.evaluate(() => viewer.dirty), false, 'selecting is not a change');
  await t.page.keyboard.press('Control+ArrowUp');
  await noticed('moving');
  await save(t, frame);
  assert.ok((await ink()).rect[1] > before.rect[1] + 2, 'the new place is in the file');
});

test('undoing and redoing after saving', async () => {
  await t.page.keyboard.press('Control+z');
  await noticed('undoing');
  await save(t, frame);
  await t.page.keyboard.press('Control+y');
  await noticed('redoing');
  await save(t, frame);
});

test('another colour, and a note', async () => {
  await frame.evaluate(() => viewer.tools.ui.setSelected([...viewer.tools.ui.getEditors(0)][0]));
  await frame.click('#strip [aria-label=Blue]');
  await noticed('a colour');
  await save(t, frame);
  assert.deepEqual([...(await ink()).color], [0x1f, 0x4f, 0xa8]);
  await frame.click('.editToolbar button.comment');
  await frame.fill('.note-dialog textarea', 'First');
  await frame.click('.note-dialog .primary');
  await noticed('a note');
  await save(t, frame);
  assert.equal((await ink()).contentsObj.str, 'First');
});

test('undoing a page change that was already saved', async () => {
  await frame.click('#sheets li[data-index="11"]');
  await frame.click('#remove');
  await until(frame, '11 pages', () => viewer.doc.numPages === 11 && !document.body.classList.contains('busy'));
  await save(t, frame);
  await t.page.keyboard.press('Control+z');
  await until(frame, '12 pages', () => viewer.doc.numPages === 12 && !document.body.classList.contains('busy'));
  await noticed('bringing the page back');
  await save(t, frame);
  assert.equal((await inspect(t.doc('report.pdf'))).pages.length, 12);
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
