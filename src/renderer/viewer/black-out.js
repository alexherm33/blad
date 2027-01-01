// Black out: boxes over private details, and a copy of the PDF in which nothing is left under them. Pages with
// a box become a picture, drawn with the boxes already in it, so what was there never gets into the copy.
import { el } from '../dom.js';
import { formatPages } from '../page-math.mjs';
import { splitText, stillThere, tellingTerms } from '../redact-text.mjs';
import { Covers } from './covers.js';
import { picturesPdf, takeOutPages } from './pages.js';
import { openPdf, pdfjs } from './pdf.js';

const DPI = 300;
const MAX_SIDE = 5000;
/** Large enough to see a picture that is gone, small enough to be quick. */
const LOOK_SIDE = 900;
const LISTED = 6;
const { AnnotationMode } = pdfjs;

/** The boxes are made like those of “Cover the answers”, but they are for one copy, and never kept. */
export class BlackOut extends Covers {
  modes = ['covering', 'blacking'];
  layerClass = 'box-layer black-out';
  faceLabel = 'This will be blacked out';

  constructor({ onSave, onStop, ...options }) {
    super({ ...options, onDraw() {}, onUnkept() {} });
    Object.assign(this, { onSave, onStop });
  }

  write() {}

  barParts(button) {
    const any = this.boxes.length > 0;
    return [
      el('p', {}, 'Drag a box over what must go.'),
      any ? button('Remove all', () => this.removeAll()) : null,
      button('Close', () => this.stop(), any ? '' : 'primary'),
      any ? button('Save a blacked-out copy…', () => this.onSave(), 'primary') : null,
    ];
  }

  /** The copy is made. */
  finish() {
    this.boxes = [];
    this.stop();
    this.draw();
  }

  stop() {
    const was = this.editing;
    super.stop();
    if (was) this.onStop();
  }
}

/* ---------- looking ---------- */

const middleIn = ({ rect: [x1, y1, x2, y2] }, [left, bottom, right, top], boxes) => {
  const [x, y] = [((x1 + x2) / 2 - left) / (right - left), (top - (y1 + y2) / 2) / (top - bottom)];
  return boxes.some((box) => x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h);
};
const wordsOf = ({ contentsObj, fieldValue }) => [contentsObj?.str, ...[fieldValue].flat()].filter((text) => typeof text === 'string' && text.trim());

/** What is under the boxes, and on which pages it can still be read elsewhere. */
export async function findRest(doc, boxes, { signal, onProgress }) {
  const hidden = [];
  const rest = [];
  let pictures = false;
  for (let number = 1; number <= doc.numPages; number++) {
    signal.throwIfAborted();
    onProgress(number, doc.numPages);
    const page = await doc.getPage(number);
    const own = boxes.filter((box) => box.page === number - 1);
    const { items } = await page.getTextContent();
    if (!items.some(({ str }) => str.trim())) pictures = true;
    const split = splitText(items, page.view, own);
    hidden.push(...split.hidden);
    const marks = await page.getAnnotations();
    const beside = [];
    for (const mark of marks) (middleIn(mark, page.view, own) ? hidden : beside).push(...wordsOf(mark).flatMap((text) => text.split(/[\r\n]+/)));
    rest.push([split.rest, ...beside].join('\n'));
    page.cleanup();
  }
  const terms = tellingTerms(hidden);
  return { terms, found: stillThere(terms, rest), pictures };
}

/** What the question shows about it, or null. */
export function restList({ found, pictures }) {
  if (!found.length && !pictures) return null;
  const node = el('div', { class: 'black-out-rest' });
  if (found.length) {
    node.append(
      el('p', {}, el('strong', {}, 'These words can still be read elsewhere:')),
      el('ul', {}, ...found.slice(0, LISTED).map(({ term, pages }) => el('li', {}, `“${term}” on ${pages.length === 1 ? 'page' : 'pages'} ${formatPages(pages)}`)), found.length > LISTED ? el('li', {}, `And ${found.length - LISTED} more`) : null),
    );
  }
  if (pictures) node.append(el('p', {}, 'Blad can’t look for words in pictures. Check scanned pages yourself.'));
  return node;
}

/* ---------- making ---------- */

async function draw(page, scale, annotationMode) {
  // Unturned: the page keeps the direction that it is shown in.
  const viewport = page.getViewport({ scale, rotation: 0 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  await page.render({ canvas, viewport, annotationMode }).promise;
  return canvas;
}
const scaleFor = (page, dpi, side) => {
  const { width, height } = page.getViewport({ scale: 1, rotation: 0 });
  return Math.min(dpi / 72, side / Math.max(width, height));
};
const free = (canvas) => (canvas.width = canvas.height = 0);

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The page as it looks, with its boxes in it. */
async function pictureOf(doc, index, boxes) {
  const page = await doc.getPage(index + 1);
  const canvas = await draw(page, scaleFor(page, DPI, MAX_SIDE), AnnotationMode.ENABLE);
  const { width, height } = canvas;
  const context = canvas.getContext('2d');
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
  context.fillStyle = '#000';
  // Whole dots, outwards: a dot that is black for a part would still show something.
  for (const { x, y, w, h } of boxes) {
    const [left, top] = [Math.floor(x * width), Math.floor(y * height)];
    context.fillRect(left, top, Math.ceil((x + w) * width) - left, Math.ceil((y + h) * height) - top);
  }
  const { data } = context.getImageData(0, 0, width, height);
  let gray = true;
  for (let i = 0; gray && i < data.length; i += 4) gray = data[i] === data[i + 1] && data[i] === data[i + 2];
  const step = gray ? 1 : 3;
  const dots = new Uint8Array(width * height * step);
  for (let from = 0, to = 0; from < data.length; from += 4, to += step) {
    dots[to] = data[from];
    if (!gray) {
      dots[to + 1] = data[from + 1];
      dots[to + 2] = data[from + 2];
    }
  }
  const pixels = await deflate(dots);
  const photo = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  const { view, rotate, userUnit = 1 } = page;
  free(canvas);
  page.cleanup();
  const common = { view, rotate, userUnit, width, height };
  // Letters stay sharp without loss. A photo would become many times larger that way.
  return photo && photo.size * 1.6 < pixels.length ? { ...common, jpeg: new Uint8Array(await photo.arrayBuffer()) } : { ...common, gray, pixels };
}

/** Did the copy become what it should be? Throws when not. */
async function check(doc, bytes, { password, boxes, pictured, trimmed, signal }) {
  const task = openPdf(bytes.slice(), { password });
  try {
    const copy = await task.promise;
    if (copy.numPages !== doc.numPages) throw new Error('The copy has other pages.');
    for (const index of pictured) {
      signal.throwIfAborted();
      const page = await copy.getPage(index + 1);
      if ((await page.getTextContent()).items.length || (await page.getAnnotations()).length) throw new Error('A blacked-out page still has text.');
      const canvas = await draw(page, scaleFor(page, DPI, LOOK_SIDE), AnnotationMode.ENABLE);
      const { width, height } = canvas;
      for (const { x, y, w, h } of boxes.filter((box) => box.page === index)) {
        const [left, top] = [Math.ceil(x * width) + 1, Math.ceil(y * height) + 1];
        const [wide, high] = [Math.floor((x + w) * width) - 1 - left, Math.floor((y + h) * height) - 1 - top];
        if (wide < 1 || high < 1) continue;
        const { data } = canvas.getContext('2d').getImageData(left, top, wide, high);
        for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 120) throw new Error('A box is not in its place.');
      }
      free(canvas);
    }
    for (const index of trimmed) {
      signal.throwIfAborted();
      const [before, after] = await Promise.all([doc, copy].map((one) => one.getPage(index + 1)));
      const scale = scaleFor(before, DPI, LOOK_SIDE);
      const canvases = [await draw(before, scale, AnnotationMode.DISABLE), await draw(after, scale, AnnotationMode.DISABLE)];
      const [a, b] = canvases.map((canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data);
      let other = a.length === b.length ? 0 : Infinity;
      for (let i = 0; i < a.length && other <= 20; i++) if (Math.abs(a[i] - b[i]) > 24) other++;
      canvases.forEach(free);
      if (other > 20) throw new Error('Another page has changed.');
      before.cleanup();
    }
  } finally {
    await task.destroy();
  }
}

/**
 * The copy, as bytes. `askAll` is asked when the other pages can't be kept as they are with certainty:
 * if that is fine, every page becomes a picture. Null when it isn't.
 */
export async function makeCopy(doc, bytes, { boxes, password, protection, signal, onProgress, askAll }) {
  const pictured = [...new Set(boxes.map(({ page }) => page))].sort((a, b) => a - b);
  const pictures = new Map();
  const take = async (indices) => {
    for (const index of indices) {
      signal.throwIfAborted();
      if (pictures.has(index)) continue;
      onProgress(pictures.size + 1, indices.length);
      pictures.set(index, await pictureOf(doc, index, boxes.filter((box) => box.page === index)));
    }
  };
  await take(pictured);
  try {
    const { data, trimmed } = await takeOutPages(bytes, pictures, protection);
    signal.throwIfAborted();
    await check(doc, data, { password, boxes, pictured, trimmed, signal });
    return data;
  } catch (error) {
    signal.throwIfAborted();
    console.warn('The other pages can’t be kept as they are:', error.message);
  }
  if (!(await askAll())) return null;
  const all = Array.from({ length: doc.numPages }, (_, index) => index);
  await take(all);
  const data = await picturesPdf(all.map((index) => pictures.get(index)), protection);
  await check(doc, data, { password, boxes, pictured: all, trimmed: [], signal });
  return data;
}
