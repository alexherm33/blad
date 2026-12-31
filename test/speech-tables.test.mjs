import assert from 'node:assert/strict';
import test from 'node:test';
import { besideEachOther, linesOf, tablesByLines, tablesByTags } from '../src/renderer/speech-tables.mjs';
import { BULLET, piecesOf, speakPage } from '../src/renderer/speech-text.mjs';

const at = (str, x, y, size = 10) => ({ str, dir: 'ltr', width: str.length * size * 0.5, height: size, transform: [size, 0, 0, size, x, y], hasEOL: false });
/** Rows of cells, a cell being its lines. Every row is as high as its longest cell. */
function table(rows, { x = [50, 200, 380], y = 700, step = 12, pad = 0 } = {}) {
  const items = [];
  const edges = [y + 10 + pad / 2];
  for (const row of rows) {
    row.forEach((cell, column) => [cell].flat().forEach((text, index) => items.push(at(text, x[column], y - index * step))));
    y -= Math.max(...row.map((cell) => [cell].flat().length)) * step + pad;
    edges.push(y + 10 + pad / 2);
  }
  return { items, edges };
}
const read = (items, options) => speakPage(piecesOf(items), options).map(({ text }) => text);

const OPS = { save: 1, restore: 2, transform: 3, constructPath: 4, stroke: 5, fill: 6, endPath: 7, paintFormXObjectBegin: 8, paintFormXObjectEnd: 9 };
/** What PDF.js gives for these lines: [x1, y1, x2, y2]. */
const drawing = (lines, how = OPS.stroke) => ({ fnArray: lines.map(() => OPS.constructPath), argsArray: lines.map(([a, b, c, d]) => [how, [[0, a, b, 1, c, d]]]) });
function withLines(items, across, down) {
  const pieces = piecesOf(items);
  const [left, right, top, bottom] = [Math.min(...down), Math.max(...down), Math.max(...across), Math.min(...across)];
  const lines = linesOf(drawing([...across.map((y) => [left, y, right, y]), ...down.map((x) => [x, top, x, bottom])]), OPS);
  return speakPage(pieces, { tables: tablesByLines(lines, pieces, BULLET), rules: lines.across }).map(({ text }) => text);
}

const LONG = [
  ['Causes of the great war', 'What came out of the war'],
  ['The murder of the prince', 'Many millions of soldiers died'],
  ['The race for more weapons', 'Germany had to pay a lot'],
  ['Everybody had an ally', 'There were new countries'],
];

test('long cells with lines around them are read from left to right', () => {
  const { items, edges } = table(LONG);
  assert.deepEqual(withLines(items, edges, [45, 195, 400]), LONG.map((row) => row.join(', ')));
});

test('long cells with white between the rows are read from left to right without lines', () => {
  assert.deepEqual(read(table(LONG, { pad: 8 }).items), LONG.map((row) => row.join(', ')));
});

test('a cell of more than one line is read as a whole', () => {
  const rows = [
    ['Osmosis', ['The way in which water goes through', 'a thin wall.']],
    [['Transport that', 'costs energy'], ['Moving something to where there is', 'more of it. A cell needs energy for', 'that.']],
    ['Diffusion', 'Spreading out.'],
  ];
  const wanted = ['Osmosis, The way in which water goes through a thin wall.', 'Transport that costs energy, Moving something to where there is more of it.', 'A cell needs energy for that.', 'Diffusion, Spreading out.'];
  const { items, edges } = table(rows);
  assert.deepEqual(withLines(items, edges, [45, 195, 380]), wanted);
  assert.deepEqual(read(items), wanted);
});

test('a line under every few rows only still gives every row', () => {
  const rows = [['Name', 'Dutch', 'Maths'], ['Anna de Vries', '7.5', '8'], ['Bert Jansen', '6', '9.5'], ['Cleo Bakker', '8', '5']];
  const { items, edges } = table(rows);
  assert.deepEqual(withLines(items, [edges[0], edges[1], edges.at(-1)], [45, 195, 375, 450]), rows.map((row) => row.join(', ')));
});

test('the structure of the document comes first, and cells can be anywhere in it', () => {
  const { items } = table(LONG);
  const marked = items.flatMap((item, index) => [{ type: 'beginMarkedContentProps', id: `m${index}` }, { type: 'beginMarkedContent' }, item, { type: 'endMarkedContent' }, { type: 'endMarkedContent' }]);
  const cell = (index) => ({ role: 'TD', children: [{ role: 'P', children: [{ type: 'content', id: `m${index}` }] }] });
  const tree = { children: [{ role: 'Document', children: [{ role: 'Table', children: [{ role: 'TBody', children: LONG.map((_, row) => ({ role: 'TR', children: [cell(row * 2), cell(row * 2 + 1)] })) }] }] }] };
  const pieces = piecesOf(marked);
  assert.deepEqual(speakPage(pieces, { tables: tablesByTags(tree, pieces) }).map(({ text }) => text), LONG.map((row) => row.join(', ')));
  // Rows that don't lie under each other can't be right.
  tree.children[0].children[0].children[0].children.reverse();
  assert.deepEqual(tablesByTags(tree, pieces), []);
  assert.deepEqual(tablesByTags(null, pieces), []);
});

test('columns of text stay columns, also when their lines are at the same height', () => {
  const left = ['This is the first column of a page', 'in a magazine. It goes on for some', 'lines.', 'A new part starts here and goes on', 'for a line or two, like the others', 'on this page did.'];
  const right = ['The other column has its own story', 'and nothing to do with what stands', 'at the left. That is how it is with', 'columns.', 'Here too a new part starts, and it', 'is the last one.'];
  const items = left.flatMap((text, index) => [at(text, 50, 700 - index * 12), at(right[index], 260, 700 - index * 12)]);
  const text = read(items).join(' ');
  assert.ok(text.indexOf('on this page did.') < text.indexOf('The other column'), text);
});

test('two lists next to each other are read one after the other', () => {
  const [good, bad] = [['• It is cheap to make', '• It lasts for many years', '• Everybody can use it'], ['• It makes a lot of noise', '• It is heavy to carry', '• It needs much power']];
  const items = good.flatMap((text, index) => [at(text, 50, 700 - index * 20), at(bad[index], 300, 700 - index * 20)]);
  assert.deepEqual(read(items), [...good, ...bad].map((text) => text.slice(2)));
});

test('a mark far from its text takes no letter away', () => {
  assert.deepEqual(read([at('•', 50, 700), at('First point', 80, 700)]), ['First point']);
});

test('boxes around words and the parts of a drawing are no table', () => {
  const words = [at('These', 50, 700), at('words', 78, 700), at('stand', 50, 688), at('close', 78, 688)];
  const pieces = piecesOf(words);
  const box = (x, y, w, h) => [[x, y, x + w, y], [x, y + h, x + w, y + h], [x, y, x, y + h], [x + w, y, x + w, y + h]];
  const boxes = (all) => linesOf(drawing(all.flat()), OPS);
  assert.deepEqual(tablesByLines(boxes([box(49, 698, 27, 11), box(77, 698, 27, 11), box(49, 686, 27, 12), box(77, 686, 27, 12)]), pieces, BULLET), []);
  const apart = piecesOf([at('One', 60, 700), at('Two', 200, 700), at('Three', 60, 640), at('Four', 200, 640)]);
  const joined = [[90, 703, 190, 703], [90, 643, 190, 643], [70, 695, 70, 655]];
  assert.deepEqual(tablesByLines(linesOf(drawing([...box(50, 695, 40, 15), ...box(190, 695, 40, 15), ...box(50, 635, 40, 20), ...box(190, 635, 40, 20), ...joined]), OPS), apart, BULLET), []);
});

test('lines are found where they are drawn, also in a turned or moved part of the page', () => {
  const list = { fnArray: [OPS.save, OPS.transform, OPS.constructPath, OPS.restore, OPS.constructPath, OPS.constructPath], argsArray: [null, [0, 1, -1, 0, 100, 50], [OPS.stroke, [[0, 0, 0, 1, 40, 0]]], null, [OPS.fill, [{ 0: 0, 1: 10, 2: 10, 3: 1, 4: 60, 5: 10, 6: 1, 7: 60, 8: 10.5, 9: 1, 10: 10, 11: 10.5, 12: 4 }]], [OPS.endPath, [[0, 0, 0, 1, 500, 0]]]] };
  const { across, down } = linesOf(list, OPS);
  assert.deepEqual(down, [{ at: 100, from: -90, to: -50 }]);
  assert.equal(across.length, 1);
  assert.deepEqual([across[0].from, across[0].to], [10, 60]);
});

test('a page of plain text needs no search for tables', () => {
  assert.equal(besideEachOther(piecesOf(['One line of text', 'and one more below it', 'and the last'].map((text, index) => at(text, 50, 700 - index * 12)))), false);
  assert.equal(besideEachOther(piecesOf(table(LONG).items)), true);
});
