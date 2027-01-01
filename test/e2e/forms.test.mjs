import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { inspect, save, until } from './helpers.mjs';

let t, frame;
const field = (name) => `input[name="${name}"]`;
const value = (view, name) => view.inputValue(field(name));
before(async () => {
  t = await launch(['form.pdf']);
  frame = await t.frame();
  await frame.waitForSelector(field('person.name'));
});
after(() => t?.stop());

test('fields can be filled in, and sums in the form are worked out', async () => {
  await t.page.waitForTimeout(500); // Let the form's own scripts start.
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  await frame.click(field('person.name'));
  await t.page.keyboard.type('Robin vsht'); // v, s, h and t are also tool shortcuts.
  assert.equal(await frame.evaluate(() => viewer.tools.current), 'select');
  await frame.check(field('agree'));
  await frame.click(field('price'));
  await t.page.keyboard.type('12');
  await frame.click(field('count'));
  await t.page.keyboard.type('4');
  await t.page.keyboard.press('Tab');
  await until(frame, 'total 48', () => document.querySelector('input[name="total"]').value === '48');
});

test('a second form with the same field names stays separate', async () => {
  const copy = t.doc('form-copy.pdf');
  await fs.copyFile(t.doc('form.pdf'), copy);
  await t.answer('open', [copy]);
  await t.page.keyboard.press('Control+o');
  await t.page.waitForSelector('.tab.active:has-text("form-copy.pdf")');
  const second = await t.frame();
  await second.waitForSelector(field('price'));
  await t.page.waitForTimeout(500);
  await second.click(field('price'));
  await t.page.keyboard.type('100');
  await second.click(field('count'));
  await t.page.keyboard.type('2');
  await t.page.keyboard.press('Tab');
  await until(second, 'total 200', () => document.querySelector('input[name="total"]').value === '200');
  assert.equal(await value(frame, 'total'), '48');
  await t.page.click('.tab:has-text("form.pdf") .tab-name');
});

test('the answers are in the saved file', async () => {
  await save(t, frame);
  const { fields } = await inspect(t.doc('form.pdf'));
  const saved = Object.fromEntries([...(fields.entries?.() ?? Object.entries(fields))].map(([name, parts]) => [name, parts.find(({ value }) => value !== undefined)?.value]));
  assert.equal(saved['person.name'], 'Robin vsht');
  assert.equal(saved.total, '48');
  assert.notEqual(saved.agree, 'Off');
});

test('answers survive a change of pages', async () => {
  await frame.click('#turn-right');
  await until(frame, 'the page to turn', () => viewer.dirty && !document.body.classList.contains('busy'));
  await frame.waitForSelector(field('person.name'));
  assert.equal(await value(frame, 'person.name'), 'Robin vsht');
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));

test('only looking through a form with tick boxes changes nothing, and ticking one does', async () => {
  const { PDFDocument } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  for (let i = 0; i < 7; i++) {
    const page = doc.addPage([595, 842]);
    const box = doc.getForm().createCheckBox(`box${i}`);
    box.addToPage(page, { x: 60, y: 600, width: 20, height: 20 });
    if (i % 2) box.check();
    const choice = doc.getForm().createRadioGroup(`choice${i}`);
    choice.addOptionToPage('a', page, { x: 60, y: 500, width: 20, height: 20 });
    choice.addOptionToPage('b', page, { x: 100, y: 500, width: 20, height: 20 });
    choice.select('b');
  }
  await fs.writeFile(t.doc('boxes.pdf'), await doc.save());
  await t.answer('open', [t.doc('boxes.pdf')]);
  await t.page.keyboard.press('Control+o');
  await t.page.waitForSelector('.tab.active:has-text("boxes.pdf")');
  const view = await t.frame();
  const dirty = () => view.evaluate(() => viewer.dirty);
  await t.page.keyboard.press('ArrowDown');
  for (let page = 1; page <= 7; page++) {
    await view.evaluate((number) => (viewer.pdfViewer.currentPageNumber = number), page);
    await view.waitForSelector(field(`box${page - 1}`));
    assert.equal(await dirty(), false, `page ${page}`);
  }
  await view.evaluate(() => (viewer.pdfViewer.currentPageNumber = 3));
  await view.click(field('box2'));
  await until(view, 'a change', () => viewer.dirty);
  await save(t, view);
  const ticked = async (name) => (await PDFDocument.load(await fs.readFile(t.doc('boxes.pdf')))).getForm().getCheckBox(name).isChecked();
  assert.deepEqual([await ticked('box2'), await ticked('box4'), await ticked('box5')], [true, false, true]);
  // By keyboard too, on a page that was just drawn.
  await view.evaluate(() => (viewer.pdfViewer.currentPageNumber = 6));
  await view.focus(`${field('box5')}`);
  await t.page.keyboard.press('Space');
  await until(view, 'a change by keyboard', () => viewer.dirty);
  await save(t, view);
  assert.equal(await ticked('box5'), false);
});
