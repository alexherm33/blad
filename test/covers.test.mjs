import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { invertMap, moveBoxes, pageMap, turnBox } from '../src/renderer/box-math.mjs';
import { orderToPageInfo } from '../src/renderer/page-math.mjs';
import covers from '../src/main/covers.js';

const { cleanBoxes, findCovers, keepCovers, MAX_BOXES, MAX_FILES } = covers;
const box = (page, extra = {}) => ({ page, x: 0.1, y: 0.2, w: 0.3, h: 0.1, ...extra });
const file = (name) => path.resolve('/docs', name);
const added = { document: new Uint8Array(1) };
const near = (a, b) => ['x', 'y', 'w', 'h'].forEach((key) => assert.ok(Math.abs(a[key] - b[key]) < 1e-9, `${key}: ${a[key]} ${b[key]}`));

test('boxes follow pages that are moved, deleted and inserted before them', () => {
  assert.deepEqual(pageMap(null, 3, 3), [0, 1, 2]);
  // The new order is page 3, 1, 2.
  assert.deepEqual(pageMap([orderToPageInfo([2, 0, 1])], 3, 3), [1, 2, 0]);
  assert.deepEqual(pageMap([{ document: null, excludePages: [1] }], 4, 3), [0, null, 1, 2]);
  assert.deepEqual(pageMap([{ document: null }, { ...added, insertAfter: 0 }], 3, 5), [0, 3, 4]);
  assert.deepEqual(pageMap([{ document: null }, { ...added, insertAfter: 2 }], 3, 4), [0, 1, 2]);
  assert.deepEqual(pageMap([{ document: null }, { ...added, insertAfter: 0 }, { ...added, insertAfter: 0 }], 2, 4), [0, 3]);
  assert.deepEqual(pageMap([{ document: null, includePages: [2, 0] }], 3, 2), [0, null, 1]);
  assert.deepEqual(pageMap([added], 2, 1), [null, null]);
});

test('a page change and the way back give the same boxes', () => {
  const boxes = [box(0), box(1), box(2)];
  const map = pageMap([{ document: null, excludePages: [1] }], 3, 2);
  const { kept, lost } = moveBoxes(boxes, map);
  assert.deepEqual(kept.map(({ page }) => page), [0, 1]);
  assert.deepEqual(lost, [box(1)]);
  const back = moveBoxes(kept, invertMap(map, 2)).kept;
  assert.deepEqual([...back, ...lost].sort((a, b) => a.page - b.page), boxes);
  assert.deepEqual(invertMap([0, 3, 4], 5), [0, null, null, 1, 2]);
});

test('turning a box and turning it back', () => {
  near(turnBox(box(0), 90), { x: 0.7, y: 0.1, w: 0.1, h: 0.3 });
  near(turnBox(box(0), 180), { x: 0.6, y: 0.7, w: 0.3, h: 0.1 });
  near(turnBox(box(0), 270), { x: 0.2, y: 0.6, w: 0.1, h: 0.3 });
  for (const angle of [0, 90, 180, 270]) near(turnBox(turnBox(box(0), angle), (360 - angle) % 360), box(0));
  assert.equal(turnBox(box(4, { open: true }), 90).page, 4);
});

test('only boxes of the right shape are kept', () => {
  assert.deepEqual(cleanBoxes([box(0, { open: true, note: 'x', x: 0.123456 })]), [box(0, { x: 0.1235 })]);
  assert.deepEqual(cleanBoxes([box(-1), box(1.5), box('0'), box(0, { x: -0.1 }), box(0, { w: 2 }), box(0, { h: 0 }), box(0, { y: NaN }), box(0, { x: '0' }), null, 5]), []);
  assert.deepEqual(cleanBoxes([box(0, { x: 0.9 })])[0].w, 0.1);
  assert.deepEqual(cleanBoxes('boxes'), []);
  assert.equal(cleanBoxes(Array(MAX_BOXES + 10).fill(box(0))).length, MAX_BOXES);
});

test('kept per file, whatever the case of the path, and the least used goes first', () => {
  const files = [];
  assert.equal(keepCovers(files, file('a.pdf'), { pages: 3, boxes: [box(0)] }), true);
  assert.deepEqual(findCovers(files, file('A.PDF')), { pages: 3, boxes: [box(0)] });
  for (let i = 0; i < MAX_FILES - 1; i++) keepCovers(files, file(`${i}.pdf`), { pages: 1, boxes: [box(0)] });
  findCovers(files, file('a.pdf')); // Used now, so it stays.
  keepCovers(files, file('new.pdf'), { pages: 1, boxes: [box(0)] });
  assert.equal(files.length, MAX_FILES);
  assert.ok(findCovers(files, file('a.pdf')));
  assert.equal(findCovers(files, file('0.pdf')), null);
  assert.equal(keepCovers(files, file('a.pdf'), { pages: 3, boxes: [] }), true);
  assert.equal(findCovers(files, file('a.pdf')), null);
  assert.equal(keepCovers(files, file('a.pdf'), { pages: 3, boxes: [] }), false);
});

test('nothing but PDF files with a full path', () => {
  const files = [];
  for (const bad of ['a.pdf', file('a.txt'), '', null, 5, { toString: () => file('a.pdf') }]) assert.equal(keepCovers(files, bad, { pages: 1, boxes: [box(0)] }), false);
  for (const pages of [0, 1.5, '3', undefined]) assert.equal(keepCovers(files, file('a.pdf'), { pages, boxes: [box(0)] }), false);
  assert.equal(keepCovers(files, file('a.pdf')), false);
  assert.deepEqual(files, []);
  assert.equal(findCovers(files, 'a.pdf'), null);
});
