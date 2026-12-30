// Pure page arithmetic. No DOM, so it is covered by test/page-math.test.mjs.

/** "1-3, 5, 8-" → [1, 2, 3, 5, 8, 9, 10] for a 10-page document. */
export function parsePages(input, total) {
  const pages = new Set();
  const parts = input.split(/[,;]/).map((part) => part.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Type page numbers, for example 1-3, 5.');
  for (const part of parts) {
    const match = /^(\d*)\s*(?:([-–])\s*(\d*))?$/.exec(part);
    if (!match || (!match[1] && !match[3])) throw new Error(`“${part}” is not a page or a range.`);
    const from = match[1] ? Number(match[1]) : 1;
    const to = match[2] ? (match[3] ? Number(match[3]) : total) : from;
    if (from < 1 || to < 1 || from > total || to > total) {
      throw new Error(`This document has ${total === 1 ? 'only 1 page' : `pages 1 to ${total}`}.`);
    }
    if (from > to) throw new Error(`“${part}” runs backwards.`);
    for (let page = from; page <= to; page++) pages.add(page);
  }
  return [...pages].sort((a, b) => a - b);
}

/** [1, 2, 3, 5] → "1–3, 5" */
export function formatPages(pages) {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const runs = [];
  for (const page of sorted) {
    const run = runs.at(-1);
    if (run && run[1] === page - 1) run[1] = page;
    else runs.push([page, page]);
  }
  return runs.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join(', ');
}

/**
 * New page order after dropping `moving` in front of position `before`.
 * Indices are zero-based; `before` may equal `total` to drop at the end.
 */
export function moveOrder(total, moving, before) {
  const picked = new Set(moving);
  const order = [];
  for (let index = 0; index <= total; index++) {
    if (index === before) order.push(...[...picked].sort((a, b) => a - b));
    if (index < total && !picked.has(index)) order.push(index);
  }
  return order;
}

export const isSameOrder = (order) => order.every((page, index) => page === index);

/**
 * PDF.js wants the kept pages in document order plus the new slot of each.
 * order[newIndex] = oldIndex.
 */
export function orderToPageInfo(order) {
  const slots = order.map((oldIndex, newIndex) => [oldIndex, newIndex]).sort((a, b) => a[0] - b[0]);
  return { document: null, includePages: slots.map(([oldIndex]) => oldIndex), pageIndices: slots.map(([, slot]) => slot) };
}

export const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
