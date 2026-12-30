// Lines, arrows and boxes. They are saved as ordinary drawings, so every other
// reader shows them and PDF.js can move, recolour, undo and print them.
import { pdfjs } from './pdf.js';

const { AnnotationEditorType: Mode } = pdfjs;
const SVG = 'http://www.w3.org/2000/svg';
const BARB = (27 * Math.PI) / 180;
const TINY = 5;
/** How close to a drawn line, in pixels, still counts as pointing at it. */
const REACH = 7;

/* ---------- geometry ---------- */

/** The corners of a shape, in the order a pen would visit them without lifting. */
export function outline(kind, from, to, thickness) {
  if (kind === 'box') return [from, [to[0], from[1]], to, [from[0], to[1]], from];
  if (kind === 'line') return [from, to];
  const [dx, dy] = [from[0] - to[0], from[1] - to[1]];
  const angle = Math.atan2(dy, dx);
  const length = Math.min(8 + 3 * thickness, Math.hypot(dx, dy) * 0.6);
  const barb = (turn) => [to[0] + length * Math.cos(angle + turn), to[1] + length * Math.sin(angle + turn)];
  return [from, to, barb(BARB), to, barb(-BARB)];
}

/** Keep a box square, or a line level, upright or diagonal. */
export function straighten(kind, from, to) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  if (kind === 'box') {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    return [from[0] + side * (Math.sign(dx) || 1), from[1] + side * (Math.sign(dy) || 1)];
  }
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const length = Math.hypot(dx, dy);
  return [from[0] + length * Math.cos(angle), from[1] + length * Math.sin(angle)];
}

const NO_CURVE = [NaN, NaN, NaN, NaN];

/**
 * Corners as PDF.js stores a drawing: curves for the screen, and points for the file. When the
 * file is opened again PDF.js rounds off single points, so corners go in twice.
 */
export function straightStroke(corners) {
  const points = corners.length < 3 ? corners : corners.flatMap((corner, index) => (index === 0 || index === corners.length - 1 ? [corner] : [corner, corner]));
  const line = corners.flatMap((corner, index) => (index === 0 || corners.length === 2 ? [...NO_CURVE, ...corner] : [...corners[index - 1], ...corner, ...corner]));
  return { line, points: points.flat() };
}

export function inkOf(strokes, { color, thickness, opacity }) {
  const all = strokes.flatMap(({ line }) => line);
  const [xs, ys] = [0, 1].map((axis) => all.filter((value, index) => index % 2 === axis && !Number.isNaN(value)));
  const edge = thickness / 2 + 1;
  return {
    annotationType: Mode.INK,
    color: [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)),
    thickness,
    opacity,
    paths: { lines: strokes.map(({ line }) => Float32Array.from(line)), points: strokes.map(({ points }) => Float32Array.from(points)) },
    rect: [Math.min(...xs) - edge, Math.min(...ys) - edge, Math.max(...xs) + edge, Math.max(...ys) + edge],
    rotation: 0,
  };
}

/* ---------- drawings on screen ---------- */

const parsed = new WeakMap();
function commands(path) {
  const d = path.getAttribute('d') ?? '';
  if (parsed.get(path)?.d !== d) {
    parsed.set(path, { d, list: [...d.matchAll(/([MLC])([^MLCZ]*)/g)].map(([, name, numbers]) => [name, numbers.trim().split(/[\s,]+/).map(Number)]) });
  }
  return parsed.get(path).list;
}

/** The strokes of a drawing that PDF.js has on screen, each as [[x, y], …] in window coordinates. */
function onScreen(svg) {
  const matrix = svg.querySelector('use')?.getScreenCTM();
  const path = svg.querySelector('path');
  if (!matrix || !path) return [];
  const strokes = [];
  for (const [name, numbers] of commands(path)) {
    const points = [];
    for (let i = 0; i < numbers.length; i += 2) {
      points.push([matrix.a * numbers[i] + matrix.c * numbers[i + 1] + matrix.e, matrix.b * numbers[i] + matrix.d * numbers[i + 1] + matrix.f]);
    }
    if (name === 'M') strokes.push([]);
    strokes.at(-1)?.push({ name, points });
  }
  return strokes;
}

function distance([x, y], [x1, y1], [x2, y2]) {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const along = dx || dy ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(x - x1 - along * dx, y - y1 - along * dy);
}

function isNear(svg, spot) {
  const reach = REACH + Number(svg.getAttribute('stroke-width') || 0) / 2;
  return onScreen(svg).some((stroke) => {
    const ends = stroke.map(({ points }) => points.at(-1));
    return ends.some((end, index) => distance(spot, ends[Math.max(0, index - 1)], end) <= reach);
  });
}

const drawingOf = (page, id) => page.querySelector(`#path_${id}`)?.closest('svg');

/**
 * The drawing being made right now, which PDF.js hasn't turned into a mark yet.
 * Returns [{ pageIndex, strokes }] in PDF coordinates, and leaves the drawing alone.
 */
export function unfinishedDrawings(pdfViewer, ui) {
  const found = [];
  for (const svg of pdfViewer.container.querySelectorAll('.page svg.draw')) {
    const page = svg.closest('.page');
    const pageIndex = Number(page.dataset.pageNumber) - 1;
    const done = [...ui.getEditors(pageIndex)].some((editor) => editor._drawId !== undefined && drawingOf(page, editor._drawId) === svg);
    if (done) continue;
    const toPdf = pdfPoint(pdfViewer, page);
    const strokes = onScreen(svg).map((stroke) => ({
      line: stroke.flatMap(({ name, points }) => [...(name === 'C' ? [] : NO_CURVE), ...points.flatMap(toPdf)]),
      points: stroke.flatMap(({ points }) => toPdf(points.at(-1))),
    }));
    if (strokes.length) found.push({ pageIndex, strokes });
  }
  return found;
}

/** Window coordinates to PDF coordinates on one page. */
export function pdfPoint(pdfViewer, page) {
  const { left, top } = page.getBoundingClientRect();
  const { viewport } = pdfViewer.getPageView(Number(page.dataset.pageNumber) - 1);
  return ([x, y]) => viewport.convertToPdfPoint(x - left, y - top);
}

/* ---------- drawing with the mouse ---------- */

export function watchShapes({ container, pdfViewer, tools }) {
  container.addEventListener('pointerdown', (event) => {
    const kind = tools.shape;
    if (!kind || event.button !== 0 || !event.isPrimary || !event.target.classList.contains('annotationEditorLayer')) return;
    // Pointing at an existing mark selects it. That stays with PDF.js.
    event.preventDefault();
    event.stopPropagation();
    container.focus({ preventScroll: true });
    tools.ui.unselectAll();

    const page = event.target.closest('.page');
    const box = page.getBoundingClientRect();
    const { viewport } = pdfViewer.getPageView(Number(page.dataset.pageNumber) - 1);
    const pen = tools.pen;
    const inside = ({ clientX, clientY }) => [Math.max(0, Math.min(box.width, clientX - box.left)), Math.max(0, Math.min(box.height, clientY - box.top))];
    const from = inside(event);
    let to = from;

    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'shape-preview');
    const path = document.createElementNS(SVG, 'path');
    for (const [name, value] of Object.entries({ stroke: pen.color, 'stroke-width': pen.thickness * viewport.scale, 'stroke-opacity': pen.opacity })) path.setAttribute(name, value);
    svg.append(path);
    page.append(svg);

    const stop = new AbortController();
    const { signal } = stop;
    const large = () => Math.hypot(to[0] - from[0], to[1] - from[1]) >= TINY;
    const finish = () => {
      stop.abort();
      svg.remove();
    };
    window.addEventListener('pointermove', (move) => {
      if (move.pointerId !== event.pointerId) return;
      to = inside(move);
      if (move.shiftKey) to = straighten(kind, from, to);
      path.setAttribute('d', large() ? `M${outline(kind, from, to, pen.thickness * viewport.scale).map((point) => point.join(' ')).join('L')}` : '');
    }, { signal, capture: true });
    window.addEventListener('pointerup', (up) => {
      if (up.pointerId !== event.pointerId) return;
      // After a quick flick the last move may not have been reported.
      to = up.shiftKey ? straighten(kind, from, inside(up)) : inside(up);
      finish();
      if (!large()) return;
      const [start, end] = [from, to].map((point) => viewport.convertToPdfPoint(...point));
      tools.place(Number(page.dataset.pageNumber) - 1, inkOf([straightStroke(outline(kind, start, end, pen.thickness))], pen));
    }, { signal, capture: true });
    window.addEventListener('pointercancel', finish, { signal, capture: true });
    window.addEventListener('keydown', (key) => {
      if (key.key !== 'Escape') return;
      key.preventDefault();
      key.stopPropagation();
      finish();
    }, { signal, capture: true });
  }, { capture: true });

  // A drawing takes clicks in its whole rectangle, so nothing could be drawn inside a box.
  // Only let it take them near its lines.
  let frame = 0;
  let page = null;
  let spot = null;
  container.addEventListener('pointermove', (event) => {
    if (tools.current !== 'draw' || event.buttons) return;
    page = event.target.closest?.('.page');
    spot = [event.clientX, event.clientY];
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      if (!page) return;
      for (const { div, _drawId } of tools.ui?.getEditors(Number(page.dataset.pageNumber) - 1) ?? []) {
        if (!div?.classList.contains('inkEditor')) continue;
        const { left, right, top, bottom } = div.getBoundingClientRect();
        const over = spot[0] > left - REACH && spot[0] < right + REACH && spot[1] > top - REACH && spot[1] < bottom + REACH;
        const svg = over && drawingOf(page, _drawId);
        div.classList.toggle('reachable', Boolean(svg) && isNear(svg, spot));
      }
    });
  }, { passive: true });
}
