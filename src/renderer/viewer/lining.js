// Highlighting whole lines, underlining and striking out. The last two are highlights reduced
// to a thin line, so notes, colours, undo and later changes work the same as for any highlight.

import { EXTRAS } from './selecting.js';

/** Where the line runs and how thick it is, as parts of the height of the text. */
const LINES = { underline: { at: 0.9, thick: 0.07 }, strike: { at: 0.56, thick: 0.07 } };
/** PDF.js draws highlights this much larger on every side, as a part of the page. */
const MARGIN = 0.001;
const THIN = 4;
const REACH = 6;

/** Which way a piece of text runs on the unturned page: 0, 90, 180 or 270 degrees clockwise. */
function directionOf(node) {
  const angle = parseFloat(node.parentElement.closest('.textLayer span')?.style.getPropertyValue('--rotate')) || 0;
  return ((Math.round(angle / 90) % 4) + 4) % 4;
}

/** From the window to fractions of the unturned page. */
function placeOn(textLayer) {
  const { left, top, width, height } = textLayer.getBoundingClientRect();
  const turn = textLayer.dataset.mainRotation;
  return (rect) => {
    const [x, y, w, h] = [(rect.x - left) / width, (rect.y - top) / height, rect.width / width, rect.height / height];
    if (turn === '90') return { x: y, y: 1 - x - w, width: h, height: w };
    if (turn === '180') return { x: 1 - x - w, y: 1 - y - h, width: w, height: h };
    if (turn === '270') return { x: 1 - y - h, y: x, width: h, height: w };
    return { x, y, width: w, height: h };
  };
}

/**
 * What is selected, page by page: [{ textLayer, text, from, to, boxes }]. A mark belongs to one page,
 * and PDF.js makes none at all of a selection that goes on on the next.
 */
export function selectedParts(container, style) {
  const selection = document.getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return [];
  const range = selection.getRangeAt(0);
  const parts = [];
  for (const textLayer of container.querySelectorAll('.page .textLayer:not([hidden])')) {
    if (!range.intersectsNode(textLayer)) continue;
    const place = placeOn(textLayer);
    const pieces = [];
    const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!range.intersectsNode(node) || node.parentElement.closest(EXTRAS)) continue;
      const from = node === range.startContainer ? range.startOffset : 0;
      const to = node === range.endContainer ? range.endOffset : node.length;
      if (from >= to) continue;
      const piece = document.createRange();
      piece.setStart(node, from);
      piece.setEnd(node, to);
      pieces.push({ node, from, to, text: node.data.slice(from, to), boxes: [...piece.getClientRects()].filter(({ width, height }) => width && height).map(place) });
    }
    const boxes = pieces.flatMap((piece) => piece.boxes);
    if (!boxes.length || !pieces.some(({ text }) => text.trim())) continue;
    const [first, last] = [pieces[0], pieces.at(-1)];
    parts.push({ textLayer, text: pieces.map(({ text }) => text).join(''), from: [first.node, first.from], to: [last.node, last.to], boxes: linesFrom(boxes, textLayer, style, directionOf(first.node)) });
  }
  return parts;
}

/** Join the boxes around selected words (fractions of the page) into one for each line, or into a thin line. */
function linesFrom(boxes, textLayer, style, direction) {
  const sideways = direction % 2 === 1;
  const [along, across, length, height] = sideways ? ['y', 'x', 'height', 'width'] : ['x', 'y', 'width', 'height'];
  // Fractions of the width and of the height are different lengths.
  const ratio = sideways ? textLayer.offsetHeight / textLayer.offsetWidth : textLayer.offsetWidth / textLayer.offsetHeight;

  const rows = [];
  for (const box of [...boxes].sort((a, b) => a[across] - b[across] || a[along] - b[along])) {
    const middle = box[across] + box[height] / 2;
    const row = rows.find((other) => {
      const same = Math.abs(middle - other.middle) < Math.min(box[height], other.height) / 2;
      const gap = Math.max(box[along] - other.end, other.start - box[along] - box[length]) * ratio;
      // Loose words belong together, columns don't.
      return same && gap < other.height * 2;
    });
    if (!row) rows.push({ middle, height: box[height], top: box[across], start: box[along], end: box[along] + box[length] });
    else {
      row.start = Math.min(row.start, box[along]);
      row.end = Math.max(row.end, box[along] + box[length]);
      if (box[height] > row.height) Object.assign(row, { height: box[height], top: box[across], middle });
    }
  }
  if (!LINES[style]) return rows.map((row) => ({ [along]: row.start, [length]: row.end - row.start, [across]: row.top, [height]: row.height }));
  const { at, thick } = LINES[style];
  // Text that runs down the page has its underside on the left, upside-down text at the top.
  const place = direction === 1 || direction === 2 ? 1 - at : at;
  return rows.map((row) => {
    const line = Math.max(row.height * thick - 2 * MARGIN, MARGIN / 5);
    return { [along]: row.start, [length]: row.end - row.start, [across]: row.top + row.height * place - line / 2, [height]: line };
  });
}

/** A thin line is hard to hit, so a click close to one selects it too. */
export function watchLines({ container, pdfViewer, tools }) {
  // Next to the text PDF.js starts a freehand highlight. With these tools that spot is only
  // the start of a selection. PDF.js draws with the main button alone, so tell it another one
  // was used; stopping the event would also stop it from following the selection.
  container.addEventListener('pointerdown', (event) => {
    if (!tools.lining || !event.target.closest('.textLayer') || event.target.closest('.textLayer span:not(.markedContent)')) return;
    if (event.button === 0) Object.defineProperty(event, 'button', { value: 1 });
  }, { capture: true });
  container.addEventListener('click', (event) => {
    if (tools.current !== 'highlight' || !document.getSelection().isCollapsed || event.target.closest('.highlightEditor, .editToolbar')) return;
    const page = event.target.closest('.page');
    if (!page) return;
    const index = Number(page.dataset.pageNumber) - 1;
    const { left, top } = page.getBoundingClientRect();
    const { viewport } = pdfViewer.getPageView(index);
    const [x, y] = [event.clientX - left, event.clientY - top];
    for (const editor of tools.ui.getEditors(index)) {
      if (!editor.div?.classList.contains('highlightEditor')) continue;
      const corners = editor.serialize()?.quadPoints ?? [];
      for (let i = 0; i < corners.length; i += 8) {
        const quad = [0, 2, 4, 6].map((at) => viewport.convertToViewportPoint(corners[i + at], corners[i + at + 1]));
        const [xs, ys] = [quad.map((point) => point[0]), quad.map((point) => point[1])];
        const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        const thin = Math.min(x2 - x1, y2 - y1) < THIN * viewport.scale;
        if (thin && x > x1 - REACH && x < x2 + REACH && y > y1 - REACH && y < y2 + REACH) {
          tools.ui.setSelected(editor);
          return;
        }
      }
    }
  });
}
