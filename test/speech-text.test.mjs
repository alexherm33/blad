import assert from 'node:assert/strict';
import test from 'node:test';
import { edgesOf, joinPages, languageOf, marginOf, piecesOf, sentencesIn, sourcesIn, speakPage } from '../src/renderer/speech-text.mjs';

/** A piece of text as PDF.js gives it. Letters are half as wide as they are high. */
const at = (str, x, y, size = 10) => ({ str, dir: 'ltr', width: str.length * size * 0.5, height: size, transform: [size, 0, 0, size, x, y], hasEOL: false });
const lines = (texts, x, y, size = 10, step = 12) => texts.map((text, index) => at(text, x, y - index * step, size));
const read = (items, options) => speakPage(piecesOf(items), options).map(({ text }) => text);

test('lines become sentences, and a word that was cut in two is whole again', () => {
  assert.deepEqual(read(lines(['The binder holds every sheet. It is a hea-', 'vy one. The end comes here.'], 50, 700)), ['The binder holds every sheet.', 'It is a heavy one.', 'The end comes here.']);
});

test('a hyphen before a capital stays', () => {
  assert.deepEqual(read(lines(['They went from Noord-', 'Holland to the coast.'], 50, 700)), ['They went from Noord- Holland to the coast.']);
});

test('columns are read one after the other, under a title over both', () => {
  const left = ['This is the first column', 'and it goes on for some', 'lines before it stops', 'at the very bottom.'];
  const right = ['Then the second column', 'starts at the top again', 'and is read after the', 'first one is done.'];
  const items = [at('A title that runs over the two columns', 60, 740, 18), ...left.flatMap((text, index) => [at(text, 50, 700 - index * 12), at(right[index], 320, 700 - index * 12)]), at('A line under both of the columns that ends it all, right up to the edge.', 50, 630)];
  assert.deepEqual(read(items), [
    'A title that runs over the two columns',
    'This is the first column and it goes on for some lines before it stops at the very bottom.',
    'Then the second column starts at the top again and is read after the first one is done.',
    'A line under both of the columns that ends it all, right up to the edge.',
  ]);
});

test('a sentence goes on from one column to the next', () => {
  const items = [...lines(['The left side has a long', 'sentence that does not', 'stop at the bottom but'], 50, 700), ...lines(['goes on at the top of the', 'other side. After it comes', 'one more sentence here.'], 300, 700)];
  assert.deepEqual(read(items), ['The left side has a long sentence that does not stop at the bottom but goes on at the top of the other side.', 'After it comes one more sentence here.']);
});

test('a table is read row by row', () => {
  const items = [['Name', 'Age'], ['Anna', '12'], ['Bert', '14'], ['Cleo', '13']].flatMap(([a, b], row) => [at(a, 50, 700 - row * 14), at(b, 200, 700 - row * 14)]);
  assert.equal(read(items).join(' '), 'Name Age Anna 12 Bert 14 Cleo 13');
});

test('bullets are not read, and every point is a paragraph', () => {
  const found = speakPage(piecesOf(lines(['• the first point of the list', '• the second point', '- and a third one'], 50, 700)));
  assert.deepEqual(found.map(({ text }) => text), ['the first point of the list', 'the second point', 'and a third one']);
  assert.deepEqual(found.map(({ paragraph }) => paragraph), [0, 1, 2]);
});

test('every letter knows where it was on the page', () => {
  const items = lines(['A hea-', 'vy ﬁle.'], 50, 700);
  const [sentence] = speakPage(piecesOf(items));
  assert.equal(sentence.text, 'A heavy file.');
  assert.equal(sentence.from.length, sentence.text.length);
  for (const [index, place] of sentence.from.entries()) {
    if (!place) continue;
    const original = items[place[0]].str[place[1]];
    assert.ok(original.normalize('NFKC').includes(sentence.text[index]), `${sentence.text[index]} came from ${original}`);
  }
});

test('headers, footers and page numbers are found by looking at the pages around', () => {
  const page = (number, body) => piecesOf([at('Course of history', 50, 800), at(`Chapter ${number}`, 400, 800), ...lines([body, 'More text of this page.', `And a last line, ${body}`], 50, 700), at(`Page ${number} of 9`, 280, 30)]);
  const pages = [page(1, 'One begins.'), page(2, 'Two begins.'), page(3, 'Three begins.')];
  const edges = pages.map(edgesOf);
  const skip = marginOf(edges[1], [edges[0], edges[2]]);
  assert.deepEqual(speakPage(pages[1], { skip }).map(({ text }) => text), ['Two begins.', 'More text of this page.', 'And a last line, Two begins.']);
  // Alone, only the number can be told.
  assert.deepEqual([...marginOf(edges[1], [])].length, 1);
  // The first line of the text itself stays, also when it is a number in a sentence.
  assert.equal(marginOf(edgesOf(piecesOf(lines(['1914 was the year.', 'Then came the war.', 'It took long.'], 50, 700))), []).size, 0);
});

test('a sentence that runs on over the page is read as one', () => {
  const [one, two] = [speakPage(piecesOf(lines(['The page ends before the sen-'], 50, 100))), speakPage(piecesOf(lines(['tence does. A new one.'], 50, 700)))];
  joinPages(one, two, 2);
  assert.deepEqual(one.map(({ text }) => text), ['The page ends before the sentence does.']);
  assert.deepEqual(two.map(({ text }) => text), ['A new one.']);
  assert.deepEqual(one[0].from.at(-1), [0, 10, 2]);
  assert.equal(one[0].from.length, one[0].text.length);
});

test('where something was found can be left out', () => {
  const without = (text) => sourcesIn(text).reduceRight((rest, [from, to]) => rest.slice(0, from) + rest.slice(to), text);
  for (const [text, wanted] of [
    ['This is known [12, 14]. It works [3–5, p. 7] too.', 'This is known. It works too.'],
    ['Dat is zo (Jansen et al., 2019). Punt.', 'Dat is zo. Punt.'],
    ['Zo (zie ook De Wit & Van den Berg, 2018a, p. 45-47; Smith, 2020) is het.', 'Zo is het.'],
    ['Cijfers (Centraal Bureau voor de Statistiek, 2021) en meer (Bakker, z.d.).', 'Cijfers en meer.'],
    ['Models (Dai and Le, 2015; Peters et al., 2017, 2018a) learn.', 'Models learn.'],
  ]) assert.equal(without(text), wanted);
  // These say something themselves.
  for (const text of ['Hij stierf (Parijs, 1919) jong.', 'In het voorjaar (mei 2020) begon het.', 'Jansen (2019) zegt dat.', 'De cel (het kleinste deel, 5 µm) leeft.', 'Take a[5] and the interval [1, 2].', 'Crops of [256, 480] pixels.', 'As shown in [5], it works.', '[12] V. Nair. A book.', '(Jansen, 2019)']) assert.equal(without(text), text);
  const items = lines(['The cell is small [12, 14], and', 'it lives (Jansen, 2019). So it is.'], 50, 700);
  assert.deepEqual(read(items), ['The cell is small [12, 14], and it lives (Jansen, 2019).', 'So it is.']);
  const found = speakPage(piecesOf(items), { sources: false });
  assert.deepEqual(found.map(({ text }) => text), ['The cell is small, and it lives.', 'So it is.']);
  for (const { text, from } of found) for (const [index, place] of from.entries()) if (place) assert.equal(items[place[0]].str[place[1]], text[index]);
});

test('a small number above the line is a note, or a power', () => {
  const small = (str, x) => ({ ...at(str, x, 704, 6) });
  const said = (items, sources = false) => speakPage(piecesOf(items), { sources }).map(({ text }) => text).join(' ');
  const note = [at('It was found early', 50, 700), small('3', 140.5), at('and by chance.', 147, 700)];
  assert.equal(said(note), 'It was found early and by chance.');
  assert.equal(said(note, true), 'It was found early 3 and by chance.');
  assert.equal(said([at('There are 10', 50, 700), small('6', 110.5), at('cells in it.', 118, 700)]), 'There are 10⁶ cells in it.');
  assert.equal(said([at('It is 5 m', 50, 700), small('2', 95.5), at('or x', 103, 700), small('-1', 123.5), at('in all.', 135, 700)]), 'It is 5 m² or x⁻¹ in all.');
  assert.equal(said([at('Carbon', 50, 700), small('14', 84), at('C is rare.', 90, 700)]), 'Carbon 14C is rare.');
});

test('a point is not always the end', () => {
  const cut = (text, language) => sentencesIn(text, language).map(([from, to]) => text.slice(from, to).trim());
  assert.deepEqual(cut('See Fig. 3 and Dr. Smith. He knows.'), ['See Fig. 3 and Dr. Smith.', 'He knows.']);
  assert.deepEqual(cut('Dat is bv. een boom. En dit niet.', 'nl'), ['Dat is bv. een boom.', 'En dit niet.']);
  assert.deepEqual(cut('It costs 3.50 euro. Really? Yes!'), ['It costs 3.50 euro.', 'Really?', 'Yes!']);
});

test('a very long sentence is cut at a comma, and nothing is lost', () => {
  const text = Array.from({ length: 60 }, (_, index) => `part number ${index}`).join(', ') + '.';
  const parts = sentencesIn(text);
  assert.ok(parts.length > 2);
  assert.equal(parts.map(([from, to]) => text.slice(from, to)).join(''), text);
  assert.ok(parts.every(([from, to]) => to - from <= 320));
  assert.match(text.slice(...parts[0]), /,$/);
});

test('rows of dots are left out, and pages without words have nothing to read', () => {
  assert.deepEqual(read([at('Introduction . . . . . . . . . . 4', 50, 700)]), ['Introduction   4']);
  assert.deepEqual(read([]), []);
  assert.deepEqual(read([at('   ', 1, 1), at('• •', 1, 50)]), []);
});

test('a page on its side reads the same, and a watermark across it is left out', () => {
  const turned = lines(['First line of the page.', 'Second line of it.'], 0, 0).map((item) => ({ ...item, transform: [0, 10, -10, 0, 300 - item.transform[5], 50 + item.transform[4]] }));
  const mark = { ...at('DRAFT', 0, 0, 60), transform: [42, 42, -42, 42, 100, 100] };
  assert.deepEqual(read([...turned, mark]), ['First line of the page.', 'Second line of it.']);
});

test('the language is told from the small words', () => {
  assert.equal(languageOf('De kat zit op het dak en kijkt naar de vogels die niet weggaan.'), 'nl');
  assert.equal(languageOf('The cat sits on the roof and looks at the birds that are not leaving.'), 'en');
  assert.equal(languageOf('Le chat est sur le toit et il regarde les oiseaux qui ne partent pas.'), 'fr');
  assert.equal(languageOf('Die Katze sitzt auf dem Dach und sieht die Vögel, die nicht wegfliegen.'), 'de');
  assert.equal(languageOf('Hallo daar'), null);
  assert.equal(languageOf('Xylofoon quasar 12 34 zeppelin matrix fjord'), null);
});

test('a page full of text takes little time', () => {
  const items = Array.from({ length: 70 }, (_, row) => Array.from({ length: 24 }, (_, column) => at('word', 20 + column * 22 + (column > 11 ? 30 : 0), 800 - row * 11, 8))).flat();
  const started = performance.now();
  speakPage(piecesOf(items));
  assert.ok(performance.now() - started < 300, `${Math.round(performance.now() - started)} ms`);
});
