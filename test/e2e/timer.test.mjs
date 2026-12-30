import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { until } from './helpers.mjs';

const MINUTE = 60_000;
let t;

/** Nothing of this may reach the user of this computer: no notifications, no blinking button. */
async function quiet() {
  await t.app.evaluate(({ BrowserWindow, Notification }) => {
    globalThis.notes = [];
    globalThis.focused = true;
    Notification.prototype.show = function () {
      globalThis.notes.push(`${this.title}. ${this.body}`);
      globalThis.notice = this;
    };
    const win = BrowserWindow.getAllWindows()[0];
    win.flashFrame = (on) => on && globalThis.notes.push('flash');
    win.isFocused = () => globalThis.focused;
  });
  await t.page.evaluate(() => {
    window.sounds = [];
    window.AudioContext = class extends AudioContext {
      constructor() {
        super();
        window.sounds.push(this);
      }
    };
  });
}
before(async () => {
  t = await launch(['report.pdf', 'form.pdf']);
  await quiet();
});
after(() => t?.stop());

/** As if the computer slept for a while. */
async function later(minutes) {
  await t.page.evaluate((by) => {
    const now = performance.now.bind(performance);
    performance.now = () => now() + by;
  }, minutes * MINUTE);
  await t.app.evaluate(({ powerMonitor }, by) => {
    const now = performance.now.bind(performance);
    performance.now = () => now() + by;
    powerMonitor.emit('resume');
  }, minutes * MINUTE);
}
const notes = () => t.app.evaluate(() => globalThis.notes.splice(0));
const sounds = () => t.page.evaluate(() => window.sounds.splice(0).map(({ state }) => state));
const text = (selector) => t.page.textContent(selector);
const isOpen = () => t.page.evaluate(() => document.querySelector('#timer-panel').matches(':popover-open'));
const opened = (open) => until(t.page, `the timer to be ${open ? 'open' : 'closed'}`, (want) => document.querySelector('#timer-panel').matches(':popover-open') === want, open);
const reads = (selector, what) => until(t.page, `${selector} to read ${what}`, ([where, source]) => new RegExp(source).test(document.querySelector(where).textContent), [selector, what]);
/** Wait until the keys go to this part of the document. */
const keysIn = async (part) => until(await t.frame(), `the keys to go to ${part}`, (want) => document.hasFocus() && [document.activeElement.id, document.activeElement.className].includes(want), part);
const clickInDocument = async () => t.page.mouse.click(640, 500);

test('the timer runs on while you go from one document to another', async () => {
  await t.frame();
  assert.equal(await t.page.isVisible('#timer-left'), false);
  await t.page.click('#timer');
  await opened(true);
  assert.equal(await text('#timer-time'), '25:00');
  assert.equal(await t.page.isDisabled('#timer-reset'), true);
  await t.page.keyboard.press('Space');
  await opened(false);
  await reads('#timer-left', '^24:5[6-9]$');
  await t.page.keyboard.press('Space');
  assert.equal(await text('#timer-go'), 'Pause', 'the space bar scrolls again');
  await t.page.keyboard.press('Control+Tab');
  await t.page.click('#home-button');
  await later(3);
  await reads('#timer-left', '^21:5');
  assert.equal(await t.page.getAttribute('#timer', 'aria-label'), 'Focus timer: focus, running');
  await t.page.click('.tab-name');
  assert.deepEqual([await notes(), await sounds()], [[], []]);
});

test('when the time is up it says so, without getting in the way of typing', async () => {
  const frame = await t.frame();
  await t.page.keyboard.press('Control+f');
  await t.page.keyboard.type('chap');
  await t.app.evaluate(() => (globalThis.focused = false));
  await later(22);
  await opened(true);
  await t.page.keyboard.type('ter');
  assert.equal(await frame.evaluate(() => document.activeElement.value), 'chapter');
  assert.equal(await text('#timer-news'), 'Focus round done Time for a 5-minute break.');
  assert.deepEqual(await notes(), ['Focus round done. Time for a 5-minute break.', 'flash']);
  assert.deepEqual(await sounds(), ['running']);
  assert.equal(await text('#timer-time'), '5:00');
  assert.equal(await text('#timer-round'), '1 of 4 rounds done');
  const [ink, ground, accent] = await t.page.evaluate(() => {
    const style = getComputedStyle(document.querySelector('#timer'));
    return [style.color, style.backgroundColor, getComputedStyle(document.querySelector('#timer-go')).backgroundColor];
  });
  assert.equal(ground, accent, 'the button stands out');
  assert.notEqual(ink, ground);
});

test('Escape puts it away without touching the document', async () => {
  const frame = await t.frame();
  await frame.focus('#container');
  await t.page.keyboard.press('d');
  await until(frame, 'the pen', () => viewer.tools.current === 'draw');
  assert.equal(await isOpen(), true);
  await t.page.keyboard.press('Escape');
  await opened(false);
  assert.equal(await frame.evaluate(() => viewer.tools.current), 'draw');
  await t.page.keyboard.press('Escape');
  await until(frame, 'no tool', () => viewer.tools.current === 'select');
});

test('after a click in the timer the keys are for the document again', async () => {
  const frame = await t.frame();
  await frame.focus('#container');
  await t.page.keyboard.press('Home');
  await t.page.click('#timer');
  await t.page.click('[data-phase=focus]');
  await t.page.click('#timer-go');
  await opened(false);
  await keysIn('container');
  await t.page.keyboard.press('F1');
  await frame.waitForSelector('dialog[open]');
  await later(26);
  await opened(true);
  await t.page.click('#timer-go:text-is("Start break")');
  await opened(false);
  await keysIn('button primary');
  await t.page.keyboard.press('Escape');
  await until(frame, 'the list of keys to close', () => !document.querySelector('dialog[open]'));
  await later(6);
  await opened(true);
  await t.page.click('#timer-go:text-is("Start")');
  await opened(false);
  await keysIn('container');
  const top = () => frame.evaluate(() => document.querySelector('#container').scrollTop);
  const before = await top();
  await t.page.keyboard.press('Space');
  await until(frame, 'the page to scroll', (was) => document.querySelector('#container').scrollTop > was, before);

  await t.page.click('#timer');
  await opened(true);
  await t.page.waitForTimeout(50);
  await t.page.keyboard.press('Control+f');
  await opened(false);
  await t.page.keyboard.type('page');
  assert.equal(await frame.evaluate(() => document.activeElement.value), 'page');
  await t.page.keyboard.press('Escape');
  await t.page.click('#timer');
  await t.page.click('#timer-reset');
  await clickInDocument();
  await opened(false);
  await notes();
  await sounds();
});

test('a click on the notification brings Blad back', async () => {
  assert.equal(await t.app.evaluate(({ BrowserWindow }) => {
    let called = false;
    BrowserWindow.getAllWindows()[0].focus = () => (called = true);
    globalThis.notice.emit('click');
    return called;
  }), true);
});

test('the break, a pause and a new start', async () => {
  await t.page.click('#timer');
  await opened(true);
  await t.page.click('[data-phase=short]');
  await t.page.click('#timer-go:text-is("Start break")');
  await opened(false);
  await t.page.click('#timer');
  await t.page.click('#timer-go:text-is("Pause")');
  await reads('#timer-go', '^Continue$');
  const time = await text('#timer-time');
  await later(30);
  assert.equal(await text('#timer-time'), time, 'a paused timer does not ring');
  await t.page.click('#timer-reset');
  await reads('#timer-time', '^5:00$');
  await t.page.click('[data-phase=long]');
  await reads('#timer-time', '^15:00$');
  await t.page.click('#timer-clear');
  await reads('#timer-round', '^0 of 4');
  assert.equal(await t.page.evaluate(() => document.activeElement.id), 'timer-go');
  await t.page.click('[data-phase=focus]');
  await reads('#timer-round', '^Round 1 of 4$');
  assert.deepEqual([await notes(), await sounds()], [[], []]);
});

test('your own times, and no nonsense', async () => {
  await t.page.click('.timer-options summary');
  const fill = async (name, value) => {
    await t.page.fill(`#timer-panel [name=${name}]`, value);
    await t.page.keyboard.press('Enter');
  };
  await fill('focus', '45');
  await reads('#timer-time', '^45:00$');
  await fill('focus', '');
  await until(t.page, 'the old value', () => document.querySelector('#timer-panel [name=focus]').value === '45');
  await fill('short', '900');
  await until(t.page, 'the longest break', () => document.querySelector('#timer-panel [name=short]').value === '60');
  await fill('short', '10');
  await fill('rounds', '2');
  await reads('#timer-round', 'of 2$');
  assert.equal(await t.page.locator('#timer-holes i').count(), 2);
  await t.page.check('#timer-panel [name=auto]');
  await t.page.uncheck('#timer-panel [name=sound]');
});

test('by itself, silently, and gone again after a moment', async () => {
  await t.page.click('#timer-go');
  await opened(false);
  await reads('#timer-go', '^Pause$');
  await t.page.mouse.move(300, 600);
  await t.app.evaluate(() => (globalThis.focused = true));
  await later(46);
  await opened(true);
  assert.equal(await text('#timer-news'), 'Focus round done Your 10-minute break has started.');
  assert.deepEqual([await notes(), await sounds()], [[], []], 'the window was in front, and the sound is off');
  await t.page.waitForTimeout(8300);
  assert.equal(await isOpen(), false);
  await later(11);
  await opened(true);
  assert.equal(await text('#timer-news'), 'Break over Round 2 has started.');
  await clickInDocument();
  await opened(false);
});

test('behind a question the button shows it', async () => {
  await t.page.click('#home-button');
  await t.page.click('#theme');
  await later(46);
  await reads('#timer-left', '^1[45]:');
  assert.equal(await isOpen(), false);
  await later(16);
  await until(t.page, 'the button to wait', () => document.querySelector('#timer').classList.contains('waiting'));
  assert.equal(await t.page.getAttribute('#timer', 'aria-label'), 'Focus timer: focus, ready to start');
  await t.page.click('dialog[open] button:text-is("Done")');
  await t.page.click('.tab-name');
});

test('it also shows in full screen', async () => {
  const frame = await t.frame();
  await t.page.click('#timer');
  await opened(true);
  await t.page.click('#timer-go');
  await opened(false);
  await t.page.evaluate(() => document.body.classList.add('fullscreen'));
  await later(46);
  await opened(true);
  const box = await t.page.locator('#timer-panel').boundingBox();
  assert.ok(box.x + box.width <= 1280 && box.y >= 0 && box.y + box.height <= 860, JSON.stringify(box));
  await t.page.evaluate(() => document.body.classList.remove('fullscreen'));
  await clickInDocument();
  await opened(false);
  assert.equal(await frame.evaluate(() => viewer.dirty), false, 'the timer leaves the document alone');
  assert.deepEqual(t.problems, []);
});

test('a number you are typing stays as it is when the time is up', async () => {
  await t.page.click('#timer');
  await t.page.click('[data-phase=focus]');
  await t.page.click('#timer-reset');
  await t.page.click('#timer-go:text-is("Start")');
  await reads('#timer-go', '^Pause$');
  await t.page.click('#timer');
  await t.page.click('.timer-options summary');
  await t.page.click('#timer-panel [name=long]');
  await t.page.keyboard.press('Control+a');
  await t.page.keyboard.type('1');
  await later(46);
  await reads('#timer-news', '^Focus round done');
  await t.page.keyboard.type('5');
  assert.equal(await t.page.inputValue('#timer-panel [name=long]'), '15');
  await t.page.keyboard.press('Escape');
  await opened(false);
});

test('without a sound device it still says that the time is up', async () => {
  await t.page.click('#timer');
  await t.page.click('.timer-options summary');
  await t.page.check('#timer-panel [name=sound]');
  await clickInDocument();
  await t.page.evaluate(() => {
    window.AudioContext = class {
      constructor() {
        throw new Error('no device');
      }
    };
  });
  await later(200);
  await opened(true);
  await clickInDocument();
  await t.page.click('#timer');
  await t.page.click('.timer-options summary');
  await t.page.uncheck('#timer-panel [name=sound]');
  await clickInDocument();
  await opened(false);
  assert.deepEqual(t.problems, []);
});

test('the times are still there the next time', async () => {
  await t.page.waitForTimeout(600);
  const saved = JSON.parse(await fs.readFile(path.join(t.dir, 'user', 'settings.json'), 'utf8'));
  assert.deepEqual(saved.timer, { focus: 45, short: 10, long: 15, rounds: 2, auto: true, sound: false });
  const { dir } = t;
  await t.kill();
  t = await launch([], { from: dir });
  await t.page.click('#timer');
  await reads('#timer-time', '^45:00$');
  assert.equal(await t.page.isVisible('#timer-left'), false);
  assert.equal(await t.page.isChecked('#timer-panel [name=auto]'), true);
});
