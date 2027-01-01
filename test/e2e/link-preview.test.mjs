// Pointing at a link inside the document shows where it leads.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as lib from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { openWith, until } from './helpers.mjs';

let t, frame;
/** Page 1 has links: to a red block on page 4 by place, by name and by page, to its own page, and to a website. */
before(async () => {
  t = await launch(['report.pdf']);
  const { PDFDocument, PDFName, PDFString, rgb, degrees } = lib;
  const doc = await PDFDocument.create();
  const pages = Array.from({ length: 5 }, (_, index) => {
    const page = doc.addPage([595, 842]);
    page.drawText(`Page number ${index + 1}`, { x: 60, y: 780, size: 20 });
    return page;
  });
  pages[3].drawRectangle({ x: 60, y: 300, width: 400, height: 60, color: rgb(1, 0, 0) });
  pages[4].setRotation(degrees(90));
  pages[4].drawRectangle({ x: 300, y: 60, width: 60, height: 400, color: rgb(0, 0, 1) });
  const { context, catalog } = doc;
  catalog.set(PDFName.of('Names'), context.obj({ Dests: { Names: [PDFString.of('figure (3)'), { D: [pages[3].ref, 'XYZ', 60, 360, null] }] } }));
  const links = {
    place: { Dest: [pages[3].ref, 'XYZ', 60, 360, null] },
    name: { Dest: PDFString.of('figure (3)') },
    page: { Dest: [pages[3].ref, 'Fit'] },
    turned: { Dest: [pages[4].ref, 'FitH', 842] },
    near: { Dest: [pages[0].ref, 'XYZ', 60, 800, null] },
    site: { A: { S: 'URI', URI: PDFString.of('https://example.org/') } },
    broken: { Dest: PDFString.of('nowhere') },
  };
  pages[0].node.set(PDFName.of('Annots'), context.obj(Object.values(links).map((entries, i) => context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [60, 700 - i * 30, 200, 720 - i * 30], ...entries })))));
  Object.keys(links).forEach((name, i) => pages[0].drawText(`link ${name}`, { x: 62, y: 705 - i * 30, size: 12 }));
  await fs.writeFile(t.doc('links.pdf'), await doc.save());
  await openWith(t, 'links.pdf');
  frame = await t.frame();
  await frame.selectOption('#zoom', 'page-fit');
  await frame.waitForSelector('.linkAnnotation a');
});
after(() => t?.stop());

const names = ['place', 'name', 'page', 'turned', 'near', 'site', 'broken'];
const linkTo = (name) => frame.locator('.page[data-page-number="1"] .linkAnnotation a').nth(names.indexOf(name));
const away = async () => {
  const { x, y } = await (await frame.$('#container')).boundingBox();
  await t.page.mouse.move(x + 20, y + 400);
};
const point = async (name) => {
  await away();
  const { x, y, width, height } = await linkTo(name).boundingBox();
  await t.page.mouse.move(x + width / 2, y + height / 2, { steps: 3 });
};
const shown = () => frame.waitForSelector('.link-preview:not([hidden])');
const isShown = () => frame.isVisible('.link-preview');
const gone = () => frame.waitForSelector('.link-preview', { state: 'hidden' });
/** Nothing comes, also not a little later. */
const nothing = async () => {
  await frame.waitForTimeout(700);
  assert.equal(await isShown(), false);
};
/** The part of the picture that has this colour, from its top: [first, last]. */
async function colour(test) {
  const image = await loadImage(Buffer.from((await frame.evaluate(() => document.querySelector('.link-preview canvas').toDataURL())).split(',')[1], 'base64'));
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
  const rows = [];
  for (let y = 0; y < height; y++) if (test(...data.subarray((y * width + Math.floor(width * 0.4)) * 4, (y * width + Math.floor(width * 0.4)) * 4 + 3))) rows.push(y / height);
  return rows.length ? [rows[0], rows.at(-1)] : null;
}
const red = (r, g, b) => r > 200 && g < 60 && b < 60;
const blue = (r, g, b) => b > 200 && r < 60 && g < 60;

test('a link to a place shows that place, with a little of what is above it', async () => {
  await point('place');
  await shown();
  assert.equal(await frame.textContent('.link-preview p'), 'Page 4');
  const [top, bottom] = await colour(red);
  assert.ok(Math.abs(top - 0.22) < 0.03 && bottom < 0.6, `${top} ${bottom}`);
  const [link, preview] = [await linkTo('place').boundingBox(), await frame.locator('.link-preview').boundingBox()];
  assert.ok(preview.y >= link.y + link.height, 'it lies over the link');
  await away();
  await gone();
});

test('a link by name does the same, and a link to a page shows its top', async () => {
  await point('name');
  await shown();
  assert.ok(await colour(red));
  await point('page');
  await frame.waitForFunction(() => document.querySelector('.link-preview:not([hidden]) canvas'));
  assert.equal(await colour(red), null);
  assert.equal(await frame.textContent('.link-preview p'), 'Page 4');
});

test('a turned page is shown the way it lies', async () => {
  await point('turned');
  await shown();
  assert.equal(await frame.textContent('.link-preview p'), 'Page 5');
  const size = await frame.locator('.link-preview canvas').boundingBox();
  assert.ok(Math.abs(size.width - 560) < 4);
  // The block stands upright in the page, so in the turned one it lies, below the middle.
  assert.ok(!(await colour(blue)) || (await colour(blue))[0] > 0.3);
});

test('no preview for what is on screen, for a website, and for a link that leads nowhere', async () => {
  for (const name of ['near', 'site', 'broken']) {
    await point(name);
    await nothing();
  }
  assert.deepEqual(t.problems, []);
});

test('scrolling, a key and a click close it, and the click follows the link', async () => {
  await point('place');
  await shown();
  await t.page.keyboard.press('Escape');
  await gone();
  await point('place');
  await shown();
  await t.page.mouse.wheel(0, 40);
  await gone();
  await frame.evaluate(() => (document.querySelector('#container').scrollTop = 0));
  await point('place');
  await shown();
  await t.page.mouse.down();
  await t.page.mouse.up();
  await until(frame, 'page 4', () => viewer.pdfViewer.currentPageNumber === 4);
  assert.equal(await isShown(), false);
  await t.page.keyboard.press('Alt+ArrowLeft');
  await until(frame, 'page 1', () => viewer.pdfViewer.currentPageNumber === 1);
});

test('the keyboard gets it as well', async () => {
  await linkTo('place').evaluate((link) => link.focus());
  await t.page.keyboard.press('Tab');
  await shown();
  assert.equal(await linkTo('name').getAttribute('aria-describedby'), 'link-preview');
  await t.page.keyboard.press('Tab');
  await frame.waitForFunction(() => document.querySelector('.link-preview:not([hidden])'));
  assert.equal(await linkTo('name').getAttribute('aria-describedby'), null);
  await frame.evaluate(() => document.activeElement.blur());
  await gone();
});

test('what is covered on the other page stays covered', async () => {
  await frame.evaluate(() => {
    viewer.covers.boxes.push({ page: 3, x: 60 / 595, y: 482 / 842, w: 400 / 595, h: 60 / 842, open: false });
    viewer.covers.draw();
  });
  await point('place');
  await shown();
  const [box, paper] = [await frame.locator('.link-preview-box').boundingBox(), await frame.locator('.link-preview canvas').boundingBox()];
  const [top, bottom] = await colour(red);
  assert.ok(Math.abs(box.y - paper.y - top * paper.height) < 3, `${box.y - paper.y} ${top * paper.height}`);
  assert.ok(box.y + box.height >= paper.y + bottom * paper.height - 2);
  await away();
  await frame.evaluate(() => viewer.covers.showAll());
  await point('place');
  await shown();
  assert.equal(await frame.locator('.link-preview-box').count(), 0);
  await away();
  await frame.evaluate(() => {
    viewer.covers.boxes.length = 0;
    viewer.covers.draw();
  });
});

test('not with a drawing tool, not while boxes are made, and not when it is switched off', async () => {
  await t.page.keyboard.press('d');
  await until(frame, 'the draw tool', () => viewer.tools.current === 'draw');
  await point('place');
  await nothing();
  await t.page.keyboard.press('v');
  await until(frame, 'the cursor', () => viewer.tools.current === 'select');
  await frame.evaluate(() => viewer.blackOut.start());
  await point('place');
  await nothing();
  await frame.evaluate(() => viewer.blackOut.stop());
  await t.page.keyboard.press('Control+,');
  const box = t.page.locator('dialog[open] label:has-text("Show where a link leads") input');
  assert.equal(await box.isChecked(), true);
  await box.uncheck();
  await t.page.keyboard.press('Escape');
  await point('place');
  await nothing();
  await t.page.keyboard.press('Control+,');
  await box.check();
  await t.page.keyboard.press('Escape');
  await point('place');
  await shown();
});

test('it stays inside a small window', async () => {
  await away();
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(560, 620));
  await frame.waitForTimeout(400);
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await t.page.keyboard.press('F4'); // The pages lie over the links here.
  await point('place');
  await shown();
  const { x, width, right } = await frame.evaluate(() => document.querySelector('.link-preview').getBoundingClientRect().toJSON());
  assert.ok(x >= 0 && right <= (await frame.evaluate(() => innerWidth)) && width > 300);
  assert.deepEqual(t.problems, []);
});
