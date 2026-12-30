// Marks that are dragged to another page, with what PDF.js forgets about them.
import { pdfjs } from './pdf.js';

const page = pdfjs.AnnotationEditorLayer.prototype;
const manager = pdfjs.AnnotationEditorUIManager.prototype;
const { changeParent, findNewParent } = page;
const { addToAnnotationStorage } = manager;

/** The mark that is changing pages right now. */
let leaving = null;

/**
 * How a page lies under its marks. Their places and sizes are written down as parts of the page,
 * so on a page of another size, or one that is turned, the same numbers mean something else.
 */
function groundOf({ viewport }, mark) {
  const { pageWidth: width, pageHeight: height, pageX: x, pageY: y } = viewport.rawDims;
  return { width, height, x, y, turn: (viewport.rotation - mark._uiManager.viewParameters.rotation + 360) % 360 };
}
const grounds = new WeakMap();
const differs = (from, to) => Object.keys(to).some((part) => Math.abs(from[part] - to[part]) > 0.01);

/** From a place in the window to a part of the unturned page. */
function placeOn({ div, viewport: { rotation } }, [x, y]) {
  const { left, top, width, height } = div.getBoundingClientRect();
  const [u, v] = [(x - left) / width, (y - top) / height];
  return { 90: [v, 1 - u], 180: [1 - u, 1 - v], 270: [1 - v, u] }[rotation] ?? [u, v];
}

/** And back. */
function spotOn({ div, viewport: { rotation } }, [a, b]) {
  const { left, top, width, height } = div.getBoundingClientRect();
  const [u, v] = { 90: [1 - b, a], 180: [1 - a, 1 - b], 270: [b, 1 - a] }[rotation] ?? [a, b];
  return [left + u * width, top + v * height];
}

/** From the place of a mark, the corner around which it is turned, to its middle. */
function toMiddle(mark) {
  const [width, height] = mark.pageDimensions;
  const [w, h] = [(mark.width * width) / 2, (mark.height * height) / 2];
  const [dx, dy] = { 90: [h, -w], 180: [-w, -h], 270: [-h, w] }[mark.rotation] ?? [w, h];
  return [dx / width, dy / height];
}
function centre(mark, middle) {
  const way = toMiddle(mark);
  // While it is dragged, PDF.js moves a mark whose corner is beside the page to the other side of that page.
  [mark.x, mark.y] = middle.map((value, i) => Math.min(Math.max(value - way[i], 0), 1));
}

/** The lines of a drawing (x, y, x, y...), turned against the clock and with their middle in the middle of the page. */
function turned({ lines, points }, angle, { width, height, x, y }) {
  const turn = { 90: (a, b) => [-b, a], 180: (a, b) => [-a, -b], 270: (a, b) => [b, -a] }[angle] ?? ((a, b) => [a, b]);
  const all = [lines, points].map((list) => list.map((line) => {
    const out = [];
    for (let i = 0; i < line.length; i += 2) out.push(...turn(line[i] ?? NaN, line[i + 1] ?? NaN));
    return out;
  }));
  const middle = [0, 1].map((axis) => {
    const values = all[1].flatMap((line) => line.filter((value, i) => i % 2 === axis && !Number.isNaN(value)));
    return (values.reduce((a, b) => Math.min(a, b)) + values.reduce((a, b) => Math.max(a, b))) / 2;
  });
  const shift = [x + width / 2 - middle[0], y + height / 2 - middle[1]];
  const [newLines, newPoints] = all.map((list) => list.map((line) => line.map((value, i) => value + shift[i % 2])));
  return { lines: newLines, points: newPoints };
}

/** A mark came from another kind of page. It keeps its size and stays upright. */
function settle(layer, mark, from, to, { copy, spot, place }) {
  const turn = (to.turn - from.turn + 360) % 360;
  mark.rotation = (mark.rotation + turn) % 360;
  mark.pageRotation = (mark.pageRotation + turn) % 360;
  mark.pageTranslation = [to.x, to.y];
  if (copy) {
    // A drawing also has its lines written down as parts of the page.
    const { constructor: kind } = mark;
    const outlines = kind.deserializeDraw(to.x, to.y, to.width, to.height, kind._INNER_MARGIN, { ...copy, paths: turned(copy.paths, turn, to), rotation: mark.rotation });
    mark.setParent(null);
    mark._drawOutlines = outlines;
    mark.setParent(layer);
    mark.onScaleChanging();
    mark.rotate();
  } else {
    mark.width *= from.width / to.width;
    mark.height *= from.height / to.height;
  }
  if (place) [mark.x, mark.y] = place;
  else centre(mark, spot ? placeOn(layer, spot) : [0.5, 0.5]);
  if (!mark.div) return;
  mark.div.setAttribute('data-editor-rotation', (360 - mark.rotation) % 360);
  mark.setDims();
  mark.fixAndSetPosition();
  mark._onTranslated();
}

page.changeParent = function (mark) {
  const from = grounds.get(mark);
  const to = groundOf(this, mark);
  grounds.set(mark, to);
  if (mark.parent === this) return;
  // Where it is dragged to. Its own place is a step ahead of what is on the screen.
  let spot = null;
  if (mark.parent && mark.isAttachedToDOM) {
    const way = toMiddle(mark);
    spot = spotOn(mark.parent, [mark.x + way[0], mark.y + way[1]]);
  }
  let before = null;
  if (from && differs(from, to)) {
    before = {
      copy: mark._drawOutlines && mark.serialize(true),
      spot,
      // Undo puts a mark on a page that isn't drawn yet. Its place there is known already.
      place: mark.pageIndex === this.pageIndex && [mark.x, mark.y],
    };
  }
  const wasInFile = Boolean(mark.annotationElementId);
  leaving = mark;
  try {
    changeParent.call(this, mark);
  } finally {
    leaving = null;
  }
  if (before) settle(this, mark, from, to, before);
  else if (spot) centre(mark, placeOn(this, spot)); // PDF.js skips the space between the pages.
  if (mark.annotationElementId) return;
  // A mark that was in the file becomes a new one here, and the old one is deleted. PDF.js then calls the new one
  // deleted as well: it would be missing from the file. It also takes the note for one that is in the file already,
  // and doesn't write it.
  mark.deleted = false;
  if (wasInFile) Object.defineProperty(mark, 'hasEditedComment', { configurable: true, get: () => typeof mark.comment?.text === 'string' });
};

// The window of the note would stay behind on the old page.
manager.addToAnnotationStorage = function (mark) {
  if (leaving && mark !== leaving && mark.deleted) mark._initialData = leaving._initialData;
  return addToAnnotationStorage.call(this, mark);
};

/** What doesn't fit on the other page stays where it is. */
page.findNewParent = function (mark, x, y) {
  const layer = mark._uiManager.findParent(x, y);
  if (layer && layer !== this) {
    const [from, to] = [groundOf(this, mark), groundOf(layer, mark)];
    const [x1, y1, x2, y2] = mark.getPDFRect();
    const [width, height] = (to.turn - from.turn) % 180 ? [y2 - y1, x2 - x1] : [x2 - x1, y2 - y1];
    if (width > to.width || height > to.height) return false;
  }
  return findNewParent.call(this, mark, x, y);
};
