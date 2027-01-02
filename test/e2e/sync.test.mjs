import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { until } from './helpers.mjs';

const OTHER = '0123456789abcdef.json';
let t;
let folder;
before(async () => {
  t = await launch(['report.pdf']);
  await t.frame();
  folder = path.join(t.dir, 'docs');
});
after(() => t?.stop());

const today = () => {
  const date = new Date();
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
};
let edition = 0;
/** What the other computer wrote, and OneDrive brought here. */
async function other({ items = {}, days = {}, cleared = 0, ago = 0 } = {}) {
  const at = Date.now() - ago;
  const all = Object.fromEntries(Object.entries(items).map(([kind, list]) => [kind, Object.fromEntries(Object.entries(list).map(([place, value]) => [place.toLowerCase(), { path: place, at, value }]))]));
  const file = path.join(folder, 'Blad sync', OTHER);
  await fs.writeFile(file, JSON.stringify({ version: 1, savedAt: at, cleared, days, items: all }));
  await fs.utimes(file, ++edition, edition);
}
/** Blad looks when it comes in front. */
const look = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('focus'));
const own = async () => {
  const [name] = (await fs.readdir(path.join(folder, 'Blad sync'))).filter((file) => file !== OTHER);
  return name ? JSON.parse(await fs.readFile(path.join(folder, 'Blad sync', name), 'utf8')) : null;
};
async function ownUntil(what, right) {
  for (let i = 0; i < 60; i++) {
    const data = await own().catch(() => null);
    if (data && right(data)) return data;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`this computer never wrote ${what}`);
}
const settings = async (part) => {
  await t.page.keyboard.press('Control+,');
  await t.page.click(`#set-${part}`);
};
const page = async () => (await t.frame()).evaluate(() => window.viewer.pdfViewer.currentPageNumber);
const shows = async (number) => until(await t.frame(), `page ${number}`, (want) => window.viewer.pdfViewer.currentPageNumber === want, number);
const turnTo = async (number) => {
  const frame = await t.frame();
  await frame.fill('#page', String(number));
  await frame.press('#page', 'Enter');
  await shows(number);
};
const restart = async () => {
  const gone = t.app.waitForEvent('close');
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await gone;
  t = await launch([], { from: t.dir });
};

test('someone chooses a folder under Settings', async () => {
  await settings('sync');
  assert.match(await t.page.textContent('.set-body'), /Sync is off/);
  await t.app.evaluate(({ dialog }) => (dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })));
  await t.page.click('.set-body .button');
  await until(t.page, 'the button to work again', () => !document.querySelector('.set-body .button').disabled);
  assert.match(await t.page.textContent('.set-body'), /Sync is off/);
  await t.answer('open', [folder]);
  await t.page.click('.set-body .button');
  await until(t.page, 'the folder', () => /No other computer yet/.test(document.querySelector('.set-path')?.textContent));
  assert.ok((await t.page.textContent('.set-path')).startsWith(folder));
  await other();
  await look();
  await until(t.page, 'the other computer', () => /^One other computer\. The last news came just now\.$/.test(document.querySelector('.set-path small').textContent));
  await t.page.click('#set-privacy');
  assert.match(await t.page.textContent('.set-body .set-note'), /folder you chose under Sync/);
  await t.page.keyboard.press('Escape');
});

test('turning a page goes along, opening and closing does not', async () => {
  await turnTo(5);
  await ownUntil('page 5', ({ items }) => items.places['report.pdf']?.value.page === 5);
  await other({ items: { places: { 'report.pdf': { page: 9 } } } });
  await look();
  const frame = await t.frame();
  await until(frame, 'the offer', () => /You were on page 9 on your other computer/.test(document.querySelector('#toast').textContent));
  assert.equal(await page(), 5, 'the page is never turned by itself');
  await t.page.keyboard.press('Control+w');
  await until(t.page, 'the tab to close', () => !document.querySelector('iframe'));
  await look();
  await ownUntil('page 9', ({ items }) => items.places['report.pdf'].value.page === 9);
  await t.page.keyboard.press('Control+Shift+t');
  await shows(9);
});

test('the offer goes to that page', async () => {
  await new Promise((resolve) => setTimeout(resolve, 900)); // Until the page on which it opened has been noticed.
  await other({ items: { places: { 'report.pdf': { page: 3 } } } });
  await look();
  const frame = await t.frame();
  await frame.click('#toast:has-text("page 3") button');
  await shows(3);
});

test('it also opens there after a restart, with the last session', async () => {
  await t.page.evaluate(() => window.blad.setSettings({ startup: 'continue' }));
  await new Promise((resolve) => setTimeout(resolve, 900));
  await other({ items: { places: { 'report.pdf': { page: 7 } } }, ago: -1000 });
  await restart();
  await shows(7);
  assert.equal((await t.page.evaluate(() => window.blad.sync.state())).others, 1);
});

test('a document that was never open here starts there too', async () => {
  await fs.copyFile(t.doc('report.pdf'), t.doc('new.pdf'));
  await other({ items: { places: { 'new.pdf': { page: 4 } } } });
  await t.answer('open', [t.doc('new.pdf')]);
  await t.page.click('#home-button');
  await t.page.click('#open');
  await shows(4);
  await t.page.keyboard.press('Control+w');
});

test('pins come and go on both', async () => {
  await t.page.click('#home-button');
  await other({ items: { pins: { 'form.pdf': { label: 'Exam' }, 'not here yet.pdf': { label: null } } } });
  await look();
  await until(t.page, 'the pin', () => /Exam/.test(document.querySelector('#pinned').textContent));
  assert.deepEqual((await t.page.evaluate(() => window.blad.pins.paths())).map((file) => path.basename(file)), ['form.pdf']);
  await t.page.evaluate((file) => window.blad.pins.add(file), t.doc('report.pdf'));
  await t.page.evaluate((file) => window.blad.pins.remove(file), t.doc('form.pdf'));
  const { items } = await ownUntil('the pins', ({ items: { pins } }) => pins['report.pdf'] && pins['form.pdf']?.value === null);
  assert.deepEqual(items.pins['report.pdf'].value, { label: null });
  await look();
  assert.deepEqual((await t.page.evaluate(() => window.blad.pins.paths())).map((file) => path.basename(file)), ['report.pdf'], 'an older pin does not come back');
});

test('boxes over answers appear in a document that is open', async () => {
  await t.page.click('.tab-name:has-text("report.pdf")');
  const frame = await t.frame();
  const here = await page();
  const pages = await frame.evaluate(() => window.viewer.doc.numPages);
  await other({ items: { covers: { 'report.pdf': { pages, boxes: [{ page: here - 1, x: 0.1, y: 0.1, w: 0.3, h: 0.1 }] } } } });
  await look();
  await until(frame, 'the box', () => window.viewer.covers.boxes.length === 1);
  await frame.evaluate(() => {
    window.viewer.covers.boxes = [];
    window.viewer.covers.write();
  });
  await ownUntil('that they are gone', ({ items }) => items.covers['report.pdf']?.value === null);
});

test('study time of both is added up, and cleared on both', async () => {
  await t.page.evaluate(() => window.blad.forget('study'));
  await ownUntil('that it was cleared', ({ cleared }) => cleared > 0);
  const cleared = Date.now() + 5;
  await other({ cleared, days: { [today()]: [{ path: 'report.pdf', name: 'report.pdf', ms: 90 * 60_000 }] } });
  await look();
  await t.page.click('#timer');
  await until(t.page, 'the time of the other computer', () => /^1 h 30 min$/.test(document.querySelector('#timer-studied-time').textContent));
  await t.page.click('#timer-studied');
  await t.page.waitForSelector('dialog.studied[open]');
  assert.match(await t.page.textContent('.studied-note'), /other computer is in here too/);
  assert.match(await t.page.textContent('.studied-list li'), /^report\.pdf1 h 30 min$/);
  await t.page.keyboard.press('Escape');
  await t.page.evaluate(() => window.blad.forget('study'));
  const { days } = await t.page.evaluate(() => window.blad.studyTime.get());
  assert.ok(!Object.values(days).flat().some(({ ms }) => ms > 60_000));
});

test('a folder that is gone is told, and turning off cleans up', async () => {
  await settings('sync');
  await fs.rename(folder, `${folder}-away`);
  await look();
  await until(t.page, 'the problem', () => /can’t find this folder/.test(document.querySelector('.set-path small').textContent));
  await fs.rename(`${folder}-away`, folder);
  await look();
  await until(t.page, 'the folder again', () => /One other computer/.test(document.querySelector('.set-path small').textContent));
  await t.page.click('.set-row:has-text("Stop syncing") .button');
  await until(t.page, 'sync to be off', () => /Sync is off/.test(document.querySelector('.set-body').textContent));
  assert.deepEqual(await fs.readdir(path.join(folder, 'Blad sync')), [OTHER]);
  await t.page.keyboard.press('Escape');
  await turnTo(2);
  await look();
  assert.deepEqual(await fs.readdir(path.join(folder, 'Blad sync')), [OTHER]);
  assert.deepEqual(t.problems, []);
});
