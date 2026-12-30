import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { inspect, openWith, scribble } from './helpers.mjs';

let t;
before(async () => {
  t = await launch();
});
after(() => t?.stop());

const tabs = () => t.page.locator('.tab').count();

test('closing asks about unsaved changes', async () => {
  const original = await fs.readFile(t.doc('report.pdf'));
  await openWith(t, 'report.pdf');
  let frame = await t.frame();
  await scribble(t, frame);
  await t.page.click('.tab.active .tab-close');
  await t.page.click('dialog[open] button:text("Cancel")');
  assert.equal(await tabs(), 1);
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await t.page.click('dialog[open] button:text("Cancel")');
  assert.equal(await tabs(), 1);
  await t.page.click('.tab.active .tab-close');
  await t.page.click('dialog[open] button:text("Don’t save")');
  await t.page.waitForFunction(() => !document.querySelector('.tab'));
  assert.deepEqual(await fs.readFile(t.doc('report.pdf')), original);
  await openWith(t, 'report.pdf');
  frame = await t.frame();
  await scribble(t, frame);
  await t.page.click('.tab.active .tab-close');
  await t.page.click('dialog[open] button:text-is("Save")');
  await t.page.waitForFunction(() => !document.querySelector('.tab'));
  assert.ok((await inspect(t.doc('report.pdf'))).pages[0].kinds.includes('Ink'));
});
