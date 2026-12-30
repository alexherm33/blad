// What a study summary says and how it is ordered. No DOM, so it is covered by test/study.test.mjs.

/** "boven- en onderkant": before these words a hyphen at the end of a line was not put there to split a word. */
const JOINING = /^(en|of|and|or|to|und|oder|bis|et|ou|y|o|e)$/i;
const SPLIT = /([\p{L}\p{M}\p{N}]+)[-\u2010]\s*\n\s*(\p{Ll}[\p{L}\p{M}]*)/gu;
/** "DNA-", "pH-", "CO2-" and "T-" are no halves of a word, so their hyphen was there already. */
const WHOLE = /^\p{L}$|.\p{Lu}|\p{N}$/u;
/** "Noord-Brabant" and "1990-2000" keep their hyphen. */
const KEPT = /(?<=[\p{L}\p{N}])[-\u2010\u2013]\s*\n\s*(?=[\p{Lu}\p{N}])/gu;
const NO_SPACES = '[\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\u3000-\\u303f\\uff00-\\uffef]';
const WRAPPED = new RegExp(`(?<=${NO_SPACES})\\s*\\n\\s*(?=${NO_SPACES})`, 'gu');

/** Text taken from several lines of a page as one running sentence. `page` is everything on that page. */
export function tidy(text, page = '') {
  return text
    .replace(/\u00ad\s*/gu, '')
    .replace(SPLIT, (_all, start, end) => {
      if (JOINING.test(end)) return `${start}- ${end}`;
      return WHOLE.test(start) || page.includes(`${start}-${end}`) ? `${start}-${end}` : start + end;
    })
    .replace(KEPT, '-')
    .replace(WRAPPED, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

const HUES = [[15, 'Red'], [45, 'Orange'], [70, 'Yellow'], [165, 'Green'], [195, 'Turquoise'], [255, 'Blue'], [290, 'Purple'], [345, 'Pink'], [360, 'Red']];

/** The everyday name of a colour. Other programs highlight in shades of their own. */
export function colourName([red, green, blue]) {
  const [r, g, b] = [red / 255, green / 255, blue / 255];
  const [low, high] = [Math.min(r, g, b), Math.max(r, g, b)];
  const [span, light] = [high - low, (high + low) / 2];
  if (light < 0.13) return 'Black';
  if (span < 0.08) return light > 0.95 ? 'White' : 'Grey';
  const turn = high === r ? ((g - b) / span + 6) % 6 : high === g ? (b - r) / span + 2 : (r - g) / span + 4;
  const name = HUES.find(([end]) => turn * 60 <= end)[1];
  if (name === 'Red' && light > 0.75) return 'Pink';
  if (name === 'Orange' && light < 0.35) return 'Brown';
  if (name === 'Pink' && light < 0.4) return 'Purple';
  return name;
}

const ORDER = ['Yellow', 'Green', 'Blue', 'Pink', 'Orange', 'Red', 'Purple', 'Turquoise', 'Brown', 'Grey', 'Black', 'White'];
const NOTES = 'notes';

/** Marks of the same group belong together: one colour of the highlighter, or lines in one colour. */
export const groupOf = ({ kind, colour }) => (kind === 'note' ? NOTES : kind === 'highlight' ? colour : `${colour} ${kind}`);

export function groupName(key) {
  if (key === NOTES) return 'Other notes';
  const [colour, kind] = key.split(' ');
  return !kind ? colour : `${kind === 'strike' ? 'Struck out' : 'Underlined'} in ${colour.toLowerCase()}`;
}

/** What goes into a summary: everything marked, and every note. Struck out words only when there is a note with them. */
export const inSummary = ({ kind, note }) => kind !== 'strike' || Boolean(note);

/** [{ key, name, own, marks }] in the order of the highlighter's colours. `names` are the user's own titles. */
export function byColour(marks, names = {}) {
  const groups = Map.groupBy(marks, groupOf);
  const place = (key) => {
    if (key === NOTES) return Infinity;
    const [colour, kind] = key.split(' ');
    return ORDER.indexOf(colour) + (kind ? 100 : 0) + (kind === 'strike' ? 100 : 0);
  };
  return [...groups].sort(([a], [b]) => place(a) - place(b)).map(([key, list]) => ({ key, name: groupName(key), own: names?.[key]?.trim() || null, marks: list }));
}

/** Can dark letters not be read on this colour? */
export const isDark = ([red, green, blue]) => {
  const [r, g, b] = [red, green, blue].map((part) => (part / 255 <= 0.04045 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.223;
};

const count = (amount, one) => `${amount} ${one}${amount === 1 ? '' : 's'}`;

/** "14 highlights and 3 notes" */
export function tally(marks) {
  const marked = marks.filter(({ kind }) => kind !== 'note').length;
  const notes = marks.filter(({ note }) => note).length;
  return [marked && count(marked, 'highlight'), notes && count(notes, 'note')].filter(Boolean).join(' and ');
}

/** The summary as plain text, for programs that don't take anything better. */
export function asText({ title, source, groups }) {
  const line = ({ label, text, note, picture }) => {
    const said = text || (picture ? '(part of the page without text)' : '');
    return [said && `${label}\t${said}`, note && `${said ? '' : label}\t${said ? 'Note: ' : ''}${note.replace(/[^\S\n]*\n/g, '\n\t')}`].filter(Boolean).join('\n');
  };
  const parts = groups.map(({ name, own, marks }) => [name && (own ?? name), ...marks.map(line)].filter(Boolean).join('\n'));
  return [title, source, '', parts.join('\n\n')].join('\n');
}
