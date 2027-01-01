// Save as a sound file, with a voice that only hums: nothing is heard, and nothing is downloaded.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before } from 'node:test';
import * as lib from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { openWith } from './helpers.mjs';

let t, frame;
const RATE = 24_000;
/** Each letter takes a hundredth of a second. Dutch hums lower than English. */
const PER_LETTER = 0.01;

before(async () => {
  t = await launch(['report.pdf']);
  const doc = await lib.PDFDocument.create();
  const font = await doc.embedFont(lib.StandardFonts.Helvetica);
  const pages = [
    ['De hond loopt door het bos en hij is heel erg blij.', 'Daarna gaat hij weer naar huis om te eten.'],
    ['The teacher gave the students a book and they read it.', 'After that they went home with the others.'],
    ['Dit is de laatste bladzijde van het hele verhaal.'],
  ];
  for (const lines of pages) {
    const page = doc.addPage([595, 842]);
    lines.forEach((line, i) => page.drawText(line, { x: 60, y: 700 - i * 120, size: 16, font }));
  }
  doc.addPage([595, 842]);
  await fs.writeFile(t.doc('story.pdf'), await doc.save());
  await t.app.evaluate(({ ipcMain, BrowserWindow }, [rate, perLetter]) => {
    const test = (globalThis.soundTest = { asked: [], wait: 0, answers: [], status: 'none' });
    const state = () => ({ status: test.status, progress: 0.4, message: '', size: 357_000_000 });
    test.set = (status) => {
      test.status = status;
      BrowserWindow.getAllWindows()[0].webContents.send('voices', state());
    };
    const replace = (channel, answer) => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (_event, ...args) => answer(...args));
    };
    replace('voices:state', state);
    replace('voices:download', () => {});
    replace('voices:hush', () => {});
    replace('voices:say', async ({ text, language }) => {
      test.asked.push({ text, language });
      if (test.wait) await new Promise((resolve) => setTimeout(resolve, test.wait));
      const answer = test.answers.shift();
      if (answer === 'null') return null;
      if (answer === 'fail') throw new Error('No');
      const pitch = language === 'nl' ? 200 : 800;
      return { samples: Int16Array.from({ length: Math.round(text.length * perLetter * rate) }, (_, i) => 12_000 * Math.sin((i / rate) * pitch * 2 * Math.PI)), rate, words: [[0, 0]] };
    });
  }, [RATE, PER_LETTER]);
  await openWith(t, 'story.pdf');
  frame = await t.frame();
});
after(() => t?.stop());

const set = (changes) => t.app.evaluate((_, some) => void Object.assign(globalThis.soundTest, some), changes);
const status = (value) => t.app.evaluate((_, now) => globalThis.soundTest.set(now), value);
const asked = () => t.app.evaluate(() => globalThis.soundTest.asked.splice(0));
async function begin() {
  await frame.click('#more-menu');
  await frame.click('[role^=menuitem]:has-text("Save as a sound file")');
  await t.page.waitForSelector('dialog[open]');
}
const press = (label) => t.page.click(`dialog[open] button:text-is("${label}")`);
const message = (words) => t.page.waitForFunction((some) => document.querySelector('#recording p').textContent.includes(some) && !document.querySelector('#recording').hidden, words, { timeout: 8000, polling: 50 });
async function offer(file) {
  await t.app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async (_win, options) => {
      global.offered = options.defaultPath;
      return filePath ? { canceled: false, filePath } : { canceled: true };
    };
  }, file);
}
/** How long it is, and for every tenth of a second how loud and how high. */
const listen = async (file) =>
  t.page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
    const sound = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes.buffer);
    const data = sound.getChannelData(0);
    const parts = [];
    for (let at = 0; at + 4800 <= data.length; at += 4800) {
      let [loud, turns] = [0, 0];
      for (let i = at; i < at + 4800; i++) {
        loud = Math.max(loud, Math.abs(data[i]));
        // Not in the near silence around a sentence, where there is only a little noise.
        if (i > at && loud > 0.05 && data[i] > 0 !== data[i - 1] > 0) turns++;
      }
      // A part in which it begins or ends is half empty, and sounds lower than it is.
      parts.push(loud < 0.05 ? '-' : turns < 100 ? 'n' : 'e');
    }
    return { seconds: sound.duration, shape: parts.join('') };
  }, (await fs.readFile(file)).toString('base64'));

test('without the natural voices it says what is needed', async () => {
  await begin();
  assert.match(await t.page.textContent('dialog[open]'), /needs the natural voices/);
  await press('Cancel');
  await status('loading');
  await begin();
  assert.match(await t.page.textContent('dialog[open]'), /still on their way/);
  await press('OK');
  await status('ready');
});

test('each text is read in its own language, and the file has all of it', async () => {
  await begin();
  assert.equal(await t.page.inputValue('.recording-ask input'), '1-4');
  assert.deepEqual(await t.page.locator('.recording-ask option').allTextContents(), ['In the language of the text', 'Daan', 'Alba']);
  const out = t.doc('story.m4a');
  await offer(out);
  await press('Choose a place…');
  await message('Saved story.m4a.');
  assert.equal(await t.app.evaluate(() => global.offered), out);
  const all = await asked();
  assert.deepEqual(all.map(({ language }) => language), ['nl', 'nl', 'en', 'en', 'nl']);
  const { seconds, shape } = await listen(out);
  const letters = all.reduce((sum, { text }) => sum + text.length, 0) * PER_LETTER;
  // Two new paragraphs, two new pages and the end.
  const wanted = letters + 2 * 0.55 + 2 * 0.4 + 0.5;
  assert.ok(Math.abs(seconds - wanted) < 0.15, `${seconds} is not ${wanted}`);
  assert.match(shape, /^-?n+-{4,6}n+-{2,5}[en]?e+[en]?-{4,6}[en]?e+[en]?-{2,5}n+-+$/);
  const file = await fs.readFile(out);
  assert.equal(file.toString('latin1', 4, 12), 'ftypM4A ');
  assert.ok(file.length < seconds * 16_000, `${file.length} bytes`);
});

test('the browser plays it from the middle too', async () => {
  const played = await t.page.evaluate(async (base64) => {
    const audio = new Audio(URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))], { type: 'audio/mp4' })));
    audio.muted = true;
    await new Promise((resolve, reject) => ((audio.onloadedmetadata = resolve), (audio.onerror = () => reject(new Error(audio.error.message)))));
    audio.currentTime = audio.duration / 2;
    await new Promise((resolve) => (audio.onseeked = resolve));
    await audio.play();
    await new Promise((resolve) => setTimeout(resolve, 200));
    audio.pause();
    return [audio.currentTime > audio.duration / 2, audio.error];
  }, (await fs.readFile(t.doc('story.m4a'))).toString('base64'));
  assert.deepEqual(played, [true, null]);
});

test('some pages with one voice, under a name without its ending', async () => {
  await begin();
  await t.page.fill('.recording-ask input', '9');
  await press('Choose a place…');
  assert.match(await t.page.textContent('.recording-ask .error'), /pages 1 to 4/);
  await t.page.fill('.recording-ask input', '2');
  await t.page.selectOption('.recording-ask select', { label: 'Daan' });
  await offer(t.doc('chapter'));
  await press('Choose a place…');
  await message('Saved chapter.m4a.');
  assert.equal(await t.app.evaluate(() => global.offered), t.doc('story, page 2.m4a'));
  assert.deepEqual((await asked()).map(({ language }) => language), ['nl', 'nl']);
  assert.match((await listen(t.doc('chapter.m4a'))).shape, /^-?n+-+n+-+$/);
});

test('Stop leaves no file, and only one is made at a time', async () => {
  await set({ wait: 400 });
  await begin();
  await offer(t.doc('stopped.m4a'));
  await press('Choose a place…');
  await message('%');
  await begin();
  assert.match(await t.page.textContent('dialog[open]'), /already making a sound file/);
  await press('OK');
  await t.page.click('#recording button:text-is("Stop")');
  await t.page.waitForSelector('#recording', { state: 'hidden' });
  await assert.rejects(fs.stat(t.doc('stopped.m4a')));
  await set({ wait: 0 });
  await asked();
});

test('what the player took along is asked again, and a sentence that fails is mentioned', async () => {
  await set({ answers: ['null', 'null', 'ok', 'fail', 'fail', 'fail'] });
  await begin();
  await offer(t.doc('again.m4a'));
  await press('Choose a place…');
  await message('1 sentence could not be read and was left out');
  const texts = (await asked()).map(({ text }) => text.slice(0, 7));
  assert.deepEqual(texts, ['De hond', 'De hond', 'De hond', 'Daarna ', 'Daarna ', 'Daarna ', 'The tea', 'After t', 'Dit is ']);
});

test('when the voices stop working, it ends and says so', async () => {
  await set({ answers: Array(20).fill('fail') });
  await begin();
  await offer(t.doc('broken.m4a'));
  await press('Choose a place…');
  await message('broken.m4a could not be made. The voices stopped working. Nothing was saved.');
  await assert.rejects(fs.stat(t.doc('broken.m4a')));
  await set({ answers: [] });
  await asked();
});

test('a page without text says what to do', async () => {
  await begin();
  await t.page.fill('.recording-ask input', '4');
  await offer(t.doc('empty.m4a'));
  await press('Choose a place…');
  await message('There is no text to read on these pages');
  await t.page.click('#recording button:text-is("Close")');
  assert.equal(await t.page.isVisible('#recording'), false);
});

test('without the encoder it becomes a .wav', async () => {
  await t.page.evaluate(() => (window.keptEncoder = AudioEncoder, (window.AudioEncoder = undefined)));
  await begin();
  await t.page.fill('.recording-ask input', '1');
  const out = t.doc('plain.wav');
  await offer(out);
  await press('Choose a place…');
  await message('Saved plain.wav.');
  assert.match(await t.app.evaluate(() => global.offered), /story, page 1\.wav$/);
  assert.match((await listen(out)).shape, /^-?n+-+n+$/);
  await t.page.evaluate(() => (window.AudioEncoder = window.keptEncoder));
  await asked();
});

test('the document may be closed meanwhile, and closing Blad asks first', async () => {
  await set({ wait: 300 });
  await begin();
  const out = t.doc('closed.m4a');
  await offer(out);
  await press('Choose a place…');
  await message('%');
  await t.page.keyboard.press('Control+w');
  await t.page.waitForSelector('.tab:has-text("story.pdf")', { state: 'detached' });
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await t.page.waitForSelector('dialog[open]');
  assert.match(await t.page.textContent('dialog[open]'), /still making a sound file/);
  await press('Keep going');
  await message('Saved closed.m4a.');
  assert.equal((await asked()).length, 5);
  assert.ok((await listen(out)).seconds > 2);
});

test('nothing went wrong in the window', () => assert.deepEqual(t.problems.filter((text) => !/voices:say/.test(text)), []));
