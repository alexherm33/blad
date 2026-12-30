// Two documents side by side: which of them gets the keys and the mouse, and what stays when one goes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { launch } from './app.mjs';
import { PNG } from './fixtures.mjs';
import { drag, inspect, openWith, selectText, settled, until } from './helpers.mjs';

let t;
const press = (key) => t.page.keyboard.press(key);
const go = (name) => t.page.click(`.tab-name:text-is("${name}")`);
const cross = (name) => t.page.click(`.tab:has(.tab-name:text-is("${name}")) .tab-close`);
/** The tabs, with * for the one with the keys and + for the one shown beside it. */
const tabs = () => t.page.$$eval('.tab', (all) => all.map((tab) => tab.querySelector('.tab-name').textContent + (tab.classList.contains('active') ? '*' : tab.classList.contains('shown') ? '+' : '')));
/** What is on screen, from left to right. */
const seen = () => t.page.$$eval('.frames iframe', (all) =>
  all.filter((frame) => getComputedStyle(frame).visibility === 'visible')
    .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
    .map((frame) => frame.title + (frame.classList.contains('active') ? '*' : '')));
/** Within a pixel: an enlarged screen rounds. */
const narrowest = (width) => assert.ok(Math.abs(width - 360) <= 1, String(width));
const widths = () => t.page.$$eval('.frames iframe[data-side]', (all) => Object.fromEntries(all.map((frame) => [frame.dataset.side, Math.round(frame.getBoundingClientRect().width)])));
const questions = () => t.page.$$eval('dialog[open]', (all) => all.map((dialog) => dialog.querySelector('h2').textContent));
const frameOf = async (name) => (await t.page.$(`iframe[title="${name}"]`)).contentFrame();
const ready = (frame) => until(frame, 'the document', () => window.viewer?.doc && document.querySelector('#state').hidden && document.querySelector('.page[data-loaded="true"] .textLayer .endOfContent'));
const pageOf = (frame) => frame.evaluate(() => viewer.pdfViewer.currentPageNumber);
const tool = (frame) => frame.evaluate(() => viewer.tools.current);
const kinds = async (name) => (await inspect(t.doc(name))).pages[0].kinds.filter((kind) => kind !== 'Link' && kind !== 'Popup');
const closeWindow = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
const resize = async (width, height = 860) => {
  await t.app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), [width, height]);
  await t.page.waitForFunction((width) => Math.abs(innerWidth - width) < 24, width);
};
const zoom = async (frame, value) => {
  await frame.selectOption('#zoom', value);
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.waitForTimeout(300);
};
/** Start through the menu of the document in use, and pick the other one. */
async function beside(name) {
  const frame = await t.frame();
  await frame.click('#view-menu');
  await frame.click('.menu:popover-open button:has-text("Side by side")');
  await t.page.click(`.choices button:has-text("${name}")`);
  await t.page.waitForSelector('.frames iframe.shown');
}
/** Both halves, drawn. */
async function halves(left = 'one.pdf', right = 'two.pdf') {
  await go(left);
  await beside(right);
  const both = [await frameOf(left), await frameOf(right)];
  for (const frame of both) await ready(frame);
  await t.page.waitForTimeout(400); // The pages fit their half.
  return both;
}
/** Where the reader is: the page at the top, and how far down it, as a share of its height. */
const place = (frame) => frame.evaluate(() => {
  const top = document.querySelector('#container').getBoundingClientRect().top;
  const page = [...document.querySelectorAll('.page')].find((page) => page.getBoundingClientRect().bottom > top + 1);
  const box = page.getBoundingClientRect();
  return { page: Number(page.dataset.pageNumber), down: (top - box.top) / box.height };
});
async function samePlace(frame, was, what) {
  await frame.waitForTimeout(500);
  const now = await place(frame);
  assert.ok(now.page === was.page && Math.abs(now.down - was.down) < 0.03, `${what}: ${JSON.stringify(was)} became ${JSON.stringify(now)}`);
}

const FILES = ['one.pdf', 'two.pdf', 'three.pdf'];
before(async () => {
  t = await launch([]);
  // Don't take over the real screen: announce full screen without doing it.
  await t.app.evaluate(({ BrowserWindow }) => {
    const [win] = BrowserWindow.getAllWindows();
    win.setFullScreen = (on) => win.emit(on ? 'enter-full-screen' : 'leave-full-screen');
  });
});
after(() => t?.stop());
beforeEach(async () => {
  while (await t.page.$('dialog[open]')) await press('Escape');
  for (let left = (await tabs()).length; left; left--) {
    await t.page.click('.tab-close >> nth=0');
    await t.page.waitForFunction((count) => document.querySelector('dialog[open]') || document.querySelectorAll('.tab').length < count, left);
    if (await t.page.$('dialog[open]')) await t.page.click('dialog[open] button:text("Don’t save")');
    await t.page.waitForFunction((count) => document.querySelectorAll('.tab').length < count, left);
  }
  await resize(1280);
  await t.page.click('#home-button');
  await t.page.evaluate(() => window.blad.clearRecents()); // Or a file opens on the page it was left on.
  for (const name of FILES) await fs.copyFile(t.doc('report.pdf'), t.doc(name));
  await openWith(t, ...FILES);
  for (const name of FILES) await ready(await frameOf(name));
  await go('one.pdf');
});

test('starting: from the chooser with a tab, with the picker, and not at all', async () => {
  const frame = await t.frame();
  await press('F8');
  await t.page.waitForSelector('dialog[open] .choices');
  assert.deepEqual(await questions(), ['Which PDF goes on the right?']);
  assert.deepEqual(await t.page.locator('.choices button').allTextContents(), ['two.pdf', 'three.pdf']);
  await press('Escape');
  assert.deepEqual(await seen(), ['one.pdf*']);
  assert.ok(await frame.isVisible('#rail'));
  await beside('two.pdf');
  // In half the window the page rail would lie over the page, so it is put away for the time being.
  await until(frame, 'the rail put away', () => document.querySelector('#rail').hidden);
  assert.deepEqual(await tabs(), ['one.pdf+', 'two.pdf*', 'three.pdf']);
  assert.deepEqual(await seen(), ['one.pdf', 'two.pdf*']);
  assert.equal(await t.page.getAttribute('.tab.shown .tab-name', 'aria-description'), 'shown beside it');
  assert.deepEqual(await t.page.$$eval('[role=tab][aria-selected=true]', (all) => all.map((tab) => tab.textContent)), ['two.pdf']);
  // The keys are for the chosen one.
  const right = await t.frame();
  await zoom(right, 'page-fit');
  await right.focus('#container');
  await press('PageDown');
  await until(right, 'the next page', () => viewer.pdfViewer.currentPageNumber === 2);
  // The menu item is checked now, and ends it where it is chosen.
  await right.click('#view-menu');
  assert.equal(await right.getAttribute('.menu:popover-open button:has-text("Side by side")', 'aria-checked'), 'true');
  await right.click('.menu:popover-open button:has-text("Side by side")');
  assert.deepEqual(await seen(), ['two.pdf*']);
  assert.deepEqual(await tabs(), ['one.pdf', 'two.pdf*', 'three.pdf']);
  await until(right, 'the rail back', () => !document.querySelector('#rail').hidden);

  await t.answer('open', []);
  await press('F8');
  await t.page.click('dialog[open] button:text("Open another PDF…")');
  await t.page.waitForTimeout(200);
  assert.deepEqual(await seen(), ['two.pdf*']);
  await t.answer('open', ['broken.pdf', 'form.pdf'].map(t.doc));
  await press('F8');
  await t.page.click('dialog[open] button:text("Open another PDF…")');
  await t.page.waitForSelector('.frames iframe.shown');
  assert.deepEqual(await tabs(), ['one.pdf', 'two.pdf+', 'three.pdf', 'broken.pdf*', 'form.pdf']);
  // A damaged file says so in its own half.
  await (await frameOf('broken.pdf')).click('.failed #state button');
  await t.page.waitForFunction(() => !document.querySelector('.frames iframe[data-side]'));
  assert.deepEqual(await seen(), ['two.pdf*']);
  assert.equal(await frame.evaluate(() => viewer.doc.numPages), 12);
  // A protected file asks in its own half, and giving up leaves one document.
  await t.answer('open', [t.doc('locked.pdf')]);
  await press('F8');
  await t.page.click('dialog[open] button:text("Open another PDF…")');
  await t.page.waitForSelector('.frames iframe.shown');
  const locked = await frameOf('locked.pdf');
  await locked.waitForSelector('dialog[open] input');
  assert.deepEqual(await seen(), ['two.pdf', 'locked.pdf*']);
  await locked.click('dialog[open] button:text("Cancel")');
  await t.page.waitForFunction(() => !document.querySelector('.frames iframe[data-side]'));
  assert.deepEqual(await seen(), ['two.pdf*']);
});

test('with one document open F8 goes straight to the picker, and a file that fails changes nothing', async () => {
  await cross('two.pdf');
  await cross('three.pdf');
  await t.answer('open', [t.doc('gone.pdf')]);
  await press('F8');
  await t.page.waitForSelector('dialog[open]:has-text("Can’t open")');
  await press('Escape');
  await t.page.waitForFunction(() => !document.querySelector('dialog')); // It takes a moment to be gone.
  assert.deepEqual(await seen(), ['one.pdf*']);
  await t.answer('open', [t.doc('two.pdf')]);
  await press('F8');
  await t.page.waitForSelector('.frames iframe.shown').catch(async (error) => {
    console.log(await tabs(), await seen(), await questions(), await t.page.evaluate(() => [innerWidth, document.activeElement.outerHTML.slice(0, 200)]));
    throw error;
  });
  assert.deepEqual(await seen(), ['one.pdf', 'two.pdf*']);
});

test('the first press in the other half works at once, and saving is for that document only', async () => {
  const [one, two] = await halves();
  await zoom(one, 'page-fit');
  await zoom(two, 'page-fit');
  await two.click('button[data-tool=draw]');
  await until(two, 'the draw tool', () => viewer.tools.current === 'draw');
  await one.click('button[data-tool=draw]');
  assert.deepEqual(await seen(), ['one.pdf*', 'two.pdf']);
  await drag(t, one, [0.2, 0.5], [0.5, 0.6]);
  await until(one, 'a line on the left', () => viewer.dirty);
  // Straight across: one drag, one line.
  await drag(t, two, [0.2, 0.5], [0.5, 0.6]);
  await until(two, 'a line on the right', () => viewer.dirty);
  assert.deepEqual(await seen(), ['one.pdf', 'two.pdf*']);
  await press('Control+s');
  await until(two, 'saved', () => !viewer.dirty);
  await settled(two);
  assert.deepEqual(await kinds('two.pdf'), ['Ink']);
  assert.deepEqual(await kinds('one.pdf'), []);
  assert.equal(await one.evaluate(() => viewer.dirty), true);
  // Each half has its own tool, and the first keeps it.
  await two.click('button[data-tool=select]');
  assert.equal(await tool(one), 'draw');

  // Selecting text with the first drag after working in the other half.
  await one.click('button[data-tool=select]');
  const words = await two.locator('.page[data-page-number="1"] .textLayer span', { hasText: 'the' }).nth(3).boundingBox();
  await selectText(t, [words.x + 2, words.y + words.height / 2], [words.x + words.width - 2, words.y + words.height / 2]);
  assert.ok((await two.evaluate(() => String(getSelection()))).length > 10);
  assert.deepEqual(await seen(), ['one.pdf', 'two.pdf*']);

  // Keys right after the first click: a tool letter goes to the half that was clicked.
  await one.click('#container', { position: { x: 5, y: 200 } });
  await press('d');
  await until(one, 'the draw tool on the left', () => viewer.tools.current === 'draw');
  assert.equal(await tool(two), 'select');
});

test('a half-written text box and note stay as they are while the other half is used', async () => {
  const [one, two] = await halves();
  await zoom(one, 'page-fit');
  await zoom(two, 'page-fit');
  await one.click('button[data-tool=text]');
  await until(one, 'the text tool', () => viewer.tools.current === 'text');
  const box = await (await one.$('.page[data-page-number="1"]')).boundingBox();
  await t.page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.86);
  await t.page.waitForTimeout(100);
  await t.page.keyboard.type('first half', { delay: 10 });
  await two.click('#page');
  await t.page.keyboard.type('3');
  await press('Enter');
  await until(two, 'page 3', () => viewer.pdfViewer.currentPageNumber === 3);
  const typed = () => one.evaluate(() => document.querySelector('.freeTextEditor .internal').innerText);
  assert.equal(await typed(), 'first half');
  assert.equal(await tool(one), 'text');
  // Back into the box, with one click, and go on.
  await one.click('.freeTextEditor .internal', { clickCount: 2 });
  await press('Control+End');
  await t.page.keyboard.type(' and more', { delay: 10 });
  assert.equal(await typed(), 'first half and more');

  // A note that isn't kept yet stays open, while the other half takes the typing.
  await one.click('button[data-tool=select]');
  await one.click('button[data-tool=highlight]');
  await until(one, 'the highlighter', () => viewer.tools.current === 'highlight');
  const words = await one.locator('.page[data-page-number="1"] .textLayer span', { hasText: 'the' }).nth(3).boundingBox();
  await selectText(t, [words.x + 2, words.y + words.height / 2], [words.x + words.width - 2, words.y + words.height / 2]);
  await one.click('.editToolbar button.comment');
  await one.waitForSelector('.note-dialog[open] textarea');
  await t.page.keyboard.type('half a note');
  await two.click('#page');
  await t.page.keyboard.type('5');
  await press('Enter');
  await until(two, 'page 5', () => viewer.pdfViewer.currentPageNumber === 5);
  assert.equal(await one.inputValue('.note-dialog textarea'), 'half a note');
  // Enter meant for the right half didn't answer anything on the left.
  assert.equal(await one.locator('.note-dialog[open]').count(), 1);
  await one.click('.note-dialog textarea');
  await press('Control+End');
  await t.page.keyboard.type(' done');
  assert.equal(await one.inputValue('.note-dialog textarea'), 'half a note done');
  assert.equal(await two.inputValue('#page'), '5');
});

test('menus close, the other half can’t take the keys by itself, and Tab can bring them', async () => {
  const [one, two] = await halves();
  await two.click('#more-menu');
  await one.click('#container', { position: { x: 5, y: 200 } });
  assert.equal(await two.locator('.menu:popover-open').count(), 0);
  assert.deepEqual(await seen(), ['one.pdf*', 'two.pdf']);
  await two.evaluate(() => document.querySelector('#page').focus());
  // A question that appears in the other half is visible there, and keys for this one don't answer it.
  await two.evaluate(() => {
    const dialog = Object.assign(document.createElement('dialog'), { innerHTML: '<button autofocus>Yes</button>' });
    dialog.querySelector('button').onclick = () => (window.answered = true);
    document.body.append(dialog);
    dialog.showModal();
  });
  await press('Enter');
  await press('PageDown');
  await until(one, 'the next page on the left', () => viewer.pdfViewer.currentPageNumber > 1);
  assert.equal(await two.evaluate(() => window.answered), undefined);
  assert.equal(await pageOf(two), 1);
  assert.deepEqual(await seen(), ['one.pdf*', 'two.pdf']);
  await two.evaluate(() => document.querySelector('body > dialog:not([class])').remove());
  await t.page.focus('#divider');
  for (let i = 0; i < 40 && !(await seen()).includes('two.pdf*'); i++) await press('Tab');
  assert.deepEqual(await seen(), ['one.pdf', 'two.pdf*']);
});

test('a third tab takes the half in use, Home hides both, and Ctrl+Tab and F6 move on', async () => {
  const [one] = await halves();
  await one.click('button[data-tool=draw]');
  await go('three.pdf');
  assert.deepEqual(await seen(), ['three.pdf*', 'two.pdf']);
  await until(one, 'the tool put down', () => viewer.tools.current === 'select');
  await go('two.pdf');
  assert.deepEqual(await seen(), ['three.pdf', 'two.pdf*']);
  await t.page.click('#home-button');
  assert.deepEqual(await seen(), []);
  assert.ok(await t.page.isHidden('#divider'));
  await go('three.pdf');
  assert.deepEqual(await seen(), ['three.pdf*', 'two.pdf']);
  await go('two.pdf');
  await t.page.click('#home-button');
  await go('one.pdf');
  assert.deepEqual(await seen(), ['three.pdf', 'one.pdf*']);
  await press('F6');
  assert.deepEqual(await seen(), ['three.pdf*', 'one.pdf']);
  await press('F6');
  assert.deepEqual(await seen(), ['three.pdf', 'one.pdf*']);
  // one, two, three: from one the next is two, which takes its half.
  await press('Control+Tab');
  assert.deepEqual(await seen(), ['three.pdf', 'two.pdf*']);
  await press('Control+Tab');
  assert.deepEqual(await seen(), ['three.pdf*', 'two.pdf']);
  await openWith(t, 'form.pdf');
  await ready(await frameOf('form.pdf'));
  assert.deepEqual(await seen(), ['form.pdf*', 'two.pdf']);
});

test('swapping sides keeps the keys where they are', async () => {
  await halves();
  const two = await t.frame();
  await two.click('#view-menu');
  await two.click('.menu:popover-open button:has-text("Swap sides")');
  assert.deepEqual(await seen(), ['two.pdf*', 'one.pdf']);
  await press('F6');
  assert.deepEqual(await seen(), ['two.pdf', 'one.pdf*']);
});

test('closing either half gives the other the window and the keys, and Cancel changes nothing', async () => {
  for (const [gone, stays] of [['one.pdf', 'two.pdf'], ['two.pdf', 'one.pdf']]) {
    await openWith(t, 'one.pdf', 'two.pdf');
    for (const name of ['one.pdf', 'two.pdf']) await ready(await frameOf(name));
    const [left, right] = await halves();
    await cross(gone);
    assert.deepEqual(await seen(), [`${stays}*`]);
    assert.ok(await t.page.isHidden('#divider'));
    const frame = stays === 'one.pdf' ? left : right;
    await zoom(frame, 'page-fit');
    await frame.focus('#container');
    const was = await pageOf(frame);
    await press('PageDown');
    await until(frame, 'the next page', (page) => viewer.pdfViewer.currentPageNumber > page, was);
  }
  await openWith(t, 'two.pdf');
  await ready(await frameOf('two.pdf'));
  const [one] = await halves();
  await zoom(one, 'page-fit');
  await one.click('button[data-tool=draw]');
  await drag(t, one, [0.2, 0.5], [0.5, 0.6]);
  await until(one, 'unsaved changes', () => viewer.dirty);
  await go('two.pdf');
  await cross('one.pdf');
  await t.page.click('dialog[open] button:text("Cancel")');
  assert.deepEqual(await seen(), ['one.pdf*', 'two.pdf']);

  // A third tab is asked about on its own, and the two stay together.
  await go('three.pdf');
  const three = await t.frame();
  await zoom(three, 'page-fit');
  await three.click('button[data-tool=draw]');
  await drag(t, three, [0.2, 0.5], [0.5, 0.6]);
  await until(three, 'unsaved changes', () => viewer.dirty);
  await go('one.pdf');
  await go('two.pdf');
  assert.deepEqual(await seen(), ['one.pdf', 'two.pdf*']);
  await cross('three.pdf');
  assert.deepEqual(await seen(), ['three.pdf*']);
  await t.page.click('dialog[open] button:text("Cancel")');
  await go('one.pdf');
  assert.deepEqual(await seen(), ['one.pdf*', 'two.pdf']);
  await cross('three.pdf');
  await t.page.click('dialog[open] button:text("Don’t save")');
  await t.page.waitForFunction(() => document.querySelectorAll('.tab').length === 2);
  assert.deepEqual(await seen(), ['one.pdf*', 'two.pdf']);
});

test('closing the window asks about both halves', async () => {
  const [one, two] = await halves();
  for (const frame of [one, two]) {
    await zoom(frame, 'page-fit');
    await frame.click('button[data-tool=draw]');
    await drag(t, frame, [0.2, 0.5], [0.5, 0.6]);
    await until(frame, 'unsaved changes', () => viewer.dirty);
  }
  await closeWindow();
  await t.page.waitForSelector('dialog[open]');
  assert.deepEqual(await questions(), ['Save changes to one.pdf?']);
  assert.deepEqual(await seen(), ['one.pdf*', 'two.pdf']);
  await t.page.click('dialog[open] button:text("Don’t save")');
  await t.page.waitForSelector('dialog[open]:has-text("two.pdf")');
  assert.deepEqual(await seen(), ['one.pdf', 'two.pdf*']);
  await t.page.click('dialog[open] button:text("Cancel")');
  assert.deepEqual(await seen(), ['one.pdf', 'two.pdf*']);
});

test('a file that another program changed keeps its half', async () => {
  await halves();
  for (const [name, now] of [['one.pdf', ['one.pdf*', 'two.pdf']], ['two.pdf', ['one.pdf', 'two.pdf*']]]) {
    await go(name);
    await fs.copyFile(t.doc('form.pdf'), t.doc(name));
    await fs.utimes(t.doc(name), new Date(), new Date(Date.now() + 5000));
    await openWith(t, name);
    await t.page.waitForTimeout(500);
    await ready(await frameOf(name));
    assert.deepEqual(await seen(), now);
    assert.deepEqual(await tabs(), name === 'one.pdf' ? ['one.pdf*', 'two.pdf+', 'three.pdf'] : ['one.pdf+', 'two.pdf*', 'three.pdf']);
  }
});

test('the divider works with the mouse and the keys, has limits, and each half keeps its place', async () => {
  await go('one.pdf');
  const single = await t.frame();
  await zoom(single, 'page-width');
  await single.evaluate(() => (viewer.pdfViewer.currentPageNumber = 3));
  await single.evaluate(() => document.querySelector('#container').scrollBy({ top: 300, behavior: 'instant' }));
  await single.waitForTimeout(300);
  const was = await place(single);
  const [one, two] = await halves();
  await samePlace(one, was, 'after the split');
  assert.equal((await widths()).left, (await widths()).right);

  const half = (await widths()).left;
  const bar = await t.page.locator('#divider').boundingBox();
  await t.page.mouse.move(bar.x + 4, bar.y + 300);
  await t.page.mouse.down();
  await t.page.mouse.move(bar.x + 150, bar.y + 320, { steps: 10 }); // Over the right document.
  await t.page.mouse.move(bar.x + 204, bar.y + 330, { steps: 4 });
  await t.page.mouse.up();
  await t.page.waitForTimeout(200);
  const after = await widths();
  assert.ok(Math.abs(after.left - (half + 200)) < 8, JSON.stringify(after));
  assert.equal(await t.page.locator('.frames.dragging').count(), 0);
  await samePlace(one, was, 'after a drag');
  assert.equal(await two.evaluate(() => viewer.pdfViewer.currentPageNumber), 1);

  await t.page.focus('#divider');
  const share = async () => Number(await t.page.getAttribute('#divider', 'aria-valuenow'));
  const start = await share();
  await press('ArrowLeft');
  assert.equal(await share(), start - 2);
  await press('ArrowRight');
  assert.equal(await share(), start);
  await press('Home');
  narrowest((await widths()).left);
  await press('ArrowLeft');
  narrowest((await widths()).left);
  assert.equal(await share(), Number(await t.page.getAttribute('#divider', 'aria-valuemin')));
  await press('End');
  narrowest((await widths()).right);
  await t.page.dblclick('#divider');
  assert.equal((await widths()).left, (await widths()).right);
  await press('ArrowLeft');
  await press('ArrowLeft');
  await samePlace(one, was, 'after all that');
  await go('one.pdf');
  await one.click('#view-menu');
  await one.click('.menu:popover-open button:has-text("Side by side")');
  await samePlace(one, was, 'after the split ended');
  await t.page.waitForTimeout(800); // The settings are written.
  const kept = JSON.parse(await fs.readFile(`${t.dir}/user/settings.json`, 'utf8')).splitAt;
  assert.ok(Math.abs(kept - 0.46) < 0.01, String(kept));
});

test('a narrow window shows the document in use, and the other comes back', async () => {
  const [, two] = await halves();
  await resize(740);
  await t.page.waitForFunction(() => !document.querySelector('.frames iframe.shown'));
  assert.deepEqual(await seen(), ['two.pdf*']);
  assert.ok(await t.page.isHidden('#divider'));
  await press('F6');
  assert.deepEqual(await seen(), ['one.pdf*']);
  await press('F6');
  await resize(761);
  await t.page.waitForSelector('.frames iframe.shown');
  assert.deepEqual(await seen(), ['one.pdf', 'two.pdf*']);
  assert.ok((await widths()).left >= 360 && (await widths()).right >= 360, JSON.stringify(await widths()));
  // Nothing of the toolbar falls off.
  assert.ok(await two.evaluate(() => [...document.querySelectorAll('.toolbar button, .toolbar select, .toolbar input')].every((node) => node.getBoundingClientRect().right <= innerWidth)));
});

test('full screen is for the document in use, and afterwards both are back, with a summary and a test open', async () => {
  const [one, two] = await halves();
  await zoom(one, 'page-fit');
  await one.click('button[data-tool=highlight]');
  await until(one, 'the highlighter', () => viewer.tools.current === 'highlight');
  const words = await one.locator('.page[data-page-number="1"] .textLayer span', { hasText: 'the' }).nth(3).boundingBox();
  await selectText(t, [words.x + 2, words.y + words.height / 2], [words.x + words.width - 2, words.y + words.height / 2]);
  await until(one, 'a highlight', () => viewer.dirty);
  await one.click('#more-menu');
  await one.click('.menu:popover-open button:has-text("Test yourself")');
  await until(one, 'the test', () => viewer.quiz.running);
  await two.click('#page');
  await t.page.keyboard.type('4');
  await press('Enter');
  const wide = await widths();
  const fullScreenAndBack = async () => {
    await press('F11');
    await until(two, 'full screen', () => document.body.classList.contains('presenting'));
    assert.deepEqual(await seen(), ['two.pdf*']);
    assert.ok((await t.page.locator('iframe.active').boundingBox()).width > 1200);
    assert.ok(await t.page.isHidden('#divider'));
    await press('Escape');
    await until(two, 'the normal window', () => !document.body.classList.contains('presenting'));
    assert.deepEqual(await seen(), ['one.pdf', 'two.pdf*']);
    assert.deepEqual(await widths(), wide);
    assert.equal(await pageOf(two), 4);
  };
  await fullScreenAndBack();
  assert.equal(await one.evaluate(() => viewer.quiz.running), true);
  // The summary of the left one, left open while the right one is read.
  await go('one.pdf');
  await one.click('#more-menu');
  await one.click('.menu:popover-open button:has-text("Study summary")');
  await one.waitForSelector('.summary-dialog[open]');
  await two.click('#page');
  assert.deepEqual(await seen(), ['one.pdf', 'two.pdf*']);
  await fullScreenAndBack();
  assert.equal(await one.locator('.summary-dialog[open]').count(), 1);
});

test('a form works out its sum when the keys go to the other half', async () => {
  await fs.copyFile(t.doc('form.pdf'), t.doc('form-copy.pdf'));
  for (const name of ['form.pdf', 'form-copy.pdf']) {
    await openWith(t, name);
    await ready(await frameOf(name));
  }
  const [form, copy] = await halves('form.pdf', 'form-copy.pdf');
  await t.page.waitForTimeout(500); // Let the forms' own scripts start.
  const field = (name) => `input[name="${name}"]`;
  await form.click(field('price'));
  await t.page.keyboard.type('12');
  await form.click(field('count'));
  await t.page.keyboard.type('4');
  await copy.click(field('price'));
  await until(form, 'total 48', () => document.querySelector('input[name="total"]').value === '48');
  assert.equal(await copy.inputValue(field('price')), '');
  // Also with the key, and the values stay their own.
  await t.page.keyboard.type('100');
  await copy.click(field('count'));
  await t.page.keyboard.type('2');
  await press('F6');
  await until(copy, 'total 200', () => document.querySelector('input[name="total"]').value === '200');
  assert.equal(await form.inputValue(field('total')), '48');
});

test('F6 in full screen takes full screen along, so no half is left in it', async () => {
  const [one, two] = await halves();
  const presenting = () => Promise.all([one, two].map((frame) => frame.evaluate(() => document.body.classList.contains('presenting'))));
  await press('F11');
  await until(two, 'full screen', () => document.body.classList.contains('presenting'));
  await press('F6');
  await until(one, 'full screen on the left', () => document.body.classList.contains('presenting'));
  assert.deepEqual(await presenting(), [true, false]);
  assert.deepEqual(await seen(), ['one.pdf*']);
  await press('Escape');
  await until(one, 'the normal window', () => !document.body.classList.contains('presenting'));
  assert.deepEqual(await presenting(), [false, false]);
  assert.deepEqual(await seen(), ['one.pdf*', 'two.pdf']);
});

test('in a half: a wrong password, the right one, Cancel, and a damaged file, also as a third tab', async () => {
  const unlock = async (frame, password) => {
    await frame.fill('dialog[open] input[type=password]', password);
    await press('Enter');
  };
  const open = async (name) => {
    await openWith(t, name);
    return (await t.page.waitForSelector(`iframe.active[title="${name}"]`)).contentFrame();
  };
  await go('one.pdf');
  await t.answer('open', [t.doc('secret.pdf')]);
  await press('F8');
  await t.page.click('dialog[open] button:text("Open another PDF…")');
  const secret = await (await t.page.waitForSelector('iframe.active[title="secret.pdf"]')).contentFrame();
  await unlock(secret, 'nope');
  await secret.waitForSelector('dialog[open] p:text("not right")');
  // The question waits in its half while the other one is read.
  const one = await frameOf('one.pdf');
  await one.click('#container', { position: { x: 5, y: 200 } });
  await press('PageDown');
  assert.deepEqual(await seen(), ['one.pdf*', 'secret.pdf']);
  await secret.click('dialog[open] input');
  await unlock(secret, 'letmein');
  await ready(secret);
  assert.deepEqual(await seen(), ['one.pdf', 'secret.pdf*']);
  await cross('secret.pdf');

  // As a third tab it takes the half in use. Giving up, or closing it, leaves the other document.
  await halves();
  const locked = await open('locked.pdf');
  await locked.waitForSelector('dialog[open] input');
  assert.deepEqual(await seen(), ['one.pdf', 'locked.pdf*']);
  await locked.click('dialog[open] button:text("Cancel")');
  await t.page.waitForFunction(() => !document.querySelector('.frames iframe[data-side]'));
  assert.deepEqual(await seen(), ['one.pdf*']);
  await halves();
  await go('one.pdf');
  const broken = await open('broken.pdf');
  await broken.waitForSelector('.failed #state button');
  assert.deepEqual(await seen(), ['broken.pdf*', 'two.pdf']);
  await broken.click('.failed #state button');
  await t.page.waitForFunction(() => !document.querySelector('.frames iframe[data-side]'));
  assert.deepEqual(await seen(), ['two.pdf*']);
});

test('what is dropped on a half is for that half, and it takes the keys', async () => {
  const [one, two] = await halves();
  const picture = `${t.dir}/dot.png`;
  await fs.writeFile(picture, PNG);
  const cdp = await t.page.context().newCDPSession(t.page);
  const dropOn = async (frame, file) => {
    const box = await (await frame.$('#container')).boundingBox();
    const data = { items: [], files: [path.resolve(file)], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: box.x + box.width / 2, y: box.y + box.height / 2, data });
  };
  await dropOn(one, picture);
  await until(one, 'the picture', () => document.querySelector('.stampEditor'));
  assert.deepEqual(await seen(), ['one.pdf*', 'two.pdf']);
  await press('Control+z');
  await until(one, 'the picture taken back', () => !document.querySelector('.stampEditor'));
  await dropOn(two, t.doc('three.pdf'));
  await t.page.waitForSelector('iframe.active[title="three.pdf"]');
  assert.deepEqual(await seen(), ['one.pdf', 'three.pdf*']);
  await cdp.detach();
});

test('the divider is where it was after a restart, and nothing was logged as an error', async () => {
  await halves();
  await t.page.focus('#divider');
  await press('End');
  narrowest((await widths()).right);
  await t.page.waitForTimeout(800);
  // Only the damaged file of the first test was logged.
  assert.deepEqual(t.problems.filter((text) => !text.includes('InvalidPDFException')), []);
  const dir = t.dir;
  await t.kill();
  t = await launch(['report.pdf'], { from: dir });
  await t.frame();
  await t.answer('open', [t.doc('one.pdf')]);
  await press('F8');
  await t.page.waitForSelector('.frames iframe.shown');
  narrowest((await widths()).right);
  assert.deepEqual(t.problems, []);
});
