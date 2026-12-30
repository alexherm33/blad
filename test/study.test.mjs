import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asText, byColour, colourName, groupName, groupOf, inSummary, isDark, tally, tidy } from '../src/renderer/study.mjs';

const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

test('lines become one sentence', () => {
  assert.equal(tidy('The sheet lies\nflat  on\n the desk '), 'The sheet lies flat on the desk');
  assert.equal(tidy('細胞は生命の\n基本単位です。'), '細胞は生命の基本単位です。');
});

test('words that were split over two lines are put together', () => {
  assert.equal(tidy('the defi-\nnition of a cell'), 'the definition of a cell');
  assert.equal(tidy('foto\u00ad\nsynthese'), 'fotosynthese');
  assert.equal(tidy('één dakgoot-\n reparatie'), 'één dakgootreparatie');
  // Hyphens that belong there stay.
  assert.equal(tidy('a well-\nknown fact', 'It is well-known that'), 'a well-known fact');
  assert.equal(tidy('de boven-\nen onderkant'), 'de boven- en onderkant');
  assert.equal(tidy('Noord-\nBrabant'), 'Noord-Brabant');
  assert.equal(tidy('1990-\n2000 and x-ray'), '1990-2000 and x-ray');
  for (const [start, end] of [['DNA', 'streng'], ['T', 'cellen'], ['pH', 'value'], ['CO2', 'uitstoot'], ['mRNA', 'vaccin']]) assert.equal(tidy(`de ${start}-\n${end}`), `de ${start}-${end}`);
  assert.equal(tidy('CO2-\nen methaanuitstoot'), 'CO2- en methaanuitstoot');
});

test('dark letters only where they can be read', () => {
  for (const hex of ['#000000', '#1F4FA8', '#800080', '#7A4A12', '#808080']) assert.equal(isDark(rgb(hex)), true, hex);
  for (const hex of ['#FFE45C', '#9BE58B', '#8FD3FF', '#FFB0D0', '#FFC078', '#D9740B']) assert.equal(isDark(rgb(hex)), false, hex);
});

test('colours get the name you would give them', () => {
  const names = { '#FFE45C': 'Yellow', '#9BE58B': 'Green', '#8FD3FF': 'Blue', '#FFB0D0': 'Pink', '#FFC078': 'Orange', '#C62B20': 'Red', '#1F4FA8': 'Blue', '#16191A': 'Black', '#1E7A46': 'Green', '#D9740B': 'Orange', '#FFFF00': 'Yellow', '#FFFF98': 'Yellow', '#00FF00': 'Green', '#FF00FF': 'Pink', '#FF0000': 'Red', '#FFCCCC': 'Pink', '#800080': 'Purple', '#7F3FBF': 'Purple', '#00FFFF': 'Turquoise', '#808080': 'Grey', '#FFFFFF': 'White', '#000000': 'Black', '#7A4A12': 'Brown' };
  for (const [hex, name] of Object.entries(names)) assert.equal(colourName(rgb(hex)), name, hex);
});

const marks = [
  { kind: 'highlight', colour: 'Pink', label: '1', text: 'osmosis' },
  { kind: 'note', label: '1', note: 'Ask about\nthis' },
  { kind: 'underline', colour: 'Red', label: '2', text: 'twice' },
  { kind: 'highlight', colour: 'Yellow', label: 'iv', text: 'a cell is', note: 'exam!' },
  { kind: 'highlight', colour: 'Pink', label: '9', text: '', picture: 'blob:x' },
];

test('groups follow the colours of the highlighter, with the user’s own titles', () => {
  const groups = byColour(marks, { Yellow: ' Definitions ', Pink: '  ' });
  assert.deepEqual(groups.map(({ key, name, own, marks: list }) => [key, name, own, list.length]), [
    ['Yellow', 'Yellow', 'Definitions', 1],
    ['Pink', 'Pink', null, 2],
    ['Red underline', 'Underlined in red', null, 1],
    ['notes', 'Other notes', null, 1],
  ]);
  assert.equal(groupName('Blue strike'), 'Struck out in blue');
  assert.equal(groupOf({ kind: 'highlight', colour: 'Blue' }), 'Blue');
  assert.deepEqual(byColour([], undefined), []);
});

test('struck out words are left out, unless they have a note', () => {
  assert.equal(inSummary({ kind: 'strike' }), false);
  assert.equal(inSummary({ kind: 'strike', note: 'Why?' }), true);
  assert.equal(inSummary({ kind: 'underline' }), true);
});

test('the count speaks plain English', () => {
  assert.equal(tally(marks), '4 highlights and 2 notes');
  assert.equal(tally(marks.slice(0, 1)), '1 highlight');
  assert.equal(tally(marks.slice(1, 2)), '1 note');
});

test('as plain text', () => {
  const text = asText({ title: 'Biology', source: 'From bio.pdf', groups: byColour(marks, { Yellow: 'Definitions' }) });
  assert.equal(text, 'Biology\nFrom bio.pdf\n\nDefinitions\niv\ta cell is\n\tNote: exam!\n\nPink\n1\tosmosis\n9\t(part of the page without text)\n\nUnderlined in red\n2\ttwice\n\nOther notes\n1\tAsk about\n\tthis');
  assert.equal(asText({ title: 'B', source: 'F', groups: [{ marks: marks.slice(0, 1) }] }), 'B\nF\n\n1\tosmosis');
});
