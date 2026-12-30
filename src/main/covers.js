'use strict';
// What the window may keep in covers.json: where the answers are covered, per file. Never anything else.
const path = require('node:path');

const MAX_FILES = 300;
const MAX_BOXES = 500;

const isPdfPath = (file) => typeof file === 'string' && file.length < 32768 && path.isAbsolute(file) && /\.pdf$/i.test(file);
const round = (number) => Math.round(number * 10000) / 10000;
const isPart = (number) => typeof number === 'number' && number >= 0 && number <= 1;

/** Only boxes of the right shape, with nothing else in them. */
function cleanBoxes(boxes) {
  const clean = [];
  for (const box of Array.isArray(boxes) ? boxes : []) {
    const { page, x, y, w, h } = box ?? {};
    if (!Number.isSafeInteger(page) || page < 0 || ![x, y, w, h].every(isPart)) continue;
    const [width, height] = [Math.min(w, 1 - x), Math.min(h, 1 - y)].map(round);
    if (width > 0 && height > 0) clean.push({ page, x: round(x), y: round(y), w: width, h: height });
    if (clean.length === MAX_BOXES) break;
  }
  return clean;
}

const indexOf = (files, file) => files.findIndex((entry) => typeof entry?.path === 'string' && entry.path.toLowerCase() === file.toLowerCase());

/** { pages, boxes } for this file, or null. The list has the one used last in front. */
function findCovers(files, file) {
  if (!isPdfPath(file)) return null;
  const at = indexOf(files, path.resolve(file));
  if (at < 0) return null;
  const [entry] = files.splice(at, 1);
  files.unshift(entry);
  return { pages: entry.pages, boxes: cleanBoxes(entry.boxes) };
}

/** Keep these for the file, or forget it when there are none. Returns whether the list changed. */
function keepCovers(files, file, { pages, boxes } = {}) {
  if (!isPdfPath(file) || !Number.isSafeInteger(pages) || pages < 1) return false;
  const full = path.resolve(file);
  const clean = cleanBoxes(boxes);
  const at = indexOf(files, full);
  if (at >= 0) files.splice(at, 1);
  if (clean.length) files.unshift({ path: full, pages, boxes: clean });
  files.length = Math.min(files.length, MAX_FILES);
  return at >= 0 || clean.length > 0;
}

module.exports = { cleanBoxes, findCovers, keepCovers, MAX_FILES, MAX_BOXES };
