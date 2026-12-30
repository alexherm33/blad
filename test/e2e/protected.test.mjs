import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { inspect, openWith, save, scribble, settled, titles, until } from './helpers.mjs';

let t;
before(async () => {
  t = await launch();
});
after(() => t?.stop());

async function unlock(name) {
  await openWith(t, name);
  const frame = await (await t.page.waitForSelector('iframe.active')).contentFrame();
  await frame.fill('dialog[open] input[type=password]', 'nope');
  await t.page.keyboard.press('Enter');
  await frame.waitForSelector('dialog[open] p:text("not right")');
  await frame.fill('dialog[open] input[type=password]', 'letmein');
  await t.page.keyboard.press('Enter');
  return t.frame();
}

test('the password is asked, again when it is wrong, and stays on the file', async () => {
  const frame = await unlock('secret.pdf');
  assert.equal((await titles(frame)).length, 5);
  await scribble(t, frame);
  await save(t, frame);
  await assert.rejects(inspect(t.doc('secret.pdf')), { name: 'PasswordException' });
  assert.ok((await inspect(t.doc('secret.pdf'), 'letmein')).pages[0].kinds.includes('Ink'));
});

test('changing pages keeps the password too', async () => {
  const frame = await t.frame();
  await frame.click('#sheets li[data-index="4"]');
  await frame.click('#remove');
  await until(frame, '4 pages', () => viewer.doc.numPages === 4 && !document.body.classList.contains('busy'));
  await frame.click('#sheets li[data-index="1"]');
  await frame.click('#turn-right');
  await until(frame, 'the turn', () => /Turned/.test(document.querySelector('#toast').textContent) && !document.body.classList.contains('busy'));
  await save(t, frame);
  await assert.rejects(inspect(t.doc('secret.pdf')), { name: 'PasswordException' });
  const { pages, outline } = await inspect(t.doc('secret.pdf'), 'letmein');
  assert.deepEqual(pages.map(({ title }) => title), ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4']);
  assert.deepEqual(pages.map(({ rotate }) => rotate), [0, 90, 0, 0]);
  assert.ok(pages[0].kinds.includes('Ink'));
  assert.equal(outline.length, 2);
});

test('pages copied from it are protected as well, and open without asking again', async () => {
  const frame = await t.frame();
  await frame.click('#pull-out');
  await t.page.waitForSelector('.tab.active:has-text("secret, page 2.pdf")');
  const copy = await t.frame();
  assert.deepEqual(await titles(copy), ['Chapter 2']);
});

test('pages the author has locked stay as they are', async () => {
  const frame = await unlock('locked.pdf');
  await frame.click('#remove');
  await until(frame, 'an explanation', () => /doesn’t allow/.test(document.querySelector('#toast').textContent));
  await settled(frame);
  assert.equal(await frame.evaluate(() => viewer.doc.numPages), 3);
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
