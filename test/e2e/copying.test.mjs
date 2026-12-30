// Copy with source: the selected text as one paragraph, with the file and page it comes from.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before, beforeEach } from 'node:test';
import { PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { openWith, selectText, until } from './helpers.mjs';

const NAME = 'Biology chapter 3.pdf';
let t, frame;

/** Two pages, printed as 12 and 13. */
async function chapter() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const write = (page, lines) => lines.forEach(([text, y]) => page.drawText(text, { x: 56, y, size: 12, font }));
  write(doc.addPage([595, 842]), [['Osmosis is the move-', 780], ['ment of water through a mem-', 764], ['brane.', 748], ['"Diffusion"', 700], ['Cells "drink" this way.', 660], ['The wall keeps the cell', 40]]);
  write(doc.addPage([595, 842]), [['firm and upright.', 800]]);
  doc.catalog.set(PDFName.of('PageLabels'), doc.context.obj({ Nums: [0, { S: 'D', St: 12 }] }));
  return doc.save();
}

const ready = (of) => until(of, 'the document', () => window.viewer?.doc && document.querySelector('#state').hidden && document.querySelector('.page[data-loaded="true"] .textLayer .endOfContent'));
/** Nothing here reaches the real clipboard. */
const stub = (of) => of.evaluate(() => {
  window.copied = [];
  navigator.clipboard.writeText = async (text) => void window.copied.push(text);
});
const copied = (of = frame) => of.evaluate(() => window.copied);
const toast = (of = frame) => of.textContent('#toast');
const selected = (of = frame) => of.evaluate(() => String(document.getSelection()));
const line = (of, text) => of.locator('.textLayer span', { hasText: text }).first().boundingBox();
/** Drag from the start of one line to the end of another. */
async function select(first, last = first, of = frame) {
  const [a, b] = [await line(of, first), await line(of, last)];
  await selectText(t, [a.x + 1, a.y + a.height / 2], [b.x + b.width - 1, b.y + b.height / 2]);
}
const shortcut = () => t.page.keyboard.press('Control+Shift+C');
const nextCopy = (count, of = frame) => until(of, `copy ${count}`, (wanted) => window.copied.length === wanted, count);

before(async () => {
  t = await launch([]);
  await fs.writeFile(t.doc(NAME), await chapter());
  await openWith(t, NAME);
  frame = await t.frame();
});
after(() => t?.stop());
beforeEach(async () => {
  if (!frame) return;
  await frame.evaluate(() => {
    document.getSelection().removeAllRanges();
    document.querySelector('#toast').textContent = '';
    document.querySelector('#container').scrollTop = 0;
  });
  await stub(frame);
});

const WHOLE = `“Osmosis is the movement of water through a membrane.” (${NAME}, p. 12)`;

test('the shortcut copies one readable paragraph with the printed page number', async () => {
  await select('Osmosis', 'brane.');
  await shortcut();
  await nextCopy(1);
  assert.deepEqual(await copied(), [WHOLE]);
  assert.equal(await toast(), 'Copied with source');
  assert.match(await selected(), /^Osmosis[\s\S]*brane\.$/);
});

test('the third button under selected text answers a real click', async () => {
  await select('Osmosis', 'brane.');
  const button = frame.locator('.editToolbar .copyButton');
  await button.waitFor();
  assert.equal(await frame.locator('.editToolbar .buttons button').count(), 3);
  assert.equal(await button.getAttribute('aria-label'), 'Copy with source');
  assert.equal(await button.getAttribute('title'), 'Copy with source');
  const box = await button.boundingBox();
  await t.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await t.page.mouse.down();
  await t.page.waitForTimeout(100);
  await t.page.mouse.up();
  await nextCopy(1);
  assert.deepEqual(await copied(), [WHOLE]);
  assert.match(await selected(), /^Osmosis/);
  await select('Diffusion'); // The bar is built once, with one button of ours.
  await button.waitFor();
  assert.equal(await frame.locator('.editToolbar .buttons button').count(), 3);
});

test('quotation marks are not doubled, and those inside become single', async () => {
  await select('Diffusion');
  await shortcut();
  await nextCopy(1);
  await select('Cells');
  await shortcut();
  await nextCopy(2);
  assert.deepEqual(await copied(), [`"Diffusion" (${NAME}, p. 12)`, `“Cells ‘drink’ this way.” (${NAME}, p. 12)`]);
});

test('a selection over two pages names both, also from the button', async () => {
  await frame.selectOption('#zoom', 'page-actual');
  await frame.waitForTimeout(400);
  await frame.evaluate(() => {
    const second = document.querySelector('.page[data-page-number="2"]');
    document.querySelector('#container').scrollTop = second.offsetTop - 300;
  });
  await until(frame, 'page 2', () => document.querySelector('.page[data-page-number="2"] .endOfContent'));
  await frame.waitForTimeout(300);
  await select('The wall', 'firm and');
  const expected = `“The wall keeps the cell firm and upright.” (${NAME}, pp. 12–13)`;
  await frame.locator('.editToolbar .copyButton').click();
  await nextCopy(1);
  assert.deepEqual(await copied(), [expected]);
  await frame.selectOption('#zoom', 'page-width');
});

test('the More menu keeps the selection, and offers nothing without one', async () => {
  const item = frame.locator('.menu:popover-open button:has-text("Copy with source")');
  await frame.click('#more-menu');
  assert.equal(await item.isDisabled(), true);
  await t.page.keyboard.press('Escape');
  await select('Osmosis', 'brane.');
  await frame.click('#more-menu');
  assert.equal(await item.locator('kbd').textContent(), 'Ctrl+Shift+C');
  await item.click();
  await nextCopy(1);
  assert.deepEqual(await copied(), [WHOLE]);
});

test('with nothing selected, or a failing clipboard, it says so', async () => {
  await frame.click('#container', { position: { x: 5, y: 200 } });
  await shortcut();
  await until(frame, 'an explanation', () => document.querySelector('#toast').textContent === 'Select some text first.');
  assert.deepEqual(await copied(), []);
  await frame.evaluate(() => (navigator.clipboard.writeText = async () => Promise.reject(new Error('no'))));
  await select('Diffusion');
  await shortcut();
  await until(frame, 'the failure', () => document.querySelector('#toast').textContent === 'Blad couldn’t copy that. Try again.');
});

test('it works with another tool in hand, but not while typing in a text box', async () => {
  await select('Diffusion');
  await frame.click('button[data-tool=draw]');
  await until(frame, 'the draw tool', () => viewer.tools.current === 'draw');
  await shortcut();
  await nextCopy(1);
  await frame.click('button[data-tool=text]');
  await until(frame, 'the text tool', () => viewer.tools.current === 'text');
  const page = await frame.locator('.page[data-page-number="1"]').boundingBox();
  await t.page.mouse.click(page.x + page.width * 0.5, page.y + 300);
  await t.page.keyboard.type('my own words');
  await t.page.keyboard.press('Control+a');
  await shortcut();
  await t.page.waitForTimeout(200);
  assert.equal((await copied()).length, 1);
  await t.page.keyboard.press('Escape');
  await t.page.keyboard.press('Escape');
  await frame.click('button[data-tool=select]');
});

test('the F1 list names the shortcut', async () => {
  await t.page.keyboard.press('F1');
  assert.match(await frame.textContent('dialog[open]'), /Copy selected text with its sourceCtrl\+Shift\+C/);
  await t.page.keyboard.press('Escape');
});

test('side by side, each half copies its own selection', async () => {
  await openWith(t, 'report.pdf');
  await t.page.click(`.tab-name:text-is("${NAME}")`);
  await frame.click('#view-menu');
  await frame.click('.menu:popover-open button:has-text("Side by side")');
  await t.page.click('.choices button:has-text("report.pdf")');
  await t.page.waitForSelector('.frames iframe.shown');
  const other = await (await t.page.$('iframe[title="report.pdf"]')).contentFrame();
  await ready(other);
  await t.page.waitForTimeout(500);
  await stub(frame);
  await stub(other);
  await select('Diffusion');
  await select('marker-1', 'marker-1', other); // Takes the keys to the right half.
  await t.page.waitForTimeout(200);
  await shortcut();
  await nextCopy(1, other);
  assert.deepEqual(await copied(other), ['“marker-1” (report.pdf, p. 1)']);
  assert.deepEqual(await copied(), []);
  await other.locator('.editToolbar .copyButton').click();
  await nextCopy(2, other);
  await select('Diffusion');
  await shortcut();
  await nextCopy(1);
  assert.deepEqual(await copied(), [`"Diffusion" (${NAME}, p. 12)`]);
});

test('Ctrl+A in a long document copies nothing rather than only the pages that happen to be drawn', async () => {
  await openWith(t, 'long.pdf');
  const long = await (await t.page.$('iframe[title="long.pdf"]')).contentFrame();
  await ready(long);
  await stub(long);
  await long.focus('#container');
  await t.page.keyboard.press('Control+a');
  await shortcut();
  await until(long, 'the reason', () => document.querySelector('#toast').textContent.includes('too much to quote'));
  assert.deepEqual(await copied(long), []);
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
