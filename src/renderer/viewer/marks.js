// The highlights in a document with the words under them, for the study summary and for testing yourself.
//
// A PDF only says where a highlight lies, not what it covers. So the text of the page is laid
// out once more, out of sight, and every sign with its middle under the highlight belongs to it.
import { el } from '../dom.js';
import { colourName, isDark, tidy } from '../study.mjs';
import { marksOf } from './notes.js';
import { pdfjs } from './pdf.js';
import { PageText, turned } from './selecting.js';

const SCALE = 2;
/** A highlight thinner than this part of the text is a line: Blad underlines and strikes out that way. */
const LINE = 0.3;
/** How far under the middle of the text such a line lies, as a part of its height. */
const STRUCK = 0.22;
const UNDER = 0.75;
/** Covers are this much taller than the text, for tails and accents that stick out. */
const ROOM = 0.08;

const LIKE_HIGHLIGHT = { Highlight: 'highlight', Underline: 'underline', Squiggly: 'underline', StrikeOut: 'strike' };

/** The corners in the order in which you would walk past them. Programs don't agree on how to write them down. */
function around(corners) {
  const [x, y] = [0, 1].map((axis) => corners.reduce((sum, corner) => sum + corner[axis], 0) / corners.length);
  return [...corners].sort((a, b) => Math.atan2(a[1] - y, a[0] - x) - Math.atan2(b[1] - y, b[0] - x));
}
const within = (corners, x, y) =>
  corners.every(([x1, y1], i) => {
    const [x2, y2] = corners[(i + 1) % corners.length];
    return (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1) >= 0;
  });
const span = (values) => [Math.min(...values), Math.max(...values)];

function distance([x, y], [x1, y1], [x2, y2]) {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const part = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - x1 - part * dx, y - y1 - part * dy);
}

/** Some programs draw words twice, a hair apart, to make them bold or to give them a shadow. They count once. */
function once(pieces) {
  const known = new Map();
  return pieces.filter((piece) => {
    const { data } = piece.node;
    const same = known.get(data) ?? [];
    if (same.some((other) => Math.hypot(piece.x - other.x, piece.y - other.y) < piece.height / 4)) return false;
    known.set(data, [...same, piece]);
    return true;
  });
}

/** Does a piece of text start where the one before it ends, or right above or below it? */
function touching(last, piece) {
  const ends = ({ x, y, length }) => [-1, 1].map((side) => turned(x, y, last.angle)[0] + (side * length) / 2);
  const [[from, to], [start]] = [ends(last), ends(piece)];
  const near = Math.min(last.height, piece.height) / 4;
  return start > from - near && start < to + near;
}

/** Everything in a text layer in order: pieces of text, and what separates them. `words` says where the pieces are. */
export function streamOf(layer) {
  const words = new PageText(layer);
  words.pieces = once(words.pieces);
  const pieces = new Map(words.pieces.map((piece) => [piece.node, piece]));
  const stream = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  /** The tallest piece of the line so far. Beside it, small signs above and below are no new line. */
  let row = null;
  let [last, broken] = [null, false];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const piece = pieces.get(node);
    if (piece) {
      // PDF.js doesn't always say that a new line starts.
      const next = row && Math.abs(turned(piece.x, piece.y, row.angle)[1] - turned(row.x, row.y, row.angle)[1]) > Math.max(row.height, piece.height) / 2;
      // To PDF.js, a small sign above another one starts a line as well. But it follows right on what is there.
      if (next || (broken && !touching(last, piece))) stream.push('\n');
      if (!row || next || piece.height > row.height) row = piece;
      stream.push((last = piece));
      broken = false;
    } else if (node.nodeName === 'BR') broken = Boolean(last);
    else if (node.nodeType === Node.TEXT_NODE && node.data) stream.push(' ');
  }
  return { words, stream };
}

/** The text of one page, laid out where nobody sees it. */
class Sheet {
  #signs = new Map();

  static async of(page) {
    const sheet = new Sheet();
    sheet.viewport = page.getViewport({ scale: SCALE, rotation: 0 });
    const { width, height, userUnit } = sheet.viewport;
    sheet.unit = SCALE * userUnit;
    const layer = el('div', { class: 'textLayer' });
    sheet.bench = el('div', { class: 'word-bench', 'aria-hidden': 'true', style: `width: ${width}px; height: ${height}px; --total-scale-factor: ${sheet.unit}` }, layer);
    document.body.append(sheet.bench);
    try {
      await new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: layer, viewport: sheet.viewport }).render();
      sheet.#read(layer);
    } catch (error) {
      sheet.clear();
      throw error;
    }
    return sheet;
  }

  #read(layer) {
    Object.assign(this, streamOf(layer));
    this.text = this.stream.map((part) => part.node?.data ?? part).join('');
  }

  clear() {
    this.bench.remove();
  }

  #signsOf(piece) {
    if (!this.#signs.has(piece)) this.#signs.set(piece, this.words.signs(piece));
    return this.#signs.get(piece);
  }

  point(x, y) {
    return this.viewport.convertToViewportPoint(x, y);
  }

  /** The upright box around points of the page. */
  #box(points, room = 0) {
    const [[left, right], [top, bottom]] = [0, 1].map((axis) => span(points.map((point) => point[axis])));
    return { left: left - room, right: right + room, top: top - room, bottom: bottom + room };
  }

  /** Where the mark lies: areas with four corners, or a line that was drawn by hand. */
  #placeOf({ rect, quads, ink, thickness }) {
    const areas = [];
    for (let i = 0; i + 7 < (quads?.length ?? 0); i += 8) areas.push(around([0, 2, 4, 6].map((at) => this.point(quads[i + at], quads[i + at + 1]))));
    const strokes = (ink ?? []).map((line) => Array.from({ length: line.length >> 1 }, (_, i) => this.point(line[2 * i], line[2 * i + 1]))).filter((points) => points.length);
    if (!areas.length && !strokes.length) areas.push(around([[rect[0], rect[1]], [rect[2], rect[1]], [rect[2], rect[3]], [rect[0], rect[3]]].map((corner) => this.point(...corner))));
    const reach = ((thickness || 1) / 2) * this.unit;
    return { areas, strokes, reach, box: this.#box([...areas, ...strokes].flat(), strokes.length ? reach : 0) };
  }

  /** How a mark touches one sign: 'over' it, 'under' it or 'through' it. */
  #touch({ areas, strokes, reach }, { x, y, height }, angle) {
    for (const corners of areas) {
      const level = corners.map((corner) => turned(...corner, angle));
      const [[start, end], [top, bottom]] = [0, 1].map((axis) => span(level.map((corner) => corner[axis])));
      if (bottom - top >= height * LINE) {
        if (within(corners, x, y)) return 'over';
        continue;
      }
      const [along, across] = turned(x, y, angle);
      const below = ((top + bottom) / 2 - across) / height;
      if (along >= start && along <= end && below > -STRUCK && below < UNDER) return below > STRUCK ? 'under' : 'through';
    }
    for (const points of strokes) if (points.some((point, i) => distance([x, y], point, points[i + 1] ?? point) <= reach)) return 'over';
    return null;
  }

  /** What a mark says, where that is in the text, the shape that covers all of it, and the outline of the words alone. */
  read(mark) {
    const place = this.#placeOf(mark);
    const { box } = place;
    const found = new Map();
    const touched = { over: 0, under: 0, through: 0 };
    for (const piece of this.words.pieces) {
      const far = (piece.length + piece.height) / 2 + piece.height;
      if (piece.x + far < box.left || piece.x - far > box.right || piece.y + far < box.top || piece.y - far > box.bottom) continue;
      const signs = this.#signsOf(piece).filter((sign) => {
        const touch = this.#touch(place, sign, piece.angle);
        if (touch) touched[touch]++;
        return touch;
      });
      if (signs.length) found.set(piece, signs);
    }
    const { text, runs } = this.#say(found);
    const kind = mark.subtype === 'Highlight' ? (touched.under > touched.over ? (touched.through > touched.under ? 'strike' : 'underline') : touched.through > touched.over ? 'strike' : 'highlight') : LIKE_HIGHLIGHT[mark.subtype];
    const [first] = found.keys();
    return { text, kind, order: first ? first.order + found.get(first)[0].from / 1e6 : this.#orderAt(box), ...this.#shape(place, runs) };
  }

  /** The words in reading order, and the unbroken stretches they form. */
  #say(found) {
    const runs = [];
    let [text, between, run] = ['', '', null];
    let left = found.size;
    for (const part of this.stream) {
      if (!left && !run) break;
      if (typeof part === 'string') {
        if (text) between = part === '\n' || between === '\n' ? '\n' : ' ';
        continue;
      }
      const chosen = found.get(part);
      if (!chosen) {
        if (text) between ||= ' ';
        run = null;
        continue;
      }
      left--;
      const wanted = new Set(chosen.map(({ from }) => from));
      let end = 0;
      for (const sign of this.#signsOf(part)) {
        if (text && sign.from > end) between ||= ' ';
        end = sign.to;
        if (!wanted.has(sign.from)) {
          if (text) between ||= ' ';
          run = null;
          continue;
        }
        text += between + sign.sign;
        between = '';
        if (!run) runs.push((run = { from: [part.node, sign.from] }));
        run.to = [part.node, sign.to];
      }
      if (text && end < part.node.length) between ||= ' ';
    }
    return { text: tidy(text, this.text), runs };
  }

  /** Where something without words belongs in the text: with the words closest to it. */
  #orderAt({ left, top, right, bottom }) {
    const corner = this.words.layer.getBoundingClientRect();
    const place = this.words.closest(corner.left + left, corner.top + top);
    if (!place) return 0;
    const { piece, offset, angle } = place;
    const [, across] = turned((left + right) / 2, (top + bottom) / 2, angle);
    if (across > piece.bottom) return piece.order + 0.9; // After the whole line above it.
    return piece.order + (across < piece.top ? -1 : offset) / 1e6;
  }

  /** As SVG paths, on an unturned page that is one wide and one high. */
  #shape({ areas, strokes, box }, runs) {
    const { width, height } = this.viewport;
    const path = (corners) => `M${corners.map(([x, y]) => `${(x / width).toFixed(5)} ${(y / height).toFixed(5)}`).join('L')}Z`;
    const words = runs.map(({ from, to }) => {
      const range = document.createRange();
      range.setStart(...from);
      range.setEnd(...to);
      return this.words.outline(range, ROOM);
    });
    const covered = strokes.length && !runs.length ? [path([[box.left, box.top], [box.right, box.top], [box.right, box.bottom], [box.left, box.bottom]])] : areas.map(path);
    return { shape: [...words, ...covered].join(''), outline: (words.length ? words : covered).join('') };
  }
}

/** A picture of a part of the page, for a highlight on a scan or a drawing. */
async function pictureOf(page, rect) {
  const whole = page.getViewport({ scale: 1 });
  const corners = [whole.convertToViewportPoint(rect[0], rect[1]), whole.convertToViewportPoint(rect[2], rect[3])];
  const [[left, right], [top, bottom]] = [0, 1].map((axis) => span(corners.map((corner) => corner[axis])));
  const scale = Math.min(3, 1400 / Math.max(1, right - left), 1400 / Math.max(1, bottom - top));
  const viewport = page.getViewport({ scale, offsetX: -left * scale, offsetY: -top * scale });
  const canvas = el('canvas', { width: Math.max(1, Math.round((right - left) * scale)), height: Math.max(1, Math.round((bottom - top) * scale)) });
  await page.render({ canvas, viewport, annotationMode: pdfjs.AnnotationMode.DISABLE }).promise;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const { width, height } = canvas;
  canvas.width = canvas.height = 0;
  return { url: URL.createObjectURL(blob), width: width / scale, height: height / scale };
}

/**
 * Everything that is highlighted, underlined or struck out, and with `notes` also every note, in reading order:
 * [{ page, turn, rect, kind, colour, css, dark, text, note, author, order, shape, outline, picture }].
 * `boxes` are those of “Cover the answers”: they come between the marks where they lie, as kind 'box' without text.
 * With `pictures`, highlights without text get a picture of what they cover. Let go of those with `release`.
 */
export async function collectMarks(doc, { signal, onProgress, notes = false, pictures = false, boxes = [] } = {}) {
  const all = [];
  try {
    for await (const { page: number, marks } of marksOf(doc, signal)) {
      onProgress?.(number, doc.numPages);
      const wanted = marks.filter(({ subtype, note }) => LIKE_HIGHLIGHT[subtype] || (notes && note.trim()));
      const mine = boxes.filter((box) => box.page === number - 1);
      if (!wanted.length && !mine.length) continue;
      const page = await doc.getPage(number);
      const sheet = await Sheet.of(page);
      try {
        const here = [];
        for (const mark of wanted) {
          const { rect, note, author, colour } = mark;
          const { text, kind, order, shape, outline } = sheet.read(mark);
          const [red, green, blue] = colour?.length === 3 ? colour : [255, 255, 0];
          here.push({ page: number, turn: page.rotate, rect, note: note.trim(), author, order, shape, outline, text, kind: LIKE_HIGHLIGHT[mark.subtype] ? kind : 'note', colour: colourName([red, green, blue]), css: `rgb(${red} ${green} ${blue})`, dark: isDark([red, green, blue]) });
        }
        const whole = page.getViewport({ scale: 1, rotation: 0 });
        for (const { x, y, w, h } of mine) {
          const corners = [[x, y], [x + w, y + h]].map(([across, down]) => whole.convertToPdfPoint(across * whole.width, down * whole.height));
          const rect = [0, 1, 0, 1].map((axis, side) => (side < 2 ? Math.min : Math.max)(corners[0][axis], corners[1][axis]));
          const shape = `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
          here.push({ page: number, turn: page.rotate, rect, order: sheet.read({ rect }).order, shape, outline: shape, text: '', note: '', kind: 'box', colour: 'Boxes', css: 'var(--cover)' });
        }
        here.sort((a, b) => a.order - b.order || b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0]);
        for (const mark of here) {
          signal?.throwIfAborted();
          if (mark.kind === 'note') mark.text = '';
          else if (pictures && !mark.text && mark.kind === 'highlight') mark.picture = await pictureOf(page, mark.rect);
          all.push(mark);
        }
      } finally {
        sheet.clear();
      }
    }
    return all;
  } catch (error) {
    release(all);
    throw error;
  }
}

export const release = (marks) => marks.forEach(({ picture }) => picture && URL.revokeObjectURL(picture.url));
