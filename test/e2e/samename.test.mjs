// Two copies of a form keep their own answers, and a protected file stays readable whatever its strings hold.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before } from 'node:test';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { inspect, openWith, save, settled, until } from './helpers.mjs';

// Unbalanced brackets and backslashes are what used to break the file.
const AWKWARD = { title: 'Caf\xe9 :-( \\ draft', chapter: 'Deel 1) \xe9\xe9n \\new', note: '((( \\) na\xefve \\' };

/** A protected file as other programs write it: each string encrypted by itself, with escapes. */
async function awkward() {
  const doc = await PDFDocument.create();
  for (let number = 1; number <= 2; number++) doc.addPage([300, 200]).drawText(`Chapter ${number}`, { x: 20, y: 150 });
  const { context } = doc;
  const [first] = doc.getPages();
  const latin = (text) => PDFString.of(text.replace(/[\\()]/g, '\\$&'));
  const outlines = context.nextRef();
  const chapter = context.register(context.obj({ Title: latin(AWKWARD.chapter), Parent: outlines, Dest: [first.ref, 'Fit'] }));
  context.assign(outlines, context.obj({ Type: 'Outlines', First: chapter, Last: chapter, Count: 1 }));
  doc.catalog.set(PDFName.of('Outlines'), outlines);
  first.node.set(PDFName.of('Annots'), context.obj([context.register(context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [20, 20, 40, 40], Contents: latin(AWKWARD.note) }))]));
  const info = context.register(context.obj({ Title: latin(AWKWARD.title) }));
  context.trailerInfo.Info = info;

  return encrypted(doc);
}

/** pdf-lib itself only encrypts streams, so every string is encrypted here, as other programs do. */
function encrypted(doc) {
  const { context } = doc;
  doc.encrypt({ userPassword: 'letmein', ownerPassword: 'owner', permissions: { modifying: true, fillingForms: true } });
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (ref === context.trailerInfo.Encrypt) continue;
    const encrypt = (value) => {
      if (value instanceof PDFString || value instanceof PDFHexString) {
        const cipher = context.security.getEncryptFn(ref.objectNumber, ref.generationNumber)(value.asBytes());
        return PDFString.of(String.fromCharCode(...cipher).replace(/[\\()]/g, '\\$&').replace(/\r/g, '\\r'));
      }
      if (value instanceof PDFArray) value.asArray().forEach((entry, i) => value.set(i, encrypt(entry)));
      else if (value instanceof PDFDict) for (const [key, entry] of value.entries()) value.set(key, encrypt(entry));
      else if (value.dict) encrypt(value.dict);
      return value;
    };
    encrypt(object);
  }
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}

/** A protected form with strings where pdf-lib doesn't encrypt them: inline in the catalog, a page and a stream. */
async function inline() {
  const doc = await PDFDocument.create();
  const pages = [1, 2].map(() => doc.addPage([300, 300]));
  const { context, catalog } = doc;
  const fields = doc.getForm();
  const text = fields.createTextField('word');
  text.addToPage(pages[0], { x: 20, y: 200, width: 100, height: 20 });
  // Without its own, the field takes the appearance of the form.
  for (const dict of [text.acroField.dict, ...text.acroField.getWidgets().map(({ dict }) => dict)]) dict.delete(PDFName.of('DA'));
  catalog.set(PDFName.of('AcroForm'), context.obj({ Fields: [text.ref], DA: PDFString.of('/Helv 9 Tf 0 g') }));
  catalog.set(PDFName.of('Names'), context.obj({ Dests: { Names: [PDFString.of('second'), [pages[1].ref, 'Fit']] } }));
  catalog.set(PDFName.of('PageLabels'), context.obj({ Nums: [0, { S: 'D', P: PDFString.of('A-') }] }));
  catalog.set(PDFName.of('Lang'), PDFString.of('nl-BE'));
  const annots = pages[0].node.lookup(PDFName.of('Annots'), PDFArray);
  annots.push(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [20, 20, 80, 40], Dest: PDFString.of('second') }));
  pages[0].node.set(PDFName.of('Annots'), context.obj(annots.asArray()));
  const stream = context.stream('', { BladNote: PDFString.of('in a stream') });
  pages[1].node.set(PDFName.of('Contents'), context.register(stream));
  return encrypted(doc);
}

/** A form whose script sits in a stream and names its fields in one string. */
async function listed() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 300]);
  const fields = doc.getForm();
  for (const [name, y] of [['first', 200], ['second', 150], ['both', 100]]) fields.createTextField(name).addToPage(page, { x: 20, y, width: 100, height: 20 });
  const script = doc.context.register(doc.context.stream('AFSimple_Calculate("SUM", "first, second");'));
  const both = fields.getTextField('both').acroField.dict;
  both.set(PDFName.of('AA'), doc.context.obj({ C: { S: 'JavaScript', JS: script } }));
  fields.acroForm.dict.set(PDFName.of('CO'), doc.context.obj([fields.getTextField('both').ref]));
  return doc.save();
}

let t, frame;
before(async () => {
  t = await launch([]);
  await fs.writeFile(t.doc('awkward.pdf'), await awkward());
  await fs.writeFile(t.doc('listed.pdf'), await listed());
  await fs.writeFile(t.doc('inline.pdf'), await inline());
  await fs.copyFile(t.doc('form.pdf'), t.doc('form again.pdf'));
});
after(() => t?.stop());

const field = (name) => `.annotationLayer input[name="${name}"]`;
const goTo = async (page) => {
  await frame.evaluate((number) => (viewer.pdfViewer.currentPageNumber = number), page);
};
async function fill(page, values) {
  await goTo(page);
  for (const [name, value] of Object.entries(values)) {
    await frame.click(field(name));
    await t.page.keyboard.type(value, { delay: 15 });
  }
}
const entries = async (name) => {
  const { pages } = await inspect(t.doc(name));
  return Object.fromEntries(pages.flatMap(({ annotations }) => annotations.filter(({ fieldName }) => fieldName).map(({ fieldName, fieldValue }) => [fieldName, fieldValue])));
};
const some = (all, names) => names.map((name) => all[name]);
async function add(name, pages) {
  await t.answer('open', [t.doc(name)]);
  await frame.click('#put-in');
  await frame.click('text=Add PDFs or images…');
  await until(frame, 'the pages to be added', (count) => viewer.doc.numPages === count && !document.body.classList.contains('busy'), pages);
  await settled(frame);
  await frame.waitForTimeout(400); // The scripts of a form start a moment later.
}
async function saveCombined(name) {
  await t.answer('save', t.doc(name));
  await save(t, frame);
}

const FIRST = ['person.name', 'price', 'count', 'total'];
const SECOND = ['person (2).name', 'price (2)', 'count (2)', 'total (2)'];

test('a form added twice keeps two sets of answers and two sums', async () => {
  await openWith(t, 'report.pdf');
  frame = await t.frame();
  await add('form.pdf', 13);
  await add('form.pdf', 14);
  // The second one went in behind the first.
  await fill(2, { 'person.name': 'Ann', price: '3', count: '4' });
  await fill(3, { 'person (2).name': 'Bob', 'price (2)': '5', 'count (2)': '7' });
  await goTo(2);
  assert.equal(await frame.inputValue(field('person.name')), 'Ann');
  await save(t, frame);
  let saved = await entries('report.pdf');
  assert.deepEqual(some(saved, FIRST), ['Ann', '3', '4', '12']);
  assert.deepEqual(some(saved, SECOND), ['Bob', '5', '7', '35']);

  await t.page.keyboard.press('Control+w');
  await t.page.waitForSelector('.tab:has-text("report.pdf")', { state: 'detached' });
  await openWith(t, 'report.pdf');
  frame = await t.frame();
  await frame.waitForTimeout(400);
  await goTo(3);
  await frame.click(field('price (2)'));
  await t.page.keyboard.press('End');
  await t.page.keyboard.type('0', { delay: 15 });
  await save(t, frame);
  saved = await entries('report.pdf');
  assert.deepEqual(some(saved, FIRST), ['Ann', '3', '4', '12']);
  assert.deepEqual(some(saved, SECOND), ['Bob', '50', '7', '350']);
});

test('a script in a stream that lists its fields in one string follows the new names', async () => {
  await openWith(t, 'listed.pdf');
  frame = await t.frame();
  await add('listed.pdf', 2);
  await fill(1, { first: '1', second: '2' });
  await fill(2, { 'first (2)': '10', 'second (2)': '20' });
  await save(t, frame);
  const saved = await entries('listed.pdf');
  assert.deepEqual(some(saved, ['both', 'both (2)']), ['3', '30']);
});

test('combining the same form twice keeps the copies apart', async () => {
  await t.answer('open', [t.doc('form.pdf'), t.doc('form again.pdf')]);
  await t.page.click('#home-button');
  await t.page.click('#combine');
  await t.page.click('dialog[open] .primary');
  await t.page.waitForSelector('.tab.active:has-text("Combined.pdf")');
  frame = await t.frame();
  await frame.waitForTimeout(400);
  await fill(1, { price: '2', count: '8' });
  await fill(2, { 'price (2)': '6', 'count (2)': '9' });
  await saveCombined('combined.pdf');
  const saved = await entries('combined.pdf');
  assert.deepEqual(some(saved, ['total', 'total (2)']), ['16', '54']);
});

test('awkward strings of a protected file are still right after turning a page', async () => {
  const read = async () => {
    const { pages, outline, info } = await inspect(t.doc('awkward.pdf'), 'letmein');
    return { title: info.Title, chapter: outline?.[0]?.title, note: pages[0].annotations[0]?.contentsObj.str, text: pages.map(({ title }) => title), rotate: pages.map(({ rotate }) => rotate) };
  };
  const wanted = { ...AWKWARD, text: ['Chapter 1', 'Chapter 2'] };
  assert.deepEqual(await read(), { ...wanted, rotate: [0, 0] });
  await openWith(t, 'awkward.pdf');
  const element = await t.page.waitForSelector('iframe.active');
  await (await element.contentFrame()).fill('dialog[open] input[type=password]', 'letmein');
  await t.page.keyboard.press('Enter');
  frame = await t.frame();
  for (const [turns, rotate] of [[1, 90], [2, 180]]) {
    await frame.click('#sheets li[data-index="0"]');
    await frame.click('#turn-right');
    await until(frame, `turn ${turns}`, () => /Turned/.test(document.querySelector('#toast').textContent) && viewer.dirty && !document.body.classList.contains('busy'));
    await settled(frame);
    await save(t, frame);
    assert.deepEqual(await read(), { ...wanted, rotate: [rotate, 0] });
  }
});

test('strings in the catalog, pages and streams of a protected form are still right after turning a page', async () => {
  const read = async () => {
    const task = pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(t.doc('inline.pdf'))), password: 'letmein', verbosity: 0 });
    const doc = await task.promise;
    const annotations = await (await doc.getPage(1)).getAnnotations();
    const widget = annotations.find(({ subtype }) => subtype === 'Widget');
    const found = {
      size: widget.defaultAppearanceData.fontSize,
      value: widget.fieldValue,
      link: annotations.find(({ subtype }) => subtype === 'Link').dest,
      target: Boolean(await doc.getDestination('second')),
      labels: await doc.getPageLabels(),
      language: (await doc.getMetadata()).info.Language,
    };
    await task.destroy();
    const loaded = await PDFDocument.load(await fs.readFile(t.doc('inline.pdf')), { password: 'letmein', updateMetadata: false });
    const notes = loaded.context.enumerateIndirectObjects().map(([, object]) => object.dict?.lookup?.(PDFName.of('BladNote')));
    // PDF.js has no way to show a string in a stream's dictionary.
    return { ...found, stream: notes.find(Boolean)?.decodeText() };
  };
  const wanted = { size: 9, link: 'second', target: true, labels: ['A-1', 'A-2'], language: 'nl-BE', stream: 'in a stream' };
  assert.deepEqual(await read(), { ...wanted, value: '' });
  await openWith(t, 'inline.pdf');
  const element = await t.page.waitForSelector('iframe.active');
  await (await element.contentFrame()).fill('dialog[open] input[type=password]', 'letmein');
  await t.page.keyboard.press('Enter');
  frame = await t.frame();
  await fill(1, { word: 'kept' });
  await frame.click('#sheets li[data-index="1"]');
  await frame.click('#turn-right');
  await until(frame, 'the turn', () => /Turned/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'));
  await settled(frame);
  await save(t, frame);
  assert.deepEqual(await read(), { ...wanted, value: 'kept' });
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
