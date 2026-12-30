import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import { PDFDocument, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { openWith, until } from './helpers.mjs';

const WORDS = 'the sheet lies flat on a desk while every reader turns to another page and marks one careful line in red pencil before noon'.split(' ');
const ROWS = [
  ['pwd', 'Shows the folder you are in right now'],
  ['ls -la', 'Lists everything, also hidden files'],
  ['cd ..', 'Goes up one folder'],
  ['chmod 755', 'Sets who may read and run it'],
];
const CODE = [['mkdir notes', '# make a folder'], ['cd notes', ''], ['touch day1.txt', '# an empty file'], ['cat day1.txt', '# show what is in it']];

/** Loose words in justified lines, a table, code with remarks far to the right, columns of different length, and pages that lie differently. */
async function studyNotes() {
  const doc = await PDFDocument.create();
  const [font, bold, mono] = await Promise.all([StandardFonts.TimesRoman, StandardFonts.HelveticaBold, StandardFonts.Courier].map((name) => doc.embedFont(name)));
  let n = 1;
  const justified = (page, x0, top, lines, width, spacing = 14) => {
    for (let line = 0; line < lines; line++) {
      const words = Array.from({ length: Math.round(width / 34) }, () => WORDS[(n = (n * 7 + 3 + line) % 9973) % WORDS.length]);
      const gap = (width - words.reduce((sum, word) => sum + font.widthOfTextAtSize(word, 10), 0)) / (words.length - 1);
      let x = x0;
      for (const word of words) {
        page.drawText(word, { x, y: top - line * spacing, size: 10, font });
        x += font.widthOfTextAtSize(word, 10) + gap;
      }
    }
  };
  const notes = doc.addPage([595, 842]);
  notes.drawText('Files and folders', { x: 50, y: 780, size: 20, font: bold });
  justified(notes, 50, 750, 5, 490);
  ROWS.forEach(([command, meaning], i) => {
    notes.drawText(command, { x: 56, y: 650 - i * 24, size: 10, font: mono });
    notes.drawText(meaning, { x: 210, y: 650 - i * 24, size: 10, font });
  });
  CODE.forEach(([command, remark], i) => {
    notes.drawText(command, { x: 62, y: 520 - i * 15, size: 9, font: mono });
    if (remark) notes.drawText(remark, { x: 330, y: 520 - i * 15, size: 9, font: mono });
  });
  notes.drawText('Last line.', { x: 50, y: 430, size: 10, font });

  const columns = doc.addPage([595, 842]);
  justified(columns, 50, 780, 40, 235);
  justified(columns, 310, 780, 12, 235);
  columns.drawText('Right end.', { x: 310, y: 780 - 12 * 14, size: 10, font });

  const sideways = doc.addPage([595, 842]);
  justified(sideways, 50, 780, 20, 490);
  sideways.setRotation(degrees(90));

  const crooked = doc.addPage([595, 842]);
  for (let i = 0; i < 20; i++) crooked.drawText(`Crooked line ${i + 1} of a page that was scanned askew`, { x: 80 + i * 1.2, y: 700 - i * 17, size: 12, font, rotate: degrees(4) });
  return doc.save();
}

let t, frame;
before(async () => {
  t = await launch();
  await fs.writeFile(t.doc('study.pdf'), await studyNotes());
  await openWith(t, 'study.pdf');
  frame = await t.frame();
  await frame.selectOption('#zoom', 'page-actual');
  await frame.evaluate(() => {
    /** Where a piece of text is on the screen: its box, from letter `from` to letter `to`. */
    window.placeOf = (page, text, from = 0, to = text.length) => {
      const walker = document.createTreeWalker(document.querySelector(`.page[data-page-number="${page}"] .textLayer`), NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const at = walker.currentNode.data.indexOf(text);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(walker.currentNode, at + from);
        range.setEnd(walker.currentNode, at + to);
        const { left, right, top, bottom } = range.getBoundingClientRect();
        return { left, right, top, bottom };
      }
      throw new Error(`${text} is not on page ${page}`);
    };
    /** The bands on a page as boxes in the window. */
    window.bandsOn = (page) => {
      const layer = document.querySelector(`.page[data-page-number="${page}"] .textLayer`);
      const toScreen = layer.querySelector('.selected-text')?.getScreenCTM();
      const outline = layer.querySelector('.selected-text path')?.getAttribute('d') ?? '';
      return outline.split('Z').filter(Boolean).map((band) => {
        const corners = band.slice(1).split('L').map((corner) => new DOMPoint(...corner.split(' ').map(Number)).matrixTransform(toScreen));
        const [xs, ys] = ['x', 'y'].map((axis) => corners.map((corner) => corner[axis]));
        return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
      });
    };
  });
});
after(() => t.stop());

const origin = async () => {
  const { x, y } = await (await t.page.$('iframe.active')).boundingBox();
  return [x, y];
};
/** What is selected in the next frame that is drawn. */
const chosen = () => frame.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(String(getSelection()))))));
const flat = (text) => text.replace(/\s+/g, ' ').trim();
const bands = (page) => frame.evaluate((number) => bandsOn(number), page);
const place = (page, text, from, to) => frame.evaluate((args) => placeOf(...args), [page, text, from, to].filter((part) => part !== undefined));
async function move([x, y], steps = 1) {
  const [left, top] = await origin();
  await t.page.mouse.move(Math.round(left + x), Math.round(top + y), { steps });
}
async function pull(from, ...stops) {
  await move(from);
  await t.page.mouse.down();
  for (const stop of stops) await move(stop, 5);
}
async function show(page) {
  await frame.evaluate((number) => (viewer.pdfViewer.currentPageNumber = number), page);
  await until(frame, `the text of page ${page}`, (number) => document.querySelector(`.page[data-page-number="${number}"][data-loaded="true"] .textLayer .endOfContent`), page);
  await frame.waitForTimeout(150);
}
beforeEach(async () => {
  await t.page.mouse.up();
  await frame.evaluate(() => getSelection().removeAllRanges());
  await frame.selectOption('#zoom', 'page-actual');
});

test('a click selects nothing, wherever it lands', async () => {
  await show(1);
  const sheet = await frame.evaluate(() => {
    const { top } = document.querySelector('.page').getBoundingClientRect();
    const desk = document.querySelector('#container').getBoundingClientRect();
    return { top, left: desk.left, right: desk.right, bottom: desk.bottom };
  });
  await frame.evaluate(() => {
    window.seen = [];
    let spot = '';
    window.addEventListener('mousedown', ({ clientX, clientY }) => (spot = `${clientX},${clientY}`), true);
    window.addEventListener('mouseup', () => String(getSelection()) && window.seen.push(`${spot} left "${String(getSelection()).slice(0, 40)}"`));
    new MutationObserver(() => document.querySelector('.selected-text') && window.seen.push(`${spot} showed a band`)).observe(document.querySelector('#viewer'), { childList: true, subtree: true });
  });
  const [left, top] = (await origin()).map(Math.round);
  let clicks = 0;
  for (let y = Math.round(sheet.top) + 20; y < sheet.bottom - 12; y += 29) {
    for (let x = Math.round(sheet.left) + 4 + (y % 3) * 14; x < sheet.right - 20; x += 61) {
      const slip = clicks++ % 3; // Hands are not steady.
      await t.page.mouse.move(left + x, top + y);
      await t.page.mouse.down();
      if (slip) await t.page.mouse.move(left + x + slip, top + y + slip - 1);
      await t.page.mouse.up();
    }
  }
  const wrong = await frame.evaluate(() => new Promise((done) => requestAnimationFrame(() => [done(window.seen), (window.seen = [])])));
  assert.ok(clicks > 250, `${clicks} clicks`);
  assert.deepEqual([...new Set(wrong)], []);
});

test('a drag ends at the letter closest to the mouse, also in the white', async () => {
  await show(1);
  const [meaning, below] = [await place(1, ROWS[1][1]), await place(1, ROWS[2][1])];
  const letter = await place(1, ROWS[1][1], 6, 7);
  const spot = [letter.left + 1, (letter.top + letter.bottom) / 2];
  // To the right of a short line, far from its last letter.
  await pull(spot, [below.right + 180, (below.top + below.bottom) / 2]);
  assert.equal(flat(await chosen()), `${ROWS[1][1].slice(6)} ${ROWS[2].join(' ')}`);
  // Back to the white between the rows, but closer to the upper one.
  await move([meaning.right - 1, meaning.bottom + 2], 4);
  assert.equal(await chosen(), ROWS[1][1].slice(6));
  await t.page.mouse.up();
  assert.equal(await chosen(), ROWS[1][1].slice(6), 'and it stays when the button is released');
  // So fast that the first thing the page hears is that the mouse is far away.
  const end = await place(1, 'Last line.');
  await move([end.left + 1, end.top + 5]);
  await t.page.mouse.down();
  await move([end.right + 60, end.bottom + 120]);
  assert.equal(await chosen(), 'Last line.');
  await t.page.mouse.up();
  // Between the columns of the table.
  const command = await place(1, 'chmod 755');
  await pull([command.left - 14, command.top + 5], [command.right + 30, command.top + 6]);
  assert.equal(await chosen(), 'chmod 755');
  await t.page.mouse.up();
});

test('going down the page, the selection grows line by line', async () => {
  await show(1);
  const [first, last] = [await place(1, ROWS[0][0]), await place(1, 'Last line.')];
  const steps = [];
  await pull([first.left + 1, first.top + 4]);
  for (let y = first.top + 6; y < last.bottom + 60; y += 3) {
    await move([first.left + 190, y]);
    steps.push((await chosen()).length);
  }
  await t.page.mouse.up();
  const jumps = steps.slice(1).map((now, i) => now - steps[i]);
  assert.ok(Math.min(...jumps) >= -14, `never falls back more than to a shorter line: ${Math.min(...jumps)}`);
  assert.ok(Math.max(...jumps) <= 60, `never more than a line at once: ${Math.max(...jumps)}`);
  assert.ok(flat(await chosen()).endsWith('Last line.'));
});

test('in the empty part of a page nothing is selected until the mouse reaches text', async () => {
  await show(1);
  const last = await place(1, 'Last line.');
  await pull([last.left + 200, last.bottom + 70], [last.left + 30, last.bottom + 75], [last.left + 260, last.bottom + 60]);
  assert.equal(await chosen(), '');
  await move([last.left + 1, last.top + 5], 5);
  assert.equal(await chosen(), 'Last line.');
  await t.page.mouse.up();
});

test('every line gets one band, without white between words or lines', async () => {
  await show(1);
  const lines = await frame.evaluate(() => {
    const rows = [];
    for (const span of document.querySelectorAll('.page[data-page-number="1"] .textLayer span')) {
      const { left, right, top, bottom } = span.getBoundingClientRect();
      const row = rows.find((other) => Math.abs(other.top - top) < 3);
      if (row) Object.assign(row, { left: Math.min(row.left, left), right: Math.max(row.right, right), words: row.words + 1 });
      else rows.push({ left, right, top, bottom, words: 1 });
    }
    return rows.slice(1, 6);
  });
  assert.ok(lines.every(({ words }) => words > 8), 'the lines are made of loose words');
  await pull([lines[0].left + 1, lines[0].top + 5], [lines[4].right - 1, lines[4].top + 5]);
  await t.page.mouse.up();
  const drawn = await bands(1);
  assert.equal(drawn.length, 5);
  drawn.forEach((band, i) => {
    assert.ok(Math.abs(band.left - lines[i].left) < 2 && Math.abs(band.right - lines[i].right) < 2, `band ${i + 1} is as wide as its line`);
    if (i) assert.ok(Math.abs(band.top - drawn[i - 1].bottom) < 0.1, `band ${i + 1} touches the one above`);
  });
  // A row of the table, and code with a remark.
  const [command, remark] = [await place(1, 'cat'), await place(1, '# show what is in it')];
  await pull([command.left - 3, command.top + 5], [remark.right + 30, remark.top + 5]);
  await t.page.mouse.up();
  assert.equal(flat(await chosen()), CODE[3].join(' '));
  assert.equal((await bands(1)).length, 1);
  await frame.evaluate(() => getSelection().removeAllRanges());
  await until(frame, 'the band to go', () => !document.querySelector('.selected-text'));
});

test('a double click takes a word, and dragging on takes whole words', async () => {
  await show(1);
  const line = ROWS[0][1];
  const at = async (word) => {
    const box = await place(1, line, line.indexOf(word), line.indexOf(word) + word.length);
    return [box.left + (box.right - box.left) * 0.4, (box.top + box.bottom) / 2];
  };
  const twice = async (spot) => {
    await move(spot);
    await t.page.mouse.down();
    await t.page.mouse.up();
    await t.page.mouse.down({ clickCount: 2 });
  };
  await twice(await at('folder'));
  await t.page.mouse.up({ clickCount: 2 });
  assert.equal((await chosen()).trim(), 'folder');
  assert.equal((await bands(1)).length, 1);
  await twice(await at('folder'));
  await move(await at('are'), 5);
  assert.equal((await chosen()).trim(), 'folder you are');
  await move(await at('Shows'), 5);
  assert.equal((await chosen()).trim(), 'Shows the folder');
  await t.page.mouse.up({ clickCount: 2 });
  // Next to the text there is no word to take.
  const last = await place(1, 'Last line.');
  for (const count of [2, 3]) {
    await move([last.right + 90, last.bottom + 40]);
    for (let i = 1; i <= count; i++) {
      await t.page.mouse.down({ clickCount: i });
      await t.page.mouse.up({ clickCount: i });
    }
    assert.equal(await chosen(), '', `${count} clicks`);
  }
});

test('Shift+click extends the selection, and a press on selected text starts again', async () => {
  await show(1);
  const text = ROWS[3][1];
  const [start, end] = [await place(1, text, 0, 4), await place(1, text, 14, 18)];
  const middle = (start.top + start.bottom) / 2;
  await pull([start.left, middle], [start.right, middle]);
  await t.page.mouse.up();
  assert.equal(await chosen(), text.slice(0, 4));
  await t.page.keyboard.down('Shift');
  await move([end.right, middle]);
  await t.page.mouse.down();
  await frame.waitForTimeout(40);
  await t.page.mouse.up();
  await t.page.keyboard.up('Shift');
  assert.equal(await chosen(), text.slice(0, 18));
  await pull([end.left, middle], [end.left + 30, middle], [end.right, middle]);
  await t.page.mouse.up();
  assert.equal(await chosen(), text.slice(14, 18));
});

test('search results and the keyboard select in the same way', async () => {
  await show(1);
  await t.page.keyboard.press('Control+f');
  await t.page.keyboard.type('folder');
  await until(frame, 'the results', () => document.querySelectorAll('.textLayer .highlight').length > 2);
  const [start, end] = [await place(1, 'Shows'), await place(1, ' you are in')];
  const middle = (start.top + start.bottom) / 2;
  await pull([start.left + 1, middle], [end.left + 1, middle + 12], [end.right, middle]);
  await t.page.mouse.up();
  assert.equal(await chosen(), 'Shows the folder you are in');
  assert.equal((await bands(1)).length, 1);
  await t.page.keyboard.press('Shift+ArrowRight');
  await t.page.keyboard.press('Shift+ArrowRight');
  assert.equal(await chosen(), 'Shows the folder you are in r');
  const [band] = await bands(1);
  assert.ok(band.right > end.right + 3, 'the band grows with it');
  await frame.click('#container', { position: { x: 5, y: 5 } });
  await t.page.keyboard.press('Control+f');
  await t.page.keyboard.press('Escape');
});

test('the buttons beside a selection are not text on the page', async () => {
  await show(1);
  const row = await place(1, ROWS[1][1]);
  const middle = (row.top + row.bottom) / 2;
  await pull([row.left + 1, middle], [row.right - 1, middle]);
  await t.page.mouse.up();
  await until(frame, 'the buttons', () => document.querySelector('.textLayer .editToolbar'));
  // Aim at the buttons at once, before they are gone.
  const button = await frame.evaluate(() => {
    const { left, right, top, bottom } = document.querySelector('.textLayer .editToolbar').getBoundingClientRect();
    return [(left + right) / 2, (top + bottom) / 2];
  });
  await pull([row.left + 1, middle], button);
  const got = flat(await chosen());
  await t.page.mouse.up();
  assert.ok(`${ROWS[1][1]} ${ROWS[2].join(' ')} ${ROWS[3].join(' ')}`.startsWith(got), got);
});

test('beside a short column the selection stays in that column', async () => {
  await show(2);
  const end = await place(2, 'Right end.');
  const text = await frame.evaluate(({ left, top }) => {
    const spans = [...document.querySelectorAll('.page[data-page-number="2"] .textLayer span')];
    const box = (span) => span.getBoundingClientRect();
    return spans.filter((span) => box(span).left > left - 2 && box(span).top > top - 45).map((span) => span.textContent).join(' ');
  }, end);
  const from = [end.left + 1, end.top - 36];
  for (const spot of [[end.left + 150, end.top + 90], [end.left + 90, end.top + 160], [end.left + 200, end.top + 40]]) {
    await pull(from, spot);
    const got = flat(await chosen());
    assert.ok(got.endsWith(' Right end.') && flat(text).endsWith(got) && got.length > 60, `at ${spot.map(Math.round)}: "${got}" of "${flat(text)}"`);
    await t.page.mouse.up();
  }
});

test('turned and crooked pages work the same', async () => {
  await frame.selectOption('#zoom', '0.75'); // This one lies on its side.
  await show(3);
  const turnedLines = await frame.evaluate(() => {
    const spans = [...document.querySelectorAll('.page[data-page-number="3"] .textLayer span')];
    const rows = Map.groupBy(spans, (span) => Math.round(span.getBoundingClientRect().left / 4));
    return [...rows.values()].slice(0, 6).map((row) => {
      const boxes = row.map((span) => span.getBoundingClientRect());
      return { text: row.map((span) => span.textContent).join(' ').replace(/\s+/g, ' ').trim(), x: (boxes[0].left + boxes[0].right) / 2, top: Math.min(...boxes.map((box) => box.top)), bottom: Math.max(...boxes.map((box) => box.bottom)) };
    });
  });
  await pull([turnedLines[1].x, turnedLines[1].top - 8], [turnedLines[3].x, turnedLines[3].bottom + 8]);
  await t.page.mouse.up();
  assert.equal(flat(await chosen()), turnedLines.slice(1, 4).map(({ text }) => text).join(' '));
  const drawn = await bands(3);
  assert.equal(drawn.length, 3);
  drawn.forEach((band, i) => assert.ok(band.bottom - band.top > (band.right - band.left) * 10 && band.left < turnedLines[i + 1].x && band.right > turnedLines[i + 1].x, `band ${i + 1} runs down the screen`));

  await frame.selectOption('#zoom', 'page-actual');
  await show(4);
  const line = (number) => `Crooked line ${number} of a page that was scanned askew`;
  const [first, last] = [await place(4, line(5)), await place(4, line(7))];
  await pull([first.left - 6, first.bottom - 7], [last.right + 8, last.top + 7]);
  await t.page.mouse.up();
  assert.equal(flat(await chosen()), [5, 6, 7].map(line).join(' '));
  assert.equal((await bands(4)).length, 3);
});

test('a drag goes on to the next page, and scrolls at the edge of the window', async () => {
  await show(1);
  const last = await place(1, 'Last line.');
  await pull([last.left + 1, last.top + 5]);
  const { bottom, left, width } = await frame.evaluate(() => {
    const box = document.querySelector('#container').getBoundingClientRect();
    return { bottom: box.bottom, left: box.left, width: box.width };
  });
  await move([left + width / 2 - 100, bottom - 2], 8);
  const [x, y] = await origin();
  for (let i = 0; i < 40 && (await frame.evaluate(() => viewer.pdfViewer.currentPageNumber)) < 2; i++) {
    await t.page.mouse.move(Math.round(x + left + width / 2 - 100 + (i % 2)), Math.round(y + bottom + 6));
    await frame.waitForTimeout(80);
  }
  const place2 = await frame.evaluate(() => {
    const span = [...document.querySelectorAll('.page[data-page-number="2"] .textLayer span')].findLast((one) => one.getBoundingClientRect().bottom < innerHeight - 40);
    const { left, right, top } = span.getBoundingClientRect();
    return [(left + right) / 2, top + 4];
  });
  await move(place2, 4);
  await t.page.mouse.up();
  const got = await chosen();
  assert.ok(got.startsWith('Last line.') && got.length > 40, got.slice(0, 80));
  assert.ok((await bands(1)).length === 1 && (await bands(2)).length >= 1, 'both pages show their part');
});

test('a highlight over loose words is one stroke for each line', async () => {
  await show(1);
  await frame.click('button[data-tool=highlight]');
  await until(frame, 'the highlighter', () => viewer.tools.current === 'highlight');
  const heading = await place(1, 'Files and folders');
  const y = heading.bottom + 27;
  await pull([heading.left + 1, y], [heading.left + 400, y + 19]);
  await t.page.mouse.up();
  await until(frame, 'a highlight', () => document.querySelector('.highlightEditor'));
  const strokes = await frame.evaluate(() => [...document.querySelectorAll('.highlightEditor')].length && viewer.tools.ui.getEditors(0).next().value.serialize().quadPoints.length / 8);
  assert.equal(strokes, 2);
  assert.deepEqual(t.problems, []);
});
