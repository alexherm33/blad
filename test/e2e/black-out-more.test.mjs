// Black out, in documents that are turned, filled in, changed, protected or oddly made.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before } from 'node:test';
import { PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { begin, blackIn, boxes, dialog, dossier, offer, over, press, saved, start, wordsIn } from './dossier.mjs';
import { inspect, openWith, settled, until } from './helpers.mjs';

let t, frame;
before(async () => {
  ({ t, frame } = await begin());
  await dossier(t.doc('marie peeters.pdf'));
  await dossier(t.doc('safe.pdf'), { protect: true });
});
after(() => t?.stop());

test('a turned page and a turned view: the box lands on the words', async () => {
  await frame.evaluate(() => (viewer.pdfViewer.pagesRotation = 90));
  await start(frame);
  await over(t, frame, 'Born in Oostende', 2);
  const out = t.doc('turned.pdf');
  await offer(t, out);
  await frame.click('#blacking .primary');
  await dialog(frame);
  await press(frame, 'Save…');
  await saved(frame);
  const { pages } = await inspect(out);
  assert.match(pages[0].text, /Marie Peeters/);
  assert.deepEqual([pages[1].text, pages[1].rotate], ['', 90]);
  assert.equal((await wordsIn(out)).includes('Oostende'), false);
  // Shown a quarter turn to the right, what was 120 from above and 60 from the left is 680 from below.
  const area = await blackIn(out, 2);
  assert.ok(Math.abs(area.top - 58) < 6 && area.left > 655 && area.right < 710, JSON.stringify(area));
  await frame.evaluate(() => (viewer.pdfViewer.pagesRotation = 0));
});

test('what was filled in or marked and not saved yet is under the box too', async () => {
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.fill('.page[data-page-number="1"] input[name=street]', 'Zeedijk 7');
  await start(frame);
  const { x, y, width, height } = await (await frame.$('.page[data-page-number="1"] input[name=street]')).boundingBox();
  await t.page.mouse.move(x - 4, y - 4);
  await t.page.mouse.down();
  await t.page.mouse.move(x + width + 4, y + height + 4, { steps: 5 });
  await t.page.mouse.up();
  const out = t.doc('field.pdf');
  await offer(t, out);
  await frame.click('#blacking .primary');
  await dialog(frame);
  await press(frame, 'Save…');
  await saved(frame);
  const words = await wordsIn(out);
  assert.deepEqual(['Zeedijk', 'Kerkstraat'].map((secret) => words.includes(secret)), [false, false]);
  assert.match((await inspect(out)).pages[2].text, /Marie Peeters/);
  assert.ok((await blackIn(out, 1)).count > 5000);
});

test('not choosing a place saves nothing, and printing waits for the copy', async () => {
  await start(frame);
  await over(t, frame, 'Letter to the school');
  await t.page.keyboard.press('Control+p');
  await until(frame, 'the warning', () => /would print what is under the boxes/.test(document.querySelector('#toast').textContent));
  await offer(t, null);
  await frame.click('#blacking .primary');
  await dialog(frame);
  await press(frame, 'Save…');
  await until(frame, 'the end', () => document.querySelector('#job').hidden && !document.querySelector('dialog[open]'));
  assert.equal(await boxes(frame), 1);
  await frame.click('#blacking button:text-is("Remove all")');
  await frame.click('#blacking button:text-is("Close")');
});

test('the original is never replaced', async () => {
  const original = await fs.readFile(t.doc('letter.pdf'));
  await start(frame);
  await over(t, frame, 'Letter to the school');
  await offer(t, t.doc('letter.pdf'));
  await frame.click('#blacking .primary');
  await dialog(frame);
  await press(frame, 'Save…');
  await frame.waitForSelector('dialog[open] h2:text("Can’t save this copy")');
  await press(frame, 'OK');
  assert.deepEqual(await fs.readFile(t.doc('letter.pdf')), original);
  await frame.click('#blacking button:text-is("Remove all")');
  await frame.click('#blacking button:text-is("Close")');
});

test('the boxes go along when pages are deleted, and come back with undo', async () => {
  await start(frame);
  await over(t, frame, 'Last page', 3);
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.evaluate(() => viewer.changePages([{ document: null, excludePages: [0] }]));
  await settled(frame);
  assert.deepEqual(await frame.evaluate(() => viewer.blackOut.boxes.map(({ page }) => page)), [1]);
  await frame.click('#toast button');
  await until(frame, 'the pages', () => viewer.doc.numPages === 3);
  await settled(frame);
  assert.deepEqual(await frame.evaluate(() => viewer.blackOut.boxes.map(({ page }) => page)), [2]);
  await frame.evaluate(() => viewer.blackOut.finish());
});

test('a name in the name of the file isn’t offered', async () => {
  await openWith(t, 'marie peeters.pdf');
  const view = await t.frame();
  await view.selectOption('#zoom', 'page-fit');
  await start(view);
  await over(t, view, 'Name: Marie Peeters');
  await offer(t, null);
  await view.click('#blacking .primary');
  await dialog(view);
  await press(view, 'Save anyway…');
  await until(view, 'the end', () => document.querySelector('#job').hidden && !document.querySelector('dialog[open]'));
  assert.equal(await t.app.evaluate(() => global.offered), t.doc('Blacked-out copy.pdf'));
  await view.evaluate(() => viewer.blackOut.finish());
});

test('when the other pages can’t be trusted, every page becomes a picture after a question', async () => {
  const doc = await PDFDocument.load(await fs.readFile(t.doc('marie peeters.pdf')));
  // A note on page 3 that answers one on page 1 takes that one along.
  const note = (page, entries) => {
    const ref = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [300, 500, 320, 520], P: page.ref, ...entries }));
    page.node.set(PDFName.of('Annots'), doc.context.obj([...(page.node.Annots()?.asArray() ?? []), ref]));
    return ref;
  };
  const first = note(doc.getPage(0), { Contents: PDFString.of('verborgen') });
  note(doc.getPage(2), { Contents: PDFString.of('answer'), IRT: first });
  await fs.writeFile(t.doc('odd.pdf'), await doc.save());
  await openWith(t, 'odd.pdf');
  const view = await t.frame();
  await view.selectOption('#zoom', 'page-fit');
  await start(view);
  await over(t, view, 'Number 0470123456');
  const out = t.doc('odd out.pdf');
  await offer(t, out);
  await view.click('#blacking .primary');
  await dialog(view);
  await press(view, 'Save…');
  await view.waitForSelector('dialog[open] h2:text("Make every page a picture?")');
  await press(view, 'Make pictures');
  await saved(view);
  const { pages } = await inspect(out);
  assert.deepEqual(pages.map(({ text, rotate }) => [text, rotate]), [['', 0], ['', 90], ['', 0]]);
  const words = await wordsIn(out);
  assert.deepEqual(['verborgen', '0470123456', 'Peeters'].map((secret) => words.includes(secret)), [false, false, false]);
});

test('the copy of a protected document asks for the same password', async () => {
  await t.answer('open', [t.doc('safe.pdf')]);
  await t.page.keyboard.press('Control+o');
  const view = await (await t.page.waitForSelector('iframe.active')).contentFrame();
  await t.page.waitForSelector('.tab.active:has-text("safe.pdf")');
  const asking = await (await t.page.waitForSelector('iframe.active')).contentFrame();
  await asking.fill('input[type=password]', 'geheim');
  await t.page.keyboard.press('Enter');
  const open = await t.frame();
  await open.selectOption('#zoom', 'page-fit');
  await start(open);
  await over(t, open, 'Number 0470123456');
  const out = t.doc('safe out.pdf');
  await offer(t, out);
  await open.click('#blacking .primary');
  await dialog(open);
  await press(open, 'Save…');
  await saved(open);
  await assert.rejects(inspect(out), /password/i);
  const { pages } = await inspect(out, 'geheim');
  assert.equal(pages[0].text, '');
  assert.match(pages[2].text, /Marie Peeters/);
  assert.ok(view);
});

test('nothing went wrong in the window', () => assert.deepEqual(t.problems, []));
