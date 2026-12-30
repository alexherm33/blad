import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { titles } from './helpers.mjs';

let t;
before(async () => {
  t = await launch();
});
after(() => t?.stop());

test('files are combined in the chosen order', async () => {
  await t.answer('open', [t.doc('long.pdf'), t.doc('form.pdf'), t.doc('broken.pdf')]);
  await t.page.click('#combine');
  await t.page.click('[aria-label="Move form.pdf up"]');
  await t.page.click('dialog[open] .primary');
  await t.page.waitForSelector('dialog[open] h2:text("Some files were left out")');
  await t.page.click('dialog[open] .primary');
  const frame = await t.frame();
  assert.equal(await frame.evaluate(() => viewer.doc.numPages), 601);
  assert.equal((await titles(frame))[0], 'Registration');
  await t.page.keyboard.press('Control+w');
  await t.page.click('dialog[open] button:text("Don’t save")');
  t.problems.length = 0;
});
