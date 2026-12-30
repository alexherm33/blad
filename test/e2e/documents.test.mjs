import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { ROOT, launch } from './app.mjs';
import { openWith } from './helpers.mjs';

let t;
before(async () => {
  t = await launch();
});
after(() => t?.stop());

test('an empty start says what to do', async () => {
  assert.ok(await t.page.isVisible('#no-recents'));
  assert.ok(await t.page.isVisible('#open'));
});

test('files that are no PDF or are damaged get a clear message', async () => {
  await openWith(t, 'not-a-pdf.pdf');
  await t.page.waitForSelector('dialog[open] h2:text("Can’t open not-a-pdf.pdf")');
  await t.page.click('dialog[open] .primary');
  await openWith(t, 'broken.pdf');
  const frame = await (await t.page.waitForSelector('iframe.active')).contentFrame();
  await frame.waitForSelector('#state strong:text("can’t be opened")');
  await frame.click('#state button');
  await t.page.waitForFunction(() => !document.querySelector('.tab'));
  t.problems.length = 0; // The damaged file is expected to be logged.
});

test('starting the app again opens the file in the running window', async () => {
  const electron = (await import('electron')).default;
  const env = { ...process.env, BLAD_USER_DATA: path.join(t.dir, 'user') };
  delete env.ELECTRON_RUN_AS_NODE;
  const [command, args] = process.env.BLAD_EXE ? [process.env.BLAD_EXE, []] : [electron, [ROOT]];
  const code = await new Promise((resolve) => spawn(command, [...args, t.doc('form.pdf')], { env }).on('exit', resolve));
  assert.equal(code, 0);
  await t.page.waitForSelector('.tab.active:has-text("form.pdf")');
  await t.frame();
});

test('the window has no way out to files or the network', async () => {
  const frame = await t.frame();
  const reach = await frame.evaluate(async () => {
    const attempt = (url) => fetch(url).then(({ status }) => status, () => 'blocked');
    return [await attempt('https://example.com/'), await attempt('file:///C:/Windows/win.ini'), await attempt('/..%2f..%2f..%2fpackage.json'), typeof window.require, typeof window.process];
  });
  assert.deepEqual(reach, ['blocked', 'blocked', 404, 'undefined', 'undefined']);
  t.problems.length = 0;
});
