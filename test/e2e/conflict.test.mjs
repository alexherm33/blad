import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { inspect, openWith, scribble, until } from './helpers.mjs';

let t;
before(async () => {
  t = await launch();
});
after(() => t?.stop());

test('changes made by another program are not overwritten silently', async () => {
  await openWith(t, 'report.pdf');
  const frame = await t.frame();
  await scribble(t, frame);
  const theirs = await fs.readFile(t.doc('form.pdf'));
  await fs.writeFile(t.doc('report.pdf'), theirs);
  await fs.utimes(t.doc('report.pdf'), new Date(), new Date(Date.now() + 5000));
  await t.page.keyboard.press('Control+s');
  await frame.waitForSelector('dialog[open] h2:text("changed by another program")');
  await frame.click('dialog[open] button:text("Cancel")');
  await until(frame, 'still unsaved', () => viewer.dirty && !document.body.classList.contains('busy'));
  assert.deepEqual(await fs.readFile(t.doc('report.pdf')), theirs);
  await t.answer('save', path.join(t.dir, 'mine.pdf'));
  await t.page.keyboard.press('Control+Shift+S');
  await until(frame, 'the copy to be saved', () => !viewer.dirty);
  assert.match(await t.page.textContent('.tab.active'), /mine\.pdf/);
  assert.equal((await inspect(path.join(t.dir, 'mine.pdf'))).pages.length, 12);
  await t.page.keyboard.press('Control+w');
});
