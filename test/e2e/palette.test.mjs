// Ctrl+K, the settings, and clearing what Blad remembers.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { launch } from './app.mjs';
import { until } from './helpers.mjs';

let t;
afterEach(async () => {
  await t?.stop();
  t = null;
});
after(() => t?.stop());

const labels = () => t.page.locator('.palette-label').allTextContents();
/** Type in the command window, and wait until the list belongs to it. */
async function look(text) {
  if (!(await t.page.isVisible('.palette'))) await t.page.keyboard.press('Control+k');
  await t.page.waitForSelector('.palette-list li');
  await t.page.fill('.palette-input', text);
  await t.page.waitForTimeout(120);
  return labels();
}
const command = async (text) => {
  await look(text);
  await t.page.keyboard.press('Enter');
};
const stored = async (file) => JSON.parse(await fs.readFile(path.join(t.dir, 'user', file), 'utf8'));

test('the words that people use find the right command', async () => {
  t = await launch(['report.pdf']);
  await t.frame();
  const wanted = { night: 'Dark pages', speak: 'Read aloud', recover: 'Restore the last session', sign: 'Sign', merge: 'Combine files into one PDF…', ocr: 'Make scans searchable…', fav: 'Pin this document', 'HIGHLIHGT': 'Highlight', 'tow pages': 'Two pages wide' };
  for (const [query, label] of Object.entries(wanted)) assert.equal((await look(query))[0], label, query);
  await look('zzzzqq');
  assert.equal(await t.page.isVisible('.palette-none'), true);
  assert.deepEqual(t.problems, []);
});

test('the keys, and the way back', async () => {
  t = await launch(['report.pdf']);
  const frame = await t.frame();
  await frame.click('#page');
  await t.page.keyboard.press('Control+k');
  await t.page.waitForSelector('.palette-list li');
  const chosen = () => t.page.evaluate(() => [...document.querySelectorAll('.palette-list li')].findIndex((node) => node.getAttribute('aria-selected') === 'true'));
  assert.equal(await chosen(), 0);
  await t.page.keyboard.press('ArrowDown');
  await t.page.keyboard.press('ArrowDown');
  assert.equal(await chosen(), 2);
  await t.page.keyboard.press('Home');
  await t.page.keyboard.press('ArrowUp');
  const count = await t.page.locator('.palette-list li').count();
  assert.equal(await chosen(), count - 1, 'round to the last');
  assert.equal(await t.page.getAttribute('.palette-input', 'aria-activedescendant'), `palette-${count - 1}`);
  await t.page.keyboard.press('Control+k');
  await t.page.waitForSelector('.palette', { state: 'hidden' });
  assert.equal(await frame.evaluate(() => document.activeElement.id), 'page', 'the keys are where they were');
  await t.page.keyboard.press('Control+k');
  await t.page.keyboard.press('Escape');
  await t.page.waitForSelector('.palette', { state: 'hidden' });
});

test('commands do what the menus do', async () => {
  t = await launch(['report.pdf']);
  const frame = await t.frame();
  await command('last page');
  await until(frame, 'the last page', () => viewer.pdfViewer.currentPageNumber === 12);
  await command(':5');
  await until(frame, 'page 5', () => viewer.pdfViewer.currentPageNumber === 5);
  await command('dark pages');
  await until(frame, 'dark pages', () => document.body.classList.contains('dark-pages'));
  assert.equal(await (await look('dark pages'), t.page.locator('.palette-list li').first()).getAttribute('aria-checked'), 'true');
  await t.page.keyboard.press('Escape');
  await command('underline');
  await until(frame, 'the tool', () => viewer.tools.kind === 'underline');
  await command('select text');
  await until(frame, 'no tool', () => viewer.tools.current === 'select');
  await command('pin this');
  await t.page.waitForFunction(async () => (await window.blad.pins.paths()).length === 1);
  await command('go to page');
  assert.equal(await t.page.inputValue('.palette-input'), ':');
  await t.page.keyboard.type('99');
  await t.page.waitForTimeout(100);
  assert.equal(await t.page.locator('.palette-list li').getAttribute('aria-disabled'), 'true');
  await t.page.keyboard.press('Enter');
  assert.equal(await t.page.isVisible('.palette'), true, 'what can’t be done does nothing');
  assert.deepEqual(t.problems, []);
});

test('what can’t be done now says why, and dangerous things ask first as always', async () => {
  t = await launch(['report.pdf']);
  const frame = await t.frame();
  await look('swap sides');
  assert.match(await t.page.locator('.palette-list li').first().textContent(), /Only with two documents side by side/);
  await look('read selected');
  assert.match(await t.page.locator('.palette-list li').first().textContent(), /Select some text first/);
  await t.page.keyboard.press('Escape');
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await command('turn the selected pages right');
  await until(frame, 'a change', () => viewer.dirty);
  await command('close this document');
  await t.page.waitForSelector('dialog[open]:has-text("Save changes to report.pdf?")');
  await t.page.click('dialog button:has-text("Cancel")');
  assert.equal(await t.page.locator('.tab').count(), 1);
});

test('open documents, pinned ones and bookmarks have a sign of their own', async () => {
  t = await launch(['report.pdf', 'form.pdf']);
  await t.page.waitForSelector('.tab.active:has-text("form.pdf")');
  await t.frame();
  await t.page.evaluate((file) => window.blad.pins.add(file), t.doc('secret.pdf'));
  assert.deepEqual(await look('@'), ['report.pdf', 'form.pdf']);
  assert.deepEqual(await look('*'), ['secret.pdf']);
  await command('@rep');
  const frame = await t.frame();
  await look('#');
  const [, second] = await labels();
  await command(`#${second}`);
  await until(frame, 'the bookmark', () => viewer.pdfViewer.currentPageNumber > 1);
});

test('what is used often moves up, until that is turned off', async () => {
  t = await launch(['report.pdf']);
  const frame = await t.frame();
  for (let index = 0; index < 3; index++) await command('zoom in');
  await until(frame, 'larger', () => viewer.pdfViewer.currentScale > 1);
  assert.equal((await look(''))[0], 'Zoom in');
  await t.page.keyboard.press('Escape');
  await t.page.evaluate(() => window.blad.setSettings({ rememberCommands: false }));
  assert.deepEqual(await t.page.evaluate(() => window.blad.commands.used()), {});
});

test('it also works on the home screen, and next to an open menu or question', async () => {
  t = await launch([]);
  await look('highlight');
  await t.page.keyboard.press('Escape');
  await command('settings');
  await t.page.waitForSelector('dialog.settings[open]');
  await t.page.keyboard.press('Control+k');
  assert.equal(await t.page.isVisible('.palette'), false, 'one window at a time');
  await t.page.click('.settings button:has-text("Done")');
  await look('');
  await t.page.click('.palette-list li >> nth=0');
  assert.deepEqual(t.problems, []);
});

test('settings are kept', async () => {
  t = await launch([]);
  await t.page.click('#settings');
  await t.page.selectOption('.set-row:has-text("When Blad starts") select', 'continue');
  await t.page.locator('.set-check:has-text("Remember closed tabs") input').uncheck();
  await t.page.fill('.set-row input[type=number]', '500');
  await t.page.keyboard.press('Tab');
  assert.equal(await t.page.inputValue('.set-row input[type=number]'), '25', 'too many isn’t taken');
  await t.page.fill('.set-row input[type=number]', '7');
  await t.page.keyboard.press('Tab');
  await t.page.click('.set-tabs button:has-text("Reading")');
  await t.page.selectOption('.set-row:has-text("Speed") select', '1.5');
  await t.page.click('[aria-label="Blue"]');
  await t.page.click('.set-row:has-text("Shortcut") button');
  await t.page.keyboard.press('Control+Shift+s');
  assert.match(await t.page.textContent('.set-row:has-text("Shortcut") small'), /does something else/);
  await t.page.keyboard.press('F9');
  await t.page.click('.settings button:has-text("Done")');
  await t.page.waitForTimeout(600);
  const settings = await stored('settings.json');
  assert.deepEqual([settings.startup, settings.rememberClosed, settings.closedLimit, settings.speechRate, settings.speechColour, settings.speechKey], ['continue', false, 7, 1.5, '#7cc4ff', 'F9']);
  assert.deepEqual(t.problems, []);
});

test('each thing that Blad remembers can be cleared alone', async () => {
  t = await launch(['report.pdf', 'form.pdf'], { settings: { startup: 'continue' } });
  await t.page.waitForSelector('.tab.active:has-text("form.pdf")');
  await t.frame();
  const before = await fs.readFile(t.doc('report.pdf'));
  await t.page.evaluate(async (file) => {
    await window.blad.pins.add(file);
    await window.blad.spoken.keep(file, { page: 2, sentence: 1 });
    await window.blad.commands.use('doc.find');
  }, t.doc('report.pdf'));
  await t.page.keyboard.press('Control+w');
  await t.page.keyboard.press('Control+,');
  await t.page.click('.set-tabs button:has-text("Privacy")');
  const state = () => t.page.evaluate(async (file) => ({ closed: (await window.blad.closed.list()).length, spoken: Boolean(await window.blad.spoken.get(file)), used: Object.keys(await window.blad.commands.used()).length, pins: (await window.blad.pins.paths()).length, recents: (await window.blad.recents()).length }), t.doc('report.pdf'));
  assert.deepEqual(await state(), { closed: 1, spoken: true, used: 1, pins: 1, recents: 2 });
  const clear = async (label) => {
    await t.page.click(`[aria-label="Clear: ${label}"]`);
    await t.page.waitForSelector(`[aria-label="Clear: ${label}"]:has-text("Cleared")`);
  };
  await clear('Recently closed tabs');
  assert.deepEqual(await state(), { closed: 0, spoken: true, used: 1, pins: 1, recents: 2 });
  await clear('Where reading aloud stopped');
  await clear('Which commands you use');
  await clear('Where you were in documents');
  await clear('Pictures of pinned documents');
  await clear('What was open the last time');
  assert.deepEqual(await state(), { closed: 0, spoken: false, used: 0, pins: 1, recents: 2 });
  assert.ok(before.equals(await fs.readFile(t.doc('report.pdf'))));
  assert.deepEqual(t.problems, []);
});

test('a document that is ready with something doesn’t take the keys from an open window', async () => {
  t = await launch(['report.pdf']);
  const view = await t.frame();
  for (const [keys, title] of [['Control+k', 'dialog.palette[open]'], ['Control+,', 'dialog[open]']]) {
    await t.page.keyboard.press(keys);
    await t.page.waitForSelector(title);
    const inside = () => t.page.evaluate(() => Boolean(document.activeElement.closest('dialog[open]')));
    assert.equal(await inside(), true, keys);
    const had = await t.page.evaluate(() => document.activeElement.outerHTML.slice(0, 80));
    await view.evaluate(() => document.querySelector('#container').focus()); // As after turning pages.
    await t.page.waitForTimeout(60);
    assert.equal(await inside(), true, `${keys} keeps the keys`);
    assert.equal(await t.page.evaluate(() => document.activeElement.outerHTML.slice(0, 80)), had);
    if (keys === 'Control+k') {
      await t.page.keyboard.type('dark');
      assert.equal(await t.page.inputValue('.palette-input'), 'dark');
    }
    await t.page.keyboard.press('Escape');
    await t.page.waitForFunction(() => !document.querySelector('dialog[open]'));
  }
  // Without a window the document has them, as always.
  await view.evaluate(() => document.querySelector('#container').focus());
  assert.equal(await t.page.evaluate(() => document.activeElement.tagName), 'IFRAME');
});
