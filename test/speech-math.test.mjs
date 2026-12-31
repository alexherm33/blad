import assert from 'node:assert/strict';
import test from 'node:test';
import { formulasIn, isFormula } from '../src/renderer/speech-math.mjs';
import { piecesOf, speakPage } from '../src/renderer/speech-text.mjs';

/** A piece of text as PDF.js gives it. Letters are half as wide as they are high. */
const at = (str, x, y, size = 10) => ({ str, dir: 'ltr', width: str.length * size * 0.5, height: size, transform: [size, 0, 0, size, x, y], hasEOL: false });
/** A line on the page, with the same y as in the document. */
const bar = (y, from, to) => ({ at: -y, from, to });
const speak = (items, bars = []) => speakPage(piecesOf(items), { bars, language: 'nl' });
const read = (items, bars) => speak(items, bars).map(({ text }) => text);

test('a fraction is read as one thing, on the line it stands in', () => {
  const items = [at('De snelheid is v =', 50, 700), at('s', 144, 706), at('t', 144, 693), at('en dat is alles.', 154, 700)];
  assert.deepEqual(read(items, [bar(702.6, 143, 150)]), ['De snelheid is v = s ÷ t en dat is alles.']);
  // Two numbers are the fraction that people have a word for.
  assert.deepEqual(read([at('Neem', 50, 700), at('3', 74, 706), at('4', 74, 693), at('van het deeg.', 84, 700)], [bar(702.6, 73, 80)]), ['Neem 3/4 van het deeg.']);
});

test('more than one number above or below the line gets brackets, and a fraction can be in another', () => {
  const abc = [at('x =', 50, 700), at('a + b', 70, 706), at('2c', 77, 693)];
  assert.deepEqual(read(abc, [bar(702.6, 69, 96)]), ['x = (a + b) ÷ 2c']);
  const inside = [at('y =', 50, 700), at('1 +', 70, 712), at('1', 89, 718), at('x', 89, 705), at('3', 80, 693)];
  assert.deepEqual(read(inside, [bar(714.6, 88, 95), bar(702.6, 69, 96)]), ['y = (1 + 1 ÷ x) ÷ 3']);
});

test('the line over a root says how far it goes', () => {
  assert.deepEqual(read([at('c = √', 50, 700), at('a + b', 75, 700)], [bar(709, 75, 100)]), ['c = √(a + b)']);
  assert.deepEqual(read([at('c = √', 50, 700), at('16', 75, 700)], [bar(709, 75, 85)]), ['c = √16']);
  // One that hangs from its line, under the line of a fraction, as LaTeX makes them.
  const hanging = [at('The factor is', 50, 700), at('1', 128, 706), at('√', 121, 701), at('d', 126, 692)];
  assert.deepEqual(read(hanging, [bar(702.6, 120, 132), bar(701.2, 126, 131)]), ['The factor is 1 ÷ √d']);
});

test('a line to write on, a line through words and the lines of a table are no fractions', () => {
  const blank = [at('A line of text that is above it all, and long.', 50, 712), at('The answer is', 50, 700), at('and nothing else.', 180, 700), at('Another line of text that is under it all.', 50, 688)];
  assert.ok(!read(blank, [bar(698.5, 118, 176)]).join(' ').includes('÷'));
  const cells = [at('Naam', 60, 712), at('Anna', 60, 698)];
  assert.ok(!read(cells, [bar(708, 50, 200)]).join(' ').includes('÷'));
  const pieces = piecesOf(cells);
  assert.equal(formulasIn(pieces, []), pieces);
});

test('small signs become powers and low numbers, and 4th stays a word', () => {
  const one = (big, small, y, rest = ' is klein.') => read([at(big, 50, 700), at(small, 50 + big.length * 5, 700 + y, 7), at(rest, 50 + big.length * 5 + small.length * 3.5, 700)])[0];
  assert.equal(one('Dus x', 'n', 4), 'Dus x^n is klein.');
  assert.equal(one('Dus 2', 'n+1', 4), 'Dus 2^(n+1) is klein.');
  assert.equal(one('Dus x', '2', 4), 'Dus x² is klein.');
  assert.equal(one('Dus x', '1', -2), 'Dus x₁ is klein.');
  assert.equal(one('Dus H', '2', -2, 'O is nat.'), 'Dus H₂O is nat.');
  assert.equal(one('The 4', 'th', 4, ' one is small.'), 'The 4th one is small.');
});

test('letters made for formulas become ordinary ones, and every sign knows its place', () => {
  const [sentence] = speak([{ ...at('𝑥 = 𝑎', 50, 700), width: 25 }, at('n! = 6', 100, 700)]);
  assert.equal(sentence.text, 'x = a n! = 6');
  assert.equal(sentence.from.length, sentence.text.length);
  assert.deepEqual(sentence.from[4], [0, 5]);
  const [fraction] = speak([at('v =', 50, 700), at('s', 70, 706), at('t', 70, 693)], [bar(702.6, 69, 76)]);
  assert.deepEqual(fraction.from, [[0, 0], null, [0, 2], null, [1, 0], null, null, null, [2, 0]]);
});

test('a formula on a line of its own is a sentence of its own', () => {
  assert.ok(isFormula('E = mc²') && isFormula('sin x = 1') && !isFormula('Dus is x = 1') && !isFormula('De'));
  assert.deepEqual(read([at('Dit is de regel van Einstein.', 50, 700), at('E = mc', 90, 688), at('Hij is beroemd geworden.', 50, 676)]), ['Dit is de regel van Einstein.', 'E = mc', 'Hij is beroemd geworden.']);
});
