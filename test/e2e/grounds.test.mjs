// Marks that are dragged to a page of another size, a turned one, or a cropped one; and undoing changes to several marks.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import { PDFDocument, PDFName, PDFString, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { drag, inspect, openWith, save, until } from './helpers.mjs';

let t, frame;
async function sheets() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const [size, turn, crop] of [[[300, 220]], [[400, 300]], [[300, 220], 90], [[340, 260], 0, [30, 20, 300, 220]]]) {
    const page = doc.addPage(size);
    page.drawText('Some words on the page', { x: 40, y: 40, size: 12, font });
    if (turn) page.setRotation(degrees(turn));
    if (crop) page.setCropBox(...crop);
  }
  return doc.save();
}
/** One page with a freehand highlight of a single point, the way another program wrote it. */
async function dotted() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 220]);
  page.drawText('Words to mark', { x: 40, y: 150, size: 14 });
  const dot = doc.context.obj({ Type: 'Annot', Subtype: 'Ink', IT: 'InkHighlight', Rect: [100, 60, 112, 72], F: 4, C: [1, 0.9, 0.4], InkList: [[106, 66, 107, 66, 107, 67]], BS: { W: 12 } });
  page.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(dot)]));
  return doc.save();
}
/** Text boxes of another program: two lines each, drawn lower in the box than PDF.js would. One box has no room to spare. */
async function foreign() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 400]);
  const Font = (await doc.embedFont(StandardFonts.Helvetica)).ref;
  const boxes = [[[60, 250, 260, 330], 'Roomy box'], [[60, 100, 260, 142], 'Tight box']].map(([rect, word]) => {
    const [width, height] = [rect[2] - rect[0], rect[3] - rect[1]];
    const look = doc.context.stream(`BT /Helv 18 Tf 0 0.3 0.5 rg 0 24 Td (${word}) Tj 0 -18 Td (second line) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, width, height], Resources: { Font: { Helv: Font } } });
    const box = { Type: 'Annot', Subtype: 'FreeText', Rect: rect, F: 4, DA: PDFString.of('/Helv 18 Tf 0 0.3 0.5 rg'), Contents: PDFString.of(`${word}\nsecond line`), AP: { N: doc.context.register(look) } };
    return doc.context.register(doc.context.obj(box));
  });
  page.node.set(PDFName.of('Annots'), doc.context.obj(boxes));
  return doc.save();
}
before(async () => {
  t = await launch([]);
  await fs.writeFile(t.doc('dotted.pdf'), await dotted());
});
after(() => t?.stop());
/** Every test has its own copy, so what one leaves behind doesn't disturb the next. */
let name, count = 0;
beforeEach(async () => {
  name = `sheets ${++count}.pdf`;
  await fs.writeFile(t.doc(name), await sheets());
  await open();
});
async function open() {
  await openWith(t, name);
  frame = await t.frame();
  await frame.selectOption('#zoom', '0.5');
  await frame.locator('.page[data-page-number="4"] .textLayer .endOfContent').waitFor({ state: 'attached' });
}

const press = (key) => t.page.keyboard.press(key);
const use = async (name, tool = name) => {
  await frame.evaluate((wanted) => void (viewer.tools.kind !== wanted && viewer.tools.current !== wanted && viewer.tools.use(wanted)), name);
  await until(frame, `the tool ${tool}`, (wanted) => viewer.tools.current === wanted, tool);
};
/** The only mark: its page, its place in the file and on the screen, and for a drawing the way it runs on the screen. */
const look = async () => {
  const { y: top } = await t.page.locator('iframe.active').boundingBox();
  const seen = await frame.evaluate(() => {
    const [mark] = [0, 1, 2, 3].flatMap((page) => [...viewer.tools.ui.getEditors(page)]).filter(({ div }) => div?.isConnected);
    const { width, height, left, top } = mark.div.getBoundingClientRect();
    const page = viewer.pdfViewer.getPageView(mark.pageIndex);
    const corner = page.div.getBoundingClientRect();
    const line = mark.serialize(true)?.paths?.points[0];
    const [from, to] = line ? [line.slice(0, 2), line.slice(2, 4)].map((point) => page.viewport.convertToViewportPoint(...point)) : [];
    return { page: mark.pageIndex + 1, rect: mark.getPDFRect().map(Math.round), size: [width, height].map(Math.round), middle: [left + width / 2, top + height / 2], inside: left >= corner.left - 2 && top >= corner.top - 2, way: line && Math.round(Math.atan2(to[1] - from[1], to[0] - from[0]) * 10) / 10 };
  });
  seen.middle[1] += top; // The mouse counts from the corner of the window.
  return seen;
};
const near = (a, b, room, what) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) <= room, `${what}: ${a} is not ${b}`));

const MAKE = {
  arrow: async () => {
    await use('arrow', 'draw');
    await drag(t, frame, [0.5, 0.3], [0.75, 0.42]);
  },
  stamp: async () => {
    await use('stamp');
    await frame.click('.rubber >> nth=1');
    await frame.locator('.stampEditor canvas').waitFor();
  },
  text: async () => {
    await use('text');
    const page = await frame.locator('.page[data-page-number="1"]').boundingBox();
    await t.page.mouse.click(page.x + page.width * 0.4, page.y + page.height * 0.3);
    await until(frame, 'the box', () => document.activeElement.isContentEditable);
    await t.page.keyboard.type('Two words');
    await press('Escape');
  },
};
for (const [kind, make] of Object.entries(MAKE)) {
  test(`${kind}: the same size and the same way up on every page, and back again`, async () => {
    await make();
    await until(frame, 'the mark', () => [...viewer.tools.ui.getEditors(0)].length === 1);
    const first = await look();
    for (const page of [2, 3, 4]) {
      const { middle } = await look();
      const sheet = await frame.locator(`.page[data-page-number="${page}"]`).boundingBox();
      const goal = [sheet.x + sheet.width / 2, sheet.y + sheet.height / 2];
      await t.page.mouse.move(...middle);
      if (kind === 'arrow') await frame.waitForSelector('.inkEditor.reachable'); // The pointer is on the line.
      await t.page.mouse.click(...middle);
      await until(frame, 'the mark to be selected', () => document.querySelector('.selectedEditor'));
      await t.page.mouse.down();
      await t.page.mouse.move(...goal, { steps: 15 });
      await t.page.mouse.up();
      await until(frame, `the mark to be on page ${page}`, (number) => [...viewer.tools.ui.getEditors(number - 1)].length === 1, page);
      const now = await look();
      near(now.size, first.size, 2, `${kind} on page ${page}`);
      near(now.middle, goal, 6, `${kind} on page ${page}`);
      assert.equal(now.inside, true);
      assert.equal(now.way, first.way);
      await save(t, frame);
      const { pages } = await inspect(t.doc(name));
      assert.deepEqual(pages.map(({ annotations }) => annotations.length), [1, 2, 3, 4].map((number) => Number(number === page)));
      const [{ rect, inkLists }] = pages[page - 1].annotations;
      near(rect.map(Math.round), now.rect, 1, `${kind} in the file`);
      for (const [i, value] of (inkLists?.[0] ?? []).entries()) assert.ok(value >= rect[i % 2] - 1 && value <= rect[(i % 2) + 2] + 1, `the ${kind} lies outside its frame`);
    }
    await press('Escape');
    for (const page of [3, 2, 1]) {
      await press('Control+z');
      await until(frame, `the mark to be back on page ${page}`, (number) => [...viewer.tools.ui.getEditors(number - 1)].length === 1, page);
    }
    const last = await look();
    near(last.rect, first.rect, 1, 'after undo');
    assert.equal(last.way, first.way);
    await press('Control+z'); // Each kind of mark is one step.
    await until(frame, 'the mark to go', () => ![0, 1, 2, 3].some((page) => [...viewer.tools.ui.getEditors(page)].length));
    await save(t, frame);
    assert.deepEqual((await inspect(t.doc(name))).pages.map(({ annotations }) => annotations.length), [0, 0, 0, 0]);
  });
}

test('colours of several marks go back one by one', async () => {
  await use('box', 'draw');
  await drag(t, frame, [0.1, 0.1], [0.3, 0.3]);
  await drag(t, frame, [0.5, 0.1], [0.7, 0.3]);
  await until(frame, 'two boxes', () => [...viewer.tools.ui.getEditors(0)].length === 2);
  await press('Escape');
  const colours = () => frame.evaluate(() => [...viewer.tools.ui.getEditors(0)].map(({ color }) => color.toUpperCase()));
  const [RED, BLUE, GREEN] = ['#C62B20', '#1F4FA8', '#1E7A46'];
  const pick = async (which, colour) => {
    await frame.evaluate((at) => viewer.tools.ui.setSelected([...viewer.tools.ui.getEditors(0)][at]), which);
    await frame.click(`#strip .swatches [aria-label=${colour}]`);
  };
  assert.deepEqual(await colours(), [RED, RED]);
  await pick(0, 'Green');
  await pick(1, 'Blue');
  await frame.click('#strip .swatches [aria-label=Green]'); // The same mark again: one step.
  assert.deepEqual(await colours(), [GREEN, GREEN]);
  await press('Control+z');
  assert.deepEqual(await colours(), [GREEN, RED]);
  await press('Control+z');
  assert.deepEqual(await colours(), [RED, RED]);
  await press('Control+y');
  await press('Control+y');
  assert.deepEqual(await colours(), [GREEN, GREEN]);
  // Both at once.
  await frame.evaluate(() => viewer.tools.ui.selectAll());
  await frame.click('#strip .swatches [aria-label=Blue]');
  assert.deepEqual(await colours(), [BLUE, BLUE]);
  await press('Control+z');
  assert.deepEqual(await colours(), [GREEN, GREEN]);
  await frame.evaluate(() => viewer.tools.ui.selectAll());
  await press('Delete');
  await until(frame, 'the boxes to go', () => ![...viewer.tools.ui.getEditors(0)].length);
});

test('a text box from last time that is emptied is gone, also from the file', async () => {
  await MAKE.text();
  await save(t, frame);
  await press('Control+w');
  await open();
  await use('text');
  const box = frame.locator('.freeTextEditor');
  await box.dblclick();
  await until(frame, 'the words to be open', () => document.activeElement.isContentEditable);
  await press('Control+a');
  await press('Delete');
  await press('Escape');
  await box.waitFor({ state: 'detached' });
  await use('select');
  await frame.waitForTimeout(150);
  assert.equal(await frame.locator('.freeTextAnnotation:visible').count(), 0);
  await save(t, frame);
  assert.equal((await inspect(t.doc(name))).pages[0].annotations.length, 0);
});

test('a dot of another program’s highlighter doesn’t keep the tools from working', async () => {
  await openWith(t, 'dotted.pdf');
  frame = await t.frame();
  await use('highlight');
  await until(frame, 'the dot', () => [...viewer.tools.ui.getEditors(0)].length === 1);
  await use('draw');
  await use('select');
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  assert.deepEqual(t.problems, []);
});

test('recolouring a text box of another program leaves it where it was', async () => {
  await fs.writeFile(t.doc('foreign.pdf'), await foreign());
  const boxes = async () => (await inspect(t.doc('foreign.pdf'))).pages[0].annotations.filter(({ subtype }) => subtype === 'FreeText');
  const was = await boxes();
  await openWith(t, 'foreign.pdf');
  frame = await t.frame();
  await frame.selectOption('#zoom', 'page-actual');
  await use('text');
  await until(frame, 'the boxes', () => viewer.tools.ui.getEditors(0) && [...viewer.tools.ui.getEditors(0)].filter(({ div }) => div?.isConnected).length === 2);
  // On screen the words start at the top of the box, 70 points down the page.
  const top = await frame.evaluate(() => {
    const [mark] = viewer.tools.ui.getEditors(0);
    return ((mark.div.getBoundingClientRect().top - mark.div.closest('.page').getBoundingClientRect().top) * 72) / 96;
  });
  assert.ok(Math.abs(top - 70) < 4, `the box starts ${top} points down`);
  for (const index of [0, 1]) {
    await frame.evaluate((index) => {
      viewer.tools.ui.unselectAll();
      viewer.tools.ui.setSelected([...viewer.tools.ui.getEditors(0)][index]);
    }, index);
    await frame.click('#strip [aria-label=Green]');
  }
  await press('Escape');
  await save(t, frame);
  const now = await boxes();
  assert.equal(now.length, 2);
  for (const [index, box] of now.entries()) {
    assert.notDeepEqual([...box.defaultAppearanceData.fontColor], [...was[index].defaultAppearanceData.fontColor], 'the colour changed');
    assert.equal(box.defaultAppearanceData.fontSize, 18, 'the letters keep their size');
  }
  near(now[0].rect, was[0].rect, 0.5, 'the roomy box');
  // The other one gets a little lower at the bottom, or PDF.js would shrink the letters.
  near([0, 2, 3].map((side) => now[1].rect[side]), [0, 2, 3].map((side) => was[1].rect[side]), 0.5, 'the tight box');
  assert.ok(was[1].rect[1] - now[1].rect[1] < 10, `${now[1].rect} is hardly taller`);
});

test('a stamp is as large on screen as in the file, also after opening it again', async () => {
  // The picture in points, at 100%.
  const shown = async () => {
    await frame.locator('.stampEditor canvas').waitFor();
    const { width, height } = await frame.locator('.stampEditor canvas').boundingBox();
    return [width, height].map((side) => (side * 72) / 96);
  };
  const saved = async () => {
    const { rect } = (await inspect(t.doc(name))).pages[0].annotations.find(({ subtype }) => subtype === 'Stamp');
    return [rect[2] - rect[0], rect[3] - rect[1]];
  };
  await frame.selectOption('#zoom', 'page-actual');
  await use('stamp');
  await frame.click('.rubber >> nth=1');
  const first = await shown();
  await save(t, frame);
  near(first, await saved(), 1, 'as placed');
  await press('Control+w');
  await t.page.waitForFunction((title) => ![...document.querySelectorAll('.tab')].some((tab) => tab.textContent.includes(title)), name);
  await open();
  await frame.selectOption('#zoom', 'page-actual');
  await use('stamp');
  near(await shown(), first, 1, 'opened again');
  await frame.evaluate(() => {
    const [mark] = viewer.tools.ui.getEditors(0);
    viewer.tools.ui.setSelected(mark);
    mark.translateInPage(5, 5);
  });
  await save(t, frame);
  near(await saved(), first, 1, 'saved once more');
});
