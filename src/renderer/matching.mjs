// Finding words in the text of a page. Nothing here touches the window, so it can be tested by itself.

const CJK = '[\\p{Ideographic}\\u3040-\\u30ff\\uac00-\\ud7af]';
/** A line end in the middle of a word or a sentence written without spaces. The same rules as the find bar. */
const SPLIT_WORD = /(\p{Ll})[-‐]\n(?=\p{Ll})|(\p{Lu})[-‐]\n(?=\p{L})/gu;
const KEPT_HYPHEN = /(\S[-‐])\n/gu;
const CJK_END = new RegExp(`(${CJK})\\n(?=${CJK})`, 'gu');

/** The text of a page as one line, from what getTextContent() gives. */
export function pageText(items) {
  let text = '';
  for (const { str, hasEOL } of items) {
    if (str !== undefined) text += hasEOL ? `${str}\n` : str;
  }
  return text
    .normalize('NFC')
    .replace(/\u00ad[^\S\n]*\n/g, '')
    .replace(SPLIT_WORD, '$1$2')
    .replace(KEPT_HYPHEN, '$1')
    .replace(CJK_END, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Accents and soft hyphens don't count. The marks of other scripts, as in が, do. */
const DROPPED = /[\u0300-\u036f\u00ad]/g;

/** As text is compared: without case, accents, ligatures or curly quotes. */
export function fold(text) {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(DROPPED, '')
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐‑]/g, '-')
    .replace(/ς/g, 'σ');
}

/** The folded text, with for every unit of it where its letter starts and ends in the text. */
export function foldMapped(text) {
  let folded = '';
  const starts = [];
  const ends = [];
  let at = 0;
  for (const char of text) {
    const code = char.codePointAt(0);
    const part = code < 128 ? char.toLowerCase() : fold(char);
    // An accent of its own belongs to the letter before it.
    if (!part && ends.length) ends[ends.length - 1] = at + char.length;
    for (let unit = 0; unit < part.length; unit++) {
      starts.push(at);
      ends.push(at + char.length);
    }
    folded += part;
    at += char.length;
  }
  return { folded, starts, ends };
}

/** The words as they are looked for. */
export const tidyWords = (words) => words.normalize('NFC').replace(/\s+/g, ' ').trim();

/** Two letters or more, or one in Chinese, Japanese or Korean. */
export function longEnough(words) {
  const text = tidyWords(words);
  return Boolean(fold(text)) && ([...text].length >= 2 || new RegExp(CJK, 'u').test(text));
}

const WORD = /^[\p{L}\p{N}\p{M}]$/u;
const isWord = (char) => Boolean(char) && WORD.test(char);
const charBefore = (text, at) => {
  const pair = at > 1 && text.codePointAt(at - 2) > 0xffff;
  return at > 0 ? text.slice(at - (pair ? 2 : 1), at) : '';
};
const charAt = (text, at) => (at < text.length ? String.fromCodePoint(text.codePointAt(at)) : '');

/** Where `query`, folded already, stands in folded text: [from, to] for every place. */
function places(folded, query, wholeWords) {
  const found = [];
  const first = isWord(charAt(query, 0));
  const last = isWord(charBefore(query, query.length));
  for (let at = folded.indexOf(query); at >= 0; ) {
    const to = at + query.length;
    const whole = !wholeWords || (!(first && isWord(charBefore(folded, at))) && !(last && isWord(charAt(folded, to))));
    if (whole) found.push([at, to]);
    at = folded.indexOf(query, whole ? to : at + 1);
  }
  return found;
}

const AROUND = { before: 40, after: 70 };

/** A piece of the text around [from, to], cut between words and never through a letter. */
export function snippet(text, from, to) {
  let start = Math.max(0, from - AROUND.before);
  let end = Math.min(text.length, to + AROUND.after);
  if (start > 0) {
    const space = text.indexOf(' ', start - 1);
    if (space >= 0 && space < from) start = space + 1;
    else if (/[\udc00-\udfff]/.test(text[start])) start--;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space >= to) end = space;
    else if (/[\udc00-\udfff]/.test(text[end])) end++;
  }
  return {
    before: (start > 0 ? '…' : '') + text.slice(start, from),
    match: text.slice(from, to),
    after: text.slice(to, end) + (end < text.length ? '…' : ''),
  };
}

/** How often the words stand on a page, and the text around the first place. Null when they don't. */
export function findOnPage(text, words, { wholeWords = false } = {}) {
  const query = fold(tidyWords(words));
  // Folding the whole page at once is much faster, and most pages don't have the words.
  if (!query || !fold(text).includes(query)) return null;
  const { folded, starts, ends } = foldMapped(text);
  const found = places(folded, query, wholeWords);
  if (!found.length) return null;
  const [from, to] = found[0];
  return { count: found.length, ...snippet(text, starts[from], ends[to - 1]) };
}
