// Text boxes with letters outside the standard set of a PDF are in the file as they are on screen.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before } from 'node:test';
import { PDFDocument, PDFName, degrees } from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { inspect, openWith, save, settled, until } from './helpers.mjs';

const TEXT = 'x ≤ 5, Δt, H₂O, привет\n\nשלום עולם\nα 😀 end';
let t, frame;
const press = (key) => t.page.keyboard.press(key);

before(async () => {
  t = await launch([]);
  const turned = await PDFDocument.load(await fs.readFile(t.doc('report.pdf')));
  turned.getPage(0).setRotation(degrees(90));
  await fs.writeFile(t.doc('turned.pdf'), await turned.save());
  await fs.copyFile(t.doc('report.pdf'), t.doc('plain.pdf'));
  await fs.copyFile(t.doc('report.pdf'), t.doc('again.pdf'));
});
after(() => t?.stop());

async function open(name, password) {
  await openWith(t, name);
  if (password) {
    await (await (await t.page.waitForSelector('iframe.active')).contentFrame()).fill('dialog[open] input', password);
    await press('Enter');
  }
  frame = await t.frame();
}

/** A new text box in the lower half of page 1, left as it is. */
async function write(text, at = [0.2, 0.6]) {
  await frame.selectOption('#zoom', 'page-fit');
  await frame.click('button[data-tool=text]');
  await until(frame, 'the text tool', () => viewer.tools.current === 'text');
  const box = await frame.locator('.page[data-page-number="1"]').boundingBox();
  await t.page.mouse.click(box.x + box.width * at[0], box.y + box.height * at[1]);
  await until(frame, 'the box', () => document.activeElement.isContentEditable);
  await type(text);
  await press('Escape');
  await press('Escape');
}
async function type(text) {
  for (const [i, line] of text.split('\n').entries()) {
    if (i) await press('Enter');
    if (line) await t.page.keyboard.insertText(line);
  }
}

const bytes = (name) => fs.readFile(t.doc(name));
/** The text boxes on page 1: what is in them, and what their appearance says. */
async function boxes(name, password) {
  const { pages } = await inspect(t.doc(name), password);
  return pages[0].annotations.filter(({ subtype }) => subtype === 'FreeText')
    .map(({ contentsObj, textContent, hasAppearance, rect }) => ({ contents: contentsObj.str, lines: hasAppearance ? textContent.join('\n') : null, rect }));
}
/** Open the box of the file for typing, and tell what is in it. */
async function edit() {
  await frame.click('button[data-tool=text]');
  await until(frame, 'the text tool', () => viewer.tools.current === 'text');
  const editor = frame.locator('.freeTextEditor').first();
  await editor.waitFor();
  const was = await frame.locator('.freeTextEditor .internal').first().evaluate((div) => [...div.children].map((line) => line.textContent.replaceAll('\xa0', ' ')).join('\n'));
  await editor.dblclick();
  await until(frame, 'the box', () => document.activeElement.isContentEditable);
  return was;
}

test('a plain box is written by PDF.js alone', async () => {
  await open('plain.pdf');
  await write('Plain words, café € “quoted”');
  await save(t, frame);
  const data = await bytes('plain.pdf');
  assert.ok(!data.includes('BladText'));
  assert.equal(data.toString('latin1').match(/%%EOF/g).length, 2); // Its own, and the one PDF.js added.
});

for (const [name, password] of [['report.pdf'], ['turned.pdf'], ['secret.pdf', 'letmein']]) {
  test(`${name}: every letter is in the appearance, and the box can be edited and saved again`, async () => {
    await open(name, password);
    await write(TEXT);
    const before = await frame.locator('.page[data-page-number="1"]').screenshot();
    await save(t, frame);
    const [box, ...others] = await boxes(name, password);
    assert.equal(others.length, 0);
    assert.deepEqual([box.contents, box.lines], [TEXT, TEXT]);
    assert.ok((await bytes(name)).includes('/Encrypt') === Boolean(password));
    if (process.env.PICTURES) await fs.writeFile(`${process.env.PICTURES}/${name}-screen.png`, before);

    await press('Control+w');
    await t.page.waitForSelector(`.tab:has-text("${name}")`, { state: 'detached' });
    if (process.env.PICTURES) await fs.copyFile(t.doc(name), `${process.env.PICTURES}/${name}`);
    await open(name, password);
    await frame.selectOption('#zoom', 'page-fit');
    await settled(frame);
    await frame.waitForTimeout(300);
    if (process.env.PICTURES) await fs.writeFile(`${process.env.PICTURES}/${name}-saved.png`, await frame.locator('.page[data-page-number="1"]').screenshot());
    assert.equal(await edit(), TEXT);
    await press('Control+End');
    await type(' ∑');
    await press('Escape');
    await press('Escape');
    await save(t, frame);
    const [again, ...more] = await boxes(name, password);
    assert.equal(more.length, 0);
    assert.deepEqual([again.contents, again.lines], [`${TEXT} ∑`, `${TEXT} ∑`]);
    again.rect.forEach((side, i) => i % 2 && assert.ok(Math.abs(side - box.rect[i]) < 3, `the box stays where it was: ${again.rect} ${box.rect}`));
    await press('Control+w');
    await t.page.waitForSelector(`.tab:has-text("${name}")`, { state: 'detached' });
  });
}

test('a box that was plain gets the new letters, not its old appearance', async () => {
  await open('again.pdf');
  await write('Speed');
  await save(t, frame);
  await press('Control+w');
  await t.page.waitForSelector('.tab:has-text("again.pdf")', { state: 'detached' });
  await open('again.pdf');
  await edit();
  await press('Control+End');
  await type(' ≤ c');
  await press('Escape');
  await press('Escape');
  await save(t, frame);
  assert.deepEqual((await boxes('again.pdf')).map(({ lines }) => lines), ['Speed ≤ c']);
});

test('a box that was never saved keeps its letters when a page is deleted', async () => {
  await fs.copyFile(t.doc('long.pdf'), t.doc('pages.pdf'));
  await fs.writeFile(t.doc('pages.pdf'), await (await PDFDocument.load(await fs.readFile(t.doc('again.pdf')))).save());
  await open('pages.pdf');
  await write('Δ new', [0.5, 0.8]);
  await frame.click('#sheets li[data-index="3"]');
  await press('Delete');
  await until(frame, 'the page to go', () => viewer.doc.numPages === 11 && !viewer.rail.actions.locked());
  await settled(frame);
  await save(t, frame);
  assert.deepEqual((await boxes('pages.pdf')).map(({ lines }) => lines).sort(), ['Speed ≤ c', 'Δ new']);
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
