// From the loose words on a page to sentences that can be read aloud, in the order in which people read them.
// Every letter remembers which piece of the page it came from, so that it can be marked there.

const DIGITS = /\d+/g;
/** Marks at the start of a line of a list. What the symbol fonts have for them lies in the private range. */
const BULLET = /^[\s]*[•‣◦⁃∙·▪▫■□●○◆◇►▶❖✓✔➢➤\u{E000}-\u{F8FF}*–—-]\s+/u;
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
  let index = -1;
  for (const item of items) {
    if (item.str === undefined) continue;
    index++;
    if (!item.str.trim()) continue;
    const [a, b, c, d, x, y] = item.transform;
    const size = Math.hypot(c, d) || item.height || 1;
    pieces.push({ index, str: item.str, rtl: item.dir === 'rtl', angle: Math.round((Math.atan2(b, a) * 180) / Math.PI / 5) * 5, x, y, width: item.width, size });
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
    return { index: piece.index, str: piece.str, rtl: piece.rtl, left, right: left + piece.width, base, top: base - piece.size * 0.8, bottom: base + piece.size * 0.22, size: piece.size };
  });
}

/** Words next to each other on one line. Wide white starts a new stretch: that may be another column. */
function stretchesOf(pieces) {
  const stretches = [];
  const byRow = [...pieces].sort((p, q) => p.base - q.base || p.left - q.left);
  const rows = [];
  for (const piece of byRow) {
    const row = rows.findLast((other) => piece.base - other.base < Math.min(piece.size, other.size) * 0.45);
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
      if (now && piece.left - now.right < Math.max(now.size, piece.size) * 1.4) {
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

/** All stretches in reading order, as columns: lists of lines that belong under each other. */
function inOrder(stretches, depth = 0) {
  const rows = rowsOf(stretches);
  const plain = () => [rows.map((row) => row.all.sort((p, q) => p.left - q.left))];
  if (rows.length < 3 || depth > 6) return plain();
  const left = Math.min(...stretches.map((one) => one.left));
  const right = Math.max(...stretches.map((one) => one.right));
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
  const part = (some) => (some.length ? inOrder(some.flatMap((row) => row.all), depth + 1) : []);
  const rtl = stretches.filter((one) => one.pieces[0].rtl).length > stretches.length / 2;
  const sides = rtl ? best.sides.reverse() : best.sides;
  return [...part(rows.slice(0, best.from)), ...sides.flatMap((side) => inOrder(side, depth + 1)), ...part(rows.slice(best.to + 1))];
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

  space() {
    if (!this.text || this.text.endsWith(' ')) return;
    this.text += ' ';
    this.from.push(null);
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

/** Add one line. A word that was cut in two at the end of the line before is made whole. */
function addLine(spoken, { line, text }, first) {
  if (!first) {
    const next = text.trimStart();
    if (/\p{L}[-‐\u{AD}]$/u.test(spoken.text) && /^\p{Ll}/u.test(next)) spoken.back();
    else spoken.space();
  }
  let skip = first ? (BULLET.exec(text)?.[0].length ?? 0) : 0;
  for (const [at, stretch] of line.entries()) {
    if (at) spoken.space();
    let before = null;
    for (const piece of stretch.pieces) {
      // Words are sometimes loose pieces without a space between them.
      if (before && piece.left - before.right > piece.size * 0.12) spoken.space();
      before = piece;
      for (let offset = 0; offset < piece.str.length; ) {
        const char = String.fromCodePoint(piece.str.codePointAt(offset));
        if (skip > 0) skip -= char.length;
        else if (/\s/.test(char)) spoken.space();
        else if (char === '\u{AD}' ? offset + 1 === piece.str.length : !UNSPOKEN.test(char)) spoken.add(/[ﬀ-ﬆ]/.test(char) ? char.normalize('NFKC') : char, piece.index, offset);
        offset += char.length;
      }
    }
  }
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
    if (last && (SHORT.test(text.slice(...last)) || /^[\s\p{Ll}\d)\]”’»,;]/u.test(segment) && !/[!?…]\s*$/.test(text.slice(...last)))) last[1] = index + segment.length;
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
 * What to read of one page: [{ text, from, paragraph, open, language }]. `from` says for every sign of `text` where it
 * is on the page, as [piece, offset]. `open` is set on the last one when the sentence goes on on the next page.
 */
export function speakPage(pieces, { skip = new Set(), language } = {}) {
  const kept = pieces.filter(({ index }) => !skip.has(index));
  if (!kept.length) return [];
  const result = [];
  const blocks = [];
  for (const column of inOrder(stretchesOf(kept))) {
    for (const [at, lines] of paragraphsOf(column).entries()) {
      const before = blocks.at(-1);
      // A sentence that runs on at the top of the next column.
      const goesOn = at === 0 && before && !ENDS.test(before.at(-1).text) && Math.abs(before.at(-1).size - lines[0].size) < 1 && (/^\s*\p{Ll}/u.test(lines[0].text) || HYPHEN.test(before.at(-1).text));
      if (goesOn) before.push(...lines);
      else blocks.push(lines);
    }
  }
  for (const [paragraph, lines] of blocks.entries()) {
    const spoken = new Spoken();
    for (const [at, line] of lines.entries()) addLine(spoken, line, at === 0);
    if (!/[\p{L}\p{N}]/u.test(spoken.text)) continue;
    const spokenIn = languageOf(spoken.text) ?? language;
    for (const [start, end] of sentencesIn(spoken.text, spokenIn ?? 'en')) {
      const sentence = tidy(spoken.slice(start, end));
      if (/[\p{L}\p{N}]/u.test(sentence.text)) result.push({ ...sentence, paragraph, language: spokenIn, open: false });
    }
  }
  const last = result.at(-1);
  if (last) last.open = !ENDS.test(last.text) && last.text.length > 20;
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
