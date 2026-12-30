// Files dragged into the window from Windows Explorer.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { launch } from './app.mjs';
import { PNG } from './fixtures.mjs';

let t;
let cdp;
let files;
before(async () => {
  t = await launch([]);
  cdp = await t.page.context().newCDPSession(t.page);
  files = { report: t.doc('report.pdf'), form: t.doc('form.pdf'), text: path.join(t.dir, 'plain.txt'), picture: path.join(t.dir, 'dot.png') };
  await fs.writeFile(files.text, 'No PDF at all');
  await fs.writeFile(files.picture, PNG);
});
after(() => t.stop());

async function drag(names, [x, y], drop = true) {
  const data = { items: [], files: names.map((name) => files[name]), dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', ...(drop ? ['drop'] : [])]) await cdp.send('Input.dispatchDragEvent', { type, x, y, data });
}
const HOME = [500, 300];
const PAGE = [700, 450];
const hint = () => t.page.locator('#drop-hint');
const tabs = () => t.page.locator('[role=tab]').allTextContents().then((all) => all.map((text) => text.trim()));

async function refused() {
  const dialog = t.page.locator('dialog[open]');
  await dialog.waitFor();
  assert.match(await dialog.textContent(), /isn’t a PDF/);
  await t.page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' }).catch(() => dialog.waitFor({ state: 'hidden' }));
}

test('the hint shows during the drag and goes when the file is taken away again', async () => {
  await drag(['report'], HOME, false);
  await hint().waitFor();
  await hint().waitFor({ state: 'hidden' });
  assert.deepEqual(await tabs(), []);
});

test('a file that isn’t a PDF gets a clear answer', async () => {
  await drag(['text'], HOME);
  await refused();
});

test('several PDFs open together, and one that is open already is not opened twice', async () => {
  await drag(['report', 'form'], HOME);
  await t.frame();
  await t.page.locator('[role=tab]').nth(1).waitFor();
  assert.deepEqual((await tabs()).sort(), ['form.pdf', 'report.pdf']);
  assert.equal(await hint().isVisible(), false);
  await drag(['report'], PAGE);
  const report = await t.page.waitForSelector('[role=tab][aria-selected=true]:has-text("report.pdf")');
  assert.ok(report);
  assert.equal((await tabs()).length, 2);
});

test('on a document, a picture lands on the page and another file gets a clear answer', async () => {
  const frame = await t.frame();
  await drag(['text'], PAGE);
  await refused();
  await drag(['picture'], PAGE);
  await frame.locator('.stampEditor').waitFor();
  assert.equal((await tabs()).length, 2);
  assert.equal(await t.page.evaluate(() => location.pathname), '/index.html');
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
