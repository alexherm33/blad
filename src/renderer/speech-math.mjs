// Fractions and roots on a page. A fraction is three things above each other, a top, a line and a bottom, and has to be
// read as one thing on the line of text it stands in.

/** What a page has to have before it is worth looking at the lines that are drawn on it. */
export const FORMULA = /[=√±∫∑×÷≈≤≥]/;
/** Raised and lowered signs that say something else than a power or a number: 4th, 19de. */
const ENDING = /^(?:e|de|ste|st|nd|rd|th|er|o|a|ᵉ|º|ª)$/i;

/** Where a piece ends, without the space after it. */
const rightOf = ({ left, right, str }) => right - ((right - left) * (str.length - str.trimEnd().length)) / str.length;
const across = (piece, bar) => Math.min(rightOf(piece), bar.to) - Math.max(piece.left, bar.from);
const middle = (piece) => piece.base - piece.size * 0.26;
const within = (piece, bar) => piece.left >= bar.from - piece.size * 0.2 && rightOf(piece) <= bar.to + piece.size * 0.2;

/** One piece on the line of `beside`, that holds the others. `parts` is what to read: pieces, and signs that aren't on the page. */
function together(parts, { left, right, base, size }, beside) {
  const str = parts.map((part) => (typeof part === 'string' ? part : part.str)).join('');
  // The sign of a root hangs from its line, so it doesn't tell where the letters stand.
  const pieces = parts.filter((part) => typeof part !== 'string' && !/^\s*√\s*$/.test(part.str));
  const [high, low] = [Math.min(...pieces.map((piece) => piece.high ?? piece.base)), Math.max(...pieces.map((piece) => piece.low ?? piece.base))];
  return { index: -1, str, rtl: false, mark: beside.mark, angle: beside.angle, left, right, base, size, top: base - size * 0.8, bottom: base + size * 0.22, parts, high, low };
}

/** Brackets around more than one number, letter or root. */
function closed(pieces) {
  const text = pieces.map(({ str }) => str).join('').trim();
  return /^(?:\d+(?:[.,]\d+)?|\d*\p{L})$/u.test(text) || (pieces.length === 1 && text.startsWith('√')) ? pieces : ['(', ...pieces, ')'];
}

/** The pieces right above or right below a line, from left to right, or null when something sticks out or there is nothing. */
function side(pieces, bar, above) {
  const near = pieces.filter((piece) => {
    // A fraction in it is higher than a line, and what stands next to that is further away.
    const away = above ? bar.at - (piece.low ?? piece.base) : (piece.high ?? piece.base) - bar.at;
    return across(piece, bar) > 0.5 && (above ? away > -piece.size * 0.1 && away < piece.size * 0.8 : away > piece.size * 0.45 && away < piece.size * 1.4);
  });
  if (!near.length || !near.every((piece) => within(piece, bar))) return null;
  const main = near.reduce((most, one) => (one.size > most.size ? one : most));
  // Powers stand further from the line, and are smaller.
  const more = pieces.filter((piece) => !near.includes(piece) && within(piece, bar) && Math.abs(piece.base - main.base) < main.size * (piece.size < main.size * 0.85 ? 0.7 : 0.1));
  return [...near, ...more].sort((p, q) => p.left - q.left);
}

/** The sign of a root stands on its line, or hangs from the line over it. */
function rootAt(pieces, bar) {
  const sign = pieces.find((piece) => /√\s*$/.test(piece.str) && !piece.parts && Math.abs(rightOf(piece) - bar.from) < piece.size * 0.35 && bar.at < piece.base + piece.size * 0.2 && bar.at > piece.base - piece.size * 1.9);
  if (!sign) return null;
  const under = pieces.filter((piece) => piece !== sign && within(piece, bar) && piece.base > bar.at && piece.base - bar.at < Math.max(piece.size, sign.size) * 1.7).sort((p, q) => p.left - q.left);
  if (!under.length) return null;
  const main = under.reduce((most, one) => (one.size > most.size ? one : most));
  return { taken: [sign, ...under], made: together([sign, ...closed(under)], { left: sign.left, right: bar.to, base: main.base, size: main.size }, sign) };
}

function fractionAt(pieces, bar) {
  const [top, bottom] = [side(pieces, bar, true), side(pieces, bar, false)];
  if (!top || !bottom) return null;
  const inside = new Set([...top, ...bottom]);
  const width = Math.max(...[top, bottom].map((some) => rightOf(some.at(-1)) - some[0].left));
  if (width < (bar.to - bar.from) * 0.5) return null;
  // The line of a fraction is halfway up the text beside it. A line to write on is under it.
  const beside = pieces
    .filter((piece) => !inside.has(piece) && Math.abs(middle(piece) - bar.at) < piece.size * 0.18 && across(piece, bar) < piece.size * 0.2 && -across(piece, bar) < piece.size * 1.3)
    .sort((p, q) => across(q, bar) - across(p, bar))[0];
  if (!beside) return null;
  const texts = [top, bottom].map((some) => some.map(({ str }) => str).join('').trim());
  const parts = texts.every((text) => /^\d{1,3}$/.test(text)) ? [...top, '/', ...bottom] : [...closed(top), ' ', '÷', ' ', ...closed(bottom)];
  return { taken: [...inside], made: together(parts, { left: bar.from, right: bar.to, base: beside.base, size: beside.size }, beside) };
}

/** The pieces of a page, with every fraction and every root with a line over it as one piece. */
export function formulasIn(pieces, bars) {
  let all = pieces;
  let left = [...bars].sort((p, q) => p.to - p.from - (q.to - q.from));
  // A fraction inside another comes first. One beside another may have to wait for it.
  for (let again = true; again; ) {
    again = false;
    for (const bar of left) {
      const near = all.filter((piece) => piece.base > bar.at - piece.size * 3 && piece.base < bar.at + piece.size * 3);
      const found = near.length > 1 && (rootAt(near, bar) ?? fractionAt(near, bar));
      if (!found) continue;
      const taken = new Set(found.taken);
      all = [...all.filter((piece) => !taken.has(piece)), found.made];
      left = left.filter((one) => one !== bar);
      again = true;
    }
  }
  return all;
}

/** How small a raised or lowered sign has to be, next to the size of its line. */
export const SMALL = 0.88;
/** What can be raised with a letter in it: the n + 1 of 2 to the n + 1. */
export const RAISABLE = /^(?!.*\p{L}{4})\s*[-−+×/\s\d\p{L}]{1,6}\s*$/u;

/** A line with a formula and hardly any words, that stands on its own. */
export const isFormula = (text) => FORMULA.test(text) && !/\p{L}{3}/u.test(text.replace(/sin|cos|tan|log|lim/g, ''));

/** The signs of a piece as they are read, each with its place in it. Letters made for formulas become ordinary ones. */
export function* signsOf(str) {
  let offset = 0;
  for (const char of str) {
    yield [offset, /[ﬀ-ﬆ\u{1D400}-\u{1D7FF}ℎℓ]/u.test(char) ? char.normalize('NFKC') : char];
    offset += char.length;
  }
}

/** Is this the small n of xⁿ, or a part of it? `before` is what stands before it. */
export function isPower(piece, main, before) {
  return piece.size < main.size * SMALL && piece.base < main.base - main.size * 0.15 && RAISABLE.test(piece.str) && !ENDING.test(piece.str.trim()) && /(?:^|[^\p{L}])\p{L}[₀-₉]*$|(?:^|[^\p{L}\d.,])\d{1,3}$|[=+−×·(]\s*\p{L}{2}$|\)$/u.test(before);
}

/** Is this the small name under a letter, as in the T max of physics? It is a word of its own. */
export const isIndex = (piece, before) => piece.size < before.size * SMALL && piece.base > before.base + before.size * 0.06 && /^\s*\p{L}/u.test(piece.str);

/** Is this the small 2 of x₂, H₂O or log₂? */
export function isLowered(piece, main, before) {
  return piece.size < main.size * SMALL && piece.base > main.base + main.size * 0.06 && /^\s*\d{1,2}\s*$/.test(piece.str) && /(?:^|[^\p{L}])\p{L}$|(?:^|\P{L})log$|\p{Lu}\p{Ll}?$|\)$/u.test(before);
}
