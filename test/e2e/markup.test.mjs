import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { drag, inspect, openWith, save, selectText, until } from './helpers.mjs';

let t, frame;
before(async () => {
  t = await launch(['report.pdf']);
  frame = await t.frame();
  await frame.selectOption('#zoom', 'page-fit');
  await drawn();
});
after(() => t?.stop());

const pick = async (key, kind) => {
  await t.page.keyboard.press(key);
  await until(frame, `the kind ${kind}`, (wanted) => viewer.tools.kind === wanted, kind);
};
// A new zoom redraws the page, and until that is done the old text is there but nothing can be drawn on it.
const drawn = () =>
  until(frame, 'page 1 to be drawn', () => {
    const view = viewer.pdfViewer.getPageView(0);
    const shown = (layer) => view.div.querySelector(`.${layer}:not([hidden])`);
    return view.renderingState === 3 && shown('textLayer') && (viewer.tools.current === 'select' || shown('annotationEditorLayer'));
  });
const count = (selector) => frame.locator(`.page[data-page-number="1"] ${selector}`).count();
const kindsOf = (page) => page.kinds.filter((kind) => !['Link', 'Popup'].includes(kind)).sort();
const point = async (x, y) => {
  const box = await (await frame.$('.page[data-page-number="1"]')).boundingBox();
  return [box.x + box.width * x, box.y + box.height * y];
};
/** Select part of a line of text on page 1 with the mouse. Returns where that line is. */
async function selectLine(number) {
  const line = await frame.locator('.page[data-page-number="1"] .textLayer span').nth(number).boundingBox();
  const y = line.y + line.height / 2;
  await selectText(t, [line.x + 30, y], [line.x + line.width - 40, y]);
  return line;
}

test('selected text is underlined and struck out', async () => {
  await pick('u', 'underline');
  const line = await selectLine(4);
  await until(frame, 'the underline', () => document.querySelectorAll('.highlightEditor').length === 1);
  const mark = await frame.locator('.highlightEditor').boundingBox();
  assert.ok(mark.height < line.height * 0.25, `${mark.height} is a thin line under text of ${line.height}`);
  assert.ok(mark.y > line.y + line.height * 0.6 && mark.y < line.y + line.height * 1.1, 'it runs under the text');
  await pick('k', 'strike');
  const other = await selectLine(7);
  await until(frame, 'the strike-out', () => document.querySelectorAll('.highlightEditor').length === 2);
  const strike = await frame.locator('.highlightEditor').nth(1).boundingBox();
  assert.ok(Math.abs(strike.y + strike.height / 2 - (other.y + other.height * 0.56)) < 2, 'it runs through the text');
});

test('underlining can start in the margin next to the text', async () => {
  await pick('u', 'underline');
  const line = await frame.locator('.page[data-page-number="1"] .textLayer span').nth(14).boundingBox();
  const y = line.y + line.height / 2;
  await selectText(t, [line.x - 25, y], [line.x + line.width * 0.6, y]);
  await until(frame, 'the line', () => document.querySelectorAll('.highlightEditor').length === 3);
  assert.ok((await frame.locator('.highlightEditor').last().boundingBox()).height < line.height * 0.3);
  await t.page.keyboard.press('Control+z');
  await until(frame, 'the line to go', () => document.querySelectorAll('.highlightEditor').length === 2);
});

test('a click near a thin line selects it, so it can be deleted', async () => {
  const mark = await frame.locator('.highlightEditor').nth(1).boundingBox();
  await t.page.mouse.click(mark.x + mark.width / 2, mark.y + mark.height + 3);
  await frame.waitForSelector('.highlightEditor.selectedEditor');
  await t.page.keyboard.press('Delete');
  await until(frame, 'the line to go', () => document.querySelectorAll('.highlightEditor').length === 1);
  await t.page.keyboard.press('Control+z');
  await until(frame, 'the line to return', () => document.querySelectorAll('.highlightEditor').length === 2);
});

test('the highlighter keeps its own colour', async () => {
  await pick('h', 'marker');
  await selectLine(10);
  await until(frame, 'the highlight', () => document.querySelectorAll('.highlightEditor').length === 3);
});

test('arrows, boxes and lines are drawn by dragging', async () => {
  await pick('a', 'arrow');
  await drag(t, frame, [0.55, 0.62], [0.75, 0.72]);
  await until(frame, 'the arrow', () => document.querySelectorAll('.inkEditor').length === 1);
  await pick('b', 'box');
  await drag(t, frame, [0.2, 0.76], [0.5, 0.9]);
  await until(frame, 'the box', () => document.querySelectorAll('.inkEditor').length === 2);
  await pick('l', 'line');
  await drag(t, frame, [0.55, 0.76], [0.8, 0.76]);
  await until(frame, 'the line', () => document.querySelectorAll('.inkEditor').length === 3);
  // A click without dragging, or a drag that is called off, leaves nothing.
  await t.page.mouse.click(...(await point(0.6, 0.85)));
  await t.page.mouse.move(...(await point(0.6, 0.85)));
  await t.page.mouse.down();
  await t.page.mouse.move(...(await point(0.8, 0.9)), { steps: 4 });
  await t.page.keyboard.press('Escape');
  await t.page.mouse.up();
  assert.equal(await count('.inkEditor'), 3);
  assert.equal(await frame.locator('.shape-preview').count(), 0);
});

test('shapes are undone and redone one at a time', async () => {
  await t.page.keyboard.press('Control+z');
  await until(frame, 'the line to go', () => document.querySelectorAll('.inkEditor').length === 2);
  await t.page.keyboard.press('Control+y');
  await until(frame, 'the line to return', () => document.querySelectorAll('.inkEditor').length === 3);
});

test('with the pen in hand, one click on a colour, width or kind is enough', async () => {
  await pick('d', 'pen');
  const before = await count('.inkEditor');
  const drawn = () => frame.evaluate(() => [...document.querySelectorAll('svg.draw')].slice(-1).map((svg) => svg.getAttribute('stroke').toLowerCase())[0]);
  await drag(t, frame, [0.55, 0.3], [0.65, 0.32]);
  assert.equal(await drawn(), '#c62b20');
  await frame.click('#strip [aria-label=Blue]');
  assert.equal(await frame.getAttribute('#strip [aria-label=Blue]', 'aria-checked'), 'true');
  await drag(t, frame, [0.55, 0.36], [0.65, 0.38]);
  await until(frame, 'the finished red line', (many) => document.querySelectorAll('.inkEditor').length === many + 1, before);
  assert.equal(await drawn(), '#1f4fa8');
  assert.equal(await frame.evaluate(() => [...document.querySelectorAll('svg.draw')].at(-2).getAttribute('stroke').toLowerCase()), '#c62b20', 'the line before it stays red');
  await frame.click('#strip [aria-label=Red]');
  await drag(t, frame, [0.55, 0.42], [0.65, 0.44]);
  await frame.click('#strip [data-kind=box]');
  await until(frame, 'the box kind', () => viewer.tools.kind === 'box');
  assert.equal(await count('.selectedEditor'), 0);
  for (let left = 3; left--; ) await t.page.keyboard.press('Control+z');
  await until(frame, 'the lines to go', (many) => document.querySelectorAll('.inkEditor').length === many, before);
});

test('a box that is still selected does not get in the way', async () => {
  await t.page.keyboard.press('Escape');
  await pick('b', 'box');
  const before = await count('.inkEditor');
  await drag(t, frame, [0.55, 0.3], [0.9, 0.5]);
  await until(frame, 'the box', (many) => document.querySelectorAll('.inkEditor').length === many + 1, before);
  const grab = async () => {
    const edge = await point(0.7, 0.3);
    await t.page.mouse.move(edge[0], edge[1] - 20);
    await t.page.mouse.move(...edge, { steps: 5 });
    await frame.waitForSelector('.inkEditor.reachable');
    await t.page.mouse.click(...edge);
    await frame.waitForSelector('.inkEditor.selectedEditor');
  };
  await grab();
  const place = () => frame.evaluate(() => { const { x, y } = document.querySelector('.inkEditor.selectedEditor').getBoundingClientRect(); return [x, y].map(Math.round); });
  const was = await place();
  await drag(t, frame, [0.62, 0.36], [0.8, 0.44]);
  await until(frame, 'a second box inside the first', (many) => document.querySelectorAll('.inkEditor').length === many + 2, before);
  await t.page.keyboard.press('Control+z');
  await until(frame, 'the inner box to go', (many) => document.querySelectorAll('.inkEditor').length === many + 1, before);
  // Its handles, edge and buttons do keep working while it is selected.
  await grab();
  assert.deepEqual(await place(), was, 'nothing has moved so far');
  const corner = await (await frame.$('.inkEditor.selectedEditor .resizer.bottomRight')).boundingBox();
  const grip = [corner.x + corner.width / 2, corner.y + corner.height / 2].map(Math.round);
  const width = () => frame.evaluate(() => document.querySelector('.inkEditor.selectedEditor').getBoundingClientRect().width);
  const wide = await width();
  await t.page.mouse.move(...grip);
  await t.page.mouse.down();
  await t.page.mouse.move(grip[0] - 60, grip[1] - 40, { steps: 6 });
  await t.page.mouse.up();
  assert.ok(await width() < wide - 30, 'the handle resizes the box');
  await frame.click('.inkEditor.selectedEditor .editToolbar .deleteButton');
  await until(frame, 'the box to be deleted', (many) => document.querySelectorAll('.inkEditor').length === many, before);
});

test('you can write inside a box, and still grab the box by its edge', async () => {
  await pick('d', 'pen');
  await drag(t, frame, [0.28, 0.8], [0.42, 0.86]);
  await until(frame, 'the handwriting', () => document.querySelectorAll('svg.draw').length === 4);
  await pick('b', 'box');
  const edge = await point(0.3, 0.76);
  await t.page.mouse.move(edge[0], edge[1] - 20);
  await t.page.mouse.move(...edge, { steps: 5 });
  await frame.waitForSelector('.inkEditor.reachable');
  await t.page.mouse.click(...edge);
  await frame.waitForSelector('.inkEditor.selectedEditor');
  assert.equal(await count('.selectedEditor'), 1);
});

test('stamps are placed, with the date or your own words', async () => {
  await t.page.keyboard.press('Escape');
  await frame.click('button[data-tool=stamp]');
  await frame.click('.rubber:text-is("Paid")');
  await until(frame, 'the stamp', () => document.querySelectorAll('.stampEditor canvas').length === 1);
  await frame.check('.stamp-options input[type=checkbox]');
  await frame.fill('.stamp-options input[type=text]', 'Gezien door Ann');
  await t.page.keyboard.press('Enter');
  await until(frame, 'the second stamp', () => document.querySelectorAll('.stampEditor canvas').length === 2);
  await frame.waitForSelector('.signature-slot .rubber:text-is("Gezien door Ann")');
  await t.page.keyboard.press('Control+z');
  await until(frame, 'one stamp to go', () => document.querySelectorAll('.stampEditor').length === 1);
  await t.page.keyboard.press('Control+y');
  await until(frame, 'the stamp to return', () => document.querySelectorAll('.stampEditor canvas').length === 2);
});

test('all of it is in the saved file as standard marks', async () => {
  await save(t, frame);
  const [page] = (await inspect(t.doc('report.pdf'))).pages;
  assert.deepEqual(kindsOf(page), ['Highlight', 'Highlight', 'Highlight', 'Ink', 'Ink', 'Ink', 'Ink', 'Stamp', 'Stamp']);
  const colors = page.annotations.filter(({ subtype }) => subtype === 'Highlight').map(({ color }) => [...color].join());
  assert.deepEqual(colors.sort(), ['198,43,32', '198,43,32', '255,228,92']);
  const stamps = page.annotations.filter(({ subtype }) => subtype === 'Stamp').map(({ rect }) => [rect[2] - rect[0], rect[3] - rect[1]].map(Math.round));
  assert.ok(stamps.every(([width, height]) => width > 60 && width < 320 && height >= 37 && height <= 52), JSON.stringify(stamps));
});

test('after opening the file again every mark can still be changed', async () => {
  await t.page.keyboard.press('Control+w');
  await t.page.waitForFunction(() => !document.querySelector('.tab'));
  await openWith(t, 'report.pdf');
  frame = await t.frame();
  await frame.selectOption('#zoom', 'page-fit');
  await pick('b', 'box');
  await until(frame, 'the marks to be editable', () => document.querySelectorAll('.inkEditor').length === 4 && document.querySelectorAll('.stampEditor').length === 2);
  // The corners of the box are still sharp: the drawn path passes exactly through them.
  const reach = await frame.evaluate(() => [...document.querySelectorAll('.page[data-page-number="1"] svg.draw')].map((svg) => {
    const path = svg.querySelector('path');
    const [x, y, width, height] = svg.getAttribute('viewBox').split(' ').map(Number);
    const ends = [...path.getAttribute('d').matchAll(/(-?[\d.]+) (-?[\d.]+)(?=[MLC]|$)/g)].map((m) => [(m[1] - x) / width, (m[2] - y) / height]);
    return [[0, 0], [1, 0], [1, 1], [0, 1]].every(([a, b]) => ends.some(([c, d]) => Math.hypot(a - c, b - d) < 0.09));
  }));
  assert.equal(reach.filter(Boolean).length, 1, 'one drawing is a box with four corners');
  const edge = await point(0.3, 0.76);
  await t.page.mouse.move(edge[0], edge[1] - 20);
  await t.page.mouse.move(...edge, { steps: 5 });
  await frame.waitForSelector('.inkEditor.reachable');
  await t.page.mouse.click(...edge);
  await frame.waitForSelector('.inkEditor.selectedEditor');
  await t.page.keyboard.press('Delete');
  await until(frame, 'the box to go', () => document.querySelectorAll('.inkEditor').length === 3);
  await save(t, frame);
  assert.deepEqual(kindsOf((await inspect(t.doc('report.pdf'))).pages[0]).filter((kind) => kind === 'Ink').length, 3);
});

test('on a page that was turned, marks land where they are put', async () => {
  await t.page.keyboard.press('Escape');
  await t.page.keyboard.press('Escape');
  await frame.click('#sheets li[data-index="1"]');
  await frame.click('#turn-right');
  await until(frame, 'the turn', () => /Turned/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'));
  await until(frame, 'page 2', () => document.querySelector('.page[data-page-number="2"][data-loaded="true"] .textLayer .endOfContent'));
  await pick('u', 'underline');
  const line = await frame.locator('.page[data-page-number="2"] .textLayer span').nth(4).boundingBox();
  assert.ok(line.height > line.width, 'the text now runs down the page');
  const x = line.x + line.width / 2;
  await selectText(t, [x, line.y + 30], [x, line.y + line.height - 40]);
  const mark = frame.locator('.page[data-page-number="2"] .highlightEditor');
  await mark.waitFor();
  const box = await mark.boundingBox();
  assert.ok(box.width < line.width * 0.25 && box.height > line.height * 0.5, `the line runs along the text: ${JSON.stringify([box, line])}`);
  assert.ok(box.x < line.x + line.width * 0.4, 'on the side where the letters stand');
  await pick('a', 'arrow');
  await drag(t, frame, [0.6, 0.5], [0.8, 0.7], 2);
  const arrow = frame.locator('.page[data-page-number="2"] .inkEditor');
  await arrow.waitFor();
  const page = await frame.locator('.page[data-page-number="2"]').boundingBox();
  const place = await arrow.boundingBox();
  assert.ok(Math.abs((place.x + place.width - page.x) / page.width - 0.8) < 0.03 && Math.abs((place.y + place.height - page.y) / page.height - 0.7) < 0.03);
  await frame.click('button[data-tool=stamp]');
  await frame.click('.rubber:text-is("Approved")');
  const stamp = frame.locator('.page[data-page-number="2"] .stampEditor');
  await stamp.locator('canvas').waitFor();
  const size = await stamp.boundingBox();
  assert.ok(size.width > size.height * 2, `the stamp is upright: ${size.width} × ${size.height}`);
  await save(t, frame);
  const saved = (await inspect(t.doc('report.pdf'))).pages[1];
  assert.deepEqual(kindsOf(saved), ['Highlight', 'Ink', 'Stamp']);
  const { rect } = saved.annotations.find(({ subtype }) => subtype === 'Stamp');
  assert.ok(rect[3] - rect[1] > (rect[2] - rect[0]) * 2, 'on paper it is turned along with the page');
  if (process.env.BLAD_SHOTS) {
    await t.page.screenshot({ path: `${process.env.BLAD_SHOTS}/turned.png` });
    await t.page.keyboard.press('Control+w');
    await t.page.waitForFunction(() => !document.querySelector('.tab'));
    await openWith(t, 'report.pdf');
    frame = await t.frame();
    await frame.click('#sheets li[data-index="1"]');
    await t.page.waitForTimeout(500);
    await t.page.screenshot({ path: `${process.env.BLAD_SHOTS}/turned-again.png` });
  }
});

test('Esc halfway through a stroke drops that stroke only', async () => {
  await t.page.keyboard.press('Escape');
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.selectOption('#zoom', 'page-fit');
  await pick('d', 'pen');
  await drawn();
  const strokes = () => frame.evaluate(() => [...document.querySelectorAll('.page[data-page-number="1"] svg.draw path')].reduce((sum, path) => sum + (path.getAttribute('d')?.match(/M/g)?.length ?? 0), 0));
  const had = await strokes();
  const calledOff = async (y) => {
    await t.page.mouse.move(...(await point(0.55, y)));
    await t.page.mouse.down();
    await t.page.mouse.move(...(await point(0.75, y)), { steps: 8 });
    // Without a stroke under way Esc puts the pen away, and then the count below says nothing.
    assert.equal(await frame.locator('.annotationEditorLayer.drawing').count(), 1, 'a stroke is under way');
    await t.page.keyboard.press('Escape');
    await t.page.mouse.move(...(await point(0.8, y)), { steps: 4 });
    await t.page.mouse.up();
  };
  const line = async (y, many) => {
    await drag(t, frame, [0.55, y], [0.75, y]);
    await until(frame, `${many} strokes`, (wanted) => [...document.querySelectorAll('.page[data-page-number="1"] svg.draw path')].reduce((sum, path) => sum + (path.getAttribute('d')?.match(/M/g)?.length ?? 0), 0) === wanted, many);
  };
  // As the very first stroke.
  await calledOff(0.08);
  assert.equal(await strokes(), had);
  await line(0.11, had + 1);
  // After other strokes, which stay.
  await line(0.14, had + 2);
  await calledOff(0.17);
  assert.equal(await strokes(), had + 2);
  assert.equal(await frame.evaluate(() => viewer.tools.current), 'draw');
  await line(0.2, had + 3);
  // Without a stroke under way Esc does what it did before.
  await t.page.keyboard.press('Escape');
  await t.page.keyboard.press('Escape');
  await until(frame, 'the pen put away', () => viewer.tools.current === 'select');
  assert.ok((await strokes()) >= 3, 'the new strokes are still there');
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
