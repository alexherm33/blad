// Where the boxes of “Cover the answers” are. A box is { page, x, y, w, h }: the page counted from 0,
// the rest as parts of the page as it lies unturned, so turning it takes the box along.

/** The box as it lies on a page that is shown turned `angle` degrees clockwise. */
export function turnBox({ x, y, w, h, ...box }, angle) {
  if (angle === 90) return { ...box, x: 1 - y - h, y: x, w: h, h: w };
  if (angle === 180) return { ...box, x: 1 - x - w, y: 1 - y - h, w, h };
  if (angle === 270) return { ...box, x: y, y: 1 - x - w, w: h, h: w };
  return { ...box, x, y, w, h };
}

/**
 * Where each of the `before` pages goes when the document is put together from `sources`, as PDF.js’s
 * extractPages takes them: map[old] is the new index, or null for a page that goes. Without sources
 * the pages are changed in place.
 */
export function pageMap(sources, before, after) {
  const map = Array(before).fill(null);
  const own = sources ? sources.find((source) => !source.document && !source.image) : {};
  if (!own) return map;
  const { includePages, excludePages = [], pageIndices } = own;
  const kept = [...map.keys()].filter((page) => (!includePages || includePages.includes(page)) && !excludePages.includes(page));
  // Other sources go after a page of this one, and push the later ones on.
  const at = sources?.find((source) => source.insertAfter !== undefined)?.insertAfter;
  kept.forEach((page, index) => (map[page] = pageIndices?.[index] ?? (at !== undefined && page > at ? index + after - kept.length : index)));
  return map;
}

/** Boxes go along with their pages. Those of pages that are gone are `lost`. */
export function moveBoxes(boxes, map) {
  const [kept, lost] = [[], []];
  for (const box of boxes) {
    const page = map[box.page];
    if (page === null || page === undefined) lost.push(box);
    else kept.push({ ...box, page });
  }
  return { kept, lost };
}

/** The way back, for a document that has `after` pages now. */
export function invertMap(map, after) {
  const back = Array(after).fill(null);
  map.forEach((page, old) => page !== null && (back[page] = old));
  return back;
}
