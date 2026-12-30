// The study summary: the words under every highlight, on one sheet.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { launch } from './app.mjs';
import { inspect, openWith, save, selectText, settled, until } from './helpers.mjs';
import { material, studied } from './studies.mjs';

let t, frame;
before(async () => {
  t = await launch(['report.pdf']);
  await fs.writeFile(t.doc('studied.pdf'), await studied());
  await fs.writeFile(t.doc('material.pdf'), await material());
  frame = await t.frame();
});
after(() => t?.stop());

const line = async (number, page = 1) => frame.locator(`.page[data-page-number="${page}"] .textLayer > span`).nth(number).boundingBox();
/** Drag with the tool in hand from one line of text to another, by a part of their width. */
async function markText(from, to) {
  const count = () => frame.evaluate(() => [...viewer.tools.ui.getEditors(0)].length);
  const was = await count();
  const [a, b] = [await line(from[0]), await line(to[0])];
  await selectText(t, [a.x + a.width * from[1], a.y + a.height / 2], [b.x + b.width * to[1], b.y + b.height / 2]);
  await until(frame, 'the mark', (before) => [...viewer.tools.ui.getEditors(0)].length === before + 1, was);
}
const collected = (options = { notes: true }) => frame.evaluate(async (wanted) => (await (await import('/viewer/marks.js')).collectMarks(viewer.doc, wanted)).map(({ shape, outline, ...mark }) => mark), options);
const brief = (marks) => marks.map(({ page, kind, colour, text, note }) => [page, kind, colour, text, note].filter((part) => part !== ''));
async function openSummary() {
  await frame.evaluate(() => document.querySelector('#summary').click());
  await frame.waitForSelector('.summary-sheet, .summary-empty');
}
const rows = () => frame.locator('.summary-sheet li').evaluateAll((items) => items.map((item) => item.innerText.replace(/\s+/g, ' ')));

test('without highlights it says how to make them', async () => {
  await openSummary();
  assert.match(await frame.innerText('.summary-empty'), /Nothing is highlighted yet/);
  assert.equal(await frame.locator('.summary-dialog .button').count(), 1);
  await t.page.keyboard.press('Enter');
  await frame.waitForSelector('.summary-dialog', { state: 'detached' });
});

test('new marks: exactly the words that were selected, over lines, with their colour', async () => {
  await frame.click('button[data-tool=highlight]');
  const words = await frame.evaluate(() => [...document.querySelectorAll('.page[data-page-number="1"] .textLayer > span')].map((span) => span.textContent));
  await markText([3, 0], [4, 0.999]);
  await t.page.keyboard.press('Escape'); // Let go of it, or the colour would be for this one.
  await frame.click('.swatches [aria-label=Pink]');
  await markText([7, 0], [7, 0.999]);
  await t.page.keyboard.press('u');
  await markText([9, 0], [9, 0.999]);
  await t.page.keyboard.press('k');
  await markText([11, 0], [11, 0.999]);
  const marks = await collected();
  assert.deepEqual(brief(marks), [
    [1, 'highlight', 'Yellow', `${words[3]} ${words[4]}`],
    [1, 'highlight', 'Pink', words[7]],
    [1, 'underline', 'Red', words[9]],
    [1, 'strike', 'Red', words[11]],
  ]);
});

test('a drawing on the page does no harm, and only counts when it has a note', async () => {
  const count = (await collected()).length;
  await frame.evaluate(() => viewer.tools.use('box'));
  await frame.waitForSelector('.page[data-page-number="1"] .annotationEditorLayer.inkEditing');
  const { x, y } = await line(6); // In sight.
  await selectText(t, [x + 20, y], [x + 120, y + 60]);
  await until(frame, 'the box', () => [...viewer.tools.ui.getEditors(0)].some(({ editorType }) => editorType === 'ink'));
  assert.equal((await collected()).length, count);
  await frame.evaluate(() => ([...viewer.tools.ui.getEditors(0)].find(({ editorType }) => editorType === 'ink').comment = 'Look here'));
  const { note, page } = (await collected()).find(({ kind }) => kind === 'note');
  assert.deepEqual([note, page], ['Look here', 1]);
  await openSummary();
  assert.ok((await rows()).includes('1 Look here'));
  await t.page.keyboard.press('Escape');
  await t.page.keyboard.press('Control+z');
  await until(frame, 'the box to go', () => ![...viewer.tools.ui.getEditors(0)].some(({ editorType }) => editorType === 'ink'));
  await frame.click('button[data-tool=select]');
});

test('after saving and reopening they say the same, and changes since then count', async () => {
  const fresh = brief(await collected());
  await save(t, frame);
  await t.page.keyboard.press('Control+w');
  await openWith(t, 'report.pdf');
  frame = await t.frame();
  assert.deepEqual(brief(await collected()), fresh);
  // One gets another colour, one goes.
  await frame.click('button[data-tool=highlight]');
  await until(frame, 'the marks to be editable', () => [...viewer.tools.ui.getEditors(0)].length === 4);
  const click = async (number) => {
    const { x, y, width, height } = await line(number);
    await t.page.mouse.click(x + width / 2, y + height / 2);
    await until(frame, 'the mark to be selected', () => document.querySelector('.selectedEditor'));
  };
  await click(7);
  await frame.click('#strip .swatches [aria-label=Green]');
  await until(frame, 'the change', () => viewer.dirty);
  await t.page.keyboard.press('Escape');
  await click(3);
  await t.page.keyboard.press('Delete');
  assert.deepEqual(brief(await collected()), [[1, 'highlight', 'Green', fresh[1][3]], fresh[2], fresh[3]]);
  await frame.click('button[data-tool=select]');
});

test('marks from other programs, in the order you read them', async () => {
  await openWith(t, 'studied.pdf');
  frame = await t.frame();
  assert.deepEqual(brief(await collected()), [
    [1, 'highlight', 'Pink', 'Osmosis', 'Learn this\nby heart'],
    [1, 'highlight', 'Yellow', 'movement of water through a membrane'],
    [1, 'underline', 'Red', 'raisin'],
    [1, 'note', 'Yellow', 'Will this be on the exam?'],
    [1, 'highlight', 'Pink', 'Diffusion'],
    [1, 'strike', 'Red', 'at all'],
    [2, 'highlight', 'Yellow', 'three'],
    [2, 'highlight', 'Yellow', 'Right one'],
    [3, 'highlight', 'Yellow', 'words'],
    [4, 'highlight', 'Yellow', 'units'],
    [4, 'highlight', 'Pink'],
  ]);
});

test('the sheet lists everything with its page, and a page number takes you there', async () => {
  await openSummary();
  const list = await rows();
  assert.equal(list.length, 10); // Without the words that were struck out.
  assert.deepEqual(list.slice(0, 4), ['1 Osmosis Learn this by heart', '1 movement of water through a membrane', '1 raisin', '1 Will this be on the exam? (Teacher)']);
  assert.match(await frame.innerText('.summary-sheet .source'), /9 highlights and 2 notes from studied\.pdf/);
  // What has no text is shown as a picture.
  const picture = await frame.locator('.summary-sheet li:last-child img').evaluate(async (image) => {
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
    const ink = canvas.getContext('2d');
    ink.drawImage(image, 0, 0);
    return [...ink.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data];
  });
  assert.deepEqual(picture, [221, 34, 34, 255]);
  await frame.click('.summary-sheet .page-stamp:text-is("3")');
  await frame.waitForSelector('.summary-dialog', { state: 'detached' });
  await until(frame, 'page 3', () => viewer.pdfViewer.currentPageNumber === 3);
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
});

test('by colour, with titles of your own that are kept', async () => {
  await openSummary();
  await frame.click('[data-way=colour]');
  const headings = () => frame.locator('.summary-sheet h2').evaluateAll((all) => all.map((one) => one.firstElementChild?.value || one.firstElementChild?.placeholder || one.innerText));
  assert.deepEqual(await headings(), ['Yellow', 'Pink', 'Underlined in red', 'Other notes']);
  await frame.fill('.group-name >> nth=0', 'Definitions');
  await t.page.keyboard.press('Tab');
  await frame.click('[data-way=page]');
  await frame.click('[data-way=colour]');
  assert.deepEqual((await headings())[0], 'Definitions');
  await t.page.keyboard.press('Escape');
  await frame.waitForSelector('.summary-dialog', { state: 'detached' });
  await openSummary(); // The order is remembered as well.
  assert.deepEqual((await headings())[0], 'Definitions');
});

test('copying gives Word a layout, and other programs plain text', async () => {
  await frame.evaluate(() => {
    navigator.clipboard.write = async ([item]) => {
      window.copied = {};
      for (const type of item.types) window.copied[type] = await (await item.getType(type)).text();
    };
  });
  await frame.click('.summary-dialog .button:text-is("Copy")');
  await frame.waitForSelector('.summary-dialog .button:text-is("Copied")');
  const copied = await frame.evaluate(() => window.copied);
  assert.match(copied['text/plain'], /^studied\nStudy summary, .+\n\nDefinitions\n1\tmovement of water through a membrane\n2\tthree\n/);
  assert.match(copied['text/html'], /<h2>Definitions<\/h2><p style="[^"]+"><span style="background-color: rgb\(255 255 0\)">&nbsp;1&nbsp;<\/span> movement of water/);
  assert.match(copied['text/html'], /<i>Will this be on the exam\? \(Teacher\)<\/i>/);
  assert.doesNotMatch(copied['text/html'], /blob:|<img/);
});

test('saved as a PDF with real text, which you can open right away', async () => {
  const out = t.doc('studied, study summary.pdf');
  await t.app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async (_win, options) => {
      global.offered = options.defaultPath;
      return { canceled: false, filePath };
    };
  }, out);
  await frame.click('.summary-dialog .primary');
  await frame.waitForSelector('.summary-dialog', { state: 'detached' });
  assert.equal(await t.app.evaluate(() => global.offered), out);
  const { pages, info, outline } = await inspect(out);
  assert.equal(info.Title, 'studied, study summary');
  assert.match(pages[0].text.replace(/\s+/g, ' '), /studied Study summary, .+ Definitions 1 movement of water through a membrane 2 three 2 Right one .+ Pink 1 Osmosis Learn this by heart/);
  assert.deepEqual(outline[0].items.map(({ title }) => title), ['Definitions', 'Pink', 'Underlined in red', 'Other notes']);
  assert.equal(await t.page.title(), 'Blad');
  assert.equal(await t.page.locator('#print-area > *').count(), 0);
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  await frame.click('#toast button');
  await t.page.waitForSelector('.tab.active:has-text("study summary")');
  frame = await t.frame();
  // Made again while it is open: you see the new one.
  await fs.copyFile(t.doc('locked.pdf'), out);
  await t.page.click('.tab:has-text("studied.pdf") .tab-name');
  frame = await t.frame();
  await openSummary();
  await frame.click('.summary-dialog .primary');
  await frame.waitForSelector('.summary-dialog', { state: 'detached' });
  await frame.click('#toast button');
  await t.page.waitForSelector('.tab.active:has-text("study summary")');
  assert.equal(await t.page.locator('.tab').count(), 3);
  frame = await t.frame();
  assert.equal(await frame.evaluate(() => viewer.doc.numPages), 1);
});

test('a summary never replaces the document it was made of', async () => {
  await t.page.click('.tab:has-text("studied.pdf") .tab-name');
  frame = await t.frame();
  await t.answer('save', t.doc('STUDIED.pdf')); // Windows makes no difference between large and small letters.
  await openSummary();
  await frame.click('.summary-dialog .primary');
  await frame.waitForSelector('dialog[open]:has-text("This would replace STUDIED.pdf itself")');
  await frame.click('dialog[open] .button:text-is("OK")');
  assert.equal(await frame.locator('.summary-dialog').count(), 1); // Another name can be chosen right away.
  assert.equal((await inspect(t.doc('studied.pdf'))).pages.length, 4);
  await t.page.keyboard.press('Escape');
  t.problems.length = 0; // It was logged, as it should be.
});

test('a note from another program opens with its text, clear of the buttons of its mark', async () => {
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await until(frame, 'page 1', () => document.querySelector('.page[data-page-number="1"] .textLayer .endOfContent'));
  await frame.click('button[data-tool=highlight]');
  await until(frame, 'the marks', () => [...viewer.tools.ui.getEditors(0)].length === 3 && document.querySelector('.annotationCommentButton:not(.hidden)'));
  await frame.waitForTimeout(300);
  const { x, y, height } = await line(0);
  await t.page.mouse.click(x + 20, y + height / 2);
  await until(frame, 'the mark to be selected', () => document.querySelector('.selectedEditor .editToolbar'));
  await frame.click('.annotationCommentButton:not(.hidden)');
  assert.match(await frame.innerText('.note-popup'), /Learn this\s+by heart/);
  const [buttons, note] = [await frame.locator('.selectedEditor .editToolbar').boundingBox(), await frame.locator('.note-popup').boundingBox()];
  assert.ok(note.y >= buttons.y + buttons.height, JSON.stringify([buttons, note]));
  await frame.click('.note-popup button');
  assert.equal(await frame.inputValue('.note-dialog textarea'), 'Learn this\nby heart');
  await t.page.keyboard.press('Escape');
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  await frame.click('button[data-tool=select]');
});

test('looking through a long document can be stopped', async () => {
  await openWith(t, 'long.pdf');
  frame = await t.frame();
  await frame.evaluate(() => {
    const { doc } = viewer;
    const getPage = doc.getPage.bind(doc);
    doc.getPage = async (number) => {
      if (number > 100 && !window.goOn) await new Promise((resolve) => setTimeout(resolve, 50));
      return getPage(number);
    };
    document.querySelector('#summary').click();
  });
  await until(frame, 'the count', () => /page \d+ of 600/.test(document.querySelector('.summary-status')?.textContent));
  await t.page.keyboard.press('Escape');
  await frame.waitForSelector('.summary-dialog', { state: 'detached' });
  await frame.evaluate(() => {
    window.goOn = true;
    document.querySelector('#summary').click();
  });
  await frame.waitForSelector('.summary-empty', { timeout: 15_000 });
  await t.page.keyboard.press('Escape');
  assert.equal(await frame.locator('.word-bench').count(), 0);
  await settled(frame);
  assert.deepEqual(t.problems, []);
});

test('difficult spots: doubled words, stacked signs, a large picture and long page names', async () => {
  await openWith(t, 'material.pdf');
  frame = await t.frame();
  const marks = await collected();
  assert.deepEqual(marks.map(({ text, dark }) => [text, dark]), [['Shadow title', false], ['vn2', true], ['', false]]);
  await openSummary();
  if (await frame.locator('[data-way=page][aria-checked=false]').count()) await frame.click('[data-way=page]');
  const look = await frame.evaluate(async () => {
    const image = document.querySelector('.summary-sheet img');
    await image.decode();
    const { width, height } = image.getBoundingClientRect();
    return {
      ratio: width / height / (image.naturalWidth / image.naturalHeight),
      height,
      apart: [...document.querySelectorAll('.summary-sheet li')].every((item) => item.firstElementChild.getBoundingClientRect().right <= item.lastElementChild.getBoundingClientRect().left),
      readable: getComputedStyle(document.querySelector('.page-stamp.dark')).color,
    };
  });
  assert.ok(Math.abs(look.ratio - 1) < 0.02 && look.height <= 422, JSON.stringify(look));
  assert.equal(look.apart, true);
  assert.equal(look.readable, 'rgb(255, 255, 255)');
  // The order can be chosen with the arrow keys.
  await frame.focus('[data-way=page]');
  await t.page.keyboard.press('ArrowRight');
  assert.deepEqual(await frame.evaluate(() => [document.activeElement.dataset.way, document.activeElement.ariaChecked]), ['colour', 'true']);
  await t.page.keyboard.press('ArrowLeft');
  assert.equal(await frame.getAttribute('[data-way=page]', 'aria-checked'), 'true');
  await t.page.keyboard.press('Escape');
});

test('a passage that runs on to the next page is marked on both, as one step', async () => {
  const passage = async () => {
    await frame.evaluate(() => {
      const container = document.querySelector('#container');
      container.scrollTop = document.querySelector('.page[data-page-number="2"]').offsetTop - 300;
    });
    await until(frame, 'both pages', () => [1, 2].every((page) => document.querySelector(`.page[data-page-number="${page}"] .textLayer .endOfContent`)));
    const [a, b] = [await frame.locator('.page[data-page-number="1"] .textLayer > span:text-is("This passage starts at the bottom")').boundingBox(), await line(0, 2)];
    await selectText(t, [a.x + 1, a.y + a.height / 2], [b.x + b.width - 1, b.y + b.height / 2]);
  };
  const said = async () => (await collected()).filter(({ text, page }) => page === 2 || text.startsWith('This')).map(({ page, kind, text, note }) => [page, kind, text, note]);
  const both = (kind, note = '') => [[1, kind, 'This passage starts at the bottom', ''], [2, kind, 'and goes on at the top.', note]];
  await frame.evaluate(() => viewer.tools.use('marker'));
  await until(frame, 'the highlighter', () => viewer.tools.current === 'highlight');
  await passage();
  assert.deepEqual(await said(), both('highlight'));
  await t.page.keyboard.press('Escape');
  await t.page.keyboard.press('Control+z');
  assert.deepEqual(await said(), []);
  await t.page.keyboard.press('Control+y');
  assert.deepEqual(await said(), both('highlight'));
  await t.page.keyboard.press('Control+z');
  await frame.evaluate(() => viewer.tools.use('underline'));
  await passage();
  assert.deepEqual(await said(), both('underline'));
  await t.page.keyboard.press('Escape');
  await t.page.keyboard.press('Control+z');
  // With the buttons under selected text. They are where the passage ends.
  await frame.evaluate(() => viewer.tools.use('select'));
  await until(frame, 'no tool', () => viewer.tools.current === 'select');
  await passage();
  await frame.click('.page[data-page-number="2"] .textLayer .editToolbar .commentButton');
  await frame.locator('.note-dialog').waitFor();
  await t.page.keyboard.type('Over two pages');
  await frame.click('.note-dialog .primary');
  await until(frame, 'the note', () => viewer.dirty);
  assert.deepEqual(await said(), both('highlight', 'Over two pages'));
  await save(t, frame);
  const { pages } = await inspect(t.doc('material.pdf'));
  assert.deepEqual(pages.map(({ annotations }) => annotations.filter(({ subtype }) => subtype === 'Highlight').length), [3, 1]);
});
