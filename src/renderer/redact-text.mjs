// Black out: which words are under the boxes, and where else in the document they can still be read.

const WORD = /\S+/g;
const EDGES = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
/** A longer piece is a paragraph, and nobody repeats that word for word. */
const LONGEST = 6;
const MOST = 200;

/**
 * `items` is PDF.js’s text of a page, `view` its [left, bottom, right, top], and the boxes are parts of the page
 * as it lies unturned. Returns the `hidden` pieces, a line each, and what can still be read.
 */
export function splitText(items, view, boxes) {
  const [left, bottom, right, top] = view;
  const areas = boxes.map(({ x, y, w, h }) => ({
    left: left + x * (right - left),
    right: left + (x + w) * (right - left),
    top: top - y * (top - bottom),
    bottom: top - (y + h) * (top - bottom),
  }));
  let text = '';
  const under = [];
  for (const { str, transform: [a, b, c, d, e, f], width, hasEOL } of items) {
    const [along, up] = [Math.hypot(a, b) || 1, Math.hypot(c, d) || 1];
    const height = up * 0.35; // About the middle of a small letter.
    for (let i = 0; i < str.length; i++) {
      const far = (width * (i + 0.5)) / str.length;
      const x = e + (a / along) * far + (c / up) * height;
      const y = f + (b / along) * far + (d / up) * height;
      under.push(areas.some((area) => x >= area.left && x <= area.right && y >= area.bottom && y <= area.top));
    }
    text += str;
    if (hasEOL) {
      text += '\n';
      under.push(false);
    }
  }
  const hidden = [];
  const rest = text.split(''); // Not by letter: the places count both halves of a rare one.
  let last = null;
  for (const { 0: word, index } of text.matchAll(WORD)) {
    const end = index + word.length;
    const count = under.slice(index, end).filter(Boolean).length;
    if (count * 2 < word.length) continue;
    const joins = last !== null && !/[^ \t\u00a0]/.test(text.slice(last, index));
    if (joins) hidden[hidden.length - 1] += ` ${word}`;
    else hidden.push(word);
    last = end;
    for (let i = index; i < end; i++) rest[i] = '\ufffc';
  }
  return { hidden, rest: rest.join('') };
}

/** What is worth looking for elsewhere: the short pieces, and the names and numbers in them. */
export function tellingTerms(pieces) {
  const terms = new Map();
  const add = (term) => term && terms.size < MOST && !terms.has(plain(term)) && terms.set(plain(term), term);
  const telling = (word) => (word.match(/\p{N}/gu)?.length ?? 0) >= 4 || word.includes('@') || (/^\p{Lu}/u.test(word) && word.length >= 4);
  for (const piece of pieces) {
    const words = piece.split(' ');
    const whole = piece.replace(EDGES, '');
    if (words.length <= LONGEST && (words.length > 1 ? whole.length >= 5 : telling(whole) || whole.length >= 5)) add(whole);
  }
  for (const piece of pieces) {
    // “Name: Marie Peeters” is about Marie Peeters. A name ends where a comma or a small word comes.
    const names = [[]];
    for (const word of piece.split(' ')) {
      const bare = word.replace(EDGES, '');
      if (/^\p{Lu}/u.test(bare) && !word.endsWith(':')) names.at(-1).push(bare);
      else names.push([]);
      if (/[^\p{L}\p{N}]$/u.test(word)) names.push([]);
    }
    for (const name of names) if (name.length > 1 && name.length <= LONGEST) add(name.join(' '));
  }
  for (const piece of pieces) {
    for (const word of piece.split(' ')) if (!word.endsWith(':') && telling(word.replace(EDGES, ''))) add(word.replace(EDGES, ''));
  }
  return [...terms.values()];
}

const plain = (text) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const isPart = (letter) => Boolean(letter) && /[\p{L}\p{N}]/u.test(letter);
const contains = (text, term) => {
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1)) if (!isPart(text[at - 1]) && !isPart(text[at + term.length])) return true;
  return false;
};

/** `pages` is what can be read on each page afterwards. Returns [{ term, pages }], with pages counted from 1. */
export function stillThere(terms, pages) {
  const texts = pages.map(plain);
  const found = terms.map((term) => ({ term, pages: texts.flatMap((text, index) => (contains(text, plain(term)) ? [index + 1] : [])) })).filter((one) => one.pages.length);
  // A name that is only found as part of a longer piece in this list says nothing new.
  return found.filter((one) => !found.some((other) => other !== one && contains(plain(other.term), plain(one.term)) && one.pages.every((page) => other.pages.includes(page))));
}

/** The name of the file can give it away as well. */
export const nameGives = (name, terms) => terms.some((term) => contains(plain(name.replace(/[_\-.]+/g, ' ')), plain(term.replace(/[_\-.]+/g, ' '))));
