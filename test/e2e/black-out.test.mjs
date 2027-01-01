// Black out: boxes over private details, and a copy in which they are really gone.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before } from 'node:test';
import { begin, blackIn, boxes, dialog, offer, over, press, saved, start, wordsIn } from './dossier.mjs';
import { inspect, settled, until } from './helpers.mjs';

let t, frame;
before(async () => ({ t, frame } = await begin()));
after(() => t?.stop());

test('without boxes there is nothing to save, and the question comes with the first', async () => {
  await start(frame);
  assert.deepEqual(await frame.locator('#blacking button').allTextContents(), ['Close']);
  await over(t, frame, 'Name: Marie Peeters');
  assert.deepEqual(await frame.locator('#blacking button').allTextContents(), ['Remove all', 'Close', 'Save a blacked-out copy…']);
});

test('leaving says that nothing is blacked out yet, and the boxes wait', async () => {
  await t.page.keyboard.press('Escape');
  await t.page.keyboard.press('Escape');
  await until(frame, 'the warning', () => /Nothing is blacked out yet/.test(document.querySelector('#toast').textContent));
  assert.equal(await frame.locator('.black-out').first().isVisible(), false);
  await start(frame);
  assert.equal(await boxes(frame), 1);
  assert.equal(await frame.locator('.black-out .box').first().isVisible(), true);
});

test('undo, redo and Delete are about the boxes', async () => {
  await over(t, frame, 'Number 0470123456');
  await t.page.keyboard.press('Control+z');
  assert.equal(await boxes(frame), 1);
  await t.page.keyboard.press('Control+y');
  assert.equal(await boxes(frame), 2);
  await frame.click('.black-out .box:nth-child(2) .box-face');
  await t.page.keyboard.press('Delete');
  assert.equal(await boxes(frame), 1);
  await t.page.keyboard.press('Control+z');
  assert.equal(await boxes(frame), 2);
});

test('it warns that the name is also on another page, and going back keeps the boxes', async () => {
  await frame.click('#blacking .primary');
  const text = await (await dialog(frame)).textContent();
  assert.match(text, /Page 1 becomes a picture/);
  assert.match(text, /“Marie Peeters” on page 3/);
  assert.doesNotMatch(text, /0470123456/);
  await press(frame, 'Go back');
  await settled(frame);
  assert.equal(await boxes(frame), 2);
});

test('Ctrl+S makes the copy as well, and the document itself stays as it is', async () => {
  await over(t, frame, 'Signed by Marie Peeters', 3);
  const original = await fs.readFile(t.doc('letter.pdf'));
  const out = t.doc('letter, blacked out.pdf');
  await offer(t, out);
  await t.page.keyboard.press('Control+s');
  const text = await (await dialog(frame)).textContent();
  assert.match(text, /Pages 1, 3 become pictures/);
  assert.doesNotMatch(text, /still be read/);
  await press(frame, 'Save…');
  await saved(frame);
  assert.equal(await t.app.evaluate(() => global.offered), out);
  assert.deepEqual(await fs.readFile(t.doc('letter.pdf')), original);
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  assert.equal(await boxes(frame), 0);

  const { pages, info, fields } = await inspect(out);
  assert.deepEqual(pages.map(({ text: words }) => words.replace(/\s+/g, ' ').trim()), ['', 'Turned page Born in Oostende', '']);
  assert.equal(pages[1].rotate, 90);
  assert.deepEqual([info.Title, fields], [undefined, null]);
  const words = await wordsIn(out);
  for (const secret of ['Marie', 'Peeters', '0470123456', 'Kerkstraat', 'Dossier', 'street']) assert.equal(words.includes(secret), false, secret);
  assert.equal(words.includes('Oostende'), true);
  // The box of page 1 is where the name was: 740 - 60 from below, in a page of 842 high.
  const area = await blackIn(out, 1);
  assert.ok(Math.abs(area.left - 58) < 6 && Math.abs(area.top - 146) < 10 && area.bottom > 211 && area.bottom < 235, JSON.stringify(area));
});

test('the copy opens from the message, and can be made searchable again', async () => {
  await frame.click('#toast button');
  await t.page.waitForSelector('.tab.active:has-text("blacked out")');
  const copy = await t.frame();
  assert.equal(await copy.evaluate(() => viewer.doc.numPages), 3);
  await t.page.keyboard.press('Control+w');
  await t.page.waitForSelector('.tab:has-text("blacked out")', { state: 'detached' });
  await t.page.click('.tab:has-text("letter.pdf")');
  frame = await t.frame();
});

test('nothing went wrong in the window', () => assert.deepEqual(t.problems, []));
