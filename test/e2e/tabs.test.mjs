// Several documents at once: who gets the keys, which question comes first, and files that others change.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before, beforeEach } from 'node:test';
import { launch } from './app.mjs';
import { inspect, openWith, scribble, settled, until } from './helpers.mjs';

let t;
const press = (key) => t.page.keyboard.press(key);
const tabs = () => t.page.$$eval('.tab', (all) => all.map((tab) => tab.querySelector('.tab-name').textContent + (tab.classList.contains('active') ? '*' : '')));
const go = (name) => t.page.click(`.tab-name:text-is("${name}")`);
const cross = (name) => t.page.click(`.tab:has(.tab-name:text-is("${name}")) .tab-close`);
const page = (frame) => frame.evaluate(() => viewer.pdfViewer.currentPageNumber);
const closeWindow = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
const questions = () => t.page.$$eval('dialog[open]', (all) => all.map((dialog) => dialog.querySelector('h2').textContent));
const frameOf = async (name) => (await (await t.page.$(`iframe[title="${name}"]`)).contentFrame());
/** PageDown reaches the document on screen. */
async function keysWork(what) {
  const frame = await t.frame();
  const before = await page(frame);
  await press('PageDown');
  await until(frame, `the next page, ${what}`, (number) => viewer.pdfViewer.currentPageNumber > number, before);
}
/**
 * Run with the window this large inside, also below the smallest size you can drag it to: a screen
 * on which Windows enlarges everything gets there. The window is put back afterwards.
 */
async function inWindow(width, height, run) {
  const old = await t.app.evaluate(({ BrowserWindow }, [width, height]) => {
    const [win] = BrowserWindow.getAllWindows();
    const old = { bounds: win.getBounds(), minimum: win.getMinimumSize() };
    win.setMinimumSize(1, 1);
    win.setContentSize(width, height);
    // Without a title bar of its own, the window comes out a frame larger than asked.
    const [wide, high] = win.getContentSize();
    win.setContentSize(2 * width - wide, 2 * height - high);
    return old;
  }, [width, height]);
  try {
    await t.page.waitForFunction(([width, height]) => innerWidth <= width && innerHeight <= height, [width, height]);
    await run();
  } finally {
    await t.app.evaluate(({ BrowserWindow }, { bounds, minimum }) => {
      const [win] = BrowserWindow.getAllWindows();
      win.setMinimumSize(...minimum);
      win.setBounds(bounds);
    }, old);
  }
}
const FILES = ['one.pdf', 'two.pdf', 'three.pdf'];
/** Another program puts a form in this file. A plain copy keeps the old time of writing, which may be the very same. */
async function overwrite(name) {
  await fs.copyFile(t.doc('form.pdf'), t.doc(name));
  await fs.utimes(t.doc(name), new Date(), new Date());
}
before(async () => {
  t = await launch([]);
});
after(() => t?.stop());
/** Every test starts with the same three documents, all of them unchanged. */
beforeEach(async () => {
  for (let left = (await tabs()).length; left; left--) {
    await t.page.click('.tab-close >> nth=0');
    // Either the tab goes, or there is a question about its changes first.
    await t.page.waitForFunction((count) => document.querySelector('dialog[open]') || document.querySelectorAll('.tab').length < count, left);
    if (await t.page.$('dialog[open]')) await t.page.click('dialog[open] button:text("Don’t save")');
    await t.page.waitForFunction((count) => document.querySelectorAll('.tab').length < count, left);
  }
  // Fresh copies: an earlier test may have saved marks in them, which a new stroke would pick up.
  for (const name of FILES) await fs.copyFile(t.doc('report.pdf'), t.doc(name));
  await openWith(t, ...FILES);
  for (const name of FILES) await until(await frameOf(name), name, () => window.viewer?.doc && document.querySelector('#state').hidden);
  const frame = await t.frame();
  await frame.selectOption('#zoom', 'page-fit');
});

test('the keys stay with the document: after closing another tab, and after a question', async () => {
  await cross('one.pdf');
  assert.deepEqual(await tabs(), ['two.pdf', 'three.pdf*']);
  await keysWork('after closing another tab');
  await scribble(t, await t.frame());
  await press('Escape');
  await press('Control+w');
  await t.page.click('dialog[open] button:text("Cancel")');
  await keysWork('after Cancel');
});

test('Ctrl+Tab and Ctrl+Shift+Tab start at the ends from the home screen', async () => {
  await t.page.click('#home-button');
  await press('Control+Shift+Tab');
  assert.deepEqual(await tabs(), ['one.pdf', 'two.pdf', 'three.pdf*']);
  await t.page.click('#home-button');
  await press('Control+Tab');
  assert.deepEqual(await tabs(), ['one.pdf*', 'two.pdf', 'three.pdf']);
});

test('a menu closes for a click outside the document, and fits in a low window', async () => {
  const frame = await t.frame();
  const open = () => frame.locator('.menu:popover-open').count();
  await frame.click('#more-menu');
  assert.equal(await open(), 1);
  await t.page.click('#timer');
  assert.equal(await open(), 0);
  await press('Escape');
  await frame.click('#view-menu');
  await go('one.pdf');
  assert.equal(await open(), 0);
  await go('three.pdf');
  await inWindow(1000, 380, async () => {
    await frame.click('#more-menu');
    const [button, menu] = [await frame.locator('#more-menu').boundingBox(), await frame.locator('.menu:popover-open').boundingBox()];
    assert.ok(menu.y >= button.y + button.height, 'the menu lies under its button');
    assert.ok(menu.y + menu.height <= 380);
    await press('End');
    await until(frame, 'the last item to be in sight', () => {
      const { bottom } = document.activeElement.getBoundingClientRect();
      return bottom <= innerHeight && document.activeElement.textContent.startsWith('Keyboard shortcuts');
    });
    await press('Escape');
  });
});

test('the tab on screen stays in sight when the window gets smaller', async () => {
  for (let i = 1; i <= 8; i++) await fs.copyFile(t.doc('report.pdf'), t.doc(`more ${i}.pdf`));
  await openWith(t, ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => `more ${i}.pdf`));
  const inSight = () => t.page.waitForFunction(() => {
    const [bar, tab] = ['#tabs', '.tab.active'].map((name) => document.querySelector(name).getBoundingClientRect());
    return tab.left >= bar.left - 1 && tab.right <= bar.right + 1;
  });
  await inSight();
  await inWindow(700, 600, inSight);
});

test('a password is only asked for once its document is on screen, and Ctrl+Tab still works there', async () => {
  await openWith(t, 'secret.pdf', 'locked.pdf');
  const [secret, locked] = [await frameOf('secret.pdf'), await frameOf('locked.pdf')];
  await locked.waitForSelector('dialog[open] input');
  await locked.waitForTimeout(300);
  assert.equal(await secret.locator('dialog[open]').count(), 0);
  await press('Control+Shift+Tab');
  await secret.waitForSelector('dialog[open] input');
  await t.page.keyboard.type('letmein');
  await press('Enter');
  await until(secret, 'the document', () => window.viewer?.doc);
  await go('locked.pdf');
  await press('Control+w');
  await t.page.waitForSelector('.tab:has-text("locked.pdf")', { state: 'detached' });
});

test('a document that finishes loading leaves an open question alone', async () => {
  await t.page.click('#home-button');
  await t.page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.innerHTML = '<h2>A question</h2><input id="asked">';
    document.body.append(dialog);
    dialog.showModal();
  });
  await t.app.evaluate(({ BrowserWindow }, path) => BrowserWindow.getAllWindows()[0].webContents.send('open-files', [path]), t.doc('long.pdf'));
  await t.page.waitForSelector('.tab.active:has-text("long.pdf")');
  await t.frame();
  await t.page.waitForTimeout(200);
  assert.equal(await t.page.evaluate(() => document.activeElement.id), 'asked');
  await t.page.evaluate(() => document.querySelector('dialog[open]').remove());
});

test('the tab you go to while others are opening stays on screen', async () => {
  const names = [1, 2, 3, 4, 5, 6].map((i) => `more ${i}.pdf`);
  await t.answer('open', names.map(t.doc));
  await t.page.evaluate(() => {
    // As soon as the first of them is there, go to another.
    new MutationObserver((_, watcher) => {
      if (document.querySelectorAll('.tab').length < 4) return;
      watcher.disconnect();
      document.querySelector('.tab-name').click();
    }).observe(document.querySelector('#tabs'), { childList: true });
  });
  await press('Control+o');
  await t.page.waitForFunction(() => document.querySelectorAll('.tab').length === 9);
  await t.page.waitForTimeout(200);
  assert.equal((await tabs())[0], 'one.pdf*');
});

test('a file that another program wrote is shown as it is now when it is opened again', async () => {
  await overwrite('two.pdf');
  await openWith(t, 'two.pdf');
  await t.page.waitForFunction(() => document.querySelectorAll('.tab').length === 3);
  await until(await frameOf('two.pdf'), 'the new version', () => window.viewer?.doc?.numPages === 1);
  assert.deepEqual(await tabs(), ['one.pdf', 'two.pdf*', 'three.pdf']);
  // With changes of your own, those come first.
  await go('one.pdf');
  const frame = await t.frame();
  await scribble(t, frame);
  await overwrite('one.pdf');
  await t.answer('open', [t.doc('one.pdf')]);
  await press('Control+o');
  await t.page.waitForSelector('dialog[open]:has-text("changed by another program")');
  await press('Enter');
  assert.equal(await frame.evaluate(() => viewer.doc.numPages > 1 && viewer.dirty), true);
  await fs.copyFile(t.doc('report.pdf'), t.doc('one.pdf'));
  await fs.copyFile(t.doc('report.pdf'), t.doc('two.pdf'));
});

test('Save as never replaces a document in another tab, or a file nobody was asked about', async () => {
  const frame = await t.frame();
  const saveAs = async (file, message) => {
    await t.answer('save', t.doc(file));
    await press('Control+Shift+s');
    await frame.waitForSelector(`dialog[open]:has-text("${message}")`);
    await press('Enter');
    await frame.waitForSelector('dialog[open]', { state: 'detached' });
    await settled(frame);
  };
  const before = await fs.readFile(t.doc('two.pdf'));
  await saveAs('two.pdf', 'is open in another tab');
  assert.deepEqual(await fs.readFile(t.doc('two.pdf')), before);
  await fs.writeFile(t.doc('notes.v2.pdf'), 'something else');
  await saveAs('notes.v2', 'There already is a notes.v2.pdf');
  assert.equal(await fs.readFile(t.doc('notes.v2.pdf'), 'utf8'), 'something else');
  // The longest name that Windows allows.
  const long = `${'n'.repeat(251)}.pdf`;
  await t.answer('save', t.doc(long));
  await press('Control+Shift+s');
  await t.page.waitForSelector('.tab.active:has-text("nnn")');
  assert.ok((await inspect(t.doc(long))).pages.length > 1);
  assert.deepEqual((await fs.readdir(t.doc(''))).filter((name) => name.endsWith('.tmp')), []);
});

test('closing twice asks once, and work added while another document is saved is asked about as well', async () => {
  const three = await t.frame();
  await scribble(t, three);
  await cross('three.pdf');
  await closeWindow();
  await t.page.waitForTimeout(300);
  assert.deepEqual(await questions(), ['Save changes to three.pdf?']);
  await press('Escape');
  await t.page.waitForTimeout(200);
  assert.deepEqual(await questions(), []);
  assert.equal((await tabs()).length, 3);

  // While three.pdf is being saved, a line is drawn in one.pdf, which was fine a moment ago.
  const one = await frameOf('one.pdf');
  await three.evaluate((other) => {
    const { save } = viewer.api;
    viewer.api.save = async () => {
      const result = await save();
      window.parent.document.querySelectorAll('iframe')[other].contentWindow.markMe();
      return result;
    };
  }, 0);
  await one.evaluate(() => (window.markMe = () => {
    viewer.tools.place(0, { annotationType: 15, color: [198, 43, 32], opacity: 1, thickness: 2, pageIndex: 0, rect: [100, 100, 200, 200], rotation: 0, paths: { lines: [[NaN, NaN, NaN, NaN, 110, 110, NaN, NaN, NaN, NaN, 190, 190]], points: [[110, 110, 190, 190]] } });
  }));
  await closeWindow();
  await t.page.click('dialog[open]:has-text("three.pdf") button:text-is("Save")');
  await t.page.waitForSelector('dialog[open]:has-text("Save changes to one.pdf?")');
  await t.page.click('dialog[open] button:text("Cancel")');
  assert.equal((await tabs()).length, 3);
});

test('closing the window shows a question that was waiting in another tab', async () => {
  const three = await t.frame();
  await scribble(t, three);
  await overwrite('three.pdf');
  await press('Control+s');
  await three.waitForSelector('dialog[open]:has-text("changed by another program")');
  await go('one.pdf');
  await closeWindow();
  await t.page.waitForSelector('.tab.active:has-text("three.pdf")');
  await three.click('dialog[open] button:text("Cancel")');
  await t.page.waitForSelector('dialog[open]:has-text("Save changes to three.pdf?")');
  await t.page.click('dialog[open] button:text("Cancel")');
  await fs.copyFile(t.doc('report.pdf'), t.doc('three.pdf'));
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
