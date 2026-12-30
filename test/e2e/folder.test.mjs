// Search a folder: what is found, that a result leads to the right place, and that nothing is left running.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { report } from './fixtures.mjs';
import { until } from './helpers.mjs';
import { thickScan } from './scans.mjs';

let t;
let course;

/** Lines of text for each page. `labels` numbers the pages i, ii, iii. */
async function notes(pages, { labels } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([595, 842]);
    lines.forEach((line, index) => page.drawText(line, { x: 56, y: 780 - index * 60, size: 12, font }));
  }
  if (labels) doc.catalog.set(PDFName.of('PageLabels'), doc.context.obj({ Nums: [0, { S: 'r' }] }));
  return doc.save();
}

const put = async (name, data) => {
  await fs.mkdir(path.dirname(path.join(course, name)), { recursive: true });
  await fs.writeFile(path.join(course, name), data);
};

before(async () => {
  t = await launch();
  course = path.join(t.dir, 'docs', 'course');
  for (const name of ['long.pdf', 'locked.pdf', 'broken.pdf', 'not-a-pdf.pdf']) await put(name, await fs.readFile(t.doc(name)));
  await put('report.pdf', await report(12));
  await put('Week 2/notes.pdf', await notes([['Osmosis is how water moves.', 'The cafe stays open.'], ['Nothing to see here.'], ['osmosis, osmosis and more osmosis'], ['Reverse osmo-', 'sis is another thing.']], { labels: true }));
  await put('Week 10/later.pdf', await notes([['Filler page'], ['A note on osmosis and the café.']]));
  await put('scan.pdf', await thickScan(1));
});
after(() => t?.stop());

const press = (key) => t.page.keyboard.press(key);
const field = '.folder-search input[type=search]';
const status = () => t.page.textContent('.folder-status');
const wait = (text) => t.page.waitForFunction((text) => document.querySelector('.folder-status').textContent.includes(text), text, { timeout: 30_000 });
const headings = () => t.page.$$eval('.found-file h3 strong', (all) => all.map((node) => node.textContent));
const linesOf = (name) => t.page.$$eval(`.found-file:has(h3 strong:text-is("${name}")) .found-line`, (all) => all.map((line) => line.textContent));
const line = (file, page) => `.found-file:has(h3 strong:text-is("${file}")) .found-line:has(.found-page:text-is("p. ${page}"))`;
const closed = () => t.page.waitForSelector('.folder-search', { state: 'hidden' });
const focused = () => t.page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent);
const openDialog = async () => {
  await press('Control+Shift+F');
  await t.page.waitForSelector('.folder-search[open]');
};
/** Type the words and wait until the whole folder is read. */
async function search(words) {
  await t.page.fill(field, words);
  await press('Enter');
  await t.page.waitForFunction((words) => {
    const text = document.querySelector('.folder-status').textContent;
    return /place/.test(text) || text.includes(`“${words}”`);
  }, words, { timeout: 30_000 });
}
/** The page on screen and the text of the match that is selected. */
async function selected(frame, page) {
  await until(frame, `the match on page ${page}`, (page) => {
    const mark = document.querySelector(`.page[data-page-number="${page}"] .highlight.selected`);
    if (!mark) return false;
    const box = mark.getBoundingClientRect();
    const view = document.querySelector('#container').getBoundingClientRect();
    return viewer.pdfViewer.currentPageNumber === page && box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
  }, page);
  return frame.evaluate(() => [...document.querySelectorAll('.highlight.selected')].map((node) => node.textContent).join(''));
}

test('the button opens a window that first asks for a folder', async () => {
  await t.page.click('#search-folder');
  await t.page.waitForSelector('.folder-search[open]');
  assert.ok(await t.page.isHidden(field));
  assert.equal(await t.page.textContent('.where-name'), 'No folder chosen');
  await t.answer('open', [course]);
  await t.page.click('.folder-where button');
  await t.page.waitForSelector(field);
  assert.equal(await t.page.textContent('.where-name'), 'course');
  assert.equal(await t.page.getAttribute('.folder-where button', 'title'), course);
});

test('results come per file and page, in natural order, with the words around', async () => {
  await t.page.fill(field, 'o');
  await t.page.waitForTimeout(600);
  assert.equal(await status(), '');
  await t.page.fill(field, 'osmosis'); // Searches by itself after typing stops.
  await wait('places');
  assert.equal(await status(), '6 places in 2 of 8 files');
  assert.equal(await t.page.textContent('.folder-search [role=status]'), '6 places in 2 of 8 files');
  assert.deepEqual(await headings(), ['notes.pdf', 'later.pdf']);
  assert.deepEqual(await t.page.$$eval('.found-folder', (all) => all.map((node) => node.textContent)), ['Week 2', 'Week 10']);
  const lines = await linesOf('notes.pdf');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^p\. iOsmosis is how water moves/);
  assert.match(lines[1], /^p\. iii.*3×$/);
  assert.match(lines[2], /Reverse osmosis is another thing/); // Split over two lines in the file.
  assert.equal(await t.page.textContent(`${line('later.pdf', '2')} mark`), 'osmosis');
  assert.match(await t.page.getAttribute(line('later.pdf', '2'), 'aria-label'), /^later\.pdf, page 2: A note on osmosis/);
  const quiet = await t.page.$$eval('.folder-rest summary', (all) => all.map((node) => node.textContent));
  assert.deepEqual(quiet, ['1 scan without text. Open one and choose More > Make scans searchable.', '1 file with a password', '2 files that couldn’t be read']);
  await t.page.click('.folder-rest summary >> nth=2');
  assert.deepEqual(await t.page.$$eval('.folder-rest details >> nth=2 >> li', (all) => all.map((node) => node.textContent)), ['broken.pdf', 'not-a-pdf.pdf']);
});

test('accents, whole words and words that are not there', async () => {
  await search('cafe');
  assert.deepEqual(await t.page.$$eval('.found-text mark', (all) => all.map((node) => node.textContent)), ['cafe', 'café']);
  await t.page.check('.folder-query input[type=checkbox]');
  await t.page.fill(field, 'osmo');
  await press('Enter');
  await wait('isn’t in these PDFs');
  assert.equal(await status(), '“osmo” isn’t in these PDFs.');
  await t.page.uncheck('.folder-query input[type=checkbox]');
});

test('a long file shows 20 pages, and the rest on request', async () => {
  await search('chapter');
  assert.equal((await linesOf('long.pdf')).length, 20);
  await t.page.click('.found-more:text("and 580 more pages")');
  assert.equal((await linesOf('long.pdf')).length, 600);
  assert.equal(await focused(), await t.page.getAttribute(line('long.pdf', '21'), 'aria-label'));
});

test('a click opens the file on that page with the match selected', async () => {
  await search('osmosis');
  await t.page.click(line('notes.pdf', 'iii'));
  await closed();
  const frame = await t.frame();
  assert.equal(await selected(frame, 3), 'osmosis');
  assert.equal(await frame.inputValue('#findbar input[type=search]'), 'osmosis');
  assert.equal(await frame.textContent('#findbar output'), '2 of 5');
});

test('the window keeps its results, and the next one goes to the file that is open', async () => {
  await openDialog();
  assert.equal(await status(), '6 places in 2 of 8 files');
  assert.match(await focused(), /^notes\.pdf, page iii/);
  await press('ArrowDown');
  await press('Enter');
  await closed();
  const frame = await t.frame();
  assert.equal(await selected(frame, 4), 'osmo-sis'); // The word that is split over two lines.
  assert.equal(await t.page.$$eval('.tab', (all) => all.length), 1);
  // The same place once more, after reading elsewhere.
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await openDialog();
  await t.page.click(line('notes.pdf', 'iii'));
  assert.equal(await selected(frame, 3), 'osmosis');
});

test('a file opens on the result, not where it was left', async () => {
  await openDialog();
  await t.page.click(line('later.pdf', '2'));
  let frame = await t.frame();
  assert.equal(await selected(frame, 2), 'osmosis');
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.waitForTimeout(1000); // Remembered.
  await press('Control+w');
  await openDialog();
  await t.page.click(line('later.pdf', '2'));
  frame = await t.frame();
  assert.equal(await selected(frame, 2), 'osmosis');
});

test('side by side: a result takes its half, and a hidden tab comes forward', async () => {
  await press('F8');
  await t.page.click('.choices button:has-text("notes.pdf")');
  await t.page.waitForSelector('.frames iframe.shown');
  await openDialog();
  await t.page.click(line('notes.pdf', 'i'));
  const frame = await t.frame();
  assert.equal(await frame.evaluate(() => frameElement.title), 'notes.pdf');
  assert.equal(await selected(frame, 1), 'Osmosis');
  assert.equal(await t.page.$$eval('.frames iframe.shown, .frames iframe.active', (all) => all.length), 2);
  await press('F8');
});

test('keys: the find bar takes its words along, arrows walk the results, Esc closes', async () => {
  let frame = await t.frame();
  await frame.fill('#findbar input[type=search]', 'water');
  await frame.click('.folder-link');
  await t.page.waitForSelector('.folder-search[open]');
  await wait('place');
  assert.equal(await t.page.inputValue(field), 'water');
  await t.page.focus(field);
  await press('ArrowDown');
  assert.match(await focused(), /^notes\.pdf, page i:/);
  await press('ArrowUp');
  assert.equal(await t.page.evaluate(() => document.activeElement.type), 'search');
  await press('Escape'); // Closes at once, the field keeps its words.
  await closed();
  await openDialog();
  assert.equal(await t.page.inputValue(field), 'water');
  await press('Escape');
  await closed();
  frame = await t.frame();
  assert.ok(await frame.evaluate(() => document.hasFocus()));
  await press('F1');
  await frame.waitForSelector('dialog[open] dt:text("Search a folder")');
  await press('Escape');
});

test('typing on stops the search, and a changed folder is seen by the next one', async () => {
  await openDialog();
  await t.page.fill(field, 'chapter');
  await press('Enter');
  await t.page.fill(field, 'osmosis');
  await wait('6 places in 2 of');
  assert.deepEqual(await headings(), ['notes.pdf', 'later.pdf']);
  await put('Week 1/new.pdf', await notes([['A new page on osmosis.']]));
  await fs.rm(path.join(course, 'Week 10'), { recursive: true });
  await put('Week 2/notes.pdf', await notes([['Only one osmosis now.']]));
  await press('Enter');
  await wait('2 places');
  assert.deepEqual(await headings(), ['new.pdf', 'notes.pdf']);
  await press('Escape');
});

test('closing while it searches stops it, and opening goes on', async () => {
  for (let number = 0; number < 100; number++) await put(`many/${number}.pdf`, await notes([['Small file', `number ${number}`], [number % 10 ? 'plain' : 'a needle here']]));
  const workers = t.page.workers().length; // Those of the open documents.
  await openDialog();
  await t.page.fill(field, 'needle');
  // The longest the window stood still while searching.
  await t.page.evaluate(() => {
    let last = performance.now();
    window.longest = 0;
    const tick = (now) => {
      window.longest = Math.max(window.longest, now - last);
      last = now;
      if (!window.measured) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const started = Date.now();
  await press('Enter');
  await wait('10 places');
  const took = Date.now() - started;
  const longest = await t.page.evaluate(() => ((window.measured = true), window.longest));
  console.log(`searched ${await status()} in ${took} ms, longest frame ${longest.toFixed(0)} ms`);
  assert.ok(longest < 500, String(longest));
  const names = await headings();
  assert.deepEqual(names, [...names].sort((a, b) => parseInt(a) - parseInt(b)));
  await search('number'); // From memory.
  assert.match(await status(), /100 places in 100 of/);
  // Fresh files, so there is something to stop.
  for (let number = 0; number < 100; number++) await put(`more/${number}.pdf`, await notes([['Another needle']]));
  await press('Enter');
  await t.page.waitForFunction(() => /Searching… \d+ of/.test(document.querySelector('.folder-status').textContent));
  await press('Escape');
  await closed();
  await t.page.waitForTimeout(1500);
  await openDialog();
  await wait('places');
  await press('Escape');
  await t.page.waitForTimeout(500);
  assert.equal(t.page.workers().length, workers);
});

test('unsaved changes and full screen are no obstacle', async () => {
  await t.app.evaluate(({ BrowserWindow }) => {
    const [win] = BrowserWindow.getAllWindows();
    win.setFullScreen = (on) => win.emit(on ? 'enter-full-screen' : 'leave-full-screen');
  });
  const frame = await t.frame();
  await press('F11');
  await t.page.waitForSelector('body.fullscreen');
  await press('Control+Shift+F');
  await t.page.waitForSelector('.folder-search[open]');
  await t.page.waitForSelector('body:not(.fullscreen)');
  await search('osmosis');
  await t.page.click(line('new.pdf', '1'));
  const next = await t.frame();
  assert.equal(await selected(next, 1), 'osmosis');
  assert.ok(await frame.evaluate(() => !document.body.classList.contains('presenting')));
});

test('a narrow window still holds it all', async () => {
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(480, 400));
  await t.page.waitForFunction(() => innerWidth < 500);
  await t.page.click('#home-button');
  assert.ok(await t.page.isVisible('#search-folder'));
  await openDialog();
  const fits = await t.page.$eval('.folder-search', (dialog) => {
    const box = dialog.getBoundingClientRect();
    const inside = [...dialog.querySelectorAll('.folder-where button, input, .actions button, .folder-scroll')].every((node) => {
      const own = node.getBoundingClientRect();
      return own.left >= box.left && own.right <= box.right && own.bottom <= box.bottom && own.height > 10;
    });
    return box.left >= 0 && box.bottom <= innerHeight && dialog.scrollHeight <= dialog.clientHeight + 1 && inside;
  });
  assert.ok(fits);
  await press('Escape');
});

test('the folder is remembered after a restart, and nothing went wrong', async () => {
  assert.deepEqual(t.problems, []);
  await t.app.evaluate(({ app }) => app.quit()).catch(() => {});
  t = await launch([], { from: t.dir });
  await openDialog();
  assert.equal(await t.page.textContent('.where-name'), 'course');
  await search('osmosis');
  assert.deepEqual(await headings(), ['new.pdf', 'notes.pdf']);
  assert.deepEqual(t.problems, []);
});

/** Another folder to search, picked like the user would. */
async function another(name, files) {
  const folder = path.join(t.dir, 'docs', name);
  await fs.mkdir(folder, { recursive: true });
  for (const [file, data] of Object.entries(files)) await fs.writeFile(path.join(folder, file), data);
  await t.answer('open', [folder]);
  if (!(await t.page.$('.folder-search[open]'))) await openDialog();
  await t.page.fill(field, '');
  await t.page.click('.folder-where button');
  await t.page.waitForFunction((name) => document.querySelector('.where-name').textContent === name, name);
  return folder;
}
const unsearched = () => t.page.$$eval('.folder-rest details', (all) => all.map((node) => node.textContent));

test('a folder that was away is looked for again with Enter', async () => {
  const folder = await another('stick', { 'a.pdf': await notes([['A zebra.']]) });
  await fs.rename(folder, `${folder} away`);
  await t.page.fill(field, 'zebra');
  await press('Enter');
  await wait('can’t open this folder');
  await fs.rename(`${folder} away`, folder);
  await press('Enter');
  await wait('1 place');
});

test('closing right after typing does not leave the results of other words', async () => {
  await t.page.fill(field, 'giraffe');
  await press('Escape');
  await openDialog();
  await wait('“giraffe” isn’t');
  await t.page.fill(field, 'x'.repeat(500));
  await press('Enter');
  await wait('isn’t in these PDFs');
  assert.ok((await status()).length < 100);
});

test('a shortcut pressed straight after Esc is not lost in the closed window', async () => {
  await press('Escape');
  await closed();
  // On the home screen with nothing focused, closing gives the focus to nothing else.
  await t.page.click('#home-button');
  await t.page.evaluate(() => document.activeElement.blur());
  await openDialog();
  const open = await t.page.evaluate((field) => {
    const input = document.querySelector(field);
    input.focus();
    const key = (target, init) => target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    key(input, { key: 'Escape' });
    key(document.activeElement, { key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true });
    return Boolean(document.querySelector('.folder-search[open]'));
  }, field);
  assert.ok(open);
});

test('files that were held or removed while searching are told as such, and held ones are tried again', async () => {
  await another('busy', { 'free.pdf': await notes([['A zebra.']]), 'held.pdf': await notes([['A zebra.']]), 'removed.pdf': await notes([['A zebra.']]) });
  await t.app.evaluate(() => {
    const files = process.mainModule.require('node:fs/promises');
    const readFile = (globalThis.readFileBefore = files.readFile);
    files.readFile = async (file, ...rest) => {
      const code = String(file).endsWith('held.pdf') ? 'EBUSY' : String(file).endsWith('removed.pdf') ? 'ENOENT' : null;
      if (code) throw Object.assign(new Error(code), { code });
      return readFile(file, ...rest);
    };
  });
  await search('zebra');
  assert.deepEqual(await unsearched(), ['1 file that couldn’t be readheld.pdf', '1 file moved or deleted during the searchremoved.pdf']);
  await t.app.evaluate(() => (process.mainModule.require('node:fs/promises').readFile = globalThis.readFileBefore));
  await press('Enter');
  await wait('3 places in 3 of 3 files');
});

test('a file that never gets read is given up, and the others are still searched', async () => {
  const stuck = Buffer.concat([Buffer.from(await notes([['A zebra.']])), Buffer.from('\n%never-answered')]);
  const good = await notes([['A zebra.']]);
  await another('slow', { 'a.pdf': stuck, 'b.pdf': good, 'c.pdf': good, 'd.pdf': good });
  // The worker of PDF.js never hears of the first file.
  await t.page.evaluate(async () => {
    (await import('/folder-search.js')).limit.ms = 1500;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      const data = message?.action === 'GetDocRequest' && message.data.data;
      if (data && new TextDecoder('latin1').decode(data).includes('never-answered')) return;
      return post.call(this, message, ...rest);
    };
  });
  const workers = t.page.workers().length;
  await search('zebra');
  await wait('3 places in 3 of 4 files');
  assert.deepEqual(await unsearched(), ['1 file that couldn’t be reada.pdf']);
  await t.page.waitForTimeout(500);
  assert.equal(t.page.workers().length, workers);
});

test('a result the find bar cannot mark still opens on its page', async () => {
  // For the folder, _ ends a word. For the find bar it doesn't.
  await another('words', { 'under.pdf': await notes([['Filler'], ['the file_name here'], ['name alone']]) });
  await t.page.check('.folder-query input[type=checkbox]');
  await search('name');
  await t.page.click(line('under.pdf', '2'));
  const frame = await t.frame();
  await until(frame, 'the find bar to give up', () => document.querySelector('#findbar').hidden);
  await frame.waitForTimeout(500);
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentPageNumber), 2);
  assert.deepEqual(t.problems, []);
});
