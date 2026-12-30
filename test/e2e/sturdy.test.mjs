// Things that go wrong in real life: impatient clicks, damaged files, changing one's mind.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { PDFDocument } from '@cantoo/pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { launch } from './app.mjs';
import { PNG } from './fixtures.mjs';
import { drag, inspect, openWith, save, scribble, settled, until } from './helpers.mjs';

let t;
before(async () => {
  t = await launch();
});
after(() => t?.stop());

const tabs = () => t.page.locator('.tab').count();
const closeAll = async () => {
  while (await tabs()) {
    const count = await tabs();
    await t.page.keyboard.press('Control+w');
    await t.page.waitForFunction((before) => document.querySelectorAll('.tab').length < before || document.querySelector('dialog[open]'), count);
    if (await t.page.locator('dialog[open]').count()) await t.page.click('dialog[open] .danger');
    await t.page.waitForFunction((before) => document.querySelectorAll('.tab').length < before, count);
  }
};
const pageChanged = (frame, what, count) => until(frame, what, (n) => viewer.doc.numPages === n && !document.body.classList.contains('busy'), count);

test('a double-click on a recent document opens it once', async () => {
  await openWith(t, 'report.pdf');
  await t.frame();
  await closeAll();
  await t.page.dblclick('.recent');
  await t.frame();
  await t.page.waitForTimeout(300);
  assert.equal(await tabs(), 1);
  await closeAll();
});

test('Ctrl+O held down asks once', async () => {
  await t.app.evaluate(({ dialog }) => {
    globalThis.asked = 0;
    dialog.showOpenDialog = async () => {
      globalThis.asked++;
      await new Promise((resolve) => setTimeout(resolve, 300));
      return { canceled: true, filePaths: [] };
    };
  });
  for (let i = 0; i < 4; i++) await t.page.keyboard.press('Control+o');
  await t.page.waitForTimeout(400);
  assert.equal(await t.app.evaluate(() => globalThis.asked), 1);
});

test('a password can be typed straight away when combining', async () => {
  await t.answer('open', [t.doc('form.pdf'), t.doc('secret.pdf')]);
  await t.page.click('#combine');
  await t.page.click('dialog[open] .primary');
  await t.page.waitForSelector('dialog[open] input[type=password]');
  await t.page.keyboard.type('letmein');
  await t.page.keyboard.press('Enter');
  const frame = await t.frame();
  assert.equal(await frame.evaluate(() => viewer.doc.numPages), 6);
  await t.answer('open', [t.doc('secret.pdf')]);
  await frame.click('#more-menu');
  await frame.click('[role=menuitem]:has-text("Add PDFs or images")');
  await frame.waitForSelector('dialog[open] input[type=password]');
  await t.page.keyboard.type('letmein');
  await t.page.keyboard.press('Enter');
  await pageChanged(frame, 'the added pages', 11);
  await closeAll();
});

test('a document that can’t be opened has no buttons that fail', async () => {
  await openWith(t, 'broken.pdf');
  const frame = await (await t.page.waitForSelector('iframe.active')).contentFrame();
  await frame.waitForSelector('#state strong');
  t.problems.length = 0;
  for (const id of ['zoom-in', 'next', 'turn-right', 'find', 'more-menu', 'view-menu', 'print', 'toggle-rail']) {
    await frame.click(`#${id}`, { timeout: 250 }).catch(() => {});
    assert.equal(await frame.locator('.menu:popover-open').count(), 0, `${id} does nothing`);
  }
  for (const key of ['Control+f', 'Control+p', 'Control+s', 'd', 'F4', 'Control++', 'F1']) await t.page.keyboard.press(key);
  assert.equal(await frame.locator('dialog[open]').count(), 0);
  await t.page.evaluate(() => document.querySelector('#home-button').click());
  await t.page.click('#theme');
  await t.page.check('dialog[open] input[value=dark]', { force: true });
  assert.equal(await frame.evaluate(() => document.documentElement.dataset.theme), 'dark', 'a new theme reaches it');
  await t.page.keyboard.press('Escape');
  await t.page.click('.tab-name');
  assert.deepEqual(t.problems, []);
  await frame.click('#state button');
  await t.page.waitForFunction(() => !document.querySelector('.tab'));
});

test('letters choose no tool while the mouse is dragging', async () => {
  await openWith(t, 'report.pdf');
  const frame = await t.frame();
  const box = await (await frame.$('.page')).boundingBox();
  await t.page.mouse.move(box.x + 120, box.y + 200);
  await t.page.mouse.down();
  await t.page.mouse.move(box.x + 260, box.y + 240, { steps: 4 });
  await t.page.keyboard.press('d');
  await t.page.mouse.up();
  await t.page.waitForTimeout(100);
  assert.equal(await frame.evaluate(() => viewer.tools.current), 'select');
  assert.ok(await frame.evaluate(() => String(getSelection()).length > 10));
});

test('shortcuts still work after a click on the tab, or with the focus on it', async () => {
  const frame = await t.frame();
  await t.page.click('.tab-name');
  await t.page.keyboard.press('Control+f');
  await frame.waitForSelector('#findbar:not([hidden])');
  await t.page.keyboard.press('Escape');
  await t.page.focus('.tab-name');
  await t.page.keyboard.press('Control+f');
  await frame.waitForSelector('#findbar:not([hidden])');
  await t.page.keyboard.press('Escape');
});

test('changing a page keeps your place and the turned view', async () => {
  const frame = await t.frame();
  await frame.selectOption('#zoom', '2');
  await frame.evaluate(() => {
    viewer.pdfViewer.currentPageNumber = 3;
    document.querySelector('#container').scrollTop += 500;
  });
  await until(frame, 'page 3', () => viewer.pdfViewer.currentPageNumber === 3 && viewer.pdfViewer._location?.pageNumber === 3);
  await frame.waitForTimeout(200);
  const place = () => frame.evaluate(() => Math.round(document.querySelector('.page[data-page-number="3"]').getBoundingClientRect().top));
  const before = await place();
  await frame.click('#sheets li[data-index="4"]', { modifiers: ['Control'] });
  await frame.evaluate(() => viewer.rail.selection.join());
  await frame.evaluate(() => {
    viewer.pdfViewer.currentPageNumber = 3;
    document.querySelector('#container').scrollTop += 500;
  });
  await frame.waitForTimeout(200);
  assert.ok(Math.abs((await place()) - before) < 3, 'back at the same place');
  await frame.evaluate(() => viewer.changePages([{ document: null, excludePages: [9] }]));
  await pageChanged(frame, 'a page less', 11);
  await frame.waitForTimeout(200);
  assert.ok(Math.abs((await place()) - before) < 6, `the page stayed where it was: ${before}, now ${await place()}`);
  await frame.evaluate(() => (viewer.pdfViewer.pagesRotation = 90));
  await t.page.keyboard.press('Control+z');
  await pageChanged(frame, 'the page back', 12);
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.pagesRotation), 90);
  await frame.evaluate(() => (viewer.pdfViewer.pagesRotation = 0));
  await frame.selectOption('#zoom', 'page-fit');
});

test('an undone page change can be redone, until something else changes', async () => {
  const frame = await t.frame();
  await frame.click('#sheets li[data-index="0"]');
  await frame.click('#remove');
  await pageChanged(frame, 'a page less', 11);
  await t.page.keyboard.press('Control+z');
  await pageChanged(frame, 'the page back', 12);
  await t.page.keyboard.press('Control+y');
  await pageChanged(frame, 'a page less again', 11);
  await t.page.keyboard.press('Control+z');
  await pageChanged(frame, 'the page back again', 12);
  await scribble(t, frame);
  await frame.click('button[data-tool=select]');
  await t.page.keyboard.press('Control+y');
  await frame.waitForTimeout(200);
  await settled(frame);
  assert.equal(await frame.evaluate(() => viewer.doc.numPages), 12);
});

test('“Undo” in a message is gone once something else changed', async () => {
  const frame = await t.frame();
  await frame.click('#sheets li[data-index="1"]');
  await frame.click('#turn-right');
  await frame.waitForSelector('#toast button');
  await settled(frame);
  await frame.click('#sheets li[data-index="0"]');
  await scribble(t, frame, [0.2, 0.7], [0.4, 0.78]);
  assert.equal(await frame.locator('#toast button:visible').count(), 0);
  await closeAll();
});

test('a page that only just fits stands still', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([700, 420]);
  await fs.writeFile(t.doc('fits.pdf'), await doc.save());
  await openWith(t, 'fits.pdf');
  const frame = await t.frame();
  await frame.selectOption('#zoom', 'page-width');
  const outside = await frame.evaluate(() => {
    const { offsetHeight, offsetWidth } = document.querySelector('#container');
    return { chrome: window.outerHeight - offsetHeight, page: (offsetWidth * 420) / 700 };
  });
  const resize = (height) => t.app.evaluate(({ BrowserWindow }, tall) => {
    const [win] = BrowserWindow.getAllWindows();
    win.setSize(win.getSize()[0], tall);
  }, Math.round(height));
  const trembling = [];
  for (let spare = -6; spare <= 42; spare += 4) {
    await resize(outside.chrome + outside.page + spare);
    await frame.waitForTimeout(60);
    const scales = await frame.evaluate(async () => {
      const seen = new Set();
      for (let i = 0; i < 12; i++) {
        seen.add(viewer.pdfViewer.currentScale);
        await new Promise(requestAnimationFrame);
      }
      return seen.size;
    });
    if (scales > 1) trembling.push(spare);
  }
  assert.deepEqual(trembling, []);
  await resize(860);
  await closeAll();
});

test('with many documents open, every tab and the plus can be reached', async () => {
  const names = Array.from({ length: 16 }, (_, index) => `paper ${index}.pdf`);
  for (const name of names) await fs.copyFile(t.doc('form.pdf'), t.doc(name));
  await openWith(t, ...names);
  await t.page.waitForFunction(() => document.querySelectorAll('.tab').length === 16);
  const covered = () => t.page.evaluate(() => ['.tab.active .tab-name', '#new-tab'].filter((selector) => {
    const node = document.querySelector(selector);
    const { left, top, width, height } = node.getBoundingClientRect();
    return !node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  }));
  assert.deepEqual(await covered(), []);
  await t.page.keyboard.press('Control+Tab'); // From the last tab to the first.
  await t.page.waitForFunction(() => document.querySelector('.tab').classList.contains('active'));
  assert.deepEqual(await covered(), []);
  await closeAll();
});

test('clicking a drawing that is already in the file changes nothing', async () => {
  await openWith(t, 'report.pdf');
  let frame = await t.frame();
  await scribble(t, frame);
  await save(t, frame);
  await closeAll();
  await openWith(t, 'report.pdf');
  frame = await t.frame();
  await frame.selectOption('#zoom', 'page-fit');
  await frame.click('button[data-tool=draw]');
  await until(frame, 'the saved line', () => [...viewer.tools.ui.getEditors(0)].length === 1);
  const box = await (await frame.$('.page')).boundingBox();
  await t.page.mouse.move(box.x + box.width * 0.6 + 1, box.y + box.height * 0.7 + 1);
  await frame.waitForTimeout(80);
  await t.page.mouse.down();
  await t.page.mouse.up();
  await frame.waitForTimeout(150);
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  await closeAll();
});

test('marks in a damaged document are really in the file', async () => {
  await openWith(t, 'damaged.pdf');
  const frame = await t.frame();
  await scribble(t, frame, [0.3, 0.3], [0.6, 0.6]);
  await save(t, frame);
  const { pages } = await inspect(t.doc('damaged.pdf'));
  assert.deepEqual(pages[0].kinds, ['Ink']);
  assert.equal(pages[0].text, 'Damaged goods');
  await scribble(t, frame, [0.2, 0.7], [0.4, 0.8]);
  await save(t, frame);
  assert.deepEqual((await inspect(t.doc('damaged.pdf'))).pages[0].kinds, ['Ink', 'Ink']);
  await closeAll();
});

test('pages of a damaged document can be turned', async () => {
  await openWith(t, 'damaged.pdf');
  const frame = await t.frame();
  await frame.click('#turn-right');
  await until(frame, 'the turn', () => viewer.dirty && !document.body.classList.contains('busy'));
  await save(t, frame);
  assert.equal((await inspect(t.doc('damaged.pdf'))).pages[0].rotate, 90);
  await closeAll();
});

test('a picture that is saved the moment it is brought back is in the file', async () => {
  // Large, so that reading it takes a while.
  const sheet = createCanvas(6000, 4000);
  const ink = sheet.getContext('2d');
  for (let i = 0; i < 3000; i++) {
    ink.fillStyle = `hsl(${i} 70% 50%)`;
    ink.fillRect((i * 97) % 6000, (i * 61) % 4000, 90, 60);
  }
  const picture = path.join(t.dir, 'large.png');
  await fs.writeFile(picture, sheet.toBuffer('image/png'));
  await openWith(t, 'report.pdf');
  const frame = await t.frame();
  await scribble(t, frame, [0.15, 0.9], [0.3, 0.95]); // Something to save already.
  await frame.locator('input[type=file]').first().setInputFiles(picture);
  await frame.locator('.stampEditor canvas').waitFor();
  await t.page.keyboard.press('Control+z');
  await frame.locator('.stampEditor').waitFor({ state: 'detached' });
  const early = await frame.evaluate(() => {
    viewer.tools.ui.redo();
    document.querySelector('#save').click();
    return !document.querySelector('.stampEditor canvas');
  });
  assert.ok(early, 'saved while the picture was still being read');
  await frame.waitForFunction(() => document.querySelector('dialog[open]') || !document.body.classList.contains('busy'), null, { timeout: 15_000 });
  assert.equal(await frame.locator('dialog[open]').count(), 0, 'no message about an error');
  assert.deepEqual((await inspect(t.doc('report.pdf'))).pages[0].kinds.slice(-2), ['Ink', 'Stamp']);
  await closeAll();
});

test('space scrolls with a stamp or an image in hand, and asks for no file', async () => {
  await openWith(t, 'form.pdf');
  const frame = await t.frame();
  let asked = 0;
  const count = () => asked++;
  t.page.on('filechooser', count);
  for (const tool of ['stamp', 'image']) {
    if (tool === 'stamp') await frame.click('button[data-tool=stamp]');
    else await frame.locator('input[type=file]').first().setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG });
    await until(frame, `the ${tool} tool`, (name) => viewer.tools.current === name, tool);
    if (tool === 'image') await frame.locator('.stampEditor canvas').waitFor();
    await frame.selectOption('#zoom', 'page-width');
    await frame.evaluate(() => {
      viewer.tools.ui.unselectAll();
      document.querySelector('#container').scrollTop = 0;
      document.querySelector('.annotationEditorLayer').focus({ preventScroll: true });
    });
    const marks = await frame.evaluate(() => viewer.doc.annotationStorage.size);
    await t.page.keyboard.press('Space');
    await until(frame, 'the page to scroll', () => document.querySelector('#container').scrollTop > 40);
    await t.page.keyboard.press('Enter');
    await frame.waitForTimeout(200);
    assert.equal(await frame.evaluate(() => viewer.doc.annotationStorage.size), marks, 'no empty frame');
  }
  t.page.off('filechooser', count);
  assert.equal(asked, 0);
  await closeAll();
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
