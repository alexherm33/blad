// Cover the answers: boxes over what you want to work out yourself. They are Blad’s, never the PDF’s.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { launch } from './app.mjs';
import { drag, inspect, openWith, save, selectText, settled, until } from './helpers.mjs';
import { studied } from './studies.mjs';

let t, frame, original;
before(async () => {
  t = await launch(['report.pdf']);
  frame = await t.frame();
  original = await fs.readFile(t.doc('report.pdf'));
  await frame.selectOption('#zoom', 'page-fit');
});
after(() => t?.stop());
beforeEach(async () => {
  if (await frame.evaluate(() => viewer.covers?.editing).catch(() => false)) await t.page.keyboard.press('Escape');
});

const press = async (...keys) => {
  for (const key of keys) await t.page.keyboard.press(key);
};
const boxes = (view = frame) => view.evaluate(() => viewer.covers.boxes.map(({ page, x, y, w, h }) => ({ page, x: +x.toFixed(3), y: +y.toFixed(3), w: +w.toFixed(3), h: +h.toFixed(3) })));
const pages = async () => (await boxes()).map(({ page }) => page);
const near = (a, b, by = 0.006) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);
const editing = (view = frame) => view.evaluate(() => viewer.covers.editing);
const mode = async (view = frame) => {
  if (!(await editing(view))) await press('c');
  await view.waitForSelector('#covering:not([hidden])');
};
const face = (index = 0, page = 1) => `.page[data-page-number="${page}"] .box-layer .box:nth-child(${index + 1}) .box-face`;
const isOpen = (index = 0, page = 1) => frame.getAttribute(face(index, page), 'aria-pressed').then((value) => value === 'true');
/** Where something is in the window, not only in its frame. */
const spot = async (selector, view = frame) => (await view.$(selector)).boundingBox();
const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
const click = async (selector, view = frame) => t.page.mouse.click(...middle(await spot(selector, view)));
/** What the mouse would find on the words of the page. */
const topmost = (words, page = 1) =>
  frame.evaluate(([text, number]) => {
    const span = [...document.querySelectorAll(`.page[data-page-number="${number}"] .textLayer span`)].find((one) => one.textContent === text);
    const { left, top, width, height } = span.getBoundingClientRect();
    return document.elementFromPoint(left + width / 2, top + height / 2).className;
  }, [words, page]);
/** Draw a box around words of the page, wherever they are now. */
async function cover(words, page = 1) {
  await mode();
  const span = await frame.locator(`.page[data-page-number="${page}"] .textLayer span`, { hasText: words }).first().boundingBox();
  await t.page.mouse.move(span.x - 3, span.y - 3);
  await t.page.mouse.down();
  await t.page.mouse.move(span.x + span.width + 3, span.y + span.height + 3, { steps: 5 });
  await t.page.mouse.up();
}
/** Dark and box-green dots in this part of the first page of a PDF, as it is drawn. */
async function coloursIn(file, { x, y, w, h }) {
  const task = pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(file)), verbosity: 0 });
  const page = await (await task.promise).getPage(1);
  const viewport = page.getViewport({ scale: 2 });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas, viewport }).promise;
  const { data } = canvas.getContext('2d').getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), Math.ceil(w * canvas.width), Math.ceil(h * canvas.height));
  await task.destroy();
  const found = { dark: 0, green: 0 };
  for (let at = 0; at < data.length; at += 4) {
    const [r, g, b] = data.subarray(at, at + 3);
    if (r + g + b < 250) found.dark++;
    if (g > r + 8 && g > b + 4 && r > 100) found.green++;
  }
  return found;
}
const removeAll = () => frame.evaluate(() => {
  viewer.covers.start();
  [...document.querySelectorAll('#covering button')].find((button) => button.textContent === 'Remove all')?.click();
  viewer.covers.stop();
});
const stored = async () => JSON.parse(await fs.readFile(path.join(t.dir, 'user', 'covers.json'), 'utf8').catch(() => '{"files":[]}')).files;
/** Wait until this is what is kept for a file: the pages of its boxes. */
async function kept(name, expected) {
  let found;
  for (let i = 0; i < 60; i++) {
    found = (await stored().catch(() => [])).find((entry) => path.basename(entry.path) === name)?.boxes.map(({ page }) => page).sort() ?? [];
    if (JSON.stringify(found) === JSON.stringify(expected)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.deepEqual(found, expected);
}

test('boxes are made, moved, resized, removed, and undone', async () => {
  await press('c');
  await frame.waitForSelector('#covering:not([hidden])');
  assert.match(await frame.textContent('#covering'), /Drag a box over what you want to cover\./);
  await drag(t, frame, [0.2, 0.3], [0.5, 0.36]);
  let [box] = await boxes();
  near(box.x, 0.2);
  near(box.y, 0.3);
  near(box.w, 0.3);
  near(box.h, 0.06);
  assert.equal(await frame.evaluate(() => String(document.getSelection())), '');
  // Too small to be a box.
  await drag(t, frame, [0.7, 0.5], [0.702, 0.49]);
  assert.equal((await boxes()).length, 1);
  // Past the edge of the page it stops there.
  const page = await spot('.page[data-page-number="1"]');
  await t.page.mouse.move(page.x + page.width * 0.9, page.y + page.height * 0.6);
  await t.page.mouse.down();
  await t.page.mouse.move(page.x + page.width + 80, page.y + page.height * 0.65, { steps: 5 });
  await t.page.mouse.up();
  const wide = (await boxes())[1];
  near(wide.x + wide.w, 1, 0.001);
  await press('Delete');
  assert.equal((await boxes()).length, 1);

  await drag(t, frame, [0.3, 0.33], [0.4, 0.43]); // Move.
  [box] = await boxes();
  near(box.x, 0.3);
  near(box.y, 0.4);
  near(box.w, 0.3);
  const corner = middle(await spot('.box.selected .box-handle.se'));
  await t.page.mouse.move(...corner);
  await t.page.mouse.down();
  await t.page.mouse.move(corner[0] + page.width * 0.1, corner[1] + page.height * 0.05, { steps: 5 });
  await t.page.mouse.up();
  [box] = await boxes();
  near(box.x, 0.3);
  near(box.w, 0.4);
  near(box.h, 0.11);
  const top = middle(await spot('.box.selected .box-handle.nw'));
  await t.page.mouse.move(...top);
  await t.page.mouse.down();
  await t.page.mouse.move(top[0] + page.width * 0.9, top[1] + page.height * 0.9, { steps: 5 }); // Never inside out.
  await t.page.mouse.up();
  [box] = await boxes();
  near(box.x + box.w, 0.7);
  near(box.w, 6 / page.width, 0.003);
  await press('Control+z');
  near((await boxes())[0].w, 0.4);

  await press('ArrowRight', 'Shift+ArrowDown');
  near((await boxes())[0].x, 0.3 + 1 / page.width, 0.0011);
  near((await boxes())[0].y, 0.4 + 10 / page.height, 0.0011);
  await press('Control+z', 'Control+z');
  near((await boxes())[0].x, 0.3, 0.0011);
  await press('Control+y');
  near((await boxes())[0].x, 0.3 + 1 / page.width, 0.0011);

  await click(face());
  await click('.box.selected .box-remove');
  assert.equal((await boxes()).length, 0);
  await press('Control+z');
  assert.equal((await boxes()).length, 1);
  await click(face());
  await press('Backspace');
  assert.equal((await boxes()).length, 0);
  await press('Control+z');
  await frame.click('#covering button:text("Remove all")');
  assert.equal((await boxes()).length, 0);
  await frame.click('#toast button:text("Undo")');
  assert.equal((await boxes()).length, 1);
  await press('Escape');
  assert.equal(await editing(), false);
  assert.ok(await frame.isHidden('#covering'));
  await removeAll();
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
});

test('a closed box hides and blocks what is under it, an open one lets it through', async () => {
  await cover('marker-1');
  await press('Escape');
  assert.equal(await isOpen(), false);
  assert.equal(await frame.getAttribute(face(), 'aria-label'), 'Covered. Press Enter to look');
  assert.equal(await topmost('marker-1'), 'box-face');
  await click(face());
  assert.equal(await isOpen(), true);
  assert.notEqual(await topmost('marker-1'), 'box-face');
  const span = await frame.locator('.page[data-page-number="1"] .textLayer span', { hasText: 'marker-1' }).boundingBox();
  await selectText(t, [span.x + 1, span.y + span.height / 2], [span.x + span.width - 1, span.y + span.height / 2]);
  assert.match(await frame.evaluate(() => String(document.getSelection())), /marker/);
  await click('.box-again');
  assert.equal(await isOpen(), false);
  // The keyboard gets there too.
  await frame.focus(face());
  await press('Enter');
  assert.equal(await isOpen(), true);
  await press(' ');
  assert.equal(await isOpen(), false);
  // With a tool in hand, a press on a box only opens it.
  await frame.click('button[data-tool=draw]');
  await until(frame, 'the pen', () => viewer.tools.current === 'draw');
  await click(face());
  assert.equal(await isOpen(), true);
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  await frame.click('#more-menu');
  await frame.click('.menu:popover-open button:has-text("Cover all again")');
  assert.equal(await isOpen(), false);
  await frame.click('#more-menu');
  assert.ok(await frame.isDisabled('.menu:popover-open button:has-text("Cover all again")'));
  await press('Escape');
  // Choosing a tool ends the mode, and starting the mode puts the tool away.
  await mode();
  await until(frame, 'no tool', () => viewer.tools.current === 'select');
  await frame.click('button[data-tool=highlight]');
  await until(frame, 'the mode to end', () => !viewer.covers.editing);
  await press('Escape');
  await removeAll();

  // A link.
  await mode();
  await drag(t, frame, [0.06, 0.05], [0.42, 0.14]);
  await press('Escape');
  await t.page.mouse.click(...middle(await spot('.page[data-page-number="1"] .annotationLayer a')));
  await frame.waitForTimeout(300);
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentPageNumber), 1);
  assert.equal(await isOpen(), true);
  await t.page.mouse.click(...middle(await spot('.page[data-page-number="1"] .annotationLayer a')));
  await until(frame, 'the link', () => viewer.pdfViewer.currentPageNumber === 7);
  // The jump is over once the page it led to is drawn.
  await until(frame, 'the page it led to', () => document.querySelector('.page[data-page-number="7"][data-loaded="true"] .textLayer .endOfContent'));
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await removeAll();
});

test('a form field under a closed box can’t be filled in', async () => {
  await openWith(t, 'form.pdf');
  const form = await t.frame();
  await form.selectOption('#zoom', 'page-fit');
  const field = await (await form.$('input[name="person.name"]')).boundingBox();
  await press('c');
  await t.page.mouse.move(field.x - 4, field.y - 4);
  await t.page.mouse.down();
  await t.page.mouse.move(field.x + field.width + 4, field.y + field.height + 4, { steps: 5 });
  await t.page.mouse.up();
  await press('Escape');
  await t.page.mouse.click(...middle(field));
  await press('x');
  assert.equal(await form.inputValue('input[name="person.name"]'), '');
  await t.page.mouse.click(...middle(field)); // Open now.
  await press('y');
  assert.equal(await form.inputValue('input[name="person.name"]'), 'y');
  await press('Control+w');
  await t.page.click('dialog[open] button:text("Don’t save")');
  frame = await t.frame();
});

test('boxes follow zoom, a turned view and turned pages', async () => {
  // The page a link led to may still take the view back, so go to page 1 until it stays there.
  await until(frame, 'page 1 to stay', () => {
    const now = performance.now();
    if (viewer.pdfViewer.currentPageNumber !== 1) window.since = null;
    viewer.pdfViewer.currentPageNumber = 1;
    return now - (window.since ??= now) > 500;
  });
  await frame.selectOption('#zoom', 'page-fit');
  await cover('marker-1');
  await press('Escape');
  const stays = async (what) => {
    await frame.waitForTimeout(250);
    await until(frame, `the box over the words ${what}`, () => {
      const span = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((one) => one.textContent === 'marker-1');
      const face = document.querySelector('.page[data-page-number="1"] .box-face');
      if (!span || !face) return false;
      const [a, b] = [span.getBoundingClientRect(), face.getBoundingClientRect()];
      return a.left >= b.left - 2 && a.right <= b.right + 2 && a.top >= b.top - 2 && a.bottom <= b.bottom + 2 && b.width < a.width + 30 && b.height < a.height + 30;
    });
  };
  await stays('at first');
  await frame.selectOption('#zoom', '2');
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.waitForTimeout(400);
  await until(frame, 'the zoomed box', () => {
    const span = [...document.querySelectorAll('.textLayer span')].find((one) => one.textContent === 'marker-1').getBoundingClientRect();
    const face = document.querySelector('.box-face').getBoundingClientRect();
    return face.width > span.width && face.width < span.width + 30;
  });
  await frame.selectOption('#zoom', 'page-fit');
  for (const angle of [90, 180, 270, 0]) {
    await frame.evaluate((value) => (viewer.pdfViewer.pagesRotation = value), angle);
    await stays(`turned ${angle}`);
  }
  // A box drawn on a turned view lies where it was drawn.
  await frame.evaluate(() => (viewer.pdfViewer.pagesRotation = 90));
  await mode();
  await drag(t, frame, [0.2, 0.2], [0.5, 0.3]);
  await press('Escape');
  const [first] = await frame.$$eval('.box-layer .box', (all) => all.map((box) => [box.style.left, box.style.width]));
  assert.ok(first);
  const turned = (await boxes()).find(({ h }) => h > 0.2);
  near(turned.w, 0.1);
  near(turned.h, 0.3);
  near(turned.x, 0.2);
  near(turned.y, 0.5);
  await frame.evaluate(() => (viewer.pdfViewer.pagesRotation = 0));
  // Turn the page itself, and back with undo.
  const before = await boxes();
  await frame.click('[data-panel=pages]');
  await frame.click('.sheets li >> nth=0');
  await frame.click('#turn-right');
  await until(frame, 'a turned page', () => viewer.pdfViewer.getPageView(0)?.viewport.rotation === 90); // There are no pages while the document is replaced.
  await settled(frame);
  assert.deepEqual(await boxes(), before);
  await stays('on a turned page');
  await press('Control+z');
  await until(frame, 'the page back', () => !viewer.dirty);
  await settled(frame);
  assert.deepEqual(await boxes(), before);
  await removeAll();
  await kept('report.pdf', []);
});

test('boxes go along with their pages, are kept only for what is on disk, and survive a restart', async () => {
  for (const page of [2, 3]) {
    await frame.evaluate((number) => (viewer.pdfViewer.currentPageNumber = number), page);
    await frame.waitForSelector(`.page[data-page-number="${page}"] .textLayer .endOfContent`, { state: 'attached' });
    await mode();
    await drag(t, frame, [0.2, 0.3], [0.5, 0.36], page);
    await press('Escape');
  }
  await kept('report.pdf', [1, 2]);
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  await press('Control+s');
  assert.deepEqual(await fs.readFile(t.doc('report.pdf')), original);

  const change = async (sources, expected) => {
    await frame.evaluate((value) => viewer.changePages(value), sources);
    await settled(frame);
    assert.deepEqual((await pages()).sort(), expected);
  };
  await change([{ document: null, includePages: [0, 1, 2, ...Array.from({ length: 9 }, (_, i) => i + 3)], pageIndices: [1, 2, 0, 3, 4, 5, 6, 7, 8, 9, 10, 11] }], [0, 2]);
  await kept('report.pdf', [1, 2]); // Not saved: still the order of the file.
  await press('Control+z');
  await until(frame, 'undone', () => !viewer.dirty);
  await settled(frame);
  assert.deepEqual((await pages()).sort(), [1, 2]);
  await press('Control+y');
  await until(frame, 'redone', () => viewer.dirty);
  await settled(frame);
  assert.deepEqual((await pages()).sort(), [0, 2]);
  await press('Control+z');
  await until(frame, 'undone', () => !viewer.dirty);
  await settled(frame);

  // Delete page 2 in the rail: its box goes, and comes back with undo.
  const before = await boxes();
  await frame.click('[data-panel=pages]');
  await frame.click('.sheets li >> nth=1');
  await press('Delete');
  await until(frame, 'eleven pages', () => viewer.doc.numPages === 11);
  await settled(frame);
  assert.deepEqual(await pages(), [1]);
  await press('Control+z');
  await until(frame, 'twelve pages', () => viewer.doc.numPages === 12);
  await settled(frame);
  assert.deepEqual((await boxes()).sort((a, b) => a.page - b.page), before.sort((a, b) => a.page - b.page));

  // A blank page before them.
  await frame.click('.sheets li >> nth=0');
  await frame.click('#more-menu');
  await frame.click('.menu:popover-open button:has-text("Add a blank page")');
  await until(frame, 'thirteen pages', () => viewer.doc.numPages === 13);
  await settled(frame);
  assert.deepEqual((await pages()).sort(), [2, 3]);
  await kept('report.pdf', [1, 2]);
  await save(t, frame);
  await kept('report.pdf', [2, 3]);
  assert.deepEqual((await inspect(t.doc('report.pdf'))).pages[2].kinds, []);

  // Don’t save: the boxes on disk stay those of the old order.
  await frame.click('.sheets li >> nth=0');
  await press('Delete');
  await until(frame, 'twelve pages', () => viewer.doc.numPages === 12);
  await settled(frame);
  assert.deepEqual((await pages()).sort(), [1, 2]);
  await press('Control+w');
  await t.page.click('dialog[open] button:text("Don’t save")');
  await kept('report.pdf', [2, 3]);
  await openWith(t, 'report.pdf');
  frame = await t.frame();
  await until(frame, 'the boxes back', () => viewer.covers.boxes.length === 2);
  assert.deepEqual((await pages()).sort(), [2, 3]);

  // Save as gives the new file the boxes too.
  await t.answer('save', t.doc('copy.pdf'));
  await press('Control+Shift+S');
  await t.page.waitForSelector('.tab.active:has-text("copy.pdf")');
  await kept('copy.pdf', [2, 3]);
  await kept('report.pdf', [2, 3]);

  // Started again, everything is covered.
  await t.kill();
  t = await launch(['copy.pdf'], { from: t.dir });
  frame = await t.frame();
  await until(frame, 'the boxes', () => viewer.covers.boxes.length === 2);
  assert.ok((await frame.evaluate(() => viewer.covers.boxes)).every(({ open }) => !open));
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  assert.deepEqual(t.problems, []);
});

test('a new document keeps its boxes when it is first saved', async () => {
  await t.answer('save', t.doc('pulled.pdf'));
  await frame.click('#more-menu');
  await frame.click('.menu:popover-open button:has-text("Copy pages to a new PDF")');
  await frame.fill('dialog[open] input', '1-2');
  await frame.click('dialog[open] .primary');
  await t.page.waitForSelector('.tab.active:has-text(", page 1")');
  frame = await t.frame();
  assert.equal((await boxes()).length, 0);
  await mode();
  await drag(t, frame, [0.2, 0.3], [0.5, 0.36]);
  await press('Escape');
  await press('Control+s');
  await t.page.waitForSelector('.tab.active:has-text("pulled.pdf")');
  await kept('pulled.pdf', [0]);
});

test('test yourself asks for the boxes, alone and among highlights', async () => {
  await frame.selectOption('#zoom', 'page-fit');
  await click(face()); // Open, to see that the test covers it again.
  await frame.click('#more-menu');
  await frame.click('.menu:popover-open button:has-text("Test yourself")');
  await frame.waitForSelector('#quiz:not([hidden])');
  assert.ok(await frame.isHidden('.box-layer'));
  assert.match(await frame.textContent('#quiz'), /1 \/ 1/);
  await press(' ');
  await frame.waitForSelector('.covers path.open');
  await press('ArrowRight');
  assert.match(await frame.textContent('#quiz'), /You knew it\./);
  await press('Escape');
  await frame.waitForSelector('.box-face');
  assert.equal(await isOpen(), false);

  await fs.writeFile(t.doc('studied.pdf'), await studied());
  await openWith(t, 'studied.pdf');
  const study = await t.frame();
  await study.selectOption('#zoom', 'page-fit');
  const count = async () => {
    await study.click('#more-menu');
    await study.click('.menu:popover-open button:has-text("Test yourself")');
    await study.waitForSelector('#quiz:not([hidden])');
    return Number((await study.textContent('#quiz .stamp')).split('/')[1]);
  };
  const plain = await count();
  await press('Escape');
  await press('c');
  await drag(t, study, [0.1, 0.5], [0.4, 0.56]);
  await press('Escape');
  assert.equal(await count(), plain + 1);
  const names = await study.$$eval('#quiz .swatches button', (all) => all.map((button) => button.getAttribute('aria-label')));
  assert.ok(names.includes('Boxes'), names.join());
  await study.click('#quiz .swatches button[aria-label="Boxes"]');
  assert.equal(Number((await study.textContent('#quiz .stamp')).split('/')[1]), plain);
  await press('Escape');
  await press('Control+w');
  frame = await t.frame();
});

test('each half of a window has its own boxes', async () => {
  await openWith(t, 'report.pdf');
  const right = await t.frame();
  await press('F8');
  await t.page.click('.choices button:has-text("pulled.pdf")');
  await t.page.waitForSelector('.frames iframe.shown');
  frame = await t.frame();
  const other = await (await t.page.$('iframe.shown')).contentFrame();
  await frame.selectOption('#zoom', 'page-fit');
  const counts = async () => [(await boxes(frame)).length, (await boxes(other)).length];
  const [mine, theirs] = await counts();
  await mode();
  await drag(t, frame, [0.2, 0.5], [0.6, 0.56]);
  assert.deepEqual(await counts(), [mine + 1, theirs]);
  assert.equal(await editing(other), false);
  await press('Escape');
  // A click in the other half opens its box, and only that one.
  await other.evaluate(() => (viewer.pdfViewer.currentPageNumber = 3));
  await other.waitForSelector('.page[data-page-number="3"] .textLayer .endOfContent', { state: 'attached' });
  await other.waitForTimeout(200);
  await t.page.mouse.click(...middle(await spot('.box-face', other)));
  await until(other, 'an open box', () => viewer.covers.boxes.some(({ open }) => open));
  assert.equal(await frame.evaluate(() => viewer.covers.boxes.some(({ open }) => open)), false);
  assert.ok(right);
  await t.page.click('.tab-name:text-is("report.pdf")');
  await press('F8');
});

test('in full screen a click opens a box without turning the page, and print shows the answers', async () => {
  await openWith(t, 'report.pdf');
  frame = await t.frame();
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.selectOption('#zoom', 'page-fit');
  await removeAll();
  await cover('marker-1');
  await t.app.evaluate(({ BrowserWindow }) => {
    const [win] = BrowserWindow.getAllWindows();
    win.setFullScreen = (on) => win.emit(on ? 'enter-full-screen' : 'leave-full-screen');
    globalThis.printed = [];
    win.webContents.print = (options, done) => {
      win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { top: 0, bottom: 0, left: 0, right: 0 } }).then((data) => {
        globalThis.printed.push(data.toString('base64'));
        done(true);
      });
    };
  });
  await press('F11');
  await until(frame, 'full screen', () => document.body.classList.contains('presenting'));
  assert.equal(await editing(), false);
  await frame.waitForTimeout(400);
  await click(face());
  assert.equal(await isOpen(), true);
  await click('.box-again');
  assert.equal(await isOpen(), false);
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentPageNumber), 1);
  await press(' '); // Still turns the page after a click on a box.
  await until(frame, 'page 2', () => viewer.pdfViewer.currentPageNumber === 2);
  await press('Escape');
  await until(frame, 'the window', () => !document.body.classList.contains('presenting'));

  await press('Control+p');
  await frame.fill('dialog[open] input', '1');
  await press('Enter');
  await until(frame, 'the dialog to close', () => !document.querySelector('dialog[open]'));
  await settled(frame);
  await frame.waitForTimeout(500);
  const data = await t.app.evaluate(() => globalThis.printed.pop());
  // The sheet is a picture of the page: the words are there, and not the thousands of green dots of a box.
  const bytes = Buffer.from(data, 'base64');
  await fs.writeFile(path.join(t.dir, 'print.pdf'), bytes);
  assert.equal((await inspect(path.join(t.dir, 'print.pdf'))).pages.length, 1);
  const [box] = await boxes();
  const colours = await coloursIn(path.join(t.dir, 'print.pdf'), box);
  assert.ok(colours.dark > 20 && colours.green < 40, JSON.stringify(colours));
});

test('what a closed box covers can’t be copied or reached with Tab', async () => {
  await openWith(t, 'report.pdf');
  frame = await t.frame();
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.selectOption('#zoom', 'page-fit');
  await removeAll();
  await cover('marker-1');
  await press('Escape');
  await frame.evaluate(() => {
    window.copied = [];
    navigator.clipboard.writeText = async (text) => void window.copied.push(text);
    document.querySelector('#toast').textContent = '';
  });
  /** Select a whole line, then copy it. The event is made here, so the real clipboard stays out of it. */
  const copy = (words) =>
    frame.evaluate((text) => {
      const span = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((one) => one.textContent.startsWith(text));
      document.getSelection().selectAllChildren(span);
      const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
      span.dispatchEvent(event);
      return event.clipboardData.getData('text/plain');
    }, words);
  assert.equal(await copy('marker-1'), '');
  assert.match(await frame.textContent('#toast'), /covered/);
  await press('Control+Shift+C');
  assert.deepEqual(await frame.evaluate(() => window.copied), []);
  // Words beside the box are copied as usual, and so are the covered ones once the box is open.
  assert.match(await copy('Chapter 1'), /Chapter 1/);
  await click(face());
  assert.match(await copy('marker-1'), /marker-1/);
  await press('Control+w');

  await openWith(t, 'form.pdf');
  frame = await t.frame();
  await frame.selectOption('#zoom', 'page-fit');
  await frame.waitForSelector('.annotationLayer input');
  await removeAll();
  await mode();
  await drag(t, frame, [0.07, 0.15], [0.55, 0.22]); // Over the name field.
  await press('Escape');
  const inName = () =>
    frame.evaluate(() => {
      const field = document.querySelector('.annotationLayer input[name="person.name"]');
      field.focus();
      const reached = document.activeElement === field;
      field.blur();
      return reached;
    });
  assert.equal(await inName(), false);
  await click(face());
  assert.equal(await inName(), true);
  await click('.box-again');
  assert.equal(await inName(), false);
  await removeAll();
  assert.equal(await inName(), true);
  await press('Control+w');
  frame = await t.frame();
});

test('after a crash the boxes come back with the pages they were on', async () => {
  await t.stop();
  t = await launch(['report.pdf']);
  frame = await t.frame();
  await frame.selectOption('#zoom', 'page-fit');
  await frame.waitForTimeout(400);
  await cover('marker-1');
  await press('Escape');
  await kept('report.pdf', [0]);
  // A page comes in front, and a second box is made. Neither is saved.
  await frame.evaluate(() => viewer.changePages([{ document: null, pageIndices: [1, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }]));
  await settled(frame);
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 3));
  await frame.waitForSelector('.page[data-page-number="3"] .textLayer .endOfContent', { state: 'attached' });
  await cover('marker-3', 3);
  await press('Escape');
  const inCopy = async () => {
    for (const name of await t.copies()) {
      if (name.endsWith('.json')) return JSON.parse(await fs.readFile(path.join(t.dir, 'user', 'recovery', name), 'utf8').catch(() => '{}')).covers?.boxes.map(({ page }) => page).sort();
    }
  };
  for (let i = 0; i < 100 && String(await inCopy()) !== '1,2'; i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(await inCopy(), [1, 2]);

  await t.kill();
  t = await launch([], { from: t.dir });
  await t.page.click('dialog[open] button:has-text("Restore")');
  frame = await t.frame();
  await until(frame, 'both boxes', () => viewer.covers.boxes.length === 2);
  assert.deepEqual((await pages()).sort(), [1, 2]);
  await kept('report.pdf', [0]); // The file on disk still has its own order.
  await save(t, frame);
  await kept('report.pdf', [1, 2]);
  assert.deepEqual(t.problems, []);
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));

/** Where the closed boxes of a page lie, as parts of the page on screen or of its preview. */
const places = (page) =>
  frame.evaluate((number) => {
    const parts = (whole, all) => {
      const area = whole.getBoundingClientRect();
      return [...all].map((one) => {
        const { left, top, width, height } = one.getBoundingClientRect();
        return [(left - area.left) / area.width, (top - area.top) / area.height, width / area.width, height / area.height];
      });
    };
    const div = document.querySelector(`.page[data-page-number="${number}"]`);
    const paper = document.querySelector(`#sheets li[data-index="${number - 1}"] .paper`);
    return { onPage: parts(div, div.querySelectorAll('.box-layer .box:not(.open)')), preview: parts(paper, paper.querySelectorAll('.paper-boxes div')), drawn: Boolean(paper.querySelector('canvas')) };
  }, page);
async function alike(page, count = 1) {
  await until(frame, `the preview of page ${page}`, ([number, wanted]) => !document.body.classList.contains('busy') && document.querySelector(`#sheets li[data-index="${number - 1}"] .paper canvas`) && document.querySelectorAll(`.page[data-page-number="${number}"] .box-layer .box:not(.open)`).length === wanted, [page, count]);
  const { onPage, preview } = await places(page);
  assert.equal(preview.length, count);
  preview.forEach((box, at) => box.forEach((value, side) => near(value, onPage[at][side], 0.02)));
}
/** What can be seen in this part of the preview of page 1: white paper, grey letters, or the green of a box. */
async function seenIn([x, y, w, h]) {
  const image = await loadImage(await (await frame.$('#sheets li[data-index="0"] .paper')).screenshot());
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  const { data } = canvas.getContext('2d').getImageData(Math.ceil(x * image.width), Math.ceil(y * image.height), Math.floor(w * image.width), Math.floor(h * image.height));
  const found = { white: 0, grey: 0, other: 0 };
  for (let at = 0; at < data.length; at += 4) {
    const [r, g, b] = data.subarray(at, at + 3);
    if (r + g + b > 750) found.white++;
    else if (Math.abs(g - r) < 8 && Math.abs(g - b) < 8) found.grey++;
    if (Math.abs(r - 169) + Math.abs(g - 191) + Math.abs(b - 177) > 6) found.other++;
  }
  return found;
}

test('the previews are covered like the pages, and follow at once', async () => {
  await t.stop();
  t = await launch(['report.pdf']);
  frame = await t.frame();
  await frame.selectOption('#zoom', 'page-fit');
  await frame.waitForSelector('#sheets li[data-index="0"] canvas');
  await frame.waitForTimeout(400);
  await cover('marker-1');
  await press('Escape');
  await alike(1);
  const [place] = (await places(1)).preview;
  assert.equal((await seenIn(place)).other, 0);
  await click(face()); // Open on the page, so open in the preview.
  assert.equal((await places(1)).preview.length, 0);
  const open = await seenIn(place);
  assert.ok(open.white && open.grey, JSON.stringify(open));
  await click('.box-again');
  await alike(1);
  await mode();
  await frame.click('#covering button:text-is("Remove all")');
  assert.equal((await places(1)).preview.length, 0);
  await press('Control+z');
  await alike(1);
  await frame.click('#covering button:text-is("Show all")');
  assert.equal((await places(1)).preview.length, 0);
  await frame.click('#covering button:text-is("Cover all again")');
  await press('Escape');
  await alike(1);
  // The preview takes clicks as before.
  await frame.click('#sheets li[data-index="1"]');
  const area = await (await frame.$('#sheets li[data-index="0"] .paper-boxes div')).boundingBox();
  await t.page.mouse.click(...middle(area));
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentPageNumber), 1);
});

test('covered previews stay right for turned and moved pages, without a glimpse', async () => {
  // Every picture that can be seen on page 1 or 2 is watched for a moment without its box.
  await frame.evaluate(() => {
    window.glimpses = 0;
    new MutationObserver(() => {
      const paper = document.querySelector(`#sheets li[data-index="${viewer.covers.boxes[0].page}"] .paper`);
      if (paper?.querySelector('canvas') && !paper.classList.contains('waiting') && !paper.querySelector('.paper-boxes')) window.glimpses++;
    }).observe(document.querySelector('#sheets'), { childList: true, subtree: true, attributes: true });
  });
  await frame.click('#sheets li[data-index="0"]');
  await frame.click('#turn-right');
  await until(frame, 'the turn', () => /Turned/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'));
  await alike(1);
  await frame.evaluate(() => viewer.changePages([{ document: null, pageIndices: [1, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }]));
  await settled(frame);
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 2));
  await alike(2);
  assert.equal((await places(1)).preview.length, 0);
  await frame.click('#sheets li[data-index="0"]');
  await press('Delete');
  await until(frame, 'the page to go', () => viewer.doc.numPages === 11 && !document.body.classList.contains('busy'));
  await alike(1);
  assert.equal(await frame.evaluate(() => window.glimpses), 0);
});

test('500 boxes are quick on the previews', async () => {
  const took = await frame.evaluate(() => {
    viewer.covers.boxes = Array.from({ length: 500 }, (_, i) => ({ page: i % 10, x: (i % 7) / 8, y: (Math.floor(i / 70) % 8) / 9, w: 0.08, h: 0.05, open: false }));
    const before = performance.now();
    for (let i = 0; i < 20; i++) viewer.covers.showAll(i % 2 === 0);
    return (performance.now() - before) / 20;
  });
  assert.ok(took < 150, `${took} ms`);
  assert.equal(await frame.evaluate(() => document.querySelectorAll('#sheets li[data-index="0"] .paper-boxes div').length), 50);
  assert.deepEqual(t.problems, []);
});
