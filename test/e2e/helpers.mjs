import fs from 'node:fs/promises';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Read a saved file back with a fresh parser, independent of the app. */
export async function inspect(file, password) {
  const task = pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(file)), password, verbosity: 0 });
  const doc = await task.promise;
  const pages = [];
  for (let number = 1; number <= doc.numPages; number++) {
    const page = await doc.getPage(number);
    const { items } = await page.getTextContent();
    const annotations = await page.getAnnotations();
    pages.push({ title: items[0]?.str ?? '', text: items.map(({ str }) => str).join(' '), lines: items.map(({ str, hasEOL }) => str + (hasEOL ? '\n' : '')).join('').split('\n').filter(Boolean), rotate: page.rotate, view: page.view, annotations, kinds: annotations.map(({ subtype }) => subtype) });
  }
  const outline = await doc.getOutline();
  const { info } = await doc.getMetadata();
  const fields = await doc.getFieldObjects();
  await task.destroy();
  return { pages, outline, info, fields };
}

export const titles = (frame) =>
  frame.evaluate(async () => {
    const all = [];
    for (let number = 1; number <= viewer.doc.numPages; number++) {
      const { items } = await (await viewer.doc.getPage(number)).getTextContent();
      all.push(items[0]?.str ?? '');
    }
    return all;
  });

export const chapters = (...numbers) => numbers.map((number) => (number ? `Chapter ${number}` : ''));

/** Wait until something in the frame is true, with the reason in the error. */
export const until = (frame, what, check, arg) =>
  frame.waitForFunction(check, arg, { timeout: 5000, polling: 50 }).catch(async () => {
    const now = await frame.evaluate(() => ({
      dirty: window.viewer?.dirty,
      page: window.viewer?.pdfViewer.currentPageNumber,
      busy: document.body.classList.contains('busy'),
      dialog: document.querySelector('dialog[open]')?.textContent,
      toast: document.querySelector('#toast')?.textContent,
      focus: document.activeElement?.outerHTML.slice(0, 120),
    }));
    throw new Error(`Waited in vain: ${what}. State: ${JSON.stringify(now)}`);
  });

export const settled = (frame) => until(frame, 'the app to finish its work', () => !document.body.classList.contains('busy') && document.querySelector('#state').hidden);

export async function save(t, frame) {
  await t.page.keyboard.press('Control+s');
  await until(frame, 'the document to be saved', () => !viewer.dirty);
  await settled(frame);
}

/**
 * Select text by dragging. Whole pixels, like a real mouse: Chromium sometimes drops the
 * start of a selection when a simulated drag begins at a fraction of a pixel.
 */
export async function selectText(t, from, to) {
  await t.page.mouse.move(...from.map(Math.round));
  await t.page.mouse.down();
  await t.page.mouse.move(...to.map(Math.round), { steps: 6 });
  await t.page.mouse.up();
}

/** Drag the mouse between two points given as fractions of a page. */
export async function drag(t, frame, from, to, page = 1) {
  const box = await (await frame.$(`.page[data-page-number="${page}"]`)).boundingBox();
  const at = ([x, y]) => [box.x + box.width * x, box.y + box.height * y];
  await t.page.mouse.move(...at(from));
  await frame.waitForTimeout(40); // A hand also arrives before it presses.
  await t.page.mouse.down();
  await t.page.mouse.move(...at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + 0.01]), { steps: 6 });
  await t.page.mouse.move(...at(to), { steps: 6 });
  await t.page.mouse.up();
}

/** Open documents through the (stubbed) Windows dialog. */
export async function openWith(t, ...names) {
  await t.answer('open', names.map(t.doc));
  await t.page.keyboard.press('Control+o');
  await t.page.waitForSelector(`.tab.active:has-text("${names.at(-1)}"), dialog[open]`);
}

/** Leave a red line on page 1, with the tool still in hand. */
export async function scribble(t, frame, from = [0.6, 0.7], to = [0.8, 0.78]) {
  await frame.selectOption('#zoom', 'page-fit');
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1)); // A document reopens where it was left.
  if (await frame.evaluate(() => viewer.tools.current !== 'draw')) await frame.click('button[data-tool=draw]');
  await until(frame, 'the draw tool', () => viewer.tools.current === 'draw');
  await drag(t, frame, from, to);
  await until(frame, 'unsaved changes', () => viewer.dirty);
}
