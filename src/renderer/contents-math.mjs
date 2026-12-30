// Reading a table of contents from the text of a page. Nothing here touches the window, so it can be tested by itself.
import { fold } from './matching.mjs';

/** As titles are compared: without case, accents, ligatures, spaces or signs. */
export const squeeze = (text) => fold(text).replace(/[^\p{L}\p{N}]/gu, '');

const HEADINGS = new Set(['Inhoud', 'Inhoudsopgave', 'Inhoudstafel', 'Contents', 'Table of contents', 'Inhaltsverzeichnis', 'Inhalt', 'Sommaire', 'Table des matières', 'Índice', 'Indice'].map(squeeze));

/** Dots and their like that lead the eye from a title to its number. */
const LEADERS = /((?:[.·_]\s?){2,}|(?:…\s?)+|(?:-\s?){3,})/;
const ROMAN = /^(?=[ivxl])(?:xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/i;
/** A page as it is printed: 12, xiv or A-3. */
const LABEL = (text) => /^(?:\d{1,4}|[A-Z]-\d{1,3})$/.test(text) || (ROMAN.test(text) && (text === text.toLowerCase() || text === text.toUpperCase()));

export function romanValue(text) {
  if (!ROMAN.test(text)) return null;
  const values = [...text.toLowerCase()].map((letter) => ({ i: 1, v: 5, x: 10, l: 50 })[letter]);
  return values.reduce((sum, value, at) => sum + (value < values[at + 1] ? -value : value), 0);
}

/**
 * The text in rows from top to bottom, seen upright: a page that is turned has its text written sideways.
 * `back` gives a point of that upright view in PDF units again.
 */
function rowsOf(items) {
  const shown = items.filter(({ str, transform }) => str?.trim() && transform);
  const quarter = ({ transform: [a, b] }) => (Math.round(Math.atan2(b, a) / (Math.PI / 2)) + 4) % 4;
  const counts = [0, 0, 0, 0];
  for (const item of shown) counts[quarter(item)] += item.str.length;
  const turn = counts.indexOf(Math.max(...counts));
  const [cos, sin] = [[1, 0], [0, 1], [-1, 0], [0, -1]][turn];
  const back = (u, v) => [u * cos - v * sin, u * sin + v * cos];

  const pieces = [];
  for (const item of shown) {
    if (quarter(item) !== turn) continue;
    const { str, transform: [, , c, d, x, y], width, height } = item;
    const h = Math.hypot(c, d) || height || 1;
    const u = x * cos + y * sin;
    const v = -x * sin + y * cos;
    // Runs of spaces and leaders inside one piece of text part it, at about where they are.
    let at = 0;
    for (const part of str.split(/(\s{2,}|\t)/)) {
      for (const [index, bit] of part.split(LEADERS).entries()) {
        const text = bit.trim();
        if (text) {
          const from = at + bit.length - bit.trimStart().length;
          pieces.push({ text, leader: index % 2 === 1, x0: u + (width * from) / str.length, x1: u + (width * (from + text.length)) / str.length, base: v, h });
        }
        at += bit.length;
      }
    }
  }
  pieces.sort((a, b) => b.base - a.base);
  const rows = [];
  for (const piece of pieces) {
    const row = rows.at(-1);
    if (row && row.base - piece.base <= 0.4 * Math.max(row.h, piece.h)) {
      row.pieces.push(piece);
      row.h = Math.max(row.h, piece.h);
    } else rows.push({ base: piece.base, h: piece.h, pieces: [piece] });
  }
  for (const row of rows) row.pieces.sort((a, b) => a.x0 - b.x0);
  return { rows, back };
}

const textOf = (pieces) => pieces.map(({ text }) => text).join(' ');

/** Does the page say that it is a table of contents? */
export const hasHeading = (items) => rowsOf(items).rows.some((row) => HEADINGS.has(squeeze(textOf(row.pieces))));

/** Every line of the page as titles are looked for, with the point just above it. */
export function searchLines(items) {
  const { rows, back } = rowsOf(items);
  return rows.map(({ base, h, pieces }) => ({ text: squeeze(textOf(pieces)), h, point: back(pieces[0].x0, base + h + 4) }));
}

/** The lines that end in a page number: [{ title, label, rect }], with what isContents needs to know. */
export function contentsLines(items) {
  const { rows, back } = rowsOf(items);
  const entries = [];
  /** The text left without a number on the row above: it may be the first half of a title. */
  let loose = null;
  for (const { base, h, pieces } of rows) {
    const gap = (a, b) => b.x0 - a.x1 >= 1.5 * h;
    let title = [];
    let found = 0;
    pieces.forEach((piece, at) => {
      const before = pieces[at - 1];
      const next = pieces[at + 1];
      // A number ends an entry when it stands apart, and what follows it does too: the next column.
      const ends = LABEL(piece.text) && title.length && (before.leader || gap(before, piece)) && (!next || gap(piece, next));
      if (!ends) return void title.push(piece);
      const words = title.filter(({ leader }) => !leader);
      const joined = textOf(words);
      let name = joined.replace(/[\s.·…_\-–—]+$/u, '');
      if (/\p{L}/u.test(name) && !/https?:|www\.|@/.test(name)) {
        const leaders = words.length < title.length || /[.·…_]{2}|…$/.test(joined.slice(name.length));
        let [x0, top] = [title[0].x0, base + 0.9 * h];
        const above = !found && loose;
        if (above && Math.abs(above.h - h) < 0.1 * h && above.base - base < 1.9 * h && Math.abs(above.x0 - x0) < 3 * h && above.x1 - above.x0 > 0.6 * (piece.x1 - x0) && !HEADINGS.has(squeeze(above.text))) {
          name = `${above.text} ${name}`;
          [x0, top] = [Math.min(x0, above.x0), above.base + 0.9 * above.h];
        }
        const corners = [back(x0, base - 0.25 * h), back(piece.x1, top)];
        const [xs, ys] = [0, 1].map((axis) => corners.map((corner) => corner[axis]).sort((a, b) => a - b));
        entries.push({ title: name, label: piece.text, rect: [xs[0], ys[0], xs[1], ys[1]], leaders, h, edge: piece.x1, base });
        found++;
      }
      title = [];
    });
    loose = !found && title.length ? { text: textOf(title), x0: title[0].x0, x1: title.at(-1).x1, base, h } : null;
  }
  return entries;
}

/**
 * Are these lines a table of contents? Their numbers stand under each other and hardly ever go down.
 * `entries` are those that do; `leaders` and `heading` say how sure that is.
 */
export function isContents(all, { heading = false } = {}) {
  const columns = [];
  for (const entry of [...all].sort((a, b) => a.edge - b.edge)) {
    const column = columns.at(-1);
    if (column && entry.edge - column.at(-1).edge <= 1.5 * entry.h) column.push(entry);
    else columns.push([entry]);
  }
  const kept = new Set(columns.filter((column) => column.length > 1).flat());
  const entries = all.filter((entry) => kept.has(entry));
  let pairs = 0;
  let rising = 0;
  const numbers = new Set();
  for (const column of columns) {
    // Roman and ordinary numbers each count for themselves.
    const last = {};
    for (const { label } of column.sort((a, b) => b.base - a.base)) {
      const kind = /^\d+$/.test(label) ? 'arabic' : 'roman';
      const value = kind === 'arabic' ? Number(label) : romanValue(label);
      if (value === null) continue;
      numbers.add(`${kind} ${value}`);
      if (kind in last) {
        pairs++;
        if (value >= last[kind]) rising++;
      }
      last[kind] = value;
    }
  }
  const leaders = entries.filter((entry) => entry.leaders).length > entries.length / 2;
  // The same number all the way down is a list of points or amounts.
  const ok = entries.length >= (heading ? 2 : 3) && rising >= 0.85 * pairs && (heading || numbers.size !== 1);
  return { ok, entries, leaders, heading };
}
