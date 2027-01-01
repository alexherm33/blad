import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { launch } from './app.mjs';
import { until } from './helpers.mjs';

let t;
before(async () => {
  t = await launch(['report.pdf']);
});
after(() => t?.stop());

const worn = () => t.page.evaluate(() => document.documentElement.dataset.theme);
const moving = () => t.page.evaluate(() => document.getAnimations().filter(({ playState, animationName }) => playState === 'running' && /drift|twinkle/.test(animationName)).length);
/** How many clearly different colours are on this part of the window? */
async function colours(clip) {
  const picture = await loadImage(await t.page.screenshot({ clip }));
  const ink = createCanvas(picture.width, picture.height).getContext('2d');
  ink.drawImage(picture, 0, 0);
  const { data } = ink.getImageData(0, 0, picture.width, picture.height);
  const seen = new Set();
  for (let i = 0; i < data.length; i += 4) seen.add((data[i] >> 3) * 4096 + (data[i + 1] >> 3) * 64 + (data[i + 2] >> 3));
  return seen.size;
}

test('a theme is chosen on the home screen and shows at once', async () => {
  await t.frame();
  await t.page.click('#home-button');
  assert.match(await t.page.textContent('#theme'), /Light/);
  assert.equal(await moving(), 0);
  await t.page.click('#theme');
  assert.equal(await t.page.locator('dialog[open] .theme-tile').count(), 17);
  assert.equal(await t.page.isChecked('dialog[open] input[value=light]'), true);
  assert.equal(await t.page.isDisabled('dialog[open] .theme-moving input'), true, 'nothing to move in a plain theme');
  await t.page.click('dialog[open] .theme-tile:has-text("Nebula")');
  assert.equal(await worn(), 'nebula');
  assert.match(await t.page.textContent('#theme'), /Nebula/);
  assert.equal(await moving(), 3);
  assert.equal(await t.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'dark');
});

test('the arrow keys go through the themes', async () => {
  await t.page.keyboard.press('ArrowRight');
  assert.equal(await worn(), 'earth');
  await t.page.keyboard.press('ArrowLeft');
  assert.equal(await worn(), 'nebula');
  await t.page.click('dialog[open] button:text-is("Done")');
  assert.equal(await t.page.locator('dialog').count(), 0);
});

test('the globe turns, unless the background has to stand still', async () => {
  const globe = '.scene canvas';
  const shot = async () => {
    const picture = await loadImage(await t.page.screenshot({ clip: { x: 420, y: 600, width: 400, height: 200 } }));
    const ink = createCanvas(400, 200).getContext('2d');
    ink.drawImage(picture, 0, 0, 400, 200);
    return ink.getImageData(0, 0, 400, 200).data;
  };
  const changed = async (time) => {
    const before = await shot();
    await t.page.waitForTimeout(time);
    const now = await shot();
    let count = 0;
    for (let i = 0; i < now.length; i += 4) if (Math.abs(now[i] - before[i]) + Math.abs(now[i + 1] - before[i + 1]) + Math.abs(now[i + 2] - before[i + 2]) > 24) count++;
    return count / (now.length / 4);
  };
  assert.equal(await t.page.locator(globe).count(), 0);
  await t.page.click('#theme');
  await t.page.click('dialog[open] .theme-tile:has-text("Earth")');
  await t.page.click('dialog[open] button:text-is("Done")');
  await t.page.waitForSelector(globe);
  await t.page.waitForTimeout(1000);
  assert.ok((await changed(1500)) > 0.05, 'the clouds and the ground pass by');
  await t.page.click('#theme');
  await t.page.uncheck('dialog[open] .theme-moving input');
  await t.page.click('dialog[open] button:text-is("Done")');
  assert.equal(await t.page.locator(globe).count(), 0);
  await t.page.waitForTimeout(300);
  assert.equal(await changed(700), 0);
  // On and off quickly leaves one globe, and another theme none.
  await t.page.click('#theme');
  for (const on of [true, false, true]) await t.page.setChecked('dialog[open] .theme-moving input', on);
  await t.page.waitForSelector(globe);
  await t.page.waitForTimeout(500);
  assert.equal(await t.page.locator(globe).count(), 1);
  await t.page.click('dialog[open] .theme-tile:has-text("Nebula")');
  assert.equal(await t.page.locator(globe).count(), 0);
  await t.page.click('dialog[open] button:text-is("Done")');
  assert.deepEqual(t.problems, []);
});

test('the mountains and the northern lights move as well, and a photo names its photographer', async () => {
  const canvas = '.scene canvas';
  await t.page.click('#theme');
  assert.equal((await t.page.textContent('dialog[open] .theme-photo')).trim(), '');
  for (const [name, by, x, y] of [['Mountains', 'Gabriel Garcia Marengo', 420, 640], ['Northern lights', '^\\s*$', 330, 60]]) {
    await t.page.click(`dialog[open] .theme-tile:has-text("${name}")`);
    assert.match(await t.page.textContent('dialog[open] .theme-photo'), new RegExp(by));
    await t.page.click('dialog[open] button:text-is("Done")');
    await t.page.waitForSelector(canvas);
    await t.page.waitForTimeout(1000);
    const clip = { x, y, width: 400, height: 40 };
    const [before, , after] = [await t.page.screenshot({ clip }), await t.page.waitForTimeout(1500), await t.page.screenshot({ clip })];
    assert.notEqual(before.toString('base64'), after.toString('base64'), `${name} moves`);
    assert.equal(await t.page.locator(canvas).count(), 1);
    await t.page.click('#theme');
  }
  await t.page.click('dialog[open] .theme-tile:has-text("Nebula")');
  await t.page.click('dialog[open] button:text-is("Done")');
  assert.equal(await t.page.locator(canvas).count(), 0);
  assert.deepEqual(t.problems, []);
});

test('cherry blossom, the summer lake, the old town, the evening canal, the Golden Gate and the neon harbour move as well, and stand still when asked', async () => {
  const canvas = '.scene canvas';
  const picture = () => t.page.evaluate(() => getComputedStyle(document.querySelector('.scene'), '::before').backgroundImage);
  await t.page.click('#theme');
  for (const [name, id] of [['Cherry blossom', 'blossom'], ['Summer lake', 'lake'], ['Old town', 'town'], ['Evening canal', 'canal'], ['Golden Gate', 'bay'], ['Neon harbour', 'neon']]) {
    await t.page.click(`dialog[open] .theme-tile:has-text("${name}")`);
    assert.equal(await worn(), id);
    assert.equal((await t.page.textContent('dialog[open] .theme-photo')).trim(), '');
    await t.page.click('dialog[open] button:text-is("Done")');
    await t.page.waitForSelector(canvas);
    await t.page.waitForTimeout(1000);
    const clip = { x: 420, y: 600, width: 400, height: 200 };
    const [before, , after] = [await t.page.screenshot({ clip }), await t.page.waitForTimeout(1500), await t.page.screenshot({ clip })];
    assert.notEqual(before.toString('base64'), after.toString('base64'), `${name} moves`);
    assert.equal(await t.page.locator(canvas).count(), 1);
    await t.page.click('#theme');
    await t.page.uncheck('dialog[open] .theme-moving input');
    assert.equal(await t.page.locator(canvas).count(), 0);
    assert.match(await picture(), new RegExp(`/scenes/${id}(-small)?\\.webp`), 'the picture stays');
    await t.page.check('dialog[open] .theme-moving input');
    await t.page.waitForSelector(canvas);
  }
  await t.page.click('dialog[open] .theme-tile:has-text("Nebula")');
  await t.page.click('dialog[open] button:text-is("Done")');
  assert.equal(await t.page.locator(canvas).count(), 0);
  assert.deepEqual(t.problems, []);
});

test('a computer that cannot keep up gets a coarser picture, which still moves', async () => {
  const canvas = '.scene canvas';
  const points = () => t.page.evaluate((selector) => { const { width, height } = document.querySelector(selector); return width * height; }, canvas);
  const choose = async (name) => {
    await t.page.click('#theme');
    await t.page.click(`dialog[open] .theme-tile:has-text("${name}")`);
    await t.page.click('dialog[open] button:text-is("Done")');
  };
  await choose('Old town');
  await t.page.waitForSelector(canvas);
  const full = await points();
  assert.ok(full >= (await t.page.evaluate(() => innerWidth * innerHeight)) * 0.99, 'as sharp as the window');
  await t.page.evaluate(() => {
    window.quick = window.requestAnimationFrame;
    window.requestAnimationFrame = (draw) => setTimeout(() => draw(performance.now()), 90);
  });
  await until(t.page, 'a coarser picture', ([selector, before]) => { const { width, height } = document.querySelector(selector); return width * height < before; }, [canvas, full]);
  await t.page.evaluate(() => (window.requestAnimationFrame = window.quick));
  assert.ok((await points()) >= 0.99e6, 'but not too coarse');
  await choose('Nebula');
  assert.equal(await t.page.locator(canvas).count(), 0);
  await choose('Old town');
  await t.page.waitForSelector(canvas);
  assert.equal(await points(), full, 'chosen again, it starts sharp');
  await choose('Nebula');
  assert.deepEqual(t.problems, []);
});

test('an open document wears it too, with the picture around its pages', async () => {
  await t.page.click('.tab-name');
  const frame = await t.frame();
  await frame.selectOption('#zoom', 'page-fit');
  assert.equal(await frame.evaluate(() => document.documentElement.dataset.theme), 'nebula');
  await t.page.waitForTimeout(400);
  const page = await (await frame.$('.page[data-page-number="1"]')).boundingBox();
  const desk = await (await frame.$('.desk')).boundingBox();
  const beside = await colours({ x: desk.x + 4, y: desk.y + 60, width: page.x - desk.x - 12, height: 400 });
  assert.ok(beside > 150, `${beside} colours beside the page`);
  const margin = await colours({ x: page.x + 4, y: page.y + 100, width: 24, height: 300 });
  assert.equal(margin, 1, 'the paper itself stays plain');
});

test('it can be changed from a document as well', async () => {
  const frame = await t.frame();
  await frame.click('#view-menu');
  await frame.click('[role=menuitem]:has-text("Theme…")');
  await t.page.click('dialog[open] .theme-tile:has-text("Sunrise")');
  assert.equal(await frame.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'light');
  assert.equal(await t.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'light');
  await t.page.click('dialog[open] .theme-tile:has-text("Old paper")');
  assert.equal(await frame.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(203, 189, 159)');
  await t.page.click('dialog[open] .theme-tile:has-text("Nebula")');
  await t.page.keyboard.press('Escape');
  await until(frame, 'the document to have the keyboard again', () => document.hasFocus() && document.activeElement.id === 'container');
  assert.equal(await worn(), 'nebula');
});

test('floating windows are tinted glass with the picture, and flat in a plain theme', async () => {
  const look = (where, selector) => where.evaluate((selector) => {
    const { backgroundImage: image, backgroundAttachment: attachment, backgroundColor: color } = getComputedStyle(document.querySelector(selector));
    return { image, attachment, color };
  }, selector);
  const glass = ({ image, attachment }, what) => {
    assert.match(image, /\/scenes\/blossom\.webp/, what);
    assert.match(attachment, /fixed/, what);
  };
  const frame = await t.frame();
  await frame.click('#view-menu');
  await frame.click('[role=menuitem]:has-text("Theme…")');
  await t.page.click('dialog[open] .theme-tile:has-text("Cherry blossom")');
  glass(await look(t.page, 'dialog[open]'), 'a dialog');
  await t.page.click('dialog[open] button:text-is("Done")');
  await frame.click('#view-menu');
  glass(await look(frame, '.menu:popover-open'), 'a document menu');
  await frame.press('.menu:popover-open button', 'Escape');
  await t.page.click('#timer');
  glass(await look(t.page, '.timer-panel'), 'the timer');
  await t.page.click('#timer');
  await frame.click('#view-menu');
  await frame.click('[role=menuitem]:has-text("Theme…")');
  await t.page.click('dialog[open] .theme-tile:has-text("Dark")');
  await t.page.click('dialog[open] button:text-is("Done")');
  await t.page.click('#timer');
  const plain = await look(t.page, '.timer-panel');
  assert.equal(plain.image, 'none');
  const bar = await t.page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = 'var(--bar)';
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  });
  assert.equal(plain.color, bar);
  await t.page.click('#timer');
  await frame.click('#view-menu');
  await frame.click('[role=menuitem]:has-text("Theme…")');
  await t.page.click('dialog[open] .theme-tile:has-text("Nebula")');
  await t.page.keyboard.press('Escape');
  assert.deepEqual(t.problems, []);
});

test('the background can stand still, and all of it is remembered', async () => {
  await t.page.click('#home-button');
  await t.page.click('#theme');
  await t.page.uncheck('dialog[open] .theme-moving input');
  assert.equal(await moving(), 0);
  await t.page.click('dialog[open] button:text-is("Done")');
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await t.app.waitForEvent('close').catch(() => {});
  assert.deepEqual(t.problems, []);
  t = await launch([], { from: t.dir });
  assert.equal(await worn(), 'nebula');
  assert.match(await t.page.evaluate(() => location.search), /theme=nebula/, 'known before the first paint');
  assert.equal(await moving(), 0);
  await t.page.click('#theme');
  assert.equal(await t.page.isChecked('dialog[open] .theme-moving input'), false);
  await t.page.check('dialog[open] .theme-moving input');
  assert.equal(await moving(), 3);
  await t.page.keyboard.press('Escape');
});

test('an unknown theme in the settings falls back to the one of Windows', async () => {
  assert.deepEqual(t.problems, []);
  await t.stop();
  t = await launch([], { settings: { theme: 'disco' }, size: { width: 560, height: 720 } });
  assert.equal(await worn(), 'system');
  assert.match(await t.page.textContent('#theme'), /Same as Windows/);
  assert.equal(await t.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'system');
  // In a small window only the themes scroll, not the whole menu.
  await t.page.click('#theme');
  assert.equal(await t.page.evaluate(() => { const menu = document.querySelector('dialog[open]'); return menu.scrollHeight - menu.clientHeight; }), 0);
  assert.ok(await t.page.evaluate(() => { const tiles = document.querySelector('.theme-tiles'); return tiles.scrollHeight > tiles.clientHeight; }));
  await t.page.keyboard.press('Escape');
  assert.deepEqual(t.problems, []);
});
