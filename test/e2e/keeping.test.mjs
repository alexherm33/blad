// What was typed is never lost: form entries, text boxes and notes, whatever happens to the document meanwhile.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before } from 'node:test';
import { PDFDocument } from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { inspect, openWith, save, selectText, settled, until } from './helpers.mjs';

let t, frame;
const field = (name) => `.annotationLayer input[name="${name}"]`;
const press = (key) => t.page.keyboard.press(key);
const type = (text) => t.page.keyboard.type(text, { delay: 15 });

/** A form on page 1 with four other pages behind it. */
async function mixed() {
  const doc = await PDFDocument.load(await fs.readFile(t.doc('form.pdf')));
  const more = await PDFDocument.load(await fs.readFile(t.doc('report.pdf')));
  for (const page of await doc.copyPages(more, [0, 1, 2, 3])) doc.addPage(page);
  return doc.save();
}
/**
 * As a program leaves a file when it stops halfway through saving: the last table of objects is cut off.
 * Readers open it, but skip from that table to the next end of one, and so over whatever was added.
 */
const halfSaved = (objects, size, root = 1) => Buffer.from(`${objects}trailer
<< /Root ${root} 0 R /Size ${size + 1} >>
${size} 0 obj
<< >>
endobj
xref
0 ${size + 1}
0000000000 65535 f
00000`, 'latin1');
function brokenForm() {
  const text = 'BT 10 170 TD /F1 20 Tf (Damaged form) Tj ET';
  return halfSaved(`%PDF-1.7
1 0 obj
<< /Pages 2 0 R /Type /Catalog /AcroForm << /Fields [6 0 R 7 0 R] /DR << /Font << /F1 4 0 R >> >> /DA (/F1 12 Tf 0 g) >> >>
endobj
2 0 obj
<< /Kids [3 0 R] /Count 1 /Type /Pages >>
endobj
3 0 obj
<< /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R 7 0 R] /Type /Page >>
endobj
4 0 obj
<< /BaseFont /Times-Roman /Subtype /Type1 /Encoding /WinAnsiEncoding /Type /Font >>
endobj
5 0 obj
<< /Length ${text.length} >>
stream
${text}
endstream
endobj
6 0 obj
<< /Type /Annot /Subtype /Widget /FT /Tx /T (first) /Rect [10 100 200 125] /P 3 0 R /F 4 /DA (/F1 12 Tf 0 g) >>
endobj
7 0 obj
<< /Type /Annot /Subtype /Widget /FT /Tx /T (second) /Rect [10 60 200 85] /P 3 0 R /F 4 /DA (/F1 12 Tf 0 g) >>
endobj
`, 8);
}
/** Every kind of field, two of them with more than one box. */
async function kinds() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 300]);
  const fields = doc.getForm();
  const note = fields.createTextField('note');
  note.setText('old');
  note.addToPage(page, { x: 10, y: 260, width: 120, height: 20 });
  const twin = fields.createTextField('twin');
  for (const y of [220, 190]) twin.addToPage(page, { x: 10, y, width: 120, height: 20 });
  fields.createCheckBox('agree').addToPage(page, { x: 10, y: 150, width: 18, height: 18 });
  const colour = fields.createRadioGroup('colour');
  for (const [option, x] of [['red', 10], ['blue', 40]]) colour.addOptionToPage(option, page, { x, y: 120, width: 18, height: 18 });
  colour.select('red');
  const size = fields.createDropdown('size');
  size.addOptions(['small', 'large']);
  size.addToPage(page, { x: 10, y: 80, width: 120, height: 22 });
  return doc.save({ useObjectStreams: false });
}
/** Cut off where pdf-lib's table of objects starts. */
async function brokenKinds() {
  const sound = Buffer.from(await kinds()).toString('latin1');
  const table = sound.lastIndexOf('\nxref\n') + 1;
  const [size, root] = [/\/Size (\d+)/, /\/Root (\d+)/].map((of) => Number(of.exec(sound.slice(table))[1]));
  return halfSaved(sound.slice(0, table), size, root);
}

before(async () => {
  t = await launch([]);
  await fs.writeFile(t.doc('mixed.pdf'), await mixed());
  await fs.writeFile(t.doc('broken form.pdf'), brokenForm());
  await fs.writeFile(t.doc('broken kinds.pdf'), await brokenKinds());
  await fs.writeFile(t.doc('sound kinds.pdf'), await kinds());
  await fs.copyFile(t.doc('form.pdf'), t.doc('sum.pdf'));
});
after(() => t?.stop());

async function open(name) {
  await openWith(t, name);
  frame = await t.frame();
  await frame.waitForTimeout(400); // The scripts of a form start a moment later.
}
const entries = async (name) => {
  const { pages } = await inspect(t.doc(name));
  return Object.fromEntries(pages.flatMap(({ annotations }) => annotations.filter(({ fieldName }) => fieldName).map(({ fieldName, fieldValue }) => [fieldName, fieldValue])));
};
const onScreen = (name) => frame.inputValue(field(name));
const go = async (key) => {
  await press(key);
  await until(frame, 'the pages to change', () => !viewer.rail.actions.locked());
  await settled(frame);
};
const pages = () => frame.evaluate(() => viewer.doc.numPages);

test('what was filled in stays when pages are moved, deleted and copied', async () => {
  await open('mixed.pdf');
  await frame.click(field('person.name'));
  await type('Ann Peeters');
  await frame.click(field('price'));
  await type('12');
  await frame.click(field('count'));
  await type('4'); // The cursor stays in it.
  await frame.click('#sheets li[data-index="2"]');
  await go('Alt+ArrowDown');
  // The form is on page 1 and page 4 is in view now, so the form need not be drawn: go and look.
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.waitForSelector(field('price'));
  assert.deepEqual([await onScreen('person.name'), await onScreen('price'), await onScreen('count'), await onScreen('total')], ['Ann Peeters', '12', '4', '48']);
  // The keys are still for the sheet that was moved.
  assert.equal(await frame.evaluate(() => document.activeElement.dataset.index), '3');
  await go('Alt+ArrowUp');
  await go('Alt+ArrowDown');
  assert.equal(await frame.evaluate(() => document.activeElement.dataset.index), '3');
  await go('Delete');
  assert.equal(await pages(), 4);
  await go('Delete');
  assert.equal(await pages(), 3);
  await save(t, frame);
  const saved = await entries('mixed.pdf');
  assert.deepEqual([saved['person.name'], saved.price, saved.count, saved.total], ['Ann Peeters', '12', '4', '48']);
});

test('pages that are copied to a new PDF take what was filled in along', async () => {
  await frame.click('#sheets li[data-index="0"]');
  await frame.click('#pull-out');
  await t.page.waitForSelector('.tab.active:has-text("mixed, page 1.pdf")');
  const copy = await t.frame();
  await copy.waitForSelector(field('price'));
  assert.deepEqual([await copy.inputValue(field('person.name')), await copy.inputValue(field('total'))], ['Ann Peeters', '48']);
  await press('Control+w');
  await t.page.click('dialog[open] button:text("Don’t save")');
  await t.page.waitForSelector('.tab.active:has-text("mixed.pdf")');
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
});

test('undoing a page change asks first when something was filled in after it, and redo brings that back', async () => {
  await frame.click(field('person.name'));
  await press('End');
  await type(' junior');
  await frame.click('#container', { position: { x: 5, y: 200 } });
  await press('Control+z');
  await frame.waitForSelector('dialog[open]:has-text("Undo the last page change?")');
  await press('Escape');
  await frame.waitForSelector('dialog[open]', { state: 'detached' });
  assert.deepEqual([await pages(), await onScreen('person.name')], [3, 'Ann Peeters junior']);
  await press('Control+z');
  await frame.click('dialog[open] button:text-is("Undo")');
  await until(frame, 'the page to be back', () => viewer.doc.numPages === 4);
  await settled(frame);
  // Blad goes to where the change was, and the form on page 1 need not be drawn then.
  const look = () => frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await look();
  await frame.waitForSelector(field('person.name'));
  assert.equal(await onScreen('person.name'), 'Ann Peeters');
  await go('Control+y');
  await until(frame, 'the page to go again', () => viewer.doc.numPages === 3);
  await look();
  await frame.waitForSelector(field('person.name'));
  assert.equal(await onScreen('person.name'), 'Ann Peeters junior');
  await save(t, frame);
});

test('a sum is right in the file while the cursor is still in the last field, and typing goes on there', async () => {
  await open('sum.pdf');
  await frame.click(field('price'));
  await type('12');
  await frame.click(field('count'));
  await type('46');
  await press('ArrowLeft');
  await save(t, frame);
  assert.equal((await entries('sum.pdf')).total, '552');
  await press('Backspace');
  await type('5');
  assert.equal(await onScreen('count'), '56');
  await save(t, frame);
  assert.deepEqual([(await entries('sum.pdf')).count, (await entries('sum.pdf')).total], ['56', '672']);
});

test('typing goes on in the same text box after Ctrl+S', async () => {
  await open('report.pdf');
  await frame.selectOption('#zoom', 'page-fit');
  await frame.click('button[data-tool=text]');
  await until(frame, 'the text tool', () => viewer.tools.current === 'text');
  const box = await frame.locator('.page[data-page-number="1"]').boundingBox();
  await t.page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.8);
  await until(frame, 'the box', () => document.activeElement.isContentEditable);
  await type('First line');
  await press('Enter');
  await type('second ne');
  await press('ArrowLeft');
  await press('ArrowLeft');
  await save(t, frame);
  await type('li');
  await press('End');
  await type(' and more');
  assert.equal(await frame.evaluate(() => viewer.dirty), true);
  await save(t, frame);
  const [mark, ...others] = (await inspect(t.doc('report.pdf'))).pages[0].annotations.filter(({ subtype }) => subtype === 'FreeText');
  assert.equal(others.length, 0);
  assert.equal(mark.contentsObj.str.trim(), 'First line\nsecond line and more');
  await press('Escape');
  await press('Escape');
  assert.equal(await frame.evaluate(() => viewer.dirty), false, 'leaving the box changes nothing');
});

async function writeNote(text) {
  const line = await frame.locator('.page[data-page-number="1"] .textLayer > span').nth(4).boundingBox();
  const y = line.y + line.height / 2;
  await selectText(t, [line.x + 5, y], [line.x + 120, y]);
  await frame.click('.textLayer .editToolbar .commentButton');
  await frame.waitForSelector('.note-dialog[open]');
  await type(text);
}
const noteInFile = async () => (await inspect(t.doc('report.pdf'))).pages[0].annotations.find(({ subtype }) => subtype === 'Highlight')?.contentsObj?.str;

test('Ctrl+S in a note keeps the note and saves the document', async () => {
  if (await frame.evaluate(() => viewer.tools.current !== 'select')) await press('v');
  await until(frame, 'reading', () => viewer.tools.current === 'select');
  await writeNote('Look this up');
  await press('Control+s');
  await frame.waitForSelector('.note-dialog[open]', { state: 'hidden' });
  await until(frame, 'the document to be saved', () => !viewer.dirty);
  await settled(frame);
  assert.equal(await noteInFile(), 'Look this up');
});

test('a note that is being written is in the safety copy, and in the file when the document is closed', async () => {
  await press('Control+w');
  await t.page.waitForSelector('.tab:has-text("report.pdf")', { state: 'detached' });
  await open('report.pdf');
  assert.deepEqual(await t.copies(), []);
  await frame.locator('.annotationCommentButton').waitFor();
  await frame.click('.annotationCommentButton');
  await frame.click('.note-popup button');
  await frame.waitForSelector('.note-dialog[open]');
  await press('Control+a');
  await type('Ask Robin');
  for (let i = 0; i < 40 && !(await t.copies()).some((name) => name.endsWith('.json')); i++) await frame.waitForTimeout(150);
  await frame.waitForTimeout(300);
  const [copy] = (await t.copies()).filter((name) => name.endsWith('.pdf'));
  const { pages: kept } = await inspect(`${t.dir}/user/recovery/${copy}`);
  assert.equal(kept[0].annotations.find(({ subtype }) => subtype === 'Highlight').contentsObj.str, 'Ask Robin');
  assert.equal(await noteInFile(), 'Look this up');
  await t.page.click('.tab.active .tab-close');
  await t.page.click('dialog[open] button:text-is("Save")');
  await t.page.waitForSelector('.tab:has-text("report.pdf")', { state: 'detached' });
  assert.equal(await noteInFile(), 'Ask Robin');
  assert.deepEqual(await t.copies(), []);
});

test('a damaged form keeps what was filled in, also with a mark on it', async () => {
  await open('broken form.pdf');
  await frame.click(field('first'));
  await type('One');
  await save(t, frame);
  assert.deepEqual(await entries('broken form.pdf'), { first: 'One', second: '' });
  await frame.click(field('second'));
  await type('Two');
  await frame.evaluate(() => void viewer.tools.use('stamp'));
  await until(frame, 'the stamps', () => viewer.tools.current === 'stamp');
  await frame.click('.rubber >> nth=0');
  await frame.locator('.stampEditor canvas').waitFor();
  await save(t, frame);
  assert.deepEqual(await entries('broken form.pdf'), { first: 'One', second: 'Two' });
  assert.ok((await inspect(t.doc('broken form.pdf'))).pages[0].kinds.includes('Stamp'));
});

const boxes = async (name) => (await inspect(t.doc(name))).pages[0].annotations.map(({ fieldName, fieldValue, buttonValue, exportValue }) =>
  [fieldName, buttonValue ?? exportValue ? fieldValue === (buttonValue ?? exportValue) : [fieldValue].flat()[0]]);
const FILLED = [['note', ''], ['twin', 'Both'], ['twin', 'Both'], ['agree', true], ['colour', false], ['colour', true], ['size', 'large']];
/** One field at a time, each saved: the first one alone has to show whether adding to the file works. */
async function fillKinds() {
  await frame.fill(field('note'), '');
  await save(t, frame);
  await frame.fill(`${field('twin')} >> nth=0`, 'Both');
  await frame.check(field('agree'));
  await frame.check(`${field('colour')} >> nth=1`);
  await frame.selectOption('.annotationLayer select[name="size"]', 'large');
  await save(t, frame);
}

for (const [first, fill] of [
  ['a box that was emptied', () => frame.fill(field('note'), '')],
  ['a tick', () => frame.check(field('agree'))],
  ['another choice of dots', () => frame.check(`${field('colour')} >> nth=1`)],
  ['a choice from a list', () => frame.selectOption('.annotationLayer select[name="size"]', 'large')],
]) {
  test(`a damaged form keeps ${first} when that is all there is`, async () => {
    const name = `broken ${first}.pdf`;
    await fs.writeFile(t.doc(name), await brokenKinds());
    await open(name);
    const before = await boxes(name);
    await press('Shift'); // A hand is there: what a test fills in by itself looks like a form doing so.
    await fill();
    await save(t, frame);
    assert.notDeepEqual(await boxes(name), before);
  });
}

test('a damaged form keeps every kind of field, also boxes that share a name', async () => {
  await open('broken kinds.pdf');
  await fillKinds();
  assert.deepEqual(await boxes('broken kinds.pdf'), FILLED);
});

test('a sound form is only added to', async () => {
  const before = await fs.readFile(t.doc('sound kinds.pdf'));
  await open('sound kinds.pdf');
  await fillKinds();
  assert.deepEqual(await boxes('sound kinds.pdf'), FILLED);
  const after = await fs.readFile(t.doc('sound kinds.pdf'));
  assert.ok(after.subarray(0, before.length).equals(before), 'the file was not written anew');
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
