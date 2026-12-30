import assert from 'node:assert/strict';
import test from 'node:test';
import { addedLabels, formatPages, labelRanges, isSameOrder, moveOrder, orderToPageInfo, parsePages } from '../src/renderer/page-math.mjs';

test('page ranges are read the way people type them', () => {
  assert.deepEqual(parsePages('1-3, 5', 10), [1, 2, 3, 5]);
  assert.deepEqual(parsePages(' 8- ', 10), [8, 9, 10]);
  assert.deepEqual(parsePages('-2', 10), [1, 2]);
  assert.deepEqual(parsePages('3–4;4,1', 10), [1, 3, 4]);
});

test('impossible page ranges are refused with a reason', () => {
  for (const input of ['', ' , ', 'a', '1-2-3', '-', '0', '11', '4-11', '5-2', '1.5']) {
    assert.throws(() => parsePages(input, 10), Error, input);
  }
});

test('page lists are written as short ranges', () => {
  assert.equal(formatPages([5, 1, 2, 3, 3]), '1–3, 5');
  assert.equal(formatPages([4]), '4');
});

test('moving pages keeps every page exactly once', () => {
  assert.deepEqual(moveOrder(5, [0], 5), [1, 2, 3, 4, 0]);
  assert.deepEqual(moveOrder(5, [4], 0), [4, 0, 1, 2, 3]);
  assert.deepEqual(moveOrder(5, [3, 1], 1), [0, 1, 3, 2, 4]);
  assert.ok(isSameOrder(moveOrder(5, [2], 2)));
  assert.ok(isSameOrder(moveOrder(5, [2], 3)));
  for (let total = 1; total <= 6; total++) {
    for (let mask = 1; mask < 2 ** total; mask++) {
      const moving = Array.from({ length: total }, (_, index) => index).filter((index) => mask & (1 << index));
      for (let before = 0; before <= total; before++) {
        assert.deepEqual([...moveOrder(total, moving, before)].sort((a, b) => a - b), Array.from({ length: total }, (_, index) => index));
      }
    }
  }
});

test('an order translates to the slots PDF.js expects', () => {
  assert.deepEqual(orderToPageInfo([2, 0, 1]), { document: null, includePages: [0, 1, 2], pageIndices: [1, 2, 0] });
});

test('added pages are numbered after the page before them', () => {
  assert.deepEqual(addedLabels(['i', '12', '13'], 1, 2), ['i', '12', '12a', '12b', '13']);
  assert.deepEqual(addedLabels(['12', '12a', '13'], 0, 2), ['12', '12b', '12c', '12a', '13']);
  assert.deepEqual(addedLabels(['', '1'], 0, 1), ['', '', '1']);
  assert.deepEqual(addedLabels(['5'], 0, 28).slice(26), ['5z', '5aa', '5ab']);
});

test('printed page numbers are written as ranges, or as they are', () => {
  assert.deepEqual(labelRanges(['i', 'ii', '1', '2', '2a', '3', '4']), [[0, { P: 'i' }], [1, { P: 'ii' }], [2, { S: 'D', St: 1 }], [4, { P: '2a' }], [5, { S: 'D', St: 3 }]]);
  assert.deepEqual(labelRanges(['A-9', 'A-10', 'B-11', '', '0']), [[0, { S: 'D', P: 'A-', St: 9 }], [2, { S: 'D', P: 'B-', St: 11 }], [3, {}], [4, { P: '0' }]]);
  assert.deepEqual(labelRanges(['007', '008', '009', '010']), [[0, { S: 'D', P: '00', St: 7 }], [3, { S: 'D', P: '0', St: 10 }]]);
  assert.deepEqual(labelRanges(['99999999999999999999']), [[0, { P: '99999999999999999999' }]]);
});
