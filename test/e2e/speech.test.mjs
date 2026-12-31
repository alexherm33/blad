// Reading aloud, with a voice that makes no sound: it writes down what it was asked to say.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { after, afterEach, test } from 'node:test';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { selectText, until } from './helpers.mjs';
import { scan } from './scans.mjs';

let t;
afterEach(async () => {
  await t?.stop();
  t = null;
});
after(() => t?.stop());

/** A document with these pages, each a list of lines [text, x, y]. */
async function make(name, pages, draw, language) {
  const pdf = await PDFDocument.create();
  if (language) pdf.setLanguage(language);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = pdf.addPage([595, 842]);
    lines.forEach((line, index) => {
      const [text, x = 60, y = 760 - index * 20] = Array.isArray(line) ? line : [line];
      page.drawText(text, { x, y, size: 12, font });
    });
    draw?.(page);
  }
  await fs.writeFile(t.doc(name), await pdf.save());
  return t.doc(name);
}

/** `voices` are [name, language, on this computer]. Every sentence waits for `next()`. */
const mute = (voices = [['Anna', 'en-GB', true], ['Bart', 'nl-BE', true], ['Cloud', 'en-US', false]]) =>
  t.page.evaluate((list) => {
    const queue = [];
    const fake = Object.assign(new EventTarget(), {
      said: [],
      canceled: 0,
      begin() {
        const [first] = queue;
        if (!first || first.begun) return;
        first.begun = true;
        this.said.push({ text: first.text, voice: first.voice?.name, rate: first.rate, volume: first.volume });
        first.onstart?.({});
      },
      getVoices: () => list.map(([name, lang, localService], index) => ({ name, lang, localService, default: index === 0 })),
      speak(utterance) {
        queue.push(utterance);
        setTimeout(() => this.begin());
      },
      cancel() {
        this.canceled++;
        for (const old of queue.splice(0)) setTimeout(() => old.onerror?.({ error: 'interrupted' }));
      },
      word(index, length) {
        queue[0]?.onboundary?.({ name: 'word', charIndex: index, charLength: length });
      },
      next() {
        queue.shift()?.onend?.({});
        setTimeout(() => this.begin());
      },
      waiting: () => queue.length,
      speaking: () => Boolean(queue[0]?.begun),
    });
    Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
  }, voices);
const said = () => t.page.evaluate(() => speechSynthesis.said.map(({ text }) => text));
const last = async () => (await said()).at(-1);
const heard = (text) => t.page.waitForFunction((wanted) => speechSynthesis.said.at(-1)?.text === wanted, text, { timeout: 4000 }).catch(async () => assert.fail(`expected “${text}”, heard ${JSON.stringify(await said())}`));
/** A sentence can only end once it has begun: a change of settings may just have started it again. */
const next = async () => {
  await t.page.waitForFunction(() => speechSynthesis.speaking(), null, { timeout: 1000 }).catch(() => {});
  await t.page.evaluate(() => speechSynthesis.next());
};
const press = (label) => t.page.click(`#player [aria-label="${label}"]`);
const news = () => t.page.textContent('.player-news');
async function openIt(name, pages, options) {
  t = await launch([], options);
  await mute(options?.voices);
  const file = await make(name, pages, options?.draw, options?.language);
  await t.answer('open', [file]);
  await t.page.click('#open');
  return t.frame();
}
const TWO = [['The first sentence is here. The second', 'one runs over two lines.', ['A new paragraph starts lower down.', 60, 660]], ['This is the other page. It has the end.']];

test('it reads sentence by sentence, over the page, to the end', async () => {
  const frame = await openIt('two.pdf', TWO);
  await frame.click('#read-aloud');
  await heard('The first sentence is here.');
  assert.equal(await frame.locator('.speaking .sentence').count(), 1);
  assert.equal((await t.page.evaluate(() => speechSynthesis.said[0])).voice, 'Anna', 'never one that needs a server');
  await next();
  await heard('The second one runs over two lines.');
  await until(frame, 'a mark on both lines', () => document.querySelectorAll('.speaking .sentence').length === 2);
  await t.page.evaluate(() => speechSynthesis.word(4, 6));
  await until(frame, 'a mark on the word', () => document.querySelectorAll('.speaking .word').length === 1);
  for (const text of ['A new paragraph starts lower down.', 'This is the other page.', 'It has the end.']) {
    await next();
    await heard(text);
  }
  await until(frame, 'the page to come along', () => viewer.pdfViewer.currentPageNumber === 2);
  assert.deepEqual(await t.page.evaluate((path) => window.blad.spoken.get(path), t.doc('two.pdf')), { page: 2, sentence: 1 });
  await next();
  await t.page.waitForFunction(() => document.querySelector('.player-news').textContent === 'That was the end.');
  assert.equal(await frame.locator('.speaking').count(), 0);
  assert.equal(await t.page.evaluate((path) => window.blad.spoken.get(path), t.doc('two.pdf')), null);
  assert.equal(await frame.evaluate(() => viewer.dirty), false, 'reading changes nothing');
  assert.deepEqual(t.problems, []);
});

test('pausing, going on at the same word, stopping and closing', async () => {
  const frame = await openIt('two.pdf', TWO);
  await t.page.keyboard.press('Control+Shift+u');
  await heard('The first sentence is here.');
  await t.page.evaluate(() => speechSynthesis.word(10, 8));
  await press('Pause');
  const before = (await said()).length;
  await next(); // What still comes in is ignored.
  await t.page.waitForTimeout(150);
  assert.equal((await said()).length, before);
  assert.equal(await frame.locator('.speaking .sentence').count(), 1, 'it stays marked');
  await t.page.keyboard.press('Control+Shift+u');
  await heard('sentence is here.');
  await press('Stop');
  assert.equal(await frame.locator('.speaking').count(), 0);
  assert.equal(await t.page.evaluate(() => speechSynthesis.waiting()), 0);
  await press('Read');
  await heard('The first sentence is here.');
  await press('Stop and close');
  assert.equal(await t.page.isHidden('#player'), true);
  assert.deepEqual(t.problems, []);
});

test('sentences and paragraphs forward and back, also while it is paused', async () => {
  await (await openIt('two.pdf', TWO)).click('#read-aloud');
  await heard('The first sentence is here.');
  await press('Next sentence');
  await heard('The second one runs over two lines.');
  await press('Next paragraph');
  await heard('A new paragraph starts lower down.');
  await press('Next paragraph');
  await heard('This is the other page.');
  await press('Previous sentence');
  await heard('A new paragraph starts lower down.');
  await press('Previous paragraph');
  await heard('The first sentence is here.');
  await press('Pause');
  const count = (await said()).length;
  await press('Next sentence');
  await press('Next sentence');
  await t.page.waitForTimeout(150);
  assert.equal((await said()).length, count, 'nothing is said while it is paused');
  await press('Read');
  await heard('A new paragraph starts lower down.');
});

test('fast fingers don’t make it say two things', async () => {
  await (await openIt('two.pdf', TWO)).click('#read-aloud');
  await heard('The first sentence is here.');
  await t.page.evaluate(() => {
    for (const label of ['Next sentence', 'Next sentence', 'Previous sentence', 'Next sentence', 'Next sentence']) document.querySelector(`#player [aria-label="${label}"]`).click();
  });
  await heard('This is the other page.');
  await t.page.waitForTimeout(200);
  assert.ok((await t.page.evaluate(() => speechSynthesis.waiting())) <= 2, 'this one and the next');
  assert.equal(await last(), 'This is the other page.');
});

test('it goes on in another tab, says which document it reads, and stops when that closes', async () => {
  const frame = await openIt('two.pdf', TWO);
  await frame.click('#read-aloud');
  await heard('The first sentence is here.');
  await t.answer('open', [t.doc('report.pdf')]);
  await t.page.keyboard.press('Control+o');
  await t.page.waitForSelector('.tab.active:has-text("report.pdf")');
  await next();
  await heard('The second one runs over two lines.');
  assert.equal(await t.page.textContent('.player-title'), 'two.pdf');
  await t.page.click('.player-title');
  await t.page.waitForSelector('.tab.active:has-text("two.pdf")');
  await t.page.keyboard.press('Control+w');
  await t.page.waitForSelector('#player', { state: 'hidden' });
  assert.equal(await t.page.evaluate(() => speechSynthesis.waiting()), 0);
  assert.deepEqual(t.problems, []);
});

test('each language gets its own voice, and one that is missing is said so', async () => {
  const frame = await openIt('mixed.pdf', [['The cat sits on the roof and looks at the birds that are not there.', ['De kat zit op het dak en kijkt naar de vogels die er niet zijn.', 60, 680], ['Le chat est sur le toit et il regarde les oiseaux qui ne sont pas dans le jardin.', 60, 600]]]);
  await frame.click('#read-aloud');
  await heard('The cat sits on the roof and looks at the birds that are not there.');
  await next();
  await heard('De kat zit op het dak en kijkt naar de vogels die er niet zijn.');
  await next();
  await heard('Le chat est sur le toit et il regarde les oiseaux qui ne sont pas dans le jardin.');
  assert.deepEqual(await t.page.evaluate(() => speechSynthesis.said.map(({ voice }) => voice)), ['Anna', 'Bart', 'Anna']);
  assert.match(await news(), /There is no French voice on this computer/);
  // Another voice for French is remembered, and starts at once.
  await t.page.selectOption('#player [aria-label=Voice]', 'Bart');
  await t.page.waitForFunction(() => speechSynthesis.said.at(-1).voice === 'Bart');
  assert.deepEqual((await t.page.evaluate(() => window.blad.getSettings())).speechVoices, { fr: 'Bart' });
});

test('without a voice there is an explanation instead of silence', async () => {
  const frame = await openIt('two.pdf', TWO, { voices: [['Cloud', 'en-US', false]] });
  await frame.click('#read-aloud');
  await t.page.waitForFunction(() => /no voice that works without the internet/.test(document.querySelector('.player-news').textContent), null, { timeout: 6000 });
  assert.deepEqual(await said(), []);
});

test('speed and volume count at once and are remembered', async () => {
  await (await openIt('two.pdf', TWO)).click('#read-aloud');
  await heard('The first sentence is here.');
  await t.page.selectOption('#player [aria-label=Speed]', '3');
  await t.page.waitForFunction(() => speechSynthesis.said.at(-1).rate === 3);
  await press('Volume, sleep timer and more');
  await t.page.locator('#player [aria-label=Volume]').fill('40');
  await t.page.waitForFunction(() => speechSynthesis.said.at(-1).volume === 0.4);
  const { speechRate, speechVolume } = await t.page.evaluate(() => window.blad.getSettings());
  assert.deepEqual([speechRate, speechVolume], [3, 0.4]);
});

test('only what is selected, and from where someone points', async () => {
  const frame = await openIt('two.pdf', TWO);
  const line = await frame.locator('.textLayer span', { hasText: 'The first sentence' }).boundingBox();
  await selectText(t, [line.x + 1, line.y + line.height / 2], [line.x + line.width * 0.45, line.y + line.height / 2]);
  await frame.locator('.textLayer span', { hasText: 'The first sentence' }).click({ button: 'right', position: { x: 40, y: 8 } });
  await frame.click('.menu:popover-open button:has-text("Read selected text")');
  await t.page.waitForFunction(() => speechSynthesis.said.length === 1);
  const text = await last();
  assert.ok('The first sentence is here.'.startsWith(text.slice(0, 12)) && text.length < 24, text);
  await next();
  await t.page.waitForFunction(() => document.querySelector('.player-news').textContent === 'That was the end.');
  await frame.locator('.textLayer span', { hasText: 'A new paragraph' }).click({ button: 'right' });
  await frame.click('.menu:popover-open button:has-text("Read from here")');
  await heard('A new paragraph starts lower down.');
});

test('some pages only, and from the place where it stopped before', async () => {
  const frame = await openIt('three.pdf', [['Page one is here.'], ['Page two is here.'], ['Page three is here.'], ['Page four is here.']]);
  await frame.click('#read-aloud');
  await heard('Page one is here.');
  await press('Read from…');
  await t.page.click('.menu:popover-open button:has-text("Some pages")');
  await frame.fill('dialog input', '2, 4');
  await t.page.keyboard.press('Enter');
  await heard('Page two is here.');
  await next();
  await heard('Page four is here.');
  await press('Stop and close');
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.click('#read-aloud');
  await heard('Page one is here.');
  await t.page.click('.player-news button:has-text("Go on there")');
  await heard('Page four is here.');
});

test('the sleep timer stops after the page, or when the time is up', async () => {
  const frame = await openIt('two.pdf', TWO);
  await frame.click('#read-aloud');
  await heard('The first sentence is here.');
  await press('Volume, sleep timer and more');
  await t.page.selectOption('#player [aria-label="Sleep timer"]', 'page');
  await next();
  await heard('The second one runs over two lines.');
  await next();
  await heard('A new paragraph starts lower down.');
  await next();
  await t.page.waitForFunction(() => /sleep timer/.test(document.querySelector('.player-news').textContent));
  assert.equal(await last(), 'A new paragraph starts lower down.');
  await t.page.selectOption('#player [aria-label="Sleep timer"]', '5');
  await press('Read');
  await heard('This is the other page.');
  await t.page.evaluate(() => {
    const { now } = Date;
    Date.now = () => now() + 6 * 60_000;
  });
  await next();
  await t.page.waitForFunction(() => /sleep timer/.test(document.querySelector('.player-news').textContent) && document.querySelector('.player-play').title === 'Read');
});

test('the player can be moved with the mouse and the keys, made small, and the text stays clear of it', async () => {
  const frame = await openIt('long.pdf', [Array.from({ length: 36 }, (_, index) => `Sentence number ${index + 1} stands on a line.`)]);
  await frame.click('#read-aloud');
  await heard('Sentence number 1 stands on a line.');
  for (let index = 0; index < 22; index++) await press('Next sentence');
  await heard('Sentence number 23 stands on a line.');
  await t.page.waitForTimeout(700);
  const mark = await frame.locator('.speaking .sentence').boundingBox();
  const player = await t.page.locator('#player').boundingBox();
  assert.ok(mark.y + mark.height <= player.y, `the text at ${mark.y} is under the player at ${player.y}`);
  await t.page.mouse.move(player.x + 20, player.y + 20);
  const grip = await t.page.locator('.player-grip').boundingBox();
  await t.page.mouse.move(grip.x + 10, grip.y + 10);
  await t.page.mouse.down();
  await t.page.mouse.move(300, 200, { steps: 4 });
  await t.page.mouse.up();
  const moved = await t.page.locator('#player').boundingBox();
  assert.ok(Math.abs(moved.x + 18 - 300) < 30 && Math.abs(moved.y + 24 - 200) < 40, JSON.stringify(moved));
  await t.page.locator('.player-grip').focus();
  await t.page.keyboard.press('ArrowDown');
  assert.ok((await t.page.locator('#player').boundingBox()).y > moved.y + 20);
  await press('Smaller');
  assert.ok((await t.page.locator('#player').boundingBox()).height < 70);
  assert.equal(await t.page.isVisible('.player-play'), true);
});

test('a change to the pages stops it', async () => {
  const frame = await openIt('two.pdf', TWO);
  await frame.click('#read-aloud');
  await heard('The first sentence is here.');
  await frame.evaluate(() => viewer.rail.actions.remove());
  await t.page.waitForFunction(() => /pages of this document changed/.test(document.querySelector('.player-news').textContent));
  await press('Read');
  await heard('This is the other page.');
  assert.deepEqual(t.problems, []);
});

test('nothing is said when Blad starts', async () => {
  const frame = await openIt('two.pdf', TWO, { settings: { startup: 'continue' } });
  await frame.click('#read-aloud');
  await heard('The first sentence is here.');
  const { dir } = t;
  await t.page.waitForTimeout(1300);
  await t.kill();
  t = await launch([], { from: dir });
  await t.frame();
  assert.equal(await t.page.isHidden('#player'), true);
  assert.equal(await t.page.evaluate(() => speechSynthesis.speaking || speechSynthesis.pending), false);
});

test('two columns are read one after the other, without the line at the top of every page and the page numbers', async () => {
  const column = (x, words) => words.map((text, index) => [text, x, 700 - index * 16]);
  // Every page has words of its own: what is the same on each page counts as a header.
  const own = ['', 'apple', 'river', 'winter'];
  const sheet = (number) => [['Course notes 2026', 60, 810], ...column(60, [`Left ${own[number]} starts here and runs on`, 'to the second line of the column', `until ${own[number]} ends on the third.`]), ...column(320, [`Right ${own[number]} comes after the left one`, 'and it has as many lines as that', `so no ${own[number]} may be mixed up.`]), [`${number}`, 295, 30]];
  await openIt('columns.pdf', [sheet(1), sheet(2), sheet(3)]);
  await t.page.keyboard.press('Control+Shift+u');
  for (const number of [1, 2, 3]) {
    await heard(`Left ${own[number]} starts here and runs on to the second line of the column until ${own[number]} ends on the third.`);
    await next();
    await heard(`Right ${own[number]} comes after the left one and it has as many lines as that so no ${own[number]} may be mixed up.`);
    await next();
  }
  assert.equal((await said()).length, 6);
  assert.deepEqual(t.problems, []);
});

const saidBy = () => t.page.evaluate(() => speechSynthesis.said.at(-1).voice);
const chosenVoice = () => t.page.locator('#player [aria-label=Voice]').inputValue();

test('the voice that someone chooses is the one that reads, also when the language of the text isn’t clear', async () => {
  const frame = await openIt('short.pdf', [['Osmose.', ['Diffusie.', 60, 700], ['Fotosynthese.', 60, 640]]]);
  await frame.click('#read-aloud');
  await heard('Osmose.');
  assert.equal(await saidBy(), 'Anna');
  await t.page.selectOption('#player [aria-label=Voice]', 'Bart');
  await t.page.waitForFunction(() => speechSynthesis.said.length > 1);
  assert.deepEqual([await saidBy(), await chosenVoice()], ['Bart', 'Bart']);
  await next();
  await heard('Diffusie.');
  assert.deepEqual([await saidBy(), await chosenVoice()], ['Bart', 'Bart']);
});

test('a voice for a text that only calls itself English counts for that document, and one from the settings is heard at once', async () => {
  const frame = await openIt('guess.pdf', [['Osmose.', ['Diffusie.', 60, 700]]], { language: 'en-US' });
  await frame.click('#read-aloud');
  await heard('Osmose.');
  await t.page.selectOption('#player [aria-label=Voice]', 'Bart');
  await t.page.waitForFunction(() => speechSynthesis.said.at(-1).voice === 'Bart');
  assert.equal(await t.page.evaluate(() => speechSynthesis.said.filter(({ voice }) => voice === 'Bart').length), 1, 'it begins once');
  assert.deepEqual((await t.page.evaluate(() => window.blad.getSettings())).speechVoices, {}, 'English texts keep their voice');
  await next();
  await heard('Diffusie.');
  assert.deepEqual([await saidBy(), await chosenVoice(), await news()], ['Bart', 'Bart', '']);
  assert.deepEqual(t.problems, []);
});

test('a Dutch document that calls itself English is read by the Dutch voice, its short lines too', async () => {
  const text = ['De cel', ['De cel is de kleinste eenheid van het leven en alle planten en dieren', 60, 700], ['bestaan uit cellen, die zich ook kunnen delen als dat nodig is.', 60, 680], ['Celdeling', 60, 620]];
  const frame = await openIt('dutch.pdf', [text], { language: 'en-US' });
  await frame.click('#read-aloud');
  for (const [at, line] of ['De cel', 'De cel is de kleinste eenheid van het leven en alle planten en dieren bestaan uit cellen, die zich ook kunnen delen als dat nodig is.', 'Celdeling'].entries()) {
    if (at) await next();
    await heard(line);
    assert.deepEqual([await saidBy(), await chosenVoice()], ['Bart', 'Bart'], line);
  }
  assert.deepEqual(t.problems, []);
});

test('a formula is read as people say it, with its fractions', async () => {
  const lines = [['This is how you find the speed.', 60, 760], ['The speed is v =', 60, 720], ['s + 2', 159, 727], ['t', 170, 711], ['and nothing else.', 196, 720], ['Then the text goes on.', 60, 680]];
  const draw = (page) => page.drawLine({ start: { x: 157, y: 723.2 }, end: { x: 190, y: 723.2 }, thickness: 0.6 });
  const frame = await openIt('formula.pdf', [lines], { draw });
  await frame.click('#read-aloud');
  await heard('This is how you find the speed.');
  await next();
  await heard('The speed is v = (s + 2) ÷ t and nothing else.');
  await until(frame, 'a mark on every part of it', () => document.querySelectorAll('.speaking .sentence').length === 4);
  // The t under the line.
  await t.page.evaluate(() => speechSynthesis.word(27, 1));
  await until(frame, 'a mark on the letter under the line', () => {
    const word = document.querySelector('.speaking .word')?.getBoundingClientRect();
    const below = [...document.querySelectorAll('.textLayer span')].find((span) => span.textContent === 't').getBoundingClientRect();
    return word && Math.abs(word.left - below.left) < 4 && Math.abs(word.top - below.top) < 8;
  });
  await next();
  await heard('Then the text goes on.');
  assert.deepEqual(t.problems, []);
});

test('a table is read row by row, and a cell of two lines as a whole', async () => {
  const rows = [['Causes of the great war', 'What came out of the war'], ['The murder of the prince', 'Many soldiers died'], ['The race for more and', 'Germany had to pay'], ['heavier weapons', 'for all of it']];
  const lines = [['Before the table there is a line of text that goes over both.', 60, 760], ...rows.flatMap(([a, b], at) => [[a, 66, 720 - at * 16], [b, 246, 720 - at * 16]]), ['After it the text goes on.', 60, 620]];
  const draw = (page) => {
    for (const y of [733, 717, 701, 669]) page.drawLine({ start: { x: 60, y }, end: { x: 420, y } });
    for (const x of [60, 240, 420]) page.drawLine({ start: { x, y: 733 }, end: { x, y: 669 } });
  };
  const frame = await openIt('table.pdf', [lines], { draw });
  await frame.click('#read-aloud');
  await heard('Before the table there is a line of text that goes over both.');
  for (const text of ['Causes of the great war, What came out of the war', 'The murder of the prince, Many soldiers died', 'The race for more and heavier weapons, Germany had to pay for all of it']) {
    await next();
    await heard(text);
  }
  await until(frame, 'a mark on both cells', () => document.querySelectorAll('.speaking .sentence').length === 4);
  // A word in the second cell: the comma in between isn't on the page.
  await t.page.evaluate(() => speechSynthesis.word(39, 7));
  await until(frame, 'a mark on the word in the second cell', () => {
    const word = document.querySelector('.speaking .word')?.getBoundingClientRect();
    const germany = [...document.querySelectorAll('.textLayer span')].find((span) => span.textContent.startsWith('Germany')).getBoundingClientRect();
    return word && Math.abs(word.left - germany.left) < 4 && Math.abs(word.top - germany.top) < 8;
  });
  if (process.env.PICTURE) await t.page.screenshot({ path: process.env.PICTURE });
  await next();
  await heard('After it the text goes on.');
  await press('Previous sentence');
  await heard('The race for more and heavier weapons, Germany had to pay for all of it');
  assert.deepEqual(t.problems, []);
});

test('references to sources are skipped, until that is turned off', async () => {
  const frame = await openIt('sources.pdf', [['Cells are small [12, 14] and alive (Jansen et al., 2019).', 'The next sentence follows here.']]);
  await frame.click('#read-aloud');
  await heard('Cells are small and alive.');
  await press('Volume, sleep timer and more');
  await t.page.click('.player-check:has-text("Skip references to sources")');
  await heard('Cells are small [12, 14] and alive (Jansen et al., 2019).');
  if (process.env.PICTURE2) await t.page.screenshot({ path: process.env.PICTURE2 });
  await next();
  await heard('The next sentence follows here.');
  assert.deepEqual(t.problems, []);
});

test('on a scan it offers to recognise the words, and then reads them', async () => {
  t = await launch([]);
  await mute();
  await fs.writeFile(t.doc('scan.pdf'), await scan());
  await t.answer('open', [t.doc('scan.pdf')]);
  await t.page.click('#open');
  const frame = await t.page.waitForSelector('iframe.active').then((element) => element.contentFrame());
  await until(frame, 'the scan', () => window.viewer?.doc && document.querySelector('.page[data-loaded="true"]'));
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await t.page.keyboard.press('Control+Shift+u');
  await t.page.waitForSelector('dialog[open] h2:has-text("There is no text on this page")');
  await t.page.keyboard.press('Escape');
  await t.page.waitForSelector('#player', { state: 'hidden' });
  await t.page.keyboard.press('Control+Shift+u');
  await t.page.click('dialog[open] button:has-text("Make searchable")');
  await frame.click('dialog[open]:has(.languages) .primary');
  await frame.waitForFunction(() => /can now be searched/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'), null, { timeout: 40_000 });
  assert.deepEqual(await said(), []);
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await t.page.keyboard.press('Control+Shift+u');
  await t.page.waitForFunction(() => speechSynthesis.said.length > 0);
  assert.match((await said())[0], /mevrouw Peeters/);
  assert.deepEqual(t.problems, []);
});

test('in a document of a thousand pages it starts at once, and only looks at the pages it needs', async () => {
  await openIt('thousand.pdf', Array.from({ length: 1000 }, (_, index) => [`This is what page ${index + 1} says.`]));
  const frame = await t.frame();
  await frame.evaluate(() => {
    window.asked = new Set();
    const { getPage } = viewer.doc.__proto__;
    viewer.doc.__proto__.getPage = function (number) {
      asked.add(number);
      return getPage.call(this, number);
    };
    viewer.pdfViewer.currentPageNumber = 900;
  });
  await until(frame, 'page 900', () => document.querySelector('.page[data-page-number="900"][data-loaded="true"]'));
  const began = Date.now();
  await t.page.keyboard.press('Control+Shift+u');
  await heard('This is what page 900 says.');
  assert.ok(Date.now() - began < 1500, `it took ${Date.now() - began} ms`);
  await next();
  await heard('This is what page 901 says.');
  const count = await frame.evaluate(() => asked.size);
  assert.ok(count < 40, `${count} pages were looked at`);
  assert.deepEqual(t.problems, []);
});

test('the settings don’t stop it, only trying a voice does', async () => {
  await openIt('two.pdf', TWO);
  await t.page.keyboard.press('Control+Shift+u');
  await heard('The first sentence is here.');
  await t.page.click('#home-button');
  await t.page.click('#settings');
  await t.page.click('.set-tabs button:has-text("Reading")');
  await t.page.click('.settings button:has-text("Done")');
  await t.page.waitForTimeout(150);
  assert.equal(await t.page.locator('#player [aria-label="Pause"]').count(), 1);
  await next();
  await heard('The second one runs over two lines.');
  await t.page.click('#settings');
  await t.page.click('.set-tabs button:has-text("Reading")');
  await t.page.click('.settings [aria-label="Hear the voice for English"]');
  await t.page.waitForFunction(() => speechSynthesis.waiting() === 1);
  assert.equal(await t.page.locator('#player [aria-label="Pause"]').count(), 0, 'never two voices at once');
  await t.page.click('.settings button:has-text("Done")');
  assert.equal(await t.page.evaluate(() => speechSynthesis.waiting()), 0);
  assert.deepEqual(t.problems, []);
});

test('side by side, it reads the document that is being used', async () => {
  t = await launch(['report.pdf']);
  await mute();
  const file = await make('other.pdf', [['Only the other document says this.']]);
  await t.answer('open', [file]);
  await t.page.keyboard.press('Control+o');
  await t.page.waitForSelector('.tab.active:has-text("other.pdf")');
  const frame = await t.frame();
  await frame.click('#view-menu');
  await frame.click('.menu:popover-open button:has-text("Side by side")');
  await t.page.click('.choices button:has-text("report.pdf")');
  await t.page.waitForSelector('.frames iframe.shown');
  await t.page.click('.tab-name:has-text("other.pdf")');
  await t.page.keyboard.press('Control+Shift+u');
  await heard('Only the other document says this.');
  assert.match(await t.page.textContent('#player'), /other/);
  assert.deepEqual(t.problems, []);
});
