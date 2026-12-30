// Reads the text in scanned pages. The engine and its languages come with Blad,
// so nothing leaves this computer.
import { ask, el } from '../dom.js';
import { plural } from '../page-math.mjs';
import { pdfjs } from './pdf.js';

export const LANGUAGES = { nld: 'Dutch', eng: 'English', fra: 'French', deu: 'German' };
const SHORT = { nl: 'nld', en: 'eng', fr: 'fra', de: 'deu' };
const DPI = 300;
const MAX_SIDE = 4200;
/** A scan may carry a typed stamp or page number. More letters than this is a page with real text. */
const FEW_LETTERS = 100;
/** Each engine takes a processor core and about 200 MB. Leave most of the computer to the user. */
const ENGINES = Math.max(1, Math.min(3, Math.floor(navigator.hardwareConcurrency / 3)));
const { OPS } = pdfjs;
const PICTURES = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintInlineImageXObjectGroup, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat, OPS.paintImageMaskXObjectGroup]);

/** Page numbers with little or no text. */
export async function pagesWithoutText(doc, { signal } = {}) {
  const found = [];
  for (let number = 1; number <= doc.numPages; number++) {
    signal?.throwIfAborted();
    const { items } = await (await doc.getPage(number)).getTextContent();
    let letters = 0;
    for (const { str } of items) letters += str?.replace(/\s/g, '').length ?? 0;
    if (letters <= FEW_LETTERS) found.push(number);
  }
  return found;
}

/** Is at least one of these pages a picture, rather than just nearly empty? */
export async function anyPicture(doc, numbers) {
  for (const number of numbers.slice(0, 12)) {
    const { fnArray } = await (await doc.getPage(number)).getOperatorList();
    if (fnArray.some((operation) => PICTURES.has(operation))) return true;
  }
  return false;
}

export async function askLanguages(count, chosen) {
  const start = chosen?.length ? chosen : [...new Set([...navigator.languages.map((tag) => SHORT[tag.slice(0, 2)]).filter(Boolean), 'eng'])];
  const boxes = Object.entries(LANGUAGES).map(([code, name]) => {
    const box = el('input', { type: 'checkbox', value: code });
    box.checked = start.includes(code);
    return { box, row: el('label', { class: 'check' }, box, name) };
  });
  const answer = await ask({
    title: 'Make scans searchable',
    text: `This document has ${plural(count, 'page')} without searchable text. Blad reads the letters in the picture and puts them behind it, all on this computer. The pages keep looking the same. Turn pages that lie on their side first.`,
    content: el('fieldset', { class: 'languages' }, el('legend', {}, 'Languages in this document'), ...boxes.map(({ row }) => row)),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Start', value: 'start', kind: 'primary' }],
  });
  if (!answer) return null;
  const languages = boxes.filter(({ box }) => box.checked).map(({ box }) => box.value);
  return languages.length ? languages : start;
}

/**
 * Read pages. Resolves with [{ index, words }] for the pages that were finished,
 * also when `signal` stops it halfway.
 */
export async function readPages(doc, numbers, { languages, signal, onProgress }) {
  const { default: tesseract } = await import('/ocr/engine/tesseract.esm.min.js');
  const stopped = new Promise((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }));
  // Set when the engines are about to end. What is sent to an ended engine fails with an error nobody can catch.
  const ended = new AbortController();
  const halted = AbortSignal.any([signal, ended.signal]);
  const queue = [...numbers];
  const results = [];
  const engines = [];
  let done = 0;
  let failure = null;
  const run = async () => {
    const starting = tesseract.createWorker(languages, tesseract.OEM.LSTM_ONLY, {
      workerPath: new URL('/ocr/engine/worker.min.js', location.href).href,
      corePath: new URL('/ocr/core', location.href).href,
      langPath: new URL('/ocr/languages', location.href).href,
      workerBlobURL: false,
      cacheMethod: 'none',
      errorHandler: () => {}, // The same error also rejects the call that caused it.
    });
    engines.push(starting);
    const engine = await Promise.race([starting, stopped]);
    if (!engine || halted.aborted) return;
    await engine.setParameters({ user_defined_dpi: String(DPI) });
    while (queue.length && !halted.aborted) {
      const number = queue.shift();
      try {
        const words = await Promise.race([readPage(doc, number, engine, halted), stopped]);
        if (!words) return;
        if (words.length) results.push({ index: number - 1, words });
      } catch (error) {
        if (signal.aborted) return;
        console.warn(`Page ${number} could not be read:`, error?.message ?? error);
        failure ??= error;
      }
      onProgress(++done, numbers.length);
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(ENGINES, numbers.length) }, run));
  } finally {
    ended.abort();
    for (const starting of engines) starting.then((engine) => engine.terminate(), () => {});
  }
  if (failure && !results.length && !signal.aborted) throw new Error(`The text could not be read. ${failure.message ?? failure}`);
  return results;
}

async function readPage(doc, number, engine, halted) {
  const page = await doc.getPage(number);
  const { width, height } = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(DPI / 72, MAX_SIDE / Math.max(width, height)) });
  let tilt = 0;
  let lines = await readPicture(page, viewport, tilt, engine, halted);
  // Crooked paper, such as a photo of a letter, reads much better once it is straight.
  for (let turns = 0; turns < 2; turns++) {
    const more = tiltOf(lines);
    if (Math.abs(more) < CROOKED) break;
    tilt += more;
    lines = await readPicture(page, viewport, tilt, engine, halted);
  }
  const { items } = await page.getTextContent();
  page.cleanup();
  const { cos, sin, middleX, middleY } = turnAround(viewport, tilt);
  const toPdf = (x, y) => {
    const [dx, dy] = [x - middleX, y - middleY];
    return viewport.convertToPdfPoint(middleX + dx * cos - dy * sin, middleY + dx * sin + dy * cos);
  };
  return lines.flatMap((line) => wordsOf(line, toPdf, viewport.scale)).filter((word) => !isCovered(word, items));
}

const turnAround = ({ width, height }, tilt) => ({ cos: Math.cos(tilt), sin: Math.sin(tilt), middleX: width / 2, middleY: height / 2 });

/** The lines of text on a page, after turning it back by `tilt`. */
async function readPicture(page, viewport, tilt, engine, halted) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const { cos, sin, middleX, middleY } = turnAround(viewport, tilt);
  const transform = tilt ? [cos, -sin, sin, cos, middleX - middleX * cos - middleY * sin, middleY + middleX * sin - middleY * cos] : null;
  await page.render({ canvas, viewport, transform, background: '#fff', annotationMode: pdfjs.AnnotationMode.DISABLE }).promise;
  // Packed here rather than by the engine: that takes a moment, in which it can be stopped.
  const picture = await new Promise((resolve) => canvas.toBlob(resolve));
  canvas.width = canvas.height = 0;
  const bytes = new Uint8Array(await picture.arrayBuffer());
  halted.throwIfAborted();
  const { data } = await engine.recognize(bytes, {}, { blocks: true, text: false });
  return (data.blocks ?? []).flatMap(({ paragraphs }) => paragraphs.flatMap(({ lines }) => lines));
}

/** How far the lines lean, in radians: the middle value, where long lines count for more. */
function tiltOf(lines) {
  const leans = lines
    .map(({ baseline: { x0, y0, x1, y1 } }) => ({ length: x1 - x0, lean: Math.atan2(y1 - y0, x1 - x0) }))
    .filter(({ length }) => length > 100)
    .sort((one, other) => one.lean - other.lean);
  let half = leans.reduce((sum, { length }) => sum + length, 0) / 2;
  return leans.find(({ length }) => (half -= length) <= 0)?.lean ?? 0;
}

const QUARTER = Math.PI / 2;
/** One and a half degrees. */
const CROOKED = Math.PI / 120;
/** Up to 4 degrees. */
const SLIGHT = Math.PI / 45;
/** The smallest space between two words, as a part of the letter size. */
const SPACE = 0.15;
const READABLE = /[\p{L}\p{N}]/u;

/** Words of one line with their place in PDF points: { text, x, y, angle, size, width, gap }. `gap` is the space up to the next word. */
function wordsOf({ words, baseline, bbox }, toPage, scale) {
  const good = words.filter(({ text, confidence }) => confidence >= (READABLE.test(text) ? 35 : 75));
  if (!good.length) return [];
  const slope = baseline.x1 > baseline.x0 ? (baseline.y1 - baseline.y0) / (baseline.x1 - baseline.x0) : 0;
  // A box around letters runs from the highest to the lowest one. Fonts count a little more.
  const tall = Math.max(...good.map((word) => word.bbox.y1 - word.bbox.y0), (bbox.y1 - bbox.y0) * 0.8);
  const y = (x) => baseline.y0 + (x - baseline.x0) * slope;
  const toPdf = (x) => toPage(x, y(x));
  // Every word gets the angle of its line. Readers take words at different angles for separate lines,
  // so on paper that is only a little crooked the words are straight, each at its own height.
  const [from, to] = [toPdf(bbox.x0), toPdf(bbox.x1)];
  const exact = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const straight = Math.round(exact / QUARTER) * QUARTER;
  const crooked = Math.abs(exact - straight) > SLIGHT;
  const angle = crooked ? exact : straight;
  return good.map(({ text, bbox: box }, index) => {
    const next = good[index + 1]?.bbox.x0;
    // A leaning letter can reach over the space after it. Keep enough room for a space to count as one.
    const gap = next === undefined ? 0 : Math.max(next - box.x1, tall * SPACE);
    const width = Math.max(1, Math.min(box.x1, next === undefined ? Infinity : next - gap) - box.x0) / scale;
    if (crooked) {
      const [x, height] = toPdf(box.x0);
      return { text, x, y: height, angle, size: tall / scale, width: width / Math.cos(Math.atan(slope)), gap: gap / scale };
    }
    const [startX, startY] = toPdf(box.x0);
    const [middleX, middleY] = toPdf((box.x0 + box.x1) / 2);
    // Along the line it starts where the word starts; across it, at the height of the word's middle.
    const upright = Math.abs(Math.sin(angle)) > 0.5;
    return { text, x: upright ? middleX : startX, y: upright ? startY : middleY, angle, size: tall / scale, width, gap: gap / scale };
  });
}

/** Text that was already on the page would otherwise be found twice. */
function isCovered({ x, y, angle, width, size }, items) {
  const [middleX, middleY] = [x + (Math.cos(angle) * width) / 2 - (Math.sin(angle) * size) / 3, y + (Math.sin(angle) * width) / 2 + (Math.cos(angle) * size) / 3];
  return items.some(({ str, transform, width: length, height }) => {
    if (!str?.trim()) return false;
    const [a, b, , , left, bottom] = transform;
    const turn = Math.atan2(b, a);
    const [dx, dy] = [middleX - left, middleY - bottom];
    const [along, up] = [dx * Math.cos(turn) + dy * Math.sin(turn), dy * Math.cos(turn) - dx * Math.sin(turn)];
    return along > -2 && along < length + 2 && up > -height * 0.3 && up < height * 1.2;
  });
}
