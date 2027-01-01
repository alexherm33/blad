// What the tests of blacking out share: a letter with private details, and ways to draw boxes and read a copy.
import fs from 'node:fs/promises';
import { createCanvas } from '@napi-rs/canvas';
import * as lib from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { launch } from './app.mjs';
import { openWith, until } from './helpers.mjs';

const { PDFDocument, PDFName, PDFString, PDFHexString, PDFStream, PDFArray, PDFDict } = lib;

/** A letter of three pages: the private name is on the first and the last. Page 2 lies on its side. */
export async function dossier(file, { protect, title = 'Dossier Peeters' } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(lib.StandardFonts.Helvetica);
  const page = (...lines) => {
    const one = doc.addPage([595, 842]);
    lines.forEach((text, i) => one.drawText(text, { x: 60, y: 740 - i * 60, size: 20, font }));
    return one;
  };
  page('Letter to the school', 'Name: Marie Peeters', 'Number 0470123456', 'The rest may be read');
  page('Turned page', 'Born in Oostende').setRotation(lib.degrees(90));
  page('Last page', 'Signed by Marie Peeters');
  const field = doc.getForm().createTextField('street');
  field.setText('Kerkstraat 12');
  field.addToPage(doc.getPage(0), { x: 60, y: 300, width: 300, height: 30 });
  doc.setTitle(title);
  if (protect) doc.encrypt({ userPassword: 'geheim', ownerPassword: 'baas', permissions: { modifying: true, printing: 'highResolution', copying: true } });
  await fs.writeFile(file, await doc.save());
}

/** The app with the letter open. */
export async function begin() {
  const t = await launch(['report.pdf']);
  await t.frame();
  await dossier(t.doc('letter.pdf'));
  await openWith(t, 'letter.pdf');
  const frame = await t.frame();
  await frame.selectOption('#zoom', 'page-fit');
  return { t, frame };
}

export const start = async (view) => {
  await view.click('#more-menu');
  await view.click('[role^=menuitem]:has-text("Black out private details")');
  await view.waitForSelector('#blacking:not([hidden])');
};
export const boxes = (view) => view.evaluate(() => viewer.blackOut.boxes.length);
/** Draw a box around these words, wherever they are on screen. */
export async function over(t, view, words, page = 1) {
  await view.evaluate((number) => (viewer.pdfViewer.currentPageNumber = number), page);
  const span = view.locator(`.page[data-page-number="${page}"] .textLayer span`, { hasText: words }).first();
  await span.waitFor();
  await span.scrollIntoViewIfNeeded();
  const count = await boxes(view);
  const { x, y, width, height } = await span.boundingBox();
  await t.page.mouse.move(x - 3, y - 3);
  await t.page.mouse.down();
  await t.page.mouse.move(x + width + 3, y + height + 3, { steps: 5 });
  await t.page.mouse.up();
  await until(view, 'the box', (had) => viewer.blackOut.boxes.length === had + 1, count);
}
export const dialog = (view) => view.waitForSelector('dialog[open]');
export const press = (view, label) => view.click(`dialog[open] button:text-is("${label}")`);
export async function offer(t, file) {
  // The message of the copy before is not that of the next one.
  for (const frame of t.page.frames()) await frame.evaluate(() => document.querySelector('#toast')?.setAttribute('hidden', '')).catch(() => {});
  await t.app.evaluate(({ dialog: native }, filePath) => {
    native.showSaveDialog = async (_win, options) => {
      global.offered = options.defaultPath;
      return filePath ? { canceled: false, filePath } : { canceled: true };
    };
  }, file);
}
export const saved = (view) => until(view, 'the copy', () => /^Saved /.test(document.querySelector('#toast').textContent) && !document.querySelector('#toast').hidden);

export async function wordsIn(file, options) {
  const bytes = await fs.readFile(file);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ...options });
  const all = [bytes.toString('latin1')];
  const add = (value) => {
    if (value instanceof PDFStream) {
      add(value.dict);
      try {
        all.push(Buffer.from(lib.decodePDFRawStream(value).decode()).toString('latin1'));
      } catch {}
    } else if (value instanceof PDFDict) value.values().forEach(add);
    else if (value instanceof PDFArray) value.asArray().forEach(add);
    else if (value instanceof PDFString || value instanceof PDFHexString) all.push(value.decodeText());
  };
  for (const [, object] of doc.context.enumerateIndirectObjects()) add(object);
  // Letters in a page can be written as hex, so that is read as well.
  return all.map((text) => `${text}\n${text.replace(/<([0-9a-f]{4,})>/gi, (_, hex) => Buffer.from(hex, 'hex').toString('latin1'))}`).join('\n');
}
/** The part of a page that is pure black, in a picture drawn by another PDF.js. */
export async function blackIn(file, number, password) {
  const task = pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(file)), password, verbosity: 0 });
  const page = await (await task.promise).getPage(number);
  const viewport = page.getViewport({ scale: 1 });
  const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
  await page.render({ canvas, viewport }).promise;
  const { data, width } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  await task.destroy();
  const area = { left: Infinity, top: Infinity, right: -1, bottom: -1, count: 0 };
  for (let i = 0; i < data.length; i += 4) {
    // Letters and lines are black too, but never ten dots wide and five high.
    let run = 0;
    while (run < 10 && data[i + run * 4] < 10 && data[i + run * 4 + 1] < 10) run++;
    if (run < 10 || data[i + 4 * 4 * width] > 9 || data[i - 4 * 4 * width] > 9) continue;
    const [x, y] = [(i / 4) % width, Math.floor(i / 4 / width)];
    area.count++;
    Object.assign(area, { left: Math.min(area.left, x), right: Math.max(area.right, x + 9), top: Math.min(area.top, y), bottom: Math.max(area.bottom, y) });
  }
  return area;
}

