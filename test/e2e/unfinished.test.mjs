import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { inspect, save, scribble, until } from './helpers.mjs';

let t, frame;
before(async () => {
  t = await launch(['report.pdf']);
  frame = await t.frame();
});
after(() => t?.stop());
const marks = async (kind) => (await inspect(t.doc('report.pdf'))).pages[0].annotations.filter(({ subtype }) => subtype === kind);

test('a drawing is saved while the pen is still in hand', async () => {
  await scribble(t, frame);
  await save(t, frame);
  const [ink, ...others] = await marks('Ink');
  assert.equal(others.length, 0);
  assert.deepEqual([...ink.color], [0xc6, 0x2b, 0x20]); // The red chosen in the strip.
});

test('a second drawing right after saving is not lost', async () => {
  await scribble(t, frame, [0.2, 0.7], [0.4, 0.78]);
  await save(t, frame);
  assert.equal((await marks('Ink')).length, 2);
});

test('text is saved while the cursor is still in it', async () => {
  await frame.click('button[data-tool=select]');
  await until(frame, 'the select tool', () => viewer.tools.current === 'select');
  await frame.click('button[data-tool=text]');
  await until(frame, 'the text tool', () => viewer.tools.current === 'text');
  const box = await (await frame.$('.page[data-page-number="1"]')).boundingBox();
  await t.page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.86);
  await t.page.waitForTimeout(100);
  await t.page.keyboard.type('Half a sentence', { delay: 25 });
  await until(frame, 'unsaved changes', () => viewer.dirty);
  await save(t, frame);
  assert.match((await marks('FreeText'))[0].contentsObj.str, /Half a sentence/);
});
