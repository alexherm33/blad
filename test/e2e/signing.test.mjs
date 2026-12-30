import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { inspect, save, until } from './helpers.mjs';

let t, frame;
before(async () => {
  t = await launch(['form.pdf']);
  frame = await t.frame();
});
after(() => t?.stop());
const placed = () => frame.locator('.signatureEditor');

test('a typed signature is put on the page and kept', async () => {
  await frame.click('button[data-tool=sign]');
  await frame.click('#strip button:text("New signature")');
  await frame.click('.signature-dialog [role=tab]:text("Type")');
  await frame.fill('.typed', 'Robin Example');
  await frame.click('.signature-dialog .primary');
  await placed().first().waitFor();
  await frame.waitForSelector('.signature-slot svg path');
  const { width, height } = await placed().first().boundingBox();
  assert.ok(width > 60 && height > 20, `signature is ${width} × ${height}`);
});

test('a drawn signature works too, and can be one-off', async () => {
  await frame.click('#strip button:text("New signature")');
  const pad = await frame.locator('.pad').boundingBox();
  await t.page.mouse.move(pad.x + 60, pad.y + 120);
  await t.page.mouse.down();
  for (let step = 1; step <= 30; step++) await t.page.mouse.move(pad.x + 60 + step * 12, pad.y + 110 + Math.sin(step / 2) * 45);
  await t.page.mouse.up();
  await frame.uncheck('.signature-dialog .check input');
  await frame.click('.signature-dialog .primary');
  await until(frame, 'two signatures', () => document.querySelectorAll('.signatureEditor').length === 2);
  assert.equal(await frame.locator('.signature-slot').count(), 1);
});

test('signatures are saved in the file', async () => {
  await save(t, frame);
  const { pages } = await inspect(t.doc('form.pdf'));
  assert.equal(pages[0].kinds.filter((kind) => kind !== 'Widget').length, 2);
});

test('the kept signature is encrypted on disk and offered again', async () => {
  await t.page.waitForTimeout(600);
  const raw = await fs.readFile(path.join(t.dir, 'user', 'settings.json'), 'utf8');
  assert.ok(JSON.parse(raw).signatures.length > 100);
  assert.ok(!raw.includes('curves'));
  await t.answer('open', [t.doc('report.pdf')]);
  await t.page.keyboard.press('Control+o');
  await t.page.waitForSelector('.tab.active:has-text("report.pdf")');
  const other = await t.frame();
  await other.click('button[data-tool=sign]');
  await other.click('.signature');
  await other.locator('.signatureEditor').waitFor();
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
