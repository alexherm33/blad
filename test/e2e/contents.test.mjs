// A table of contents: a click on any line goes to its page, also where the PDF has no link.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before } from 'node:test';
import { PDFDocument, PDFHexString, PDFName, StandardFonts } from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { openWith, settled, until } from './helpers.mjs';

/** Printed page 1 is the third page of the file: a title page and the contents come first. */
const HEADINGS = { 4: 'Hoofdstuk 1 — Zoeken en sorteren', 5: '1.2 Lineair zoeken', 6: '1.3 Binair zoeken', 8: '1.4 Sorteren', 20: 'Definities — Hoofdstuk 1' };
const ROWS = [
  { printed: 4, y: 700, bold: true },
  { printed: 5, y: 670, dots: 'text' },
  { printed: 6, y: 640, dots: 'drawn' },
  { printed: 8, y: 610, dots: 'text' },
  { printed: 20, y: 580, dots: 'text' },
];
const EDGE = 500;

async function course(linked = []) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const add = () => doc.addPage([595.28, 841.89]);
  add().drawText('Algoritmen', { x: 56, y: 760, size: 30, font: bold });
  const contents = add();
  contents.drawText('Inhoudsopgave', { x: 56, y: 760, size: 22, font: bold });
  for (let printed = 1; printed <= 24; printed++) {
    const page = add();
    if (HEADINGS[printed]) page.drawText(HEADINGS[printed], { x: 56, y: 760, size: 18, font: bold });
    page.drawText(`Tekst van deze bladzijde. Later volgt meer over binair zoeken en sorteren.`, { x: 56, y: 700, size: 11, font });
    page.drawText(`marker-${printed}`, { x: 280, y: 40, size: 9, font });
  }
  for (const { printed, y, bold: heavy, dots } of ROWS) {
    const used = heavy ? bold : font;
    const title = HEADINGS[printed];
    contents.drawText(title, { x: 56, y, size: 11, font: used });
    contents.drawText(String(printed), { x: EDGE - used.widthOfTextAtSize(String(printed), 11), y, size: 11, font: used });
    const from = 62 + used.widthOfTextAtSize(title, 11);
    if (dots === 'text') contents.drawText('.'.repeat(Math.floor((470 - from) / font.widthOfTextAtSize('.', 11))), { x: from, y, size: 11, font });
    if (dots === 'drawn') for (let x = from; x < 470; x += 6) contents.drawCircle({ x, y: y + 1, size: 0.8 });
  }
  // The PDF's own links: on the titles of these rows, to named places.
  const named = [];
  const annots = linked.map(([printed, name]) => {
    const { y } = ROWS.find((row) => row.printed === printed);
    named.push([name, [doc.getPage(printed + 1).ref, 'XYZ', null, null, null]]);
    return doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [56, y - 3, 250, y + 10], Border: [0, 0, 0], Dest: PDFHexString.fromText(name) }));
  });
  if (annots.length) {
    contents.node.set(PDFName.of('Annots'), doc.context.obj(annots));
    named.sort(([a], [b]) => (a < b ? -1 : 1));
    const tree = doc.context.obj({ Names: named.flatMap(([name, dest]) => [PDFHexString.fromText(name), doc.context.obj(dest)]) });
    doc.catalog.set(PDFName.of('Names'), doc.context.obj({ Dests: tree }));
  }
  return doc.save();
}

async function invoice() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage();
  page.drawText('Invoice 2041', { x: 56, y: 760, size: 20, font });
  [['Paper, box of five', 2], ['Pens, blue', 4], ['Stapler', 8], ['Cabinet', 12]].forEach(([what, amount], at) => {
    page.drawText(what, { x: 56, y: 700 - at * 22, size: 11, font });
    page.drawText(String(amount), { x: 480, y: 700 - at * 22, size: 11, font });
  });
  for (let number = 2; number <= 15; number++) doc.addPage().drawText(`Terms, page ${number}`, { x: 56, y: 760, size: 11, font });
  return doc.save();
}

/** A list with dots and rising numbers that is a price list, or a table of contents over two pages with links of its own. */
async function dotted({ heading, titles, own = [] }) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lists = [doc.addPage(), doc.addPage()];
  if (heading) lists[0].drawText(heading, { x: 56, y: 760, size: 20, font });
  for (let number = 3; number <= 20; number++) doc.addPage().drawText(`Page ${number}`, { x: 56, y: 760, size: 11, font });
  titles.forEach((list, at) => list.forEach(([title, number], row) => {
    lists[at].drawText(`${title} ${'.'.repeat(60)}`, { x: 56, y: 700 - row * 22, size: 11, font });
    lists[at].drawText(String(number), { x: 480, y: 700 - row * 22, size: 11, font });
  }));
  // Two links on the first row, to different spots of one page.
  const annots = own.map(([x0, x1, page, top]) => doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x0, 697, x1, 710], Border: [0, 0, 0], Dest: [doc.getPage(page - 1).ref, 'XYZ', null, top, null] })));
  if (annots.length) lists[0].node.set(PDFName.of('Annots'), doc.context.obj(annots));
  return doc.save();
}
const DISHES = [['Soup', 6], ['Salad', 8], ['Pasta', 11], ['Fish of the day', 16]];

let t, frame;
before(async () => {
  t = await launch([]);
  await fs.writeFile(t.doc('course.pdf'), await course());
  await fs.writeFile(t.doc('linked.pdf'), await course([[4, 'hoofdstuk één'], [20, 'de definities']]));
  await fs.writeFile(t.doc('invoice.pdf'), await invoice());
  await fs.writeFile(t.doc('menu.pdf'), await dotted({ titles: [DISHES, []] }));
  await fs.writeFile(t.doc('long.pdf'), await dotted({ heading: 'Contents', titles: [[['Alpha', 5], ['Beta', 6], ['Gamma', 7]], [['Delta', 9], ['Epsilon', 12], ['Zeta', 15]]], own: [[56, 100, 5, 800], [475, 495, 5, 500]] }));
});
after(() => t?.stop());

const current = () => frame.evaluate(() => viewer.pdfViewer.currentPageNumber);
const added = '.page[data-page-number="2"] .annotationLayer a[data-element-id^="contents_link"]';
const linksReady = (count = ROWS.length) => until(frame, `${count} links`, ([selector, wanted]) => document.querySelectorAll(selector).length === wanted, [added, count]);

async function open(name) {
  await openWith(t, name);
  frame = await t.frame();
  await frame.selectOption('#zoom', 'page-actual');
}
async function toContents() {
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 2));
  await until(frame, 'the contents', () => viewer.pdfViewer.currentPageNumber === 2 && document.querySelector('.page[data-page-number="2"][data-loaded="true"] .textLayer .endOfContent'));
}
/** Click a point of the contents page, given in PDF units. */
async function click(x, y) {
  const box = await frame.locator('.page[data-page-number="2"]').boundingBox();
  const [dx, dy] = await frame.evaluate(([px, py]) => viewer.pdfViewer.getPageView(1).viewport.convertToViewportPoint(px, py), [x, y]);
  await t.page.mouse.click(box.x + dx, box.y + dy);
}
/** Go to a page and wait until it is drawn. Asked again in case a zoom is still settling. */
const visit = (number) => until(frame, `page ${number}`, (at) => {
  if (viewer.pdfViewer.currentPageNumber !== at) viewer.pdfViewer.currentPageNumber = at;
  return document.querySelector(`.page[data-page-number="${at}"][data-loaded="true"]`);
}, number);
const rowOf = (printed) => ROWS.find((row) => row.printed === printed).y + 3;
/** The heading with these words is in sight, near the top. */
const landed = (page, words) => until(frame, `${words} on page ${page}`, ([number, text]) => {
  const span = [...document.querySelectorAll(`.page[data-page-number="${number}"] .textLayer span`)].find((one) => one.textContent === text);
  const top = span?.getBoundingClientRect().top - document.querySelector('#container').getBoundingClientRect().top;
  return viewer.pdfViewer.currentPageNumber === number && top >= 0 && top < 80;
}, [page, words]);

test('title, dots and number of a line all go to its page, and nothing changes', async () => {
  await open('course.pdf');
  await toContents();
  await linksReady();
  const scale = await frame.evaluate(() => viewer.pdfViewer.currentScale);
  for (const x of [80, 330, EDGE - 3]) {
    await toContents();
    await click(x, rowOf(6));
    await landed(8, HEADINGS[6]);
  }
  await t.page.keyboard.press('Alt+ArrowLeft');
  await until(frame, 'back at the contents', () => viewer.pdfViewer.currentPageNumber === 2);
  await toContents();
  await click(80, rowOf(4));
  await landed(6, HEADINGS[4]);
  assert.equal(await frame.getAttribute(`${added} >> nth=2`, 'title'), '1.3 Binair zoeken, page 8');
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentScale), scale);
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  assert.ok(await frame.isDisabled('#save'));
});

test('after zooming and scrolling away every line still has one link', async () => {
  await toContents();
  await frame.selectOption('#zoom', '1.5');
  await frame.selectOption('#zoom', 'page-actual');
  for (let page = 4; page <= 26; page += 2) await visit(page);
  assert.equal(await frame.locator(added).count(), 0, 'the page was not thrown away');
  await toContents();
  await linksReady();
  await frame.evaluate(() => (viewer.pdfViewer.pagesRotation = 90));
  await frame.evaluate(() => (viewer.pdfViewer.pagesRotation = 0));
  await t.page.waitForTimeout(500);
  assert.equal(await frame.locator(added).count(), ROWS.length);
});

test('a closed cover box over a line blocks its link', async () => {
  await toContents();
  await linksReady();
  await t.page.keyboard.press('c');
  await frame.waitForSelector('#covering:not([hidden])');
  const box = await frame.locator(`${added} >> nth=1`).boundingBox();
  await t.page.mouse.move(box.x - 2, box.y - 2);
  await t.page.mouse.down();
  await t.page.mouse.move(box.x + box.width + 2, box.y + box.height + 2, { steps: 5 });
  await t.page.mouse.up();
  await t.page.keyboard.press('Escape');
  const inert = () => frame.$$eval(added, (links) => links.map((link) => link.parentElement.inert));
  assert.deepEqual(await inert(), [false, true, false, false, false]);
  // Also when the links are drawn anew, after the boxes are.
  for (const page of [8, 14, 18, 22, 26]) {
    await visit(page);
    await visit(page - 1);
  }
  await toContents();
  await linksReady();
  await until(frame, 'the covered link', (selector) => document.querySelectorAll(selector)[1].parentElement.inert, added);
});

test('a line is still found after a note page or a moved page', async () => {
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 4));
  await frame.click('#more-menu');
  await frame.locator('.menu:popover-open button:has-text("Add a note page…")').click();
  await frame.click('dialog[open] .primary');
  await until(frame, 'the note page', () => viewer.doc.numPages === 27 && !document.body.classList.contains('busy'));
  await settled(frame);
  await toContents();
  await linksReady();
  await click(80, rowOf(6));
  await landed(9, HEADINGS[6]);
  // Move the page of 1.3 one place down.
  await frame.click('#sheets li[data-index="8"]');
  await t.page.keyboard.press('Alt+ArrowDown');
  await until(frame, 'the move', () => /moved/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'));
  await settled(frame);
  await toContents();
  await linksReady();
  await click(80, rowOf(6));
  await landed(10, HEADINGS[6]);
});

test('where the PDF has some links of its own, the other lines work too', async () => {
  await open('linked.pdf');
  await toContents();
  await linksReady();
  // The other rows lead where the PDF’s own links do, by the same names.
  const pairs = await frame.$$eval('.page[data-page-number="2"] .annotationLayer a', (links) => links.map((link) => [link.dataset.elementId.startsWith('contents_link'), unescape(link.hash)]));
  const own = pairs.filter(([made]) => !made).map(([, hash]) => hash);
  assert.deepEqual(own, ['#hoofdstuk één', '#de definities']);
  assert.deepEqual(pairs.filter(([made]) => made).map(([, hash]) => hash).filter((hash) => own.includes(hash)), own);
  for (const [x, printed] of [[80, 4], [EDGE - 3, 4], [80, 20], [EDGE - 3, 20], [80, 6], [EDGE - 3, 5]]) {
    await toContents();
    await click(x, rowOf(printed));
    // PDF.js takes the focus to the page once its text is drawn, so wait for that before leaving.
    await until(frame, `printed page ${printed}`, (page) => viewer.pdfViewer.currentPageNumber === page && document.querySelector(`.page[data-page-number="${page}"] .textLayer .endOfContent`), printed + 2);
  }
  assert.equal(await current(), 7);
});

test('an invoice gets no links', async () => {
  await openWith(t, 'invoice.pdf');
  frame = await t.frame();
  await t.page.waitForTimeout(1000);
  assert.equal(await frame.locator('.annotationLayer a').count(), 0);
  assert.deepEqual(t.problems, []);
});

test('a price list with dots and rising prices gets no links', async () => {
  await openWith(t, 'menu.pdf');
  frame = await t.frame();
  await t.page.waitForTimeout(1000);
  assert.equal(await frame.locator('.annotationLayer a').count(), 0);
  assert.deepEqual(t.problems, []);
});

test('the second page of a table of contents works without a heading, and a row with two links to one page is a link as a whole', async () => {
  await open('long.pdf');
  const count = (page) => until(frame, `links on page ${page}`, (number) => document.querySelectorAll(`.page[data-page-number="${number}"] .annotationLayer a[data-element-id^="contents_link"]`).length === 3, page);
  await count(1);
  await visit(2);
  await count(2);
  const rows = await frame.locator('.page[data-page-number="2"] .annotationLayer a').count();
  assert.equal(rows, 3);
  await click(300, 703);
  await until(frame, 'page 9', () => viewer.pdfViewer.currentPageNumber === 9);
  assert.deepEqual(t.problems, []);
});
