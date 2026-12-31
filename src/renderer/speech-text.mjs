// From the loose words on a page to sentences that can be read aloud, in the order in which people read them.
// Every letter remembers which piece of the page it came from, so that it can be marked there.

import { RAISABLE, SMALL, formulasIn, isFormula, isIndex, isLowered, isPower, signsOf } from './speech-math.mjs';
import { rowsByWhite } from './speech-tables.mjs';

const DIGITS = /\d+/g;
/** Marks at the start of a line of a list. What the symbol fonts have for them lies in the private range. */
export const BULLET = /^[\s]*[•‣◦⁃∙·▪▫■□●○◆◇►▶❖✓✔➢➤\u{E000}-\u{F8FF}*–—-]\s+/u;
/** Such a mark on its own, or the number of a point. */
const MARK = /^\s*(?:[•‣◦⁃∙·▪▫■□●○◆◇►▶❖✓✔➢➤\u{E000}-\u{F8FF}*–—-]|(?:\d{1,2}|[a-z])[.)])?\s*$/iu;
const UNSPOKEN = /[\u{E000}-\u{F8FF}\u{0}-\u{8}\u{B}-\u{1F}\u{7F}-\u{9F}\u{200B}-\u{200F}\u{2028}-\u{202E}\u{FEFF}\u{FFFD}•‣◦⁃∙▪▫■□●○◆◇►▶❖✓✔➢➤]/u;
const HYPHEN = /[-‐\u{AD}]$/u;
const PAGE_NUMBER = /^(?:[-–—|\s]*)(?:(?:page|pagina|blz\.?|p\.?|seite|s\.)\s*)?(?:\d{1,4}|[ivxlc]{1,7})(?:\s*(?:\/|of|van|von|sur|de)\s*\d{1,4})?(?:[-–—|\s]*)$/i;
const ENDS = /[.!?…:;。！？]["'”’»)\]]*\s*$/u;
/** A point after one of these doesn't end the sentence. */
const SHORT = /(?:^|[\s(])(?:[A-Z]|dr|mr|mrs|ms|prof|ir|ing|drs|mevr|dhr|st|nr|no|fig|figs|tab|vol|ed|eds|vs|etc|e\.g|i\.e|cf|al|approx|bv|bijv|d\.w\.z|m\.a\.w|o\.a|i\.p\.v|t\.o\.v|enz|blz|pag|z\.B|d\.h|bzw|usw|u\.a|ca|vgl|Abb|p\.ex|c\.-à-d|M|Mme|Mlle|art|chap|ch|p|pp)\.\s*$/iu;
const LONGEST = 320;

const median = (values) => (values.length ? [...values].sort((a, b) => a - b)[values.length >> 1] : 0);

/* ---------- where the pieces lie ---------- */

/**
 * The pieces of a page as boxes, turned so that most of the text runs from left to right and down.
 * `items` are those of PDF.js. The number of a piece is its place among the pieces that have text.
 */
export function piecesOf(items) {
  const pieces = [];
  const marks = [];
  let index = -1;
  for (const item of items) {
    if (item.str === undefined) {
      // What the structure of the document calls this part. A mark without a name is still inside the one around it.
      if (item.type === 'endMarkedContent') marks.pop();
      else marks.push(item.id ?? marks.at(-1));
      continue;
    }
    index++;
    if (!item.str.trim()) continue;
    const [a, b, c, d, x, y] = item.transform;
    const size = Math.hypot(c, d) || item.height || 1;
    pieces.push({ index, str: item.str, rtl: item.dir === 'rtl', angle: Math.round((Math.atan2(b, a) * 180) / Math.PI / 5) * 5, x, y, width: item.width, size, mark: marks.at(-1) });
  }
  if (!pieces.length) return [];
  const lengths = new Map();
  for (const { angle, str } of pieces) lengths.set(angle, (lengths.get(angle) ?? 0) + str.length);
  const main = [...lengths].reduce((most, one) => (one[1] > most[1] ? one : most))[0];
  const [cos, sin] = [Math.cos((main * Math.PI) / 180), Math.sin((main * Math.PI) / 180)];
  // Text that runs another way is a watermark, or the edge of a figure. It isn't part of what is read.
  return pieces.filter(({ angle }) => angle === main).map((piece) => {
    const left = piece.x * cos + piece.y * sin;
    const base = piece.x * sin - piece.y * cos; // Down is more.
    return { index: piece.index, str: piece.str, rtl: piece.rtl, mark: piece.mark, angle: main, left, right: left + piece.width, base, top: base - piece.size * 0.8, bottom: base + piece.size * 0.22, size: piece.size };
  });
}

/** Words next to each other on one line. Wide white starts a new stretch: that may be another column. */
function stretchesOf(pieces, wide = 1.4) {
  const stretches = [];
  const byRow = [...pieces].sort((p, q) => p.base - q.base || p.left - q.left);
  const rows = [];
  for (const piece of byRow) {
    const row = rows.findLast((other) => {
      const [small, large] = piece.size < other.size ? [piece, other] : [other, piece];
      const note = small.size < large.size * SMALL && (small.pieces ?? [small]).every(({ str }) => RAISABLE.test(str) || /^\s*[-−\d,]{1,5}\s*$/.test(str));
      return piece.base - other.base < (note ? large.size * 0.55 : small.size * 0.45);
    });
    // A note number stands higher than its line, but it is on it.
    if (row) {
      row.pieces.push(piece);
      if (piece.size > row.size) Object.assign(row, { size: piece.size, base: piece.base });
    } else rows.push({ base: piece.base, size: piece.size, pieces: [piece] });
  }
  for (const { pieces: row } of rows) {
    row.sort((p, q) => p.left - q.left);
    let now = null;
    for (const piece of row) {
      if (now && piece.left - now.right < Math.max(now.size, piece.size) * wide) {
        now.pieces.push(piece);
        now.right = Math.max(now.right, piece.right);
        now.top = Math.min(now.top, piece.top);
        now.bottom = Math.max(now.bottom, piece.bottom);
        now.size = Math.max(now.size, piece.size);
      } else stretches.push((now = { pieces: [piece], left: piece.left, right: piece.right, top: piece.top, bottom: piece.bottom, size: piece.size, base: piece.base }));
    }
  }
  for (const stretch of stretches) stretch.length = stretch.pieces.reduce((sum, { str }) => sum + str.trim().length, 0);
  return stretches;
}

/** Stretches at the same height, from top to bottom. */
function rowsOf(stretches) {
  const rows = [];
  for (const stretch of [...stretches].sort((p, q) => p.top - q.top)) {
    const row = rows.at(-1);
    if (row && stretch.top < row.bottom - Math.min(stretch.size, row.size) * 0.35) {
      row.all.push(stretch);
      row.bottom = Math.max(row.bottom, stretch.bottom);
    } else rows.push({ all: [stretch], bottom: stretch.bottom, size: stretch.size });
  }
  return rows;
}

/** The white that a stretch leaves of the open stretches of white so far. */
function leave(open, { left, right }) {
  return open.flatMap((gap) => (left >= gap.to || right <= gap.from ? [gap] : [{ from: gap.from, to: left }, { from: right, to: gap.to }].filter(({ from, to }) => to - from > 0)));
}

/** Is there a column on both sides of this white, and not a list with its numbers, or a table? */
function columns(rows, gap) {
  const all = rows.flatMap((row) => row.all);
  const sides = [all.filter((one) => one.right <= gap.from + 0.5), all.filter((one) => one.left >= gap.to - 0.5)];
  if (sides.some((side) => side.length < 3)) return null;
  const size = median(all.map((one) => one.size));
  if (gap.to - gap.from < size * 0.9) return null;
  const long = sides.map((side) => side.reduce((sum, one) => sum + one.length, 0) / side.length);
  return Math.min(...long) >= 14 ? sides : null;
}

/** A row of a table is one stretch over the whole width of the table, so that the white in it isn't taken for a column. */
function rowStretches(table, rtl = false) {
  const all = table.flat(2);
  const left = Math.min(...all.map((piece) => piece.left));
  const right = Math.max(...all.map((piece) => piece.right));
  return table.map((cells) => {
    const pieces = cells.flat();
    const top = Math.min(...pieces.map((piece) => piece.top));
    const size = median(pieces.map((piece) => piece.size));
    return { cells: rtl ? [...cells].reverse() : cells, pieces, left, right, top, bottom: Math.max(...pieces.map((piece) => piece.bottom)), size, base: top + size * 0.8, length: pieces.reduce((sum, { str }) => sum + str.trim().length, 0) };
  });
}

/** The first table without lines among these stretches: { before, table, after }, or null. */
function tableIn(stretches, rules) {
  const rows = rowsOf(stretches.flatMap((one) => (one.cells ? [one] : stretchesOf(one.pieces, 0.6))));
  const left = Math.min(...stretches.map((one) => one.left));
  const right = Math.max(...stretches.map((one) => one.right));
  for (let from = 0, tried = -1; from < rows.length - 2; from++) {
    if (rows[from].all.length < 2) continue;
    let open = [{ from: left, to: right }];
    let gaps = [];
    let to = from;
    for (; to < rows.length && !rows[to].all.some((one) => one.cells); to++) {
      for (const one of rows[to].all) open = leave(open, one);
      const inner = open.filter((gap) => gap.from > left + 1 && gap.to < right - 1 && gap.to - gap.from >= rows[to].size * 0.6);
      if (!inner.length) break;
      gaps = inner;
    }
    // Starting lower in the same lines gives the same answer.
    if (to - from < 3 || to === tried) continue;
    tried = to;
    const columns = [...gaps, { from: Infinity }].map(() => []);
    for (const one of rows.slice(from, to).flatMap((row) => row.all)) columns[gaps.filter((gap) => one.left >= gap.to - 0.5).length].push(one);
    const asLines = (some) => stretchesOf(some.flatMap((one) => one.pieces), Infinity).map((line) => ({ ...line, text: textOf([line]) }));
    const lines = columns.map(asLines);
    // A mark in front of a line isn't a column of its own.
    for (let at = lines.length - 2; at >= 0; at--) if (lines[at].every(({ text }) => MARK.test(text))) lines.splice(at, 2, asLines([...columns[at], ...columns.splice(at + 1, 1)[0]]));
    const table = rowsByWhite(lines.filter((some) => some.length), BULLET, rules);
    if (!table) continue;
    const taken = new Set(table.flat(2));
    const top = Math.min(...[...taken].map((piece) => piece.top));
    const rest = stretches.map((one) => (one.cells ? one : one.pieces.filter((piece) => !taken.has(piece)))).flatMap((one) => (one.cells ? [one] : stretchesOf(one)));
    return { before: rest.filter((one) => one.top < top), table, after: rest.filter((one) => one.top >= top) };
  }
  return null;
}

/** All stretches in reading order, as columns: lists of lines that belong under each other. */
function inOrder(stretches, rules = [], depth = 0) {
  if (!stretches.length) return [];
  const rows = rowsOf(stretches);
  const plain = () => [rows.map((row) => row.all.sort((p, q) => p.left - q.left))];
  if (rows.length < 3 || depth > 6) return plain();
  const left = Math.min(...stretches.map((one) => one.left));
  const right = Math.max(...stretches.map((one) => one.right));
  const rtl = stretches.filter((one) => one.pieces[0].rtl).length > stretches.length / 2;
  const found = tableIn(stretches, rules);
  if (found) return [...inOrder(found.before, rules, depth + 1), rowStretches(found.table, rtl).map((row) => [row]), ...inOrder(found.after, rules, depth + 1)];
  // The longest run of rows with the same white in the middle. A title above it, or a picture's caption, ends the run.
  let best = null;
  for (let from = 0; from < rows.length - 2; from++) {
    let open = [{ from: left, to: right }];
    for (let to = from; to < rows.length; to++) {
      for (const one of rows[to].all) open = leave(open, one);
      const inner = open.filter((gap) => gap.from > left + 1 && gap.to < right - 1);
      // White at the edge may turn into a column further down.
      if (!open.length) break;
      if (!inner.length || (best && to - from <= best.to - best.from)) continue;
      const wide = inner.reduce((most, gap) => (gap.to - gap.from > most.to - most.from ? gap : most));
      const sides = columns(rows.slice(from, to + 1), wide);
      if (sides) best = { from, to, sides };
    }
    if (best && best.to - best.from >= rows.length - from - 1) break;
  }
  if (!best) return plain();
  const part = (some) => (some.length ? inOrder(some.flatMap((row) => row.all), rules, depth + 1) : []);
  const sides = rtl ? best.sides.reverse() : best.sides;
  return [...part(rows.slice(0, best.from)), ...sides.flatMap((side) => inOrder(side, rules, depth + 1)), ...part(rows.slice(best.to + 1))];
}

/* ---------- headers, footers and page numbers ---------- */

const plainText = (row) => row.all.map((one) => one.pieces.map(({ str }) => str).join(' ')).join(' ').replace(/\s+/g, ' ').trim();

/** The lines at the edges of a page: { top: [...], bottom: [...] }, each { text, like, pieces }. */
export function edgesOf(pieces) {
  const rows = rowsOf(stretchesOf(pieces));
  const line = (row) => {
    const text = plainText(row);
    return { text, like: text.replace(DIGITS, '#').toLowerCase(), pieces: row.all.flatMap((one) => one.pieces.map(({ index }) => index)) };
  };
  return { top: rows.slice(0, 2).map(line), bottom: rows.slice(-2).map(line).reverse(), rows: rows.length };
}

/**
 * The pieces of a page that are a header, a footer or a page number: lines at the edge that come back on a page
 * nearby, and a number that stands there alone. `others` are the edges of the pages around it.
 */
export function marginOf(edges, others) {
  const skip = new Set();
  if (edges.rows < 3) return skip;
  for (const side of ['top', 'bottom']) {
    for (const [at, line] of edges[side].entries()) {
      const number = PAGE_NUMBER.test(line.text);
      const again = line.like.length > 1 && others.some((other) => other[side].some((one) => one.like === line.like));
      // The second line only counts under or above a first one that went.
      if (!number && !again) break;
      if (number && at > 0 && !again) break;
      for (const index of line.pieces) skip.add(index);
    }
  }
  return skip;
}

/* ---------- lines to paragraphs ---------- */

const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const LOWERED = '₀₁₂₃₄₅₆₇₈₉';
/** A small number above the line: a power, as in 10⁶, or the number of a note. */
function raisedOf(piece, next, main, before) {
  if (piece.size > main.size * SMALL || piece.base > main.base - main.size * 0.15 || !/^\s*[-−]?\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\s*$/.test(piece.str) || !before) return null;
  // The number of an isotope stands before its letter.
  if (next && /^\p{L}/u.test(next.str) && next.left - piece.right < main.size * 0.1) return null;
  const single = /^\s*[-−]?\d{1,2}\s*$/.test(piece.str);
  if (single && /(?:^|[^\p{L}])(?:\p{L}[₀-₉]*|[kcdmn]m)$|[=+−×·(]\s*\p{L}{2,3}$|\d\p{L}{2}$|(?:^|\D)\d{1,3}$|\((?:[^()\p{L}]|\p{L}(?!\p{L}))*\)$/u.test(before)) return 'power';
  // The end of a number in a formula, such as the 5 of 0.5.
  if (/(?:^|\D)\d{1,2}[.,]$/.test(before)) return null;
  return /(?:\p{L}{2}|\d|[.,;:!?)"'”’»])$/u.test(before) ? 'note' : null;
}

/** Text with, for every sign, the piece and the place in it that it came from. */
class Spoken {
  text = '';
  from = [];

  add(char, index, offset) {
    for (const sign of char) {
      this.text += sign;
      for (let i = 0; i < sign.length; i++) this.from.push([index, offset]);
    }
  }

  /** A sign that isn't on the page. */
  sign(char) {
    this.text += char;
    this.from.push(null);
  }

  space() {
    if (!this.text || this.text.endsWith(' ')) return;
    this.text += ' ';
    this.from.push(null);
  }

  /** A comma that isn't on the page. */
  pause() {
    this.text = `${this.text.trimEnd()},`;
    this.from = [...this.from.slice(0, this.text.length - 1), null];
  }

  /** No space here after all. */
  close() {
    if (this.text.endsWith(' ')) this.back();
  }

  /** Leave out what lies between these places: [[from, to], ...]. */
  without(parts) {
    const all = [0, ...parts.flat(), this.text.length];
    const kept = parts.map((_, at) => [all[at * 2], all[at * 2 + 1]]).concat([all.slice(-2)]);
    this.from = kept.flatMap(([start, end]) => this.from.slice(start, end));
    this.text = kept.map(([start, end]) => this.text.slice(start, end)).join('');
  }

  /** Take the hyphen off the end of a line. */
  back() {
    this.text = this.text.slice(0, -1);
    this.from.pop();
  }

  slice(start, end) {
    while (start < end && this.text[start] === ' ') start++;
    while (end > start && this.text[end - 1] === ' ') end--;
    return { text: this.text.slice(start, end), from: this.from.slice(start, end) };
  }
}

const textOf = (line) => line.map((one) => one.pieces.map(({ str }) => str).join('')).join(' ');

/** A row of a table apart, and the lines between them as paragraphs. */
function partsOf(column) {
  const parts = [];
  for (const line of column) {
    if (line.some((one) => one.cells)) parts.push({ row: line });
    else if (parts.at(-1)?.lines) parts.at(-1).lines.push(line);
    else parts.push({ lines: [line] });
  }
  return parts.flatMap(({ row, lines }) => (row ? row.flatMap((one) => (one.cells ? rowOf(one.cells) : paragraphsOf([[one]]))) : paragraphsOf(lines)));
}

/** What to read of a row. Short cells are read in one go, with a pause between them. */
function rowOf(cells) {
  const read = cells.map((cell) => inOrder(stretchesOf(cell)).flatMap(partsOf));
  const length = cells.flat().reduce((sum, { str }) => sum + str.length, 0);
  if (length > LONGEST || read.some((cell) => cell.length !== 1)) return read.flat().map((lines) => Object.assign(lines, { row: true }));
  for (const [cell] of read) cell[0].cell = true;
  return [Object.assign(read.flat(2), { row: true })];
}

function paragraphsOf(column) {
  const all = column.flat();
  const left = Math.min(...all.map((one) => one.left));
  const right = Math.max(...all.map((one) => one.right));
  const lines = column.map((line) => ({
    line,
    text: textOf(line),
    left: line[0].left,
    right: Math.max(...line.map((one) => one.right)),
    base: line[0].base,
    size: Math.max(...line.map((one) => one.size)),
  }));
  const steps = lines.slice(1).map((line, index) => line.base - lines[index].base).filter((step) => step > 0);
  // With few lines the white between paragraphs could pass for the usual distance.
  const step = Math.min(median(steps) || Infinity, median(lines.map((line) => line.size)) * 1.8);
  const paragraphs = [];
  let before = null;
  for (const line of lines) {
    const fresh =
      !before ||
      line.base - before.base > Math.max(step * 1.35, line.size * 1.45) ||
      Math.abs(line.size - before.size) > Math.max(line.size, before.size) * 0.15 ||
      BULLET.test(line.text) ||
      // A formula on a line of its own, and what comes after it.
      (isFormula(line.text) !== isFormula(before.text) && (ENDS.test(before.text) || /^\s*\p{Lu}\p{Ll}/u.test(line.text))) ||
      /^\s*(?:\d{1,3}|[a-z])[.)]\s/i.test(line.text) ||
      // Indented, where the line above wasn't.
      (line.left - left > line.size * 0.9 && before.left - left < line.size * 0.4 && line.left - left < (right - left) * 0.25) ||
      // The line above stopped well before the edge, at the end of a sentence.
      (ENDS.test(before.text) && right - before.right > (right - left) * 0.22);
    if (fresh) paragraphs.push([]);
    paragraphs.at(-1).push(line);
    before = line;
  }
  return paragraphs;
}

/** The piece that tells how large a line is and where it stands. Signs such as √ can hang from it. */
function biggest(pieces) {
  const words = pieces.filter(({ str }) => /[\p{L}\d]/u.test(str));
  return (words.length ? words : pieces).reduce((most, one) => (one.size > most.size ? one : most));
}

/** The small signs of a power that has letters in it: xⁿ is x^n here, and 2 to the n + 1 is 2^(n+1). Gives how many pieces it took. */
function addPower(spoken, pieces, main) {
  const before = spoken.text.trimEnd();
  if (!isPower(pieces[0], main, before)) return 0;
  let count = 1;
  while (count < pieces.length && pieces[count].left - pieces[count - 1].right < main.size * 0.3 && pieces[count].size < main.size * SMALL && pieces[count].base < main.base - main.size * 0.15 && RAISABLE.test(pieces[count].str)) count++;
  const some = pieces.slice(0, count);
  const text = some.map(({ str }) => str).join('').replace(/\s/g, '').normalize('NFKC');
  const number = /^[-−]?\d{1,2}$/.test(text);
  if (number ? count < 2 : text.length > 8 || !/\p{L}|\d\/\d/u.test(text)) return 0;
  spoken.close();
  if (number) {
    for (const piece of some) for (const [offset, char] of signsOf(piece.str)) if (/\S/.test(char)) spoken.add(RAISED[char] ?? '⁻', piece.index, offset);
    return count;
  }
  spoken.sign('^');
  const long = !/^[-−]?\p{L}$/u.test(text);
  if (long) spoken.sign('(');
  for (const piece of some) for (const [offset, char] of signsOf(piece.str)) if (/\S/.test(char)) spoken.add(char === '−' ? '-' : char, piece.index, offset);
  if (long) spoken.sign(')');
  return count;
}

/** Add a fraction or a root, that is one piece with others in it. */
function addFormula(spoken, { parts }) {
  for (let at = 0; at < parts.length; at++) {
    if (parts[at] === ' ') spoken.space();
    else if (typeof parts[at] === 'string') spoken.sign(parts[at]);
    else {
      const some = [];
      while (at < parts.length && typeof parts[at] !== 'string') some.push(parts[at++]);
      at--;
      addPieces(spoken, some, biggest(some), { sources: true, inside: true });
    }
  }
}

/** Add one line. A word that was cut in two at the end of the line before is made whole. */
function addLine(spoken, { line, text, cell }, first, sources) {
  if (!first && cell) {
    if (/[\p{L}\p{N})%"'”’]\s*$/u.test(spoken.text)) spoken.pause();
    spoken.space();
  } else if (!first) {
    const next = text.trimStart();
    if (/\p{L}[-‐\u{AD}]$/u.test(spoken.text) && /^\p{Ll}/u.test(next)) spoken.back();
    else spoken.space();
  }
  const main = biggest(line.flatMap((stretch) => stretch.pieces));
  let skip = first || cell ? (BULLET.exec(text)?.[0].length ?? 0) : 0;
  for (const [at, stretch] of line.entries()) {
    if (at) {
      spoken.space();
      // The space between two stretches isn't in the pieces.
      if (skip > 0) skip--;
    }
    skip = addPieces(spoken, stretch.pieces, main, { sources, skip, start: !at });
  }
}

/** Add the pieces of a line that stand next to each other. `skip` is how many signs at the start aren't read; gives what is left of it. */
function addPieces(spoken, pieces, line, { sources, skip = 0, start = false, inside = false }) {
  let before = null;
  // What a small sign is held against: the last one of the usual size.
  let main = line;
  for (let nth = 0; nth < pieces.length; nth++) {
    const piece = pieces[nth];
    if (piece.size >= line.size * SMALL && /[\p{L}\d)]/u.test(piece.str)) main = { size: line.size, base: piece.base };
    const raised = raisedOf(piece, pieces[nth + 1], main, spoken.text.trimEnd());
    if (raised === 'note' && !sources) {
      before = piece;
      continue;
    }
    const power = addPower(spoken, pieces.slice(nth), main);
    if (power) {
      nth += power - 1;
      before = pieces[nth];
      continue;
    }
    if (isLowered(piece, main, spoken.text.trimEnd())) {
      spoken.close();
      for (const [offset, char] of signsOf(piece.str)) if (/\d/.test(char)) spoken.add(LOWERED[char], piece.index, offset);
      before = piece;
      continue;
    }
    if (raised === 'power') {
      spoken.close();
      for (const [offset, char] of signsOf(piece.str)) if (/[-−\d]/.test(char)) spoken.add(RAISED[char] ?? '⁻', piece.index, offset);
      before = piece;
      continue;
    }
    // Words are sometimes loose pieces without a space between them. The number of a note never belongs to a word.
    const opens = before && start && nth === 1 && before.size < piece.size * SMALL && before.base < piece.base - piece.size * 0.15 && /^\s*\d{1,2}\s*$/.test(before.str);
    if ((raised === 'note' && !inside) || opens || (before && isIndex(piece, before) && /\p{L}$/u.test(spoken.text)) || (before && piece.left - before.right > piece.size * 0.12)) spoken.space();
    before = piece;
    if (piece.parts) {
      addFormula(spoken, piece);
      continue;
    }
    for (const [offset, char] of signsOf(piece.str)) {
      if (skip > 0) skip -= char.length;
      else if (/\s/.test(char)) spoken.space();
      else if (char === '\u{AD}' ? offset + 1 === piece.str.length : !UNSPOKEN.test(char)) spoken.add(char, piece.index, offset);
    }
  }
  return skip;
}

/* ---------- where it was found ---------- */

const YEAR = '(?:(?:1[5-9]|20)\\d\\d[a-z]?|z\\.\\s?d\\.|n\\.\\s?d\\.)';
const NAME = "(?:\\p{Lu}[\\p{L}’'.-]*|van|de|der|den|het|ter|ten|von|voor|of|for|the|en|and|und|et|al\\.?|&)";
const PLACE = '(?:,\\s*(?:pp?|blz|pag|par|hfst|ch|chap|sec|fig|tab|art)\\.?\\s*\\d[\\d\\s–-]*)?';
const WRITTEN = new RegExp(`^\\s*(?:(?:zie(?: ook)?|see(?: also)?|cf\\.|vgl\\.|e\\.g\\.,?|bijv\\.|o\\.a\\.)\\s+)?(${NAME}(?:,?\\s+${NAME}){0,12})(,?)\\s+(${YEAR})(?:,\\s*${YEAR})*${PLACE}\\s*$`, 'u');
const NUMBERED = new RegExp(`\\s*\\[\\s*[1-9]\\d{0,2}(?:\\s*[,;–-]\\s*[1-9]\\d{0,2})*${PLACE}\\s*\\]`, 'gu');

/** Is this what stands between brackets after something that comes from someone else: "Jansen & De Wit, 2019, p. 4"? */
function isSource(text) {
  return text.split(';').every((part) => {
    const [, names, comma, year] = WRITTEN.exec(part) ?? [];
    if (!names || !/\p{Lu}/u.test(names)) return false;
    const more = /(?:&|\bal\b|\s(?:en|and|und|et)\s)/u.test(names);
    // "(Paris, 1919)" is where and when something was. A single writer from long ago is rare.
    return more || (Boolean(comma) && (text.includes(';') || /\d,\s*\D/.test(part) || !(Number.parseInt(year, 10) < 1980)));
  });
}

/** The places in a text that only say where it was found: [[from, to], ...]. */
export function sourcesIn(text) {
  const found = [];
  for (const { index, 0: whole } of text.matchAll(NUMBERED)) {
    // Not the number of the line itself, "a[5]", the interval [1, 2], or "see [5]", which can't do without.
    if (/(?:\p{L}{3}|[.,;:!?)"'”’»%\d])$/u.test(text.slice(0, index)) && !/(?:interval|domein|domain|range|bereik|\b(?:from|with|see|and|than|that|van|uit|met|door|zie|volgens|dan|dat))$/iu.test(text.slice(0, index))) found.push([index, index + whole.length]);
  }
  for (const { index, 0: whole, 1: inside } of text.matchAll(/\s*\(([^()]{5,240})\)/gu)) if (index && isSource(inside)) found.push([index, index + whole.length]);
  return found.sort((a, b) => a[0] - b[0]);
}

/* ---------- sentences ---------- */

const segmenters = new Map();
function segmenter(language) {
  if (!segmenters.has(language)) segmenters.set(language, new Intl.Segmenter(language, { granularity: 'sentence' }));
  return segmenters.get(language);
}

/** [from, to] of every sentence. Very long ones are cut at a comma, so that going back a sentence isn't going back a page. */
export function sentencesIn(text, language = 'en') {
  const found = [];
  for (const { index, segment } of segmenter(language).segment(text)) {
    const last = found.at(-1);
    // "n! = 6" isn't two sentences.
    if (last && (/^\s*[=+×·÷/<>≤≥≈−]/.test(segment) || SHORT.test(text.slice(...last)) || /^[\s\p{Ll}\d)\]”’»,;]/u.test(segment) && !/[!?…]\s*$/.test(text.slice(...last)))) last[1] = index + segment.length;
    else found.push([index, index + segment.length]);
  }
  return found.flatMap(([from, to]) => {
    const parts = [];
    while (to - from > LONGEST) {
      const some = text.slice(from, from + LONGEST);
      const cut = [/[;:](?=\s)/gu, /,(?=\s)/gu, /\s(?=\S)/gu].map((mark) => [...some.matchAll(mark)].at(-1)?.index).find((at) => at > LONGEST / 3) ?? LONGEST - 1;
      parts.push([from, from + cut + 1]);
      from += cut + 1;
    }
    return [...parts, [from, to]];
  });
}

/** Rows of dots in a table of contents, and long rules, are for the eye. */
function tidy({ text, from }) {
  if (!/([.·_=~*-])(?:\s*\1){3,}/u.test(text)) return { text, from };
  let out = '';
  const places = [];
  let last = 0;
  for (const match of text.matchAll(/([.·_=~*-])(?:\s*\1){3,}/gu)) {
    out += text.slice(last, match.index) + ' ';
    places.push(...from.slice(last, match.index), null);
    last = match.index + match[0].length;
  }
  return { text: out + text.slice(last), from: [...places, ...from.slice(last)] };
}

/**
 * What to read of one page: [{ text, from, paragraph, open, language, guess }]. `guess` is set when a paragraph doesn't tell its language itself. `from` says for every sign of `text` where it
 * is on the page, as [piece, offset]. `tables` are the ones that are known, as rows of cells of pieces, and `rules` the lines drawn across the page.
 * `bars` are those too, on a page with formulas.
 * Without `sources`, "[12]", "(Jansen, 2019)" and the numbers of notes are left out. `open` is set on the last one when the sentence goes on on the next page.
 */
export function speakPage(pieces, { skip = new Set(), language, tables = [], rules = [], bars = [], sources = true } = {}) {
  const kept = pieces.filter(({ index }) => !skip.has(index));
  if (!kept.length) return [];
  const result = [];
  const blocks = [];
  const known = tables.map((table) => table.map((row) => row.map((cell) => cell.filter(({ index }) => !skip.has(index))).filter((cell) => cell.length)).filter((row) => row.length)).filter((table) => table.length);
  const inTables = new Set(known.flat(3));
  const rtl = kept.filter((piece) => piece.rtl).length > kept.length / 2;
  const stretches = [...stretchesOf(formulasIn(kept.filter((piece) => !inTables.has(piece)), bars)), ...known.flatMap((table) => rowStretches(table, rtl))];
  for (const column of inOrder(stretches, rules)) {
    for (const [at, lines] of partsOf(column).entries()) {
      const before = blocks.at(-1);
      // A sentence that runs on at the top of the next column.
      const goesOn = at === 0 && before && !before.row && !lines.row && !ENDS.test(before.at(-1).text) && Math.abs(before.at(-1).size - lines[0].size) < 1 && (/^\s*\p{Ll}/u.test(lines[0].text) || HYPHEN.test(before.at(-1).text));
      if (goesOn) before.push(...lines);
      else blocks.push(lines);
    }
  }
  for (const [paragraph, lines] of blocks.entries()) {
    const spoken = new Spoken();
    for (const [at, line] of lines.entries()) addLine(spoken, line, at === 0, sources);
    if (!sources) spoken.without(sourcesIn(spoken.text));
    if (!/[\p{L}\p{N}]/u.test(spoken.text)) continue;
    const sure = languageOf(spoken.text);
    const spokenIn = sure ?? language;
    for (const [start, end] of sentencesIn(spoken.text, spokenIn ?? 'en')) {
      const sentence = tidy(spoken.slice(start, end));
      if (/[\p{L}\p{N}]/u.test(sentence.text)) result.push({ ...sentence, paragraph, language: spokenIn, ...(!sure && { guess: true }), open: false, ...(lines.row && { row: true }) });
    }
  }
  const last = result.at(-1);
  if (last) last.open = !last.row && !ENDS.test(last.text) && last.text.length > 20;
  return result;
}

/** Put the end of a sentence that runs on over the page back where it began. Changes both lists. */
export function joinPages(sentences, next, nextPage) {
  const last = sentences.at(-1);
  const first = next[0];
  if (!last?.open || !first || last.text.length + first.text.length > LONGEST * 2) return;
  const cut = /\p{L}[-‐\u{AD}]$/u.test(last.text) && /^\p{Ll}/u.test(first.text);
  if (!cut && !/^\p{Ll}/u.test(first.text)) return;
  const text = cut ? last.text.slice(0, -1) : `${last.text} `;
  last.from = [...last.from.slice(0, last.text.length - (cut ? 1 : 0)), ...(cut ? [] : [null]), ...first.from.map((place) => place && [...place, nextPage])];
  last.text = text + first.text;
  last.open = false;
  next.shift();
}

/* ---------- which language ---------- */

/** Small words that give a language away. Those that several languages share are left out. */
const WORDS = {
  nl: 'de het een en van niet dat zijn met voor ook aan wordt worden door naar maar deze bij uit als dan wat heeft hebben kan er om nog wel geen je ik hij zij we op te tot onder tussen',
  en: 'the and of to is that it for with was are this by from be at which have not or an were their has can will its when more there been we they you what if how these',
  fr: 'le la les des et est une dans que qui pour pas sur avec du au ce il elle sont par plus ne se nous vous ils cette mais ou où aux être ces leur comme fait',
  de: 'der die das und ist nicht ein eine den von mit dem des auf für sich im auch werden wird bei sind aus oder als wie noch nach kann durch zum zur wenn nur über einer sie ich',
  es: 'el los las que y en una por con para del se su es lo como más pero sus este esta son también fue ha muy hay cuando todo entre sin sobre ser',
  it: 'il di che è per una con non del della sono gli nel alla dei più anche ma le si come questo questa delle al dal nella essere ha loro tra',
  pt: 'o os que não uma para com do da em por mais dos das como mas ao foi são ele ela seu sua ou quando muito nos já também só pelo pela isso',
};
const KNOWN = new Map();
for (const [language, words] of Object.entries(WORDS)) for (const word of words.split(' ')) KNOWN.set(word, [...(KNOWN.get(word) ?? []), language]);

/** The language of a text, or null when it is too short or too mixed to tell. */
export function languageOf(text) {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (words.length < 6) return null;
  const score = {};
  for (const word of words.slice(0, 400)) {
    const all = KNOWN.get(word);
    for (const language of all ?? []) score[language] = (score[language] ?? 0) + 1 / all.length;
  }
  const [best, second] = Object.entries(score).sort((a, b) => b[1] - a[1]);
  if (!best || best[1] < 2 || best[1] < words.slice(0, 400).length * 0.08) return null;
  return !second || best[1] > second[1] * 1.35 ? best[0] : null;
}
