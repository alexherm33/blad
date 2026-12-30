import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after } from 'node:test';
import { launch } from './app.mjs';
import { drag, inspect, openWith, save, scribble, until } from './helpers.mjs';

let t, frame;
after(() => t?.stop());
const start = async (files, options) => {
  t = await launch(files, options);
  if (files.length) frame = await t.frame();
};
/** Wait for a copy that was made after everything done so far. */
async function copied(count = 1) {
  const pdfs = async () => (await t.copies()).filter((name) => /^[\w-]+\.pdf$/.test(name));
  const stamp = async () => Promise.all((await pdfs()).map(async (name) => (await fs.stat(`${t.dir}/user/recovery/${name}`)).mtimeMs));
  const since = Date.now();
  while (Date.now() - since < 9000) {
    const times = await stamp().catch(() => []);
    if (times.length === count && Math.max(...times) > since) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`No new safety copy. There is: ${(await t.copies()).join()}`);
}
const noCopies = async () => {
  for (let i = 0; i < 40 && (await t.copies()).length; i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(await t.copies(), []);
};
const kinds = async (name, page = 0) => (await inspect(t.doc(name))).pages[page].kinds.filter((kind) => !['Link', 'Popup'].includes(kind)).sort();

test('after a crash, finished and unfinished marks come back', async () => {
  await start(['report.pdf']);
  const original = await fs.readFile(t.doc('report.pdf'));
  await scribble(t, frame);
  await frame.click('[data-kind=box]:not(body)');
  await drag(t, frame, [0.2, 0.76], [0.5, 0.9]);
  await frame.click('[data-kind=pen]:not(body)');
  // Two lines with the pen still in hand: PDF.js has not made a mark of them yet.
  await drag(t, frame, [0.25, 0.8], [0.4, 0.86]);
  await drag(t, frame, [0.55, 0.8], [0.7, 0.86]);
  await copied();
  // Making the copy must not end the drawing: undo still takes back one line, not both.
  await t.page.keyboard.press('Control+z');
  await until(frame, 'one line to go', () => (document.querySelectorAll('svg.draw path')[2]?.getAttribute('d').match(/M/g) ?? []).length === 1);
  await t.page.keyboard.press('Control+y');
  await copied();
  await t.kill();
  assert.deepEqual(await fs.readFile(t.doc('report.pdf')), original, 'the file itself was never touched');

  t = await launch([], { from: t.dir });
  await t.page.waitForSelector('dialog[open] .copies:has-text("report.pdf")');
  if (process.env.BLAD_SHOTS) await t.page.screenshot({ path: `${process.env.BLAD_SHOTS}/recovery.png` });
  await t.page.click('dialog[open] .primary');
  frame = await t.frame();
  await t.page.waitForSelector('.tab.active.dirty:has-text("report.pdf")');
  await save(t, frame);
  assert.deepEqual(await kinds('report.pdf'), ['Ink', 'Ink', 'Ink']);
  const inks = (await inspect(t.doc('report.pdf'))).pages[0].annotations.filter(({ subtype }) => subtype === 'Ink');
  assert.deepEqual(inks.map(({ inkLists }) => inkLists.length).sort(), [1, 1, 2]);
  assert.ok(inks.every(({ color }) => [...color].join() === '198,43,32'));
  const last = inks.find(({ inkLists }) => inkLists.length === 2);
  const [x, y] = last.inkLists[0];
  assert.ok(Math.abs(x / 595.28 - 0.25) < 0.01 && Math.abs(1 - y / 841.89 - 0.8) < 0.01, 'the unfinished line is where it was drawn');
  await noCopies();
});

test('text that was still being typed comes back too', async () => {
  await frame.click('button[data-tool=text]');
  await until(frame, 'the text tool', () => viewer.tools.current === 'text');
  await drag(t, frame, [0.2, 0.93], [0.2, 0.93]);
  await t.page.waitForTimeout(150);
  await t.page.keyboard.type('Half a sentence', { delay: 15 });
  await copied();
  await t.page.keyboard.type(' and more', { delay: 15 });
  assert.match(await frame.textContent('.freeTextEditor .internal'), /Half a sentence and more/, 'the copy did not interrupt the typing');
  await copied();
  await t.kill();
  t = await launch([], { from: t.dir });
  await t.page.click('dialog[open] .primary');
  frame = await t.frame();
  await save(t, frame);
  const text = (await inspect(t.doc('report.pdf'))).pages[0].annotations.find(({ subtype }) => subtype === 'FreeText');
  assert.equal(text.contentsObj.str.trim(), 'Half a sentence and more');
  assert.ok(Math.abs(text.rect[0] / 595.28 - 0.2) < 0.03, `it is in place: ${text.rect}`);
});

test('page changes, form entries and new documents are kept as well', async () => {
  await frame.click('#sheets li[data-index="11"]');
  await frame.click('#remove');
  await until(frame, '11 pages', () => viewer.doc.numPages === 11 && !document.body.classList.contains('busy'));
  await openWith(t, 'form.pdf');
  const form = await t.frame();
  await form.fill('.annotationLayer input[name="person.name"]', 'Ann Peeters');
  await t.page.keyboard.press('Tab');
  await copied(2);
  await t.kill();
  t = await launch(['form.pdf'], { from: t.dir }); // Started again by opening the same file.
  await t.page.waitForSelector('dialog[open] .copies li:nth-child(2)');
  await t.page.click('dialog[open] .primary');
  await t.page.waitForFunction(() => document.querySelectorAll('.tab.dirty').length === 2);
  assert.equal(await t.page.locator('.tab').count(), 2, 'the file that was opened again is not there twice');
  await t.page.click('.tab-name:text-is("form.pdf")');
  frame = await t.frame();
  assert.equal(await frame.inputValue('.annotationLayer input[name="person.name"]'), 'Ann Peeters');
  await t.page.click('.tab-name:text-is("report.pdf")');
  frame = await t.frame();
  assert.equal(await frame.evaluate(() => viewer.doc.numPages), 11);
});

test('copies wait for a decision, and can be deleted', async () => {
  await t.kill();
  t = await launch([], { from: t.dir });
  await t.page.click('dialog[open] button:text-is("Decide later")');
  assert.equal(await t.page.locator('.tab').count(), 0);
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await t.app.waitForEvent('close').catch(() => {});
  t = await launch([], { from: t.dir });
  await t.page.click('dialog[open] button:text-is("Delete the copies")');
  await noCopies();
});

test('closing without saving leaves no copy behind', async () => {
  await openWith(t, 'report.pdf');
  frame = await t.frame();
  await scribble(t, frame, [0.2, 0.45], [0.4, 0.5]); // Away from the lines that are in the file by now.
  await copied();
  await t.page.click('.tab.active .tab-close');
  await t.page.click('dialog[open] button:text("Don’t save")');
  await t.page.waitForFunction(() => !document.querySelector('.tab'));
  await noCopies();
});

test('when only the window crashes, the work is offered back at once', async () => {
  await openWith(t, 'report.pdf');
  frame = await t.frame();
  await scribble(t, frame, [0.2, 0.45], [0.4, 0.5]);
  await copied();
  await t.app.evaluate(({ BrowserWindow, dialog }) => {
    dialog.showErrorBox = (title, text) => (globalThis.said = text);
    BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer();
  });
  await t.app.evaluate(async () => { while (!globalThis.said) await new Promise((resolve) => setTimeout(resolve, 50)); });
  assert.match(await t.app.evaluate(() => globalThis.said), /offers your unsaved changes back/);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  // Playwright loses a page that crashed, so ask the window through the app itself.
  const inWindow = (code) => t.app.evaluate(({ BrowserWindow }, source) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(source), code);
  assert.match(await inWindow('document.querySelector("dialog[open] .copies")?.textContent ?? "no dialog"'), /report\.pdf/);
  await inWindow('document.querySelector("dialog[open] .primary").click()');
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(await inWindow('document.querySelectorAll(".tab.dirty").length'), 1);
});
