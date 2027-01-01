// Natural voices in the app. The download and the voice are played by the test: no internet, and no sound.
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { launch } from './app.mjs';

let t;
afterEach(async () => {
  await t?.stop();
  t = null;
});
after(() => t?.stop());

/** Every word takes `word` seconds. `status` is what there is at the start. */
async function begin(status, { windows = true, broken = false, settings, word = 0.2 } = {}) {
  t = await launch(['report.pdf'], { settings });
  await t.app.evaluate(({ ipcMain, BrowserWindow }, [first, fails, each]) => {
    const size = 357_000_000;
    const test = (globalThis.voiceTest = { asked: [], calls: [], state: { status: first, progress: 0, message: '', size } });
    test.set = (changes) => {
      test.state = { status: 'none', progress: 0, message: '', size, ...changes };
      BrowserWindow.getAllWindows()[0].webContents.send('voices', test.state);
    };
    const replace = (channel, answer) => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (_event, ...args) => answer(...args));
    };
    replace('voices:download', () => (test.calls.push('download'), test.set({ status: 'loading' })));
    replace('voices:stop', () => (test.calls.push('stop'), test.set({})));
    replace('voices:remove', () => (test.calls.push('remove'), test.set({})));
    replace('voices:hush', () => void test.calls.push('hush'));
    replace('voices:say', (text) => {
      test.asked.push(text);
      if (fails) throw new Error('No');
      const words = [...text.text.matchAll(/\S+/g)].map(({ index: place }, index) => [place, index * each]);
      return { samples: new Int16Array(Math.round(words.length * each * 8000)), rate: 8000, words };
    });
    test.set(test.state);
  }, [status, broken, word]);
  await t.page.evaluate((some) => {
    const said = (window.windowsSaid = []);
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: Object.assign(new EventTarget(), { getVoices: () => (some ? [{ name: 'Frank', lang: 'nl-NL', localService: true, default: true }] : []), cancel() {}, speak: (one) => (said.push(one.text), setTimeout(() => one.onstart?.({}))) }) });
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    window.played = [];
    const { play } = HTMLMediaElement.prototype;
    HTMLMediaElement.prototype.play = function () {
      window.played.push({ at: this.currentTime, rate: this.playbackRate, volume: this.volume });
      return play.call(this);
    };
  }, windows);
  return t.frame();
}
const voice = (code, arg) => t.app.evaluate((_electron, [body, value]) => new Function('test', 'value', body)(globalThis.voiceTest, value), [code, arg]);
const asked = () => voice('return test.asked');
const calls = () => voice('return test.calls');
const news = () => t.page.textContent('.player-news');
const read = () => t.page.keyboard.press('Control+Shift+u');
const played = () => t.page.evaluate(() => window.played);
const until = async (good) => {
  for (let tries = 0; tries < 60 && !(await good()); tries++) await t.page.waitForTimeout(50);
  assert.ok(await good());
};

test('Daan reads when he is chosen in the player or in the settings, and Alba when she is', async () => {
  await begin('ready');
  await read();
  const last = (name) => t.page.waitForFunction((title) => document.querySelector('#player select').selectedOptions[0]?.textContent === title, `${name}, natural`);
  const speaks = async (language) => {
    for (let tries = 0; tries < 60 && (await asked()).at(-1)?.language !== language; tries++) await t.page.waitForTimeout(50);
    assert.equal((await asked()).at(-1).language, language);
  };
  await speaks('en');
  await last('Alba');
  await t.page.selectOption('#player [aria-label=Voice]', 'Daan');
  await speaks('nl');
  await last('Daan');
  await t.page.selectOption('#player [aria-label=Voice]', 'Alba');
  await last('Alba');
  // In the settings it is heard at once too, and not a sentence later.
  const before = (await asked()).length;
  await t.page.keyboard.press('Control+,');
  await t.page.click('.set-tabs button:has-text("Reading")');
  await t.page.locator('.set-voice:has(span:text-is("English")) select').selectOption('Daan');
  await t.page.waitForFunction(() => document.querySelector('#player select').value === 'Daan');
  await until(async () => (await asked()).slice(before).some(({ language }) => language === 'nl'));
  assert.deepEqual(t.problems, []);
});

test('the first time it offers them, reads on meanwhile, and changes over when they are there', async () => {
  await begin('none', { settings: { speechVoices: { nl: 'Frank', en: 'Frank' } } });
  await read();
  await t.page.waitForSelector('.player-news button:has-text("Get natural voices (357 MB)")');
  assert.equal((await t.page.evaluate(() => windowsSaid)).length > 0, true);
  assert.deepEqual(await calls(), [], 'nothing without asking');
  await t.page.click('.player-news button:has-text("Get natural voices")');
  await t.page.waitForSelector('.player-news:has-text("Getting the natural voices: 0%")');
  // The reading starts again with another voice. That must not take the place of how far it is.
  await t.page.click('#player [aria-label="Next sentence"]');
  await t.page.waitForTimeout(300);
  assert.match(await news(), /Getting the natural voices/);
  await voice('test.set({ status: "loading", progress: 0.43 })');
  await t.page.waitForSelector('.player-news:has-text("43%")');
  assert.equal(await t.page.locator('#player [aria-label="Pause"]').count(), 1);
  assert.deepEqual(await played(), []);
  await voice('test.set({ status: "ready", progress: 1 })');
  await t.page.waitForFunction(() => window.played.length > 0);
  const [first] = await asked();
  assert.equal(first.language, 'en');
  assert.match(await news(), /are ready/);
  assert.match(await t.page.locator('#player select').first().evaluate((node) => node.selectedOptions[0].textContent), /Alba, natural/);
  assert.deepEqual(t.problems, []);
});

test('no, thanks is no, also the next time', async () => {
  const frame = await begin('none', { settings: { speechVoices: { en: 'Frank' } } });
  assert.ok(frame);
  await read();
  await t.page.click('.player-news button:has-text("No, thanks")');
  await t.page.click('#player [aria-label="Next paragraph"]');
  await t.page.waitForTimeout(200);
  assert.equal(await news(), '');
  assert.equal(await t.page.evaluate(() => window.blad.getSettings().then(({ offerVoices }) => offerVoices)), false);
  assert.deepEqual(await calls(), []);
});

test('it reads on by itself, gets the next sentences ready, and goes on at the same word', async () => {
  const frame = await begin('ready');
  await read();
  await t.page.waitForFunction(() => window.played.length === 1);
  await t.page.waitForTimeout(900);
  assert.ok(new Set((await asked()).map(({ text }) => text)).size >= 2, 'the next is there before it is needed');
  assert.ok(await frame.evaluate(() => document.querySelector('.speaking .word, .word.speaking, [class*="word"]')), 'the word is marked');
  await t.page.click('#player [aria-label="Pause"]');
  const before = (await asked()).length;
  await t.page.click('#player [aria-label="Read"]');
  await t.page.waitForFunction(() => window.played.length === 2);
  const [, second] = await played();
  assert.ok(second.at >= 0.4, `it goes on at ${second.at}`);
  assert.equal((await asked()).length, before, 'the sound was kept');
  await t.page.selectOption('.player-speed', '2');
  await t.page.waitForFunction(() => window.played.length === 3);
  assert.equal((await played())[2].rate, 2);
  assert.equal((await asked()).length, before);
  await t.page.click('#player [aria-label="Stop"]');
  assert.equal(await frame.locator('.speaking').count(), 0);
  const { length } = await played();
  await t.page.waitForTimeout(400);
  assert.equal((await played()).length, length, 'silent after stopping');
  assert.deepEqual(t.problems, []);
});

test('when they don’t work, the voice of Windows takes over', async () => {
  await begin('ready', { broken: true });
  await read();
  await t.page.waitForSelector('.player-news:has-text("don’t work now")');
  await t.page.waitForFunction(() => windowsSaid.length > 0);
  assert.deepEqual(await played(), []);
});

test('without any voice it can get them too', async () => {
  await begin('none', { windows: false });
  await read();
  await t.page.click('.player-news button:has-text("Get natural voices")');
  assert.deepEqual(await calls(), ['download']);
});

test('the settings say how it is going, let someone hear a voice, and take them away', async () => {
  await begin('none');
  const line = t.page.locator('.set-natural');
  await t.page.keyboard.press('Control+,');
  await t.page.click('.set-tabs button:has-text("Reading")');
  await line.locator('button:has-text("Download")').click();
  await line.locator('button:has-text("Stop")').waitFor();
  await voice('test.set({ status: "loading", progress: 0.5 })');
  await t.page.waitForSelector('.set-natural:has-text("50%")');
  await voice('test.set({ status: "failed", message: "The download stopped." })');
  await line.locator('button:has-text("Go on")').click();
  await voice('test.set({ status: "ready", progress: 1 })');
  await line.locator('button:has-text("Remove")').waitFor();
  await t.page.selectOption('.set-voice:has-text("Dutch") select', 'Alba');
  await t.page.click('[aria-label="Hear the voice for Dutch"]');
  await t.page.waitForFunction(() => window.played.length === 1);
  const [sample] = await asked();
  assert.equal(sample.language, 'en', 'a voice speaks its own language');
  assert.match(sample.text, /^This is how/);
  await t.page.selectOption('.set-voice:has-text("Dutch") select', '');
  await t.page.click('[aria-label="Hear the voice for Dutch"]');
  await t.page.waitForFunction(() => window.played.length === 2);
  assert.equal((await asked())[1].language, 'nl');
  await line.locator('button:has-text("Remove")').click();
  await line.locator('button:has-text("Download")').waitFor();
  assert.deepEqual((await calls()).filter((one) => one !== 'hush'), ['download', 'download', 'remove']);
  assert.deepEqual(t.problems, []);
});

test('there is a pause before the next sentence, and until it is over the one before stays marked', async () => {
  const frame = await begin('ready', { word: 0.02 });
  await frame.evaluate(() => (window.markedNow = () => [...document.querySelectorAll('.speaking')].map((one) => one.outerHTML).join('')));
  await t.page.evaluate(() => {
    window.lengths = [];
    window.marks = [];
    const make = URL.createObjectURL;
    URL.createObjectURL = (blob) => (blob.type === 'audio/wav' && window.lengths.push((blob.size - 44) / 2 / 8000), make.call(URL, blob));
    const { play } = HTMLMediaElement.prototype;
    HTMLMediaElement.prototype.play = function () {
      const marked = () => document.querySelector('iframe').contentWindow.markedNow();
      const atFirst = marked();
      setTimeout(() => window.marks.push([atFirst, marked()]), 70);
      return play.call(this);
    };
  });
  await read();
  await t.page.waitForFunction(() => window.marks.length >= 3, null, { timeout: 20_000 });
  const texts = [...new Set((await asked()).map(({ text }) => text))];
  const lengths = await t.page.evaluate(() => window.lengths);
  const pauses = lengths.slice(0, 3).map((length, index) => Math.round((length - texts[index].match(/\S+/g).length * 0.02) * 100) / 100);
  assert.equal(pauses[0], 0, 'the first begins at once');
  for (const pause of pauses.slice(1)) assert.ok([0.1, 0.15, 0.4, 0.55].includes(pause), `${pauses}`);
  const [, [then, later]] = await t.page.evaluate(() => window.marks);
  assert.ok(then, 'something is marked');
  assert.equal(later, then);
  assert.deepEqual(t.problems, []);
});

/** Every page takes this long to get, as in a large document. */
const slowly = (frame, ms) =>
  frame.evaluate((wait) => {
    const { reading } = viewer.api;
    const real = reading.page.bind(reading);
    Object.defineProperty(reading, 'page', { configurable: true, value: async (number) => (await real(number), await new Promise((done) => setTimeout(done, wait)), real(number)) });
  }, ms);
const has = (label) => t.page.locator(`#player [aria-label="${label}"]:not([disabled])`).count();
/** Press a button the moment that it is there. */
const press = (label) => t.page.evaluate((name) => document.querySelector(`#player [aria-label="${name}"]`).click(), label);

test('Stop, Pause and Close count too while it is still getting a page', async () => {
  const frame = await begin('ready', { word: 0.02 });
  await slowly(frame, 80);
  const marked = () => frame.locator('.speaking').count();
  for (const label of ['Stop', 'Pause', 'Stop and close']) {
    for (const wait of [0, 90, 180, 270, 360]) {
      await read();
      await t.page.waitForSelector('#player [aria-label="Pause"]');
      await t.page.waitForTimeout(wait);
      await press(label);
      const { length } = await played();
      await t.page.waitForTimeout(450);
      const what = `${label} after ${wait} ms`;
      assert.equal(await has('Pause'), 0, `${what}: it goes on`);
      assert.equal((await played()).length, length, `${what}: there is sound`);
      if (label !== 'Pause') assert.equal(await marked(), 0, `${what}: still marked`);
      if (label !== 'Stop and close') await press('Stop and close');
    }
  }
  assert.deepEqual(t.problems, []);
});

test('a pause right after going on keeps the new place', async () => {
  const frame = await begin('ready');
  await read();
  await t.page.waitForFunction(() => window.played.length === 1);
  const first = (await asked())[0].text;
  const text = () => frame.evaluate(() => [...document.querySelectorAll('.speaking .sentence')].map((one) => one.style.top).join());
  const before = await text();
  await slowly(frame, 150);
  await press('Next sentence');
  await t.page.waitForTimeout(400);
  await press('Pause');
  await until(async () => (await text()) && (await text()) !== before);
  const { length } = await played();
  await press('Read');
  await until(async () => (await played()).length > length);
  assert.notEqual((await asked()).at(-1).text, first);
  assert.deepEqual(t.problems, []);
});
