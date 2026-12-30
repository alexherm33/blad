// Reads the text of the PDFs in a folder and looks for words in it. The text is kept in memory only.
import { findOnPage, pageText } from './matching.mjs';

/** Characters of text to remember, all files together. The one used longest ago goes first. */
const MOST = 150_000_000;
const AT_ONCE = 2;
/** A file that takes longer than this is given up, so that the files after it don't wait for it. */
export const limit = { ms: 60_000 };

const kept = new Map();
let size = 0;
const coming = new Map();
const waiting = [];
let reading = 0;
let searching = 0;
let engine = null;
/** Workers that have nothing to do. A file has one to itself, so that one that gets stuck can be stopped. */
const spare = [];

function keep(key, document) {
  document.size = document.pages?.reduce((sum, text) => sum + text.length, 0) ?? 0;
  kept.set(key, document);
  size += document.size;
  for (const [old, { size: gone }] of kept) {
    if (size <= MOST) break;
    kept.delete(old);
    size -= gone;
  }
}

/** The workers are stopped when there is nothing left to read. */
function rest() {
  if (reading || searching) return;
  for (const worker of spare.splice(0)) worker.destroy();
}

async function extract(blad, file) {
  const got = await blad.readFromFolder(file.path);
  if (!got.ok) return { problem: got.reason };
  engine ??= await import('./viewer/pdf.js');
  const worker = spare.pop() ?? new engine.pdfjs.PDFWorker();
  const task = engine.openPdf(got.data, { worker });
  let timer;
  let late = false;
  const tooLong = new Promise((resolve) => {
    timer = setTimeout(() => {
      late = true;
      resolve({ problem: 'slow' });
    }, limit.ms);
  });
  try {
    return await Promise.race([textIn(file, task, () => late), tooLong]);
  } finally {
    clearTimeout(timer);
    if (late) {
      worker.destroy(); // It may be stuck, and would never answer a goodbye either.
      task.destroy().catch(() => {});
    } else {
      await task.destroy();
      spare.push(worker);
    }
  }
}

async function textIn(file, task, late) {
  try {
    const doc = await task.promise;
    const all = await doc.getPageLabels().catch(() => null);
    const pages = [];
    for (let number = 1; number <= doc.numPages && !late(); number++) {
      try {
        const page = await doc.getPage(number);
        pages.push(pageText((await page.getTextContent()).items));
        page.cleanup();
      } catch (error) {
        console.warn(file.path, number, error);
        pages.push('');
      }
    }
    if (!pages.some(Boolean)) return { problem: 'scan' };
    return { pages, labels: all?.length === pages.length ? all : null };
  } catch (error) {
    return { problem: error?.name === 'PasswordException' ? 'password' : 'damaged' };
  }
}

/** The text of a file, from memory if it didn't change. Reads at most two files at a time. */
async function textOf(blad, file, signal) {
  const key = `${file.path}|${file.size}|${file.mtimeMs}`;
  const known = kept.get(key);
  if (known) {
    kept.delete(key);
    kept.set(key, known);
    return known;
  }
  if (coming.has(key)) return coming.get(key);
  while (reading >= AT_ONCE) {
    await new Promise((resolve) => waiting.push(resolve));
    if (signal.aborted) {
      waiting.shift()?.();
      return null;
    }
    if (kept.has(key) || coming.has(key)) {
      waiting.shift()?.(); // The place that came free is for the next one.
      return textOf(blad, file, signal);
    }
  }
  reading++;
  const promise = extract(blad, file)
    .catch((error) => {
      console.warn(file.path, error);
      return { problem: 'damaged' };
    })
    .then((document) => {
      // A file that was gone, locked or too large is looked at again the next time.
      if (!['gone', 'unread', 'large', 'online', 'refused'].includes(document.problem)) keep(key, document);
      return document;
    })
    .finally(() => {
      coming.delete(key);
      reading--;
      waiting.shift()?.();
      rest();
    });
  coming.set(key, promise);
  return promise;
}

let breathed = performance.now();
/** Lets the window draw and listen. */
async function breathe() {
  if (performance.now() - breathed < 12) return;
  await new Promise((resolve) => setTimeout(resolve));
  breathed = performance.now();
}

/** The pages of one file that have the words. */
async function look(document, words, options, signal) {
  if (document.problem) return { problem: document.problem };
  const pages = [];
  let total = 0;
  for (const [index, text] of document.pages.entries()) {
    await breathe();
    if (signal.aborted) return null;
    const found = findOnPage(text, words, options);
    if (!found) continue;
    total += found.count;
    pages.push({ page: index + 1, label: document.labels?.[index] || String(index + 1), ...found });
  }
  return { pages, total };
}

/**
 * Look through `files`, starting at `from`. `found(index, result)` is called in the order of the list,
 * also for files without a match. Ends early when `signal` is aborted.
 */
export async function searchFiles(blad, files, words, { wholeWords, signal, from = 0, found }) {
  const ready = new Map();
  let next = from;
  let told = from;
  const lane = async () => {
    while (next < files.length && !signal.aborted) {
      const index = next++;
      const document = await textOf(blad, files[index], signal);
      const result = document && !signal.aborted ? await look(document, words, { wholeWords }, signal) : null;
      if (!result || signal.aborted) return;
      ready.set(index, result);
      for (; ready.has(told); told++) {
        found(told, ready.get(told));
        ready.delete(told);
      }
      await breathe();
    }
  };
  searching++;
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, lane));
  } finally {
    searching--;
    rest();
  }
}
