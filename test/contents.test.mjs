// Reading a table of contents from the text of a page.
import assert from 'node:assert/strict';
import test from 'node:test';
import { contentsLines, hasHeading, isContents, romanValue, squeeze } from '../src/renderer/contents-math.mjs';

/** A piece of text as getTextContent() gives it, with letters half as wide as they are high. */
const text = (str, x, y, h = 10) => ({ str, transform: [h, 0, 0, h, x, y], width: str.length * h * 0.5, height: h });
const read = (items) => contentsLines(items).map(({ title, label }) => [title, label]);
const judge = (items) => isContents(contentsLines(items), { heading: hasHeading(items) });
/** Titles on the left, numbers against the right margin. */
const list = (rows, { x = 50, edge = 500, top = 700, step = 20 } = {}) => rows.flatMap(([title, label], at) => [text(title, x, top - at * step), ...(label === '' ? [] : [text(String(label), edge - String(label).length * 5, top - at * step)])]);

test('dots as text of their own, glued to the title, or glued to the number', () => {
  const items = [
    text('1.1 Lineair zoeken', 50, 700), text('..............', 150, 700), text('4', 495, 700),
    text('1.2 Zoeken in een lijst ..........', 50, 680), text('5', 495, 680),
    text('1.3 Binair zoeken', 50, 660), text('. . . . . . . . 6', 420, 660),
    text('1.4 Sorteren ........ 8', 50, 640),
    text('1.5 Samenvoegen ……… 9', 50, 620),
  ];
  assert.deepEqual(read(items), [['1.1 Lineair zoeken', '4'], ['1.2 Zoeken in een lijst', '5'], ['1.3 Binair zoeken', '6'], ['1.4 Sorteren', '8'], ['1.5 Samenvoegen', '9']]);
  const { ok, leaders, entries } = judge(items);
  assert.ok(ok && leaders);
  assert.equal(entries.length, 5);
});

test('no dots in the text, as when they are drawn, and a bold chapter', () => {
  const items = [text('Inhoudsopgave', 50, 740, 20), ...list([['Hoofdstuk 1 — Zoeken en sorteren', 4], ['1.3 Binair zoeken', 6], ['Definities — Hoofdstuk 1', 20]])];
  assert.deepEqual(read(items), [['Hoofdstuk 1 — Zoeken en sorteren', '4'], ['1.3 Binair zoeken', '6'], ['Definities — Hoofdstuk 1', '20']]);
  const { ok, leaders, heading } = judge(items);
  assert.deepEqual([ok, leaders, heading], [true, false, true]);
  const [first] = contentsLines(items);
  assert.deepEqual(first.rect.map(Math.round), [50, 698, 500, 709]);
});

test('spaces inside one piece of text part the number from the title', () => {
  assert.deepEqual(read([text('Grafen            12', 50, 700), text('Chapter 4', 50, 680)]), [['Grafen', '12']]);
});

test('two columns next to each other', () => {
  const items = [
    ...list([['Alpha ......', 1], ['Beta ......', 2], ['Gamma ......', 3]], { x: 50, edge: 260 }),
    ...list([['Delta ......', 7], ['Epsilon ......', 8], ['Zeta ......', 9]], { x: 320, edge: 540 }),
  ];
  assert.deepEqual(read(items), [['Alpha', '1'], ['Delta', '7'], ['Beta', '2'], ['Epsilon', '8'], ['Gamma', '3'], ['Zeta', '9']]);
  assert.equal(judge(items).entries.length, 6);
  assert.ok(judge(items).ok);
});

test('a title over two lines, but not a short line above', () => {
  const items = [
    text('Part one', 50, 720),
    text('A very long title about searching in sorted lists and', 50, 700),
    text('in trees ........', 62, 688), text('12', 480, 688),
  ];
  const [entry] = contentsLines(items);
  assert.equal(entry.title, 'A very long title about searching in sorted lists and in trees');
  assert.ok(entry.rect[3] > 705);
  assert.deepEqual(read([text('Part one', 50, 700), ...list([['A title that fills the row', 3]], { edge: 400, top: 688 })]), [['A title that fills the row', '3']]);
});

test('roman numbers and labels like A-3', () => {
  const items = list([['Foreword', 'iii'], ['Thanks', 'v'], ['Introduction', 1], ['Tables', 'A-3']]);
  assert.deepEqual(read(items).map(([, label]) => label), ['iii', 'v', '1', 'A-3']);
  assert.ok(judge(items).ok);
  assert.deepEqual(['iv', 'ix', 'xl', 'mix', 'iiii'].map(romanValue), [4, 9, 40, null, null]);
});

test('a page that is turned is read upright', () => {
  const turned = (str, x, y) => ({ str, transform: [0, 10, -10, 0, x, y], width: str.length * 5, height: 10 });
  const [entry] = contentsLines([turned('Grafen ......', 100, 50), turned('7', 100, 495)]);
  assert.equal(entry.title, 'Grafen');
  assert.deepEqual(entry.rect.map(Math.round), [91, 50, 103, 500]);
});

test('headings in other languages, with or without accents and capitals', () => {
  for (const word of ['INHOUD', 'Inhoudstafel', 'Table of Contents', 'Table des matieres', 'ÍNDICE', 'Inhaltsverzeichnis']) assert.ok(hasHeading([text(word, 50, 700)]), word);
  assert.ok(!hasHeading([text('De inhoud van het vat', 50, 700)]));
});

test('an invoice, an index, a score table, exercises and prices are no table of contents', () => {
  const invoice = [text('Invoice 2041', 50, 740, 18), ...list([['Paper, box of five', '12.50'], ['Pens, blue', '4.20'], ['Stapler', '8.00'], ['Total', '24.70']])];
  assert.deepEqual(read(invoice), []);
  const amounts = list([['Paper', 25], ['Pens', 8], ['Stapler', 12], ['Ink', 3]]);
  assert.equal(judge(amounts).ok, false);
  const index = [text('binary search, 4, 7, 12', 50, 700), text('graphs, 3, 19', 50, 680), text('trees, 8, 9, 30', 50, 660)];
  assert.deepEqual(read(index), []);
  const scores = list([['Anna ........', 71], ['Bram ........', 64], ['Cato ........', 88], ['Daan ........', 52]]);
  assert.equal(judge(scores).ok, false);
  const exercises = [text('1. Solve x + 2 = 4.', 50, 700), text('2. Draw a graph with 5 nodes.', 50, 680), text('3. Sort 9, 4, 1.', 50, 660)];
  assert.deepEqual(read(exercises), []);
  const points = list([['Exercise 1 ........', 5], ['Exercise 2 ........', 5], ['Exercise 3 ........', 5]]);
  assert.equal(judge(points).ok, false);
  const prices = list([['Coffee', '€ 3'], ['Tea', '€ 2'], ['Juice', '€ 4']]);
  assert.equal(judge(prices).ok, false);
  assert.equal(judge(list([['One', 1], ['Two', 2]])).ok, false);
});

test('text is compared without accents, ligatures, spaces or signs', () => {
  assert.equal(squeeze('1.3  Éfﬁciënte „oﬃce”-zoek'), '13efficienteofficezoek');
});
