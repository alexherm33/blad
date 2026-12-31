// Test yourself: highlighted words are covered until you ask for them.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { launch } from './app.mjs';
import { openWith, save, selectText, settled, until } from './helpers.mjs';
import { studied } from './studies.mjs';

let t, frame;
before(async () => {
  t = await launch(['report.pdf']);
  await fs.writeFile(t.doc('studied.pdf'), await studied());
  await t.answer('open', [t.doc('studied.pdf')]);
  await t.page.keyboard.press('Control+o');
  await t.page.waitForSelector('.tab.active:has-text("studied.pdf")');
  frame = await t.frame();
  await frame.click('[data-panel=notes]');
});
after(() => t?.stop());
beforeEach(async () => {
  await frame.evaluate(() => {
    viewer.quiz.stop();
    viewer.pdfViewer.currentPageNumber = 1;
  });
});

const start = async () => {
  await frame.click('#quiz-start');
  await frame.waitForSelector('#quiz:not([hidden])');
};
/** What the bar says, without the words that only a screen reader gets. */
const bar = () => frame.evaluate(() => [...document.querySelector('#quiz').children].filter((part) => !part.matches('.unseen')).map((part) => part.innerText).join(' ').replace(/\s+/g, ' ').trim());
/** Click a cover that is still closed, in the middle of its first line. They are counted from top to bottom. */
async function open(which) {
  const [x, y] = await frame.evaluate((at) => {
    const cornersOf = (cover) => cover.getAttribute('d').split('Z')[0].slice(1).split('L').map((corner) => corner.split(' ').map(Number));
    const all = [...document.querySelectorAll('.page[data-page-number="1"] .covers g path:not(.open)')];
    const place = (cover) => cornersOf(cover)[0][1] * 1000 + cornersOf(cover)[0][0];
    const cover = all.sort((a, b) => place(a) - place(b)).at(at);
    const corners = cornersOf(cover);
    const middle = new DOMPoint((corners[0][0] + corners[2][0]) / 2, (corners[0][1] + corners[2][1]) / 2).matrixTransform(cover.getScreenCTM());
    return [middle.x, middle.y];
  }, which);
  const { x: left, y: top } = await (await t.page.$('iframe.active')).boundingBox();
  await t.page.mouse.click(left + x, top + y);
}
const press = async (...keys) => {
  for (const key of keys) await t.page.keyboard.press(key);
};
/** Every sign on the page that lies under a cover, as one text for each cover. */
const covered = (page = 1) =>
  frame.evaluate((number) => {
    const layer = document.querySelector(`.page[data-page-number="${number}"] .textLayer`);
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const under = new Map();
    while (walker.nextNode()) {
      const { currentNode: node } = walker;
      for (let at = 0; at < node.length; at++) {
        if (!node.data[at].trim()) continue;
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        const { left, top, width, height } = range.getBoundingClientRect();
        // All of the sign, not only its middle.
        const hits = [[0.5, 0.5], [0.05, 0.08], [0.95, 0.92]].map(([x, y]) => document.elementsFromPoint(left + width * x, top + height * y).find((one) => one.matches('.covers path')));
        if (!hits[0]) continue;
        const partly = hits.some((hit) => !hit) ? '?' : '';
        under.set(hits[0], (under.get(hits[0]) ?? '') + node.data[at] + partly);
      }
    }
    return [...under.values()];
  }, page);

/** How many dark dots can be seen where the first line of a cover is: letters, unless they are covered. */
async function letters(selector) {
  const box = await frame.evaluate((which) => {
    const cover = document.querySelector(which);
    const [from, , to] = cover.getAttribute('d').split('Z')[0].slice(1).split('L').map((corner) => corner.split(' ').map(Number)).map(([x, y]) => new DOMPoint(x, y).matrixTransform(cover.getScreenCTM()));
    return { x: from.x, y: from.y, width: to.x - from.x, height: to.y - from.y };
  }, selector);
  const { x, y } = await (await t.page.$('iframe.active')).boundingBox();
  const picture = await loadImage(await t.page.screenshot({ clip: { x: x + box.x + 6, y: y + box.y + 6, width: box.width - 12, height: box.height - 12 } }));
  const ink = createCanvas(picture.width, picture.height).getContext('2d');
  ink.drawImage(picture, 0, 0);
  const { data } = ink.getImageData(0, 0, picture.width, picture.height);
  let dark = 0;
  for (let at = 0; at < data.length; at += 4) if (data[at] + data[at + 1] + data[at + 2] < 200) dark++;
  return dark;
}

test('every highlighted word is covered whole, and nothing else', async () => {
  await start();
  assert.equal(await bar(), '1 / 8 Show the words Space');
  assert.deepEqual((await covered()).sort(), ['Diffusion', 'Osmosis', 'movementofwaterthroughamem-brane']);
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  for (const colour of ['255 153 204', '255 255 0']) assert.equal(await letters(`.covers path[style*="${colour}"]`), 0);
  await press('Space');
  assert.ok((await letters('.covers path.open')) > 30);
});

test('the keys: show, knew it, not yet, and practising the rest', async () => {
  await start();
  await press('Space');
  assert.equal(await bar(), '1 / 8 Not yet ← I knew it →');
  assert.deepEqual((await covered()).sort(), ['Diffusion', 'movementofwaterthroughamem-brane']);
  const { top } = await frame.evaluate(() => ({ top: document.querySelector('#container').scrollTop }));
  await press('Space'); // Nothing left to show, and no scrolling either.
  assert.equal(await frame.evaluate(() => document.querySelector('#container').scrollTop), top);
  await press('ArrowRight');
  assert.equal(await bar(), '2 / 8 Show the words Space');
  assert.deepEqual((await covered()).sort(), ['Diffusion', 'movementofwaterthroughamem-brane']);
  await press('Enter', 'ArrowLeft');
  for (let left = 6; left > 0; left--) await press('Space', left % 2 ? 'ArrowRight' : 'ArrowLeft');
  assert.equal(await bar(), 'You knew 4 of 8. Start again Practise the other 4');
  assert.equal(await frame.locator('.covers path.missed').count(), 4);
  await press('Enter');
  assert.equal(await bar(), '1 / 4 Show the words Space');
  for (let left = 4; left > 0; left--) await press('Space', 'ArrowRight');
  assert.equal(await bar(), 'You knew all 4. Start again Done');
  await press('Enter');
  assert.equal(await frame.locator('#quiz').isVisible(), false);
  assert.equal(await frame.locator('.covers').count(), 0);
});

test('a card further on is brought into sight', async () => {
  await start();
  await frame.selectOption('#zoom', '2');
  const seen = async () => frame.locator('.covers path.current').evaluate((cover) => {
    const [box, view] = [cover.getBoundingClientRect(), document.querySelector('#container').getBoundingClientRect()];
    return box.top > view.top && box.bottom < document.querySelector('#quiz').getBoundingClientRect().top && box.left >= view.left && box.left < view.right - 40;
  });
  for (let card = 1; card < 8; card++) {
    await press('Space', 'ArrowRight');
    assert.equal(await seen(), true, `card ${card + 1}`);
  }
  await frame.selectOption('#zoom', 'page-width');
});

test('with the mouse, any cover you like', async () => {
  await start();
  await open(0);
  assert.match(await bar(), /I knew it/);
  assert.match(await frame.textContent('#quiz .unseen'), /^(Osmosis|Diffusion|movement of water through a membrane)$/);
  const left = await covered();
  assert.equal(left.length, 2);
  await frame.click('#quiz .button:has-text("I knew it")');
  assert.equal(await bar(), '2 / 8 Show the words Space');
  // Shown, but not answered: it comes back later.
  await open(0);
  await open(0);
  assert.deepEqual(await covered(), []);
  await frame.click('#quiz .button:has-text("Not yet")');
  assert.equal(await bar(), '3 / 8 Show the words Space');
  await until(frame, 'the next page', () => viewer.pdfViewer.currentPageNumber > 1);
  await frame.click('.quiz-stop');
  assert.equal(await frame.locator('.covers').count(), 0);
});

test('covers stay in place when you zoom, turn the view, or the page is drawn anew', async () => {
  await start();
  const words = ['Diffusion', 'Osmosis', 'movementofwaterthroughamem-brane'];
  for (const change of [
    () => (viewer.pdfViewer.currentScaleValue = '0.75'),
    () => viewer.pdfViewer.getPageView(0).reset(),
    () => (viewer.pdfViewer.pagesRotation = 90),
    () => (viewer.pdfViewer.pagesRotation = 180),
    () => (viewer.pdfViewer.pagesRotation = 270),
    () => (viewer.pdfViewer.pagesRotation = 0),
    () => (viewer.pdfViewer.spreadMode = 1),
    () => (viewer.pdfViewer.spreadMode = 0),
    () => (viewer.pdfViewer.currentScaleValue = 'page-width'),
  ]) {
    await frame.evaluate(change);
    assert.equal(await frame.locator('.page[data-page-number="1"] > .covers').count(), 1, String(change)); // At once, not only when the page is ready.
    await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1) && viewer.pdfViewer.update());
    await until(frame, 'the text', () => document.querySelector('.page[data-page-number="1"] .textLayer:not([hidden]) .endOfContent'));
    await frame.waitForTimeout(100);
    assert.deepEqual((await covered()).sort(), words, String(change));
  }
  // The third page lies on its side in the file itself.
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 3));
  // While a page is drawn anew its old text is hidden, and has no place.
  await until(frame, 'the text of page 3', () => viewer.pdfViewer.getPageView(2).renderingState === 3 && document.querySelector('.page[data-page-number="3"] .textLayer:not([hidden]) .endOfContent'));
  assert.deepEqual(await covered(3), ['words']);
});

test('only the colours you want, by the names you gave them', async () => {
  await start();
  const colour = (name) => frame.locator(`#quiz .swatches [aria-label="${name}"]`);
  await colour('Yellow').click();
  assert.equal(await bar(), '1 / 3 Show the words Space');
  assert.deepEqual((await covered()).sort(), ['Diffusion', 'Osmosis']);
  assert.equal(await colour('Pink').isDisabled(), true); // One has to stay.
  await colour('Yellow').click();
  await colour('Pink').click();
  assert.equal(await bar(), '1 / 5 Show the words Space');
  assert.deepEqual(await covered(), ['movementofwaterthroughamem-brane']);
});

test('letters don’t pick up a tool, a button does and ends the test, and so does Esc', async () => {
  await start();
  await press('h', 'd', 't');
  assert.equal(await frame.evaluate(() => viewer.tools.current), 'select');
  assert.equal(await frame.locator('#quiz').isVisible(), true);
  await frame.click('button[data-tool=highlight]');
  await until(frame, 'the end of the test', () => document.querySelector('#quiz').hidden && !document.querySelector('.covers'));
  await start(); // The other way round the tool is put down.
  assert.equal(await frame.evaluate(() => viewer.tools.current), 'select');
  assert.equal(await frame.locator('#quiz').isVisible(), true);
  await press('Escape');
  assert.equal(await frame.locator('#quiz').isVisible(), false);
});

test('in full screen as well', async () => {
  await start();
  await frame.evaluate(() => viewer.api.onFullScreen(true));
  await press('Space', 'ArrowRight', 'Space', 'ArrowRight', 'Space', 'ArrowRight');
  assert.equal(await bar(), '4 / 8 Show the words Space');
  await until(frame, 'page 2', () => viewer.pdfViewer.currentPageNumber === 2 && document.querySelector('.page[data-page-number="2"] .textLayer .endOfContent'));
  // The covers can only be pointed at once they have been drawn.
  for (let tries = 0; tries < 20 && !(await covered(2)).length; tries++) await t.page.waitForTimeout(25);
  assert.deepEqual((await covered(2)).sort(), ['Rightone', 'three']);
  await press('Escape'); // The test first, full screen after that.
  assert.equal(await frame.evaluate(() => document.querySelector('#quiz').hidden && document.body.classList.contains('presenting')), true);
  await frame.evaluate(() => viewer.api.onFullScreen(false));
});

const insight = () => frame.locator('.covers path.current').evaluate((cover) => {
  const [box, view] = [cover.getBoundingClientRect(), document.querySelector('#container').getBoundingClientRect()];
  return box.width > 0 && box.bottom > view.top && box.top < view.bottom;
});

test('the words are shown where you can see them, also after reading on', async () => {
  await start();
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 4));
  await until(frame, 'the first card to be out of sight', () => document.querySelector('.covers path.current').getBoundingClientRect().bottom < 0);
  await press('Space');
  assert.equal(await insight(), true);
  assert.equal(await bar(), '1 / 8 Not yet ← I knew it →');
});

test('an arrow that is held down gives one answer, and doesn’t turn pages in full screen', async () => {
  await start();
  await frame.evaluate(() => viewer.api.onFullScreen(true));
  await press('Space');
  for (let i = 0; i < 6; i++) await t.page.keyboard.down('ArrowRight');
  await t.page.keyboard.up('ArrowRight');
  assert.equal(await bar(), '2 / 8 Show the words Space');
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentPageNumber), 1);
  await press('Escape');
  await frame.evaluate(() => viewer.api.onFullScreen(false));
});

test('Space is for the test after a click on another button, but not on one reached with Tab', async () => {
  await start();
  await frame.click('#zoom-in');
  const scale = await frame.evaluate(() => viewer.pdfViewer.currentScale);
  await press('Space');
  assert.equal(await bar(), '1 / 8 Not yet ← I knew it →');
  assert.equal(await frame.evaluate(() => viewer.pdfViewer.currentScale), scale);
  await frame.focus('#zoom-out');
  await press('Space');
  assert.ok((await frame.evaluate(() => viewer.pdfViewer.currentScale)) < scale);
  await press('Escape');
  await start();
  await frame.click('#quiz .swatches [aria-label="Yellow"]');
  await press('Space');
  assert.equal(await bar(), '1 / 3 Not yet ← I knew it →');
  await frame.selectOption('#zoom', 'page-width');
});

test('Esc closes an open menu first', async () => {
  await start();
  await frame.click('#more-menu');
  await press('Escape');
  assert.equal(await frame.evaluate(() => Boolean(document.querySelector(':popover-open'))), false);
  assert.equal(await bar(), '1 / 8 Show the words Space');
  await press('Escape');
  assert.equal(await frame.locator('#quiz').isVisible(), false);
});

test('straight after highlighting, on a page with marks that were saved before', async () => {
  const mark = async (from) => {
    const count = await frame.evaluate(() => [...viewer.tools.ui.getEditors(0)].length);
    const { x, y, height } = await frame.locator('.page[data-page-number="1"] .textLayer > span').nth(2).boundingBox();
    await selectText(t, [x + from, y + height / 2], [x + from + 50, y + height / 2]);
    await until(frame, 'the mark', (was) => [...viewer.tools.ui.getEditors(0)].length > was, count);
  };
  const take = async () => {
    await press('h');
    await until(frame, 'the saved marks', () => viewer.tools.current === 'highlight' && [...viewer.tools.ui.getEditors(0)].length >= 3 && viewer.pdfViewer.getPageView(0).renderingState === 3);
    await frame.waitForTimeout(300);
  };
  // PDF.js draws the page anew, gives the focus back to the mark, and that asked for its tool again.
  const drawn = () => frame.waitForTimeout(1000);
  await take();
  await mark(2);
  await start();
  await drawn();
  assert.equal(await bar(), '1 / 9 Show the words Space');
  assert.equal(await frame.evaluate(() => viewer.tools.current), 'select');
  await press('Space', 'ArrowRight');
  await save(t, frame);
  assert.equal(await bar(), '2 / 9 Show the words Space');
  await press('Escape');
  await take();
  await mark(70);
  await press('v');
  await drawn();
  assert.equal(await frame.evaluate(() => viewer.tools.current), 'select');
  await press('Control+z', 'Control+z');
  await save(t, frame);
});

test('from the summary, and it ends when the pages change', async () => {
  await frame.click('#summary');
  await frame.click('.summary-dialog .button:text-is("Test yourself")');
  await frame.waitForSelector('#quiz:not([hidden])');
  assert.equal(await bar(), '1 / 8 Show the words Space');
  await frame.evaluate(() => document.querySelector('#turn-right').click());
  await until(frame, 'the page to turn', () => /Turned/.test(document.querySelector('#toast').textContent));
  await settled(frame);
  assert.equal(await frame.evaluate(() => viewer.quiz.running || document.querySelectorAll('.covers').length), 0);
  await start();
  assert.deepEqual((await covered()).sort(), ['Diffusion', 'Osmosis', 'movementofwaterthroughamem-brane']);
  await save(t, frame);
});

test('in a narrow window the side panel makes way for the test, and for a page from the summary', async () => {
  const width = (to) => t.app.evaluate(({ BrowserWindow }, wide) => {
    const [win] = BrowserWindow.getAllWindows();
    win.setSize(wide, win.getSize()[1]);
  }, to);
  await width(640);
  await until(frame, 'a narrow window', () => innerWidth <= 700);
  const panel = async () => {
    if (await frame.locator('#rail').isHidden()) await press('F4');
    await frame.click('[data-panel=notes]');
  };
  await panel();
  await start();
  assert.equal(await frame.locator('#rail').isHidden(), true);
  assert.equal(await insight(), true);
  await press('Escape');
  await panel();
  await frame.click('#summary');
  await frame.click('.summary-sheet .page-stamp >> nth=0');
  assert.equal(await frame.locator('#rail').isHidden(), true);
  await width(1280);
  await until(frame, 'a wide window', () => innerWidth > 1000);
  await panel();
});

test('it waits for its turn when you go to another document meanwhile', async () => {
  await openWith(t, 'long.pdf');
  const long = await t.frame();
  await long.evaluate(() => {
    const { doc } = viewer;
    const getPage = doc.getPage.bind(doc);
    doc.getPage = async (number) => {
      if (number % 20 === 0) await new Promise((resolve) => setTimeout(resolve, 25));
      return getPage(number);
    };
    document.querySelector('#quiz-start').click();
  });
  await t.page.click('.tab:has-text("report.pdf") .tab-name');
  await until(long, 'all pages to be looked through', () => !document.body.classList.contains('busy'));
  await t.page.waitForTimeout(300);
  assert.equal(await long.locator('dialog[open]').count(), 0);
  assert.equal(await t.page.evaluate(() => document.activeElement.title), 'report.pdf'); // The keys are still for this one.
  await t.page.click('.tab:has-text("long.pdf") .tab-name');
  await long.waitForSelector('dialog[open]:has-text("Nothing to test yet")');
  await press('Escape');
  await press('Control+w');
});

test('a term inside a marked sentence is a question of its own', async () => {
  await t.page.click('.tab:has-text("report.pdf") .tab-name');
  frame = await t.frame();
  await frame.click('[data-panel=notes]');
  await frame.click('#quiz-start');
  await frame.waitForSelector('dialog[open]:has-text("Nothing to test yet")');
  await press('Enter');
  await until(frame, 'the highlighter', () => viewer.tools.current === 'highlight');
  const select = async (from, to) => {
    const { x, y, width, height } = await frame.locator('.page[data-page-number="1"] .textLayer > span').nth(5).boundingBox();
    await selectText(t, [x + width * from, y + height / 2], [x + width * to, y + height / 2]);
  };
  const mark = async (from, to, count) => {
    await select(from, to);
    await until(frame, 'the mark', (wanted) => [...viewer.tools.ui.getEditors(0)].length === wanted, count);
    await press('Escape');
  };
  await frame.click('#strip .swatches [aria-label=Pink]');
  await mark(0.3, 0.5, 1);
  await frame.click('#strip .swatches [aria-label=Yellow]');
  await mark(0, 0.999, 2);
  // During a test nothing can be undone. The words would go, and their covers stay.
  await press('Escape');
  await start();
  await press('Control+z');
  await press('Control+z');
  assert.equal(await frame.evaluate(() => [...viewer.tools.ui.getEditors(0)].length), 2);
  assert.match(await bar(), /^1 \/ 2 /);
  await press('Escape');
  // The term once more by accident, with the button that comes with selected text.
  await press('v');
  await until(frame, 'reading', () => viewer.tools.current === 'select');
  await select(0.3, 0.5);
  await frame.click('.textLayer .editToolbar .highlightButton');
  await until(frame, 'the third mark', () => [...viewer.tools.ui.getEditors(0)].length === 3);
  await start();
  assert.match(await bar(), /^1 \/ 2 /);
  const [sentence, term] = (await covered()).sort((a, b) => b.length - a.length);
  assert.ok(term.length > 5 && sentence.length > 20, `${sentence} | ${term}`);
  const [YELLOW, PINK] = ['255 228 92', '255 176 208'].map((colour) => `.covers path[style*="${colour}"]`);
  assert.equal(await letters(YELLOW), 0);
  // The sentence is shown: its term is still covered.
  await press('Space');
  assert.deepEqual(await covered(), [term]);
  assert.equal(await letters(PINK), 0);
  const whole = await letters(YELLOW);
  assert.ok(whole > 100);
  await press('ArrowRight');
  await press('Space');
  assert.deepEqual(await covered(), []);
  await press('ArrowRight');
  await frame.click('#quiz .button:has-text("Start again")');
  // The term is shown first: the cover of the sentence makes room for it.
  await open(-1);
  const seen = await letters(PINK);
  assert.ok(seen > 30, `${seen}`);
  assert.ok((await letters(YELLOW)) < whole / 2); // The rest of the sentence stays covered,
  await t.page.mouse.down(); // also after another click on the term.
  await t.page.mouse.up();
  assert.ok((await letters(YELLOW)) < whole / 2);
  assert.deepEqual(t.problems, []);
});
