import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { until } from './helpers.mjs';

const MINUTE = 60_000;
let t;
before(async () => {
  t = await launch(['report.pdf', 'form.pdf']);
  await t.frame();
});
after(() => t?.stop());

/** The window is never really in front during the tests. */
const look = (front) => t.app.evaluate(({ BrowserWindow }, event) => BrowserWindow.getAllWindows()[0].emit(event), front ? 'focus' : 'blur');
/** The clocks go on, in steps that are short enough not to look like sleep. Nobody touches anything. */
async function pass(minutes) {
  for (let left = minutes * 60; left > 0; left -= 50) {
    await t.app.evaluate((_electron, by) => {
      const now = performance.now.bind(performance);
      performance.now = () => now() + by;
    }, Math.min(left, 50) * 1000);
    await t.page.evaluate(() => window.blad.studyTime.get());
  }
  await t.page.evaluate((by) => {
    const now = performance.now.bind(performance);
    performance.now = () => now() + by;
  }, minutes * MINUTE);
}
/** Whole minutes per document, today. */
const counted = async () => {
  const { days, today } = await t.page.evaluate(() => window.blad.studyTime.get());
  return Object.fromEntries((days[today] ?? []).filter(({ ms }) => ms >= 30_000).map(({ name, ms }) => [name, Math.round(ms / MINUTE)]));
};
const reads = (selector, what) => until(t.page, `${selector} to read ${what}`, ([where, source]) => new RegExp(source).test(document.querySelector(where)?.textContent ?? ''), [selector, what]);
const openWindow = async () => {
  await t.page.click('#timer');
  await t.page.click('#timer-studied');
  await t.page.waitForSelector('dialog.studied[open]');
};
const rows = () => t.page.locator('.studied-list li').evaluateAll((items) => items.map((item) => [...item.children].map(({ textContent }) => textContent).join(' | ')));
const clear = () => t.page.evaluate(() => window.blad.forget('study'));

test('a document that is used counts, and stops when nobody is there', async () => {
  await clear();
  await look(true);
  const name = await t.page.textContent('.tab.active .tab-name');
  await t.page.mouse.move(600, 500);
  await t.page.mouse.click(620, 500);
  await pass(3);
  await t.page.keyboard.press('PageDown');
  await pass(30);
  assert.deepEqual(await counted(), { [name]: 8 });
  await t.page.mouse.wheel(0, 200);
  await pass(2);
  assert.deepEqual(await counted(), { [name]: 10 });
  await look(false);
  await t.page.keyboard.press('PageUp');
  await pass(4);
  assert.deepEqual(await counted(), { [name]: 10 }, 'another program is in front');
});

test('each tab has its own time, and the home screen none', async () => {
  await clear();
  await look(true);
  await t.page.click('.tab-name:has-text("report.pdf")');
  await pass(2);
  await t.page.click('.tab-name:has-text("form.pdf")');
  await pass(3);
  await t.page.click('#home-button');
  await pass(4);
  assert.deepEqual(await counted(), { 'report.pdf': 2, 'form.pdf': 3 });
  await t.page.click('.tab-name:has-text("report.pdf")');
});

test('a focus round counts next to a book, and a break does not', async () => {
  await look(false);
  await clear();
  await t.page.evaluate(() => window.blad.timer('start'));
  await pass(10);
  await t.page.evaluate(() => window.blad.timer('choose', 'short'));
  await pass(3);
  await t.page.evaluate(() => window.blad.timer('pause'));
  assert.deepEqual(await counted(), { null: 10 });
  await openWindow();
  assert.deepEqual(await rows(), ['Focus rounds without a PDF in front | 10 min']);
  await t.page.keyboard.press('Escape');
  await t.page.evaluate(() => window.blad.timer('choose', 'focus'));
});

test('listening counts for the document that is read, until it is paused', async () => {
  await look(false);
  await clear();
  await t.page.evaluate(() => {
    const fake = Object.assign(new EventTarget(), {
      getVoices: () => [{ name: 'Anna', lang: 'en-GB', localService: true, voiceURI: 'Anna', default: true }],
      speak: (utterance) => setTimeout(() => utterance.onstart?.(new Event('start')), 5),
      cancel() {},
      pause() {},
      resume() {},
    });
    Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
  });
  await t.page.click('.tab-name:has-text("report.pdf")');
  await t.page.keyboard.press('Control+Shift+u');
  await t.page.waitForSelector('#player [aria-label="Pause"]');
  await t.page.click('.tab-name:has-text("form.pdf")');
  await pass(7);
  assert.deepEqual(await counted(), { 'report.pdf': 7 }, 'the one that is read, not the one on screen');
  await t.page.click('#player [aria-label="Pause"]');
  await pass(7);
  assert.deepEqual(await counted(), { 'report.pdf': 7 });
  await t.page.evaluate(() => document.querySelector('#player [aria-label^="Stop"]').click());
});

test('the timer shows today, and the window shows the week', async () => {
  await clear();
  await look(true);
  await t.page.click('.tab-name:has-text("report.pdf")');
  await t.page.mouse.click(620, 500);
  await pass(4);
  await look(false);
  await t.page.click('#timer');
  await reads('#timer-studied-time', '^4 min$');
  await t.page.click('#timer-studied');
  await t.page.waitForSelector('dialog.studied[open]');
  assert.equal(await t.page.evaluate(() => document.querySelector('#timer-panel').matches(':popover-open')), false);
  assert.equal(await t.page.textContent('.studied-week strong'), '4 min');
  assert.match(await t.page.textContent('.studied-week span'), /^This week, \d+ \w+ – \d+ \w+$/);
  assert.equal(await t.page.locator('.studied-days button').count(), 7);
  assert.deepEqual(await rows(), ['report.pdf | 4 min']);
  assert.equal(await t.page.isDisabled('.studied-step.earlier'), true);
  assert.equal(await t.page.isDisabled('.studied-step.later'), true);
  await t.page.click('.studied-days .today');
  assert.equal(await t.page.getAttribute('.studied-days .today', 'aria-pressed'), 'true');
  assert.match(await t.page.textContent('.studied h3'), /^\w+day,? \d+ \w+$/);
  await t.page.keyboard.press('Escape');
  await until(t.page, 'the window to close', () => !document.querySelector('dialog'));
  // The keys are for the document again.
  await until(await t.frame(), 'the document to have the keys', () => document.hasFocus());
});

test('the command palette opens it', async () => {
  await t.page.keyboard.press('Control+k');
  await t.page.keyboard.type('study time');
  await t.page.keyboard.press('Enter');
  await t.page.waitForSelector('dialog.studied[open]');
  await t.page.click('.studied .primary');
});

test('it can be turned off and cleared under Privacy', async () => {
  await openWindow();
  await t.page.click('.studied .actions .link');
  await t.page.waitForSelector('dialog.settings[open]');
  await t.page.click('.set-check:has-text("Count how long I study")');
  await look(true);
  await t.page.click('.settings .button.primary');
  const earlier = await counted();
  await t.page.mouse.click(620, 500);
  await pass(3);
  assert.deepEqual(await counted(), earlier);
  await t.page.click('#timer');
  await reads('#timer-studied-time', '^Off$');
  await t.page.click('#timer-studied');
  assert.match(await t.page.textContent('.studied-off'), /is off/);
  assert.deepEqual(await rows(), ['report.pdf | 4 min'], 'what was counted is still there');
  await t.page.click('.studied-off .link');
  await t.page.click('.set-check:has-text("Count how long I study")');
  await t.page.click('button[aria-label="Clear: Study time"]');
  await reads('button[aria-label="Clear: Study time"]', '^Cleared$');
  await t.page.click('.settings .button.primary');
  await look(false);
  await openWindow();
  assert.ok((await rows()).every((row) => /^(Nothing in this week\.|Less than a minute)$/.test(row)));
  await t.page.keyboard.press('Escape');
  assert.deepEqual(t.problems, []);
});

test('earlier weeks can be seen, and it all survives a restart', async () => {
  const { dir } = t;
  const gone = t.app.waitForEvent('close');
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await gone;
  const day = (back) => {
    const date = new Date(Date.now() - back * 86_400_000);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  };
  await fs.writeFile(path.join(dir, 'user', 'study.json'), JSON.stringify({ version: 1, days: { [day(14)]: [{ path: 'C:\\x\\Biology.pdf', name: 'Biology.pdf', ms: 130 * MINUTE }], [day(0)]: [{ path: 'C:\\x\\Maths.pdf', name: 'Maths.pdf', ms: 25 * MINUTE }, { path: null, name: 'Short.pdf', ms: 9000 }] } }));
  t = await launch([], { from: dir });
  await openWindow();
  assert.deepEqual(await rows(), ['Maths.pdf | 25 min', '1 more, each under a minute']);
  await t.page.click('.studied-step.earlier');
  assert.match(await t.page.textContent('.studied-week span'), /^Last week/);
  assert.deepEqual(await rows(), ['Nothing in this week.']);
  await t.page.click('.studied-step.earlier');
  assert.deepEqual(await rows(), ['Biology.pdf | 2 h 10 min']);
  assert.equal(await t.page.isDisabled('.studied-step.earlier'), true);
  assert.equal(await t.page.evaluate(() => document.activeElement.className), 'studied-step later', 'the keys are not lost');
  await t.page.keyboard.press('Enter');
  assert.match(await t.page.textContent('.studied-week span'), /^Last week/);
  await t.page.keyboard.press('Escape');
  assert.deepEqual(t.problems, []);
});
