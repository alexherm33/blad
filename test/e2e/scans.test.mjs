import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { inspect, openWith, save, scribble, selectText, until } from './helpers.mjs';
import { DUTCH, ENGLISH, START, lockedScan, scan, thickScan, tilted } from './scans.mjs';

let t, frame;
const asked = [];
before(async () => {
  t = await launch();
  t.app.context().on('request', (request) => asked.push(request.url()));
  for (const [name, make] of Object.entries({ 'scan.pdf': scan, 'thick.pdf': thickScan, 'locked-scan.pdf': lockedScan, 'crooked.pdf': () => tilted([-8, 3, 8]) })) await fs.writeFile(t.doc(name), await make());
});
after(() => t?.stop());

const find = async (text) => {
  await t.page.keyboard.press('Control+f');
  await frame.fill('.findbar input[type=search]', text);
};
const results = (wanted) => until(frame, `the result “${wanted}”`, (text) => document.querySelector('.findbar output').value === text, wanted);
const finished = () => frame.waitForFunction(() => document.querySelector('#job').hidden && /can now be searched/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'), null, { timeout: 40_000 });
const shot = async (name) => process.env.BLAD_SHOTS && t.page.screenshot({ path: `${process.env.BLAD_SHOTS}/${name}.png` });

test('the search bar says when pages are scans, and only then', async () => {
  await openWith(t, 'report.pdf');
  frame = await t.frame();
  await find('Chapter 3');
  await results('1 of 1');
  assert.equal(await frame.isHidden('.scan-hint'), true);
  await openWith(t, 'scan.pdf');
  frame = await t.frame();
  await find('offerte');
  await results('No matches');
  await frame.waitForSelector('.scan-hint');
});

test('scans become searchable, and a match lies on the word in the picture', async () => {
  await frame.click('.scan-hint button');
  await frame.waitForSelector('dialog[open] .languages');
  assert.match(await frame.textContent('dialog[open]'), /3 pages without searchable text/);
  for (const name of ['Dutch', 'English']) await frame.check(`dialog[open] label:has-text("${name}") input`);
  await frame.click('dialog[open] .primary');
  await finished();
  await results('1 of 1');
  assert.equal(await frame.isHidden('.scan-hint'), true, 'nothing is left to read');
  const match = await frame.locator('.page[data-page-number="1"] .textLayer .highlight').boundingBox();
  const page = await (await frame.$('.page[data-page-number="1"]')).boundingBox();
  const scale = page.width / 595.28;
  const [x, y] = [(match.x - page.x) / scale, (match.y - page.y) / scale];
  // “offerte” is on the second line, after “Hierbij ontvangt u de ”.
  assert.ok(x > START.x + 110 && x < START.x + 140, `x is ${x}`);
  assert.ok(y > START.y + START.step - START.size - 4 && y < START.y + START.step, `y is ${y}`);
});

test('more words, over a line and with accents, are found too', async () => {
  for (const [text, count] of [['één dakgoot en twee', '1 of 1'], ['een dakgoot', '1 of 1'], ['1.250,00', '1 of 1'], ['treasurer reported', '1 of 2'], ['Received 12 March', '1 of 1']]) {
    await find(text);
    await results(count);
  }
  await t.page.keyboard.press('Escape');
});

test('the text can be selected and copied from the picture', async () => {
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.waitForSelector('.page[data-page-number="1"] .textLayer .endOfContent', { state: 'attached' });
  await t.page.waitForTimeout(200);
  const [first, last] = await Promise.all(['Hierbij', 'één'].map((word) => frame.locator('.page[data-page-number="1"] .textLayer span', { hasText: word }).last().boundingBox()));
  await selectText(t, [first.x + 1, first.y + first.height / 2], [last.x + last.width - 1, last.y + last.height / 2]);
  assert.equal(await frame.evaluate(() => getSelection().toString().replaceAll('\r', '')), `${DUTCH[1]}\n${DUTCH[2]}`);
});

test('a highlight in the picture says what is under it, for the study summary', async () => {
  await frame.click('.textLayer .editToolbar .highlightButton'); // The two lines are still selected.
  await until(frame, 'the mark', () => [...viewer.tools.ui.getEditors(0)].length === 1);
  const said = await frame.evaluate(async () => (await (await import('/viewer/marks.js')).collectMarks(viewer.doc)).map(({ kind, text }) => [kind, text]));
  assert.deepEqual(said, [['highlight', `${DUTCH[1]} ${DUTCH[2]}`]]);
  await frame.click('button[data-tool=select]');
  await until(frame, 'reading', () => viewer.tools.current === 'select');
});

test('the saved file holds the text once, looks the same and is a normal PDF', async () => {
  await save(t, frame);
  const { pages } = await inspect(t.doc('scan.pdf'));
  assert.equal(pages.length, 4);
  assert.deepEqual(pages[0].lines, DUTCH);
  assert.deepEqual(pages[1].lines, ['Received 12 March', ...ENGLISH], 'the typed stamp is not there twice');
  assert.equal(pages[2].rotate, 90);
  assert.deepEqual(pages[2].lines, ENGLISH);
  assert.match(pages[3].text, /^Chapter 1/);
});

test('crooked paper is read as well, and a match still lies on its word', async () => {
  await openWith(t, 'crooked.pdf');
  frame = await t.frame();
  await frame.click('#more-menu');
  await frame.click('[role=menuitem]:has-text("Make scans searchable")');
  await frame.click('dialog[open] .primary');
  await finished();
  await find('Vandenbroucke');
  await results('1 of 3');
  await frame.waitForSelector('.page[data-page-number="1"] .textLayer .highlight');
  await shot('scan-crooked');
  const spot = await frame.evaluate(() => {
    const [match, page] = ['.textLayer .highlight', '.canvasWrapper'].map((part) => document.querySelector(`.page[data-page-number="1"] ${part}`).getBoundingClientRect());
    return [(match.left + match.right) / 2 - page.left, (match.top + match.bottom) / 2 - page.top].map((side) => (side / page.width) * 595.28);
  });
  // The middle of the word on straight paper, turned with the paper around its corner.
  const [x, y] = [START.x + 131, START.y + 5 * START.step - START.size * 0.3];
  const tilt = (-8 * Math.PI) / 180;
  const real = [x * Math.cos(tilt) - y * Math.sin(tilt), x * Math.sin(tilt) + y * Math.cos(tilt)];
  assert.ok(Math.hypot(spot[0] - real[0], spot[1] - real[1]) < 8, `the match is at ${spot}, the word at ${real}`);
  await save(t, frame);
  for (const { lines } of (await inspect(t.doc('crooked.pdf'))).pages) assert.deepEqual(lines, DUTCH);
  await t.page.keyboard.press('Escape');
});

test('it can be undone, also with a mark made in between', async () => {
  await openWith(t, 'locked-scan.pdf');
  frame = await (await t.page.waitForSelector('iframe.active')).contentFrame();
  await frame.fill('dialog[open] input[type=password]', 'letmein');
  await t.page.keyboard.press('Enter');
  frame = await t.frame();
  await scribble(t, frame);
  await frame.click('#more-menu');
  await frame.click('[role=menuitem]:has-text("Make scans searchable")');
  await frame.click('dialog[open] .primary');
  await finished();
  await find('dakgoot');
  await results('1 of 1');
  await save(t, frame);
  await assert.rejects(inspect(t.doc('locked-scan.pdf')), { name: 'PasswordException' });
  const saved = await inspect(t.doc('locked-scan.pdf'), 'letmein');
  assert.match(saved.pages[0].text, /dakgoot/);
  assert.ok(saved.pages[0].kinds.includes('Ink'), 'the mark is still there');
  await t.page.keyboard.press('Escape');
  await t.page.keyboard.press('Control+z');
  await until(frame, 'the undo', () => /Undone/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'));
  await find('dakgoot');
  await results('No matches');
  assert.equal(await frame.evaluate(() => viewer.dirty), true, 'undoing something that was saved is a change');
});

test('reading can be stopped, and what was read stays', async () => {
  await openWith(t, 'thick.pdf');
  frame = await t.frame();
  await frame.click('#more-menu');
  await frame.click('[role=menuitem]:has-text("Make scans searchable")');
  await frame.click('dialog[open] .primary');
  await until(frame, 'the first page', () => /^Read [1-9]/.test(document.querySelector('#job span').textContent));
  await shot('scan-progress');
  // The document stays usable meanwhile, but its pages can't change.
  await frame.click('#turn-right');
  await until(frame, 'the explanation', () => /still reading the scans/.test(document.querySelector('#toast').textContent));
  await frame.click('#job button');
  await finished();
  const count = Number((await frame.textContent('#toast')).match(/\d+/)[0]);
  assert.ok(count >= 1 && count < 12, `${count} pages were read`);
  const read = await frame.evaluate(async () => {
    let some = 0;
    for (let number = 1; number <= viewer.doc.numPages; number++) some += (await (await viewer.doc.getPage(number)).getTextContent()).items.length > 0;
    return some;
  });
  assert.equal(read, count);
});

test('stopping just as a page goes to the engine leaves no error behind', async () => {
  await frame.evaluate(() => {
    const { toBlob } = HTMLCanvasElement.prototype;
    // The picture of a page is packed right before it is sent, which takes a moment. Stop then.
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      HTMLCanvasElement.prototype.toBlob = toBlob;
      toBlob.apply(this, args);
      document.querySelector('#job button').click();
    };
  });
  await frame.click('#more-menu');
  await frame.click('[role=menuitem]:has-text("Make scans searchable")');
  await frame.click('dialog[open] .primary');
  await until(frame, 'the stop', () => /^Stopped|can now be searched/.test(document.querySelector('#toast').textContent) && document.querySelector('#job').hidden && !document.body.classList.contains('busy'));
  await t.page.waitForTimeout(1500); // The other engines finish drawing their pages.
  assert.deepEqual(t.problems, []);
});

test('a document can be closed while its scans are read', async () => {
  await frame.click('#more-menu');
  await frame.click('[role=menuitem]:has-text("Make scans searchable")');
  await frame.click('dialog[open] .primary');
  await frame.waitForSelector('#job:not([hidden])');
  await t.page.click('.tab.active .tab-close');
  await t.page.click('dialog[open] button:text("Don’t save")');
  await t.page.waitForFunction(() => !document.querySelector('.tab.active')?.textContent.includes('thick.pdf'));
});

test('nothing went over the internet, and nothing was logged as an error', () => {
  assert.ok(asked.some((url) => url.includes('/ocr/')));
  assert.deepEqual(asked.filter((url) => !/^(app:\/\/blad\/|blob:app:\/\/blad\/|data:)/.test(url)), []);
  assert.deepEqual(t.problems, []);
});
