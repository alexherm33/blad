import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { drag, inspect, settled, until } from './helpers.mjs';

let t, frame;
before(async () => {
  t = await launch(['report.pdf']);
  frame = await t.frame();
  // Instead of a printer: turn exactly what would be printed into a PDF.
  await t.app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0];
    globalThis.printed = [];
    webContents.print = (options, done) => {
      webContents.printToPDF({ printBackground: true, pageSize: 'A4', landscape: options.landscape, margins: { top: 0, bottom: 0, left: 0, right: 0 } }).then((data) => {
        globalThis.printed.push({ options, data: data.toString('base64') });
        done(true);
      });
    };
  });
});
after(() => t?.stop());

async function printed(name) {
  await settled(frame);
  const job = await t.app.evaluate(() => globalThis.printed.pop());
  const file = path.join(t.dir, name);
  await fs.writeFile(file, Buffer.from(job.data, 'base64'));
  return { ...(await inspect(file)), options: job.options };
}

test('a wrong page range is explained, a right one is printed one sheet per page', async () => {
  await t.page.keyboard.press('Control+p');
  await frame.fill('dialog[open] input', '3-99');
  await t.page.keyboard.press('Enter');
  await frame.waitForSelector('dialog[open] .error:text("pages 1 to 12")');
  await frame.fill('dialog[open] input', '3-5');
  await t.page.keyboard.press('Enter');
  await until(frame, 'the dialog to close', () => !document.querySelector('dialog[open]'));
  const job = await printed('range.pdf');
  assert.equal(job.pages.length, 3);
  assert.equal(job.options.landscape, false);
  // Sheets are pictures. Any text would mean the app's own window was printed.
  assert.equal(job.pages.map(({ text }) => text.trim()).join(''), '');
});

test('marks are printed without saving first', async () => {
  await frame.selectOption('#zoom', 'page-fit');
  await frame.click('button[data-tool=draw]');
  await until(frame, 'the draw tool', () => viewer.tools.current === 'draw');
  await drag(t, frame, [0.55, 0.7], [0.85, 0.8]);
  const red = await frame.evaluate(async () => {
    const { drawForPrint, release } = await import('/viewer/printing.js');
    viewer.pdfViewer._layerProperties.annotationEditorUIManager.endCurrentEditing();
    const [page] = await drawForPrint(viewer.doc, [1], { signal: new AbortController().signal, onProgress() {} });
    const bitmap = await createImageBitmap(await (await fetch(page.url)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    context.drawImage(bitmap, 0, 0);
    release([page]);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let found = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 170 && data[i + 1] < 90 && data[i + 2] < 90) found++;
    return found;
  });
  assert.ok(red > 200, `${red} red pixels`);
  assert.equal(await frame.evaluate(() => viewer.dirty), true);
});

/** The smallest XFA form: its pages exist only as HTML, so there is nothing to draw. */
async function xfaForm() {
  const template = `<template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="form1" layout="tb"><pageSet><pageArea name="Page1"><contentArea w="8.5in" h="11in"/><medium stock="default" short="8.5in" long="11in"/></pageArea></pageSet><subform name="part" w="8in" h="10in"><draw name="title" x="1in" y="1in" w="5in" h="0.4in"><value><text>Parking permit</text></value></draw><field name="who" x="1in" y="2in" w="4in" h="0.4in"><ui><textEdit/></ui></field></subform></subform></template>`;
  const xdp = `<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/">${template}<xfa:datasets xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/"><xfa:data><form1/></xfa:data></xfa:datasets></xdp:xdp>`;
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const { context } = doc;
  doc.catalog.set(PDFName.of('NeedsRendering'), context.obj(true));
  doc.catalog.set(PDFName.of('AcroForm'), context.register(context.obj({ XFA: context.register(context.stream(xdp)), Fields: [] })));
  return doc.save({ updateFieldAppearances: false });
}

test('an XFA form is printed with what was filled in, not as a blank sheet', async () => {
  await fs.writeFile(t.doc('xfa.pdf'), await xfaForm());
  await t.answer('open', [t.doc('xfa.pdf')]);
  await t.page.keyboard.press('Control+o');
  await t.page.waitForSelector('.tab.active:has-text("xfa.pdf")');
  frame = await (await t.page.waitForSelector('iframe.active')).contentFrame();
  await frame.fill('.xfaLayer input', 'Robin Vermeer');
  await frame.click('#print');
  await until(frame, 'the job to reach the printer', () => !document.querySelector('#print').disabled);
  for (let i = 0; i < 100 && !(await t.app.evaluate(() => globalThis.printed.length)); i++) await t.page.waitForTimeout(50);
  const job = await printed('xfa-printed.pdf');
  assert.equal(job.pages.length, 1);
  assert.match(job.pages[0].text, /Parking permit/);
  assert.match(job.pages[0].text, /Robin Vermeer/);
  assert.equal(await t.page.evaluate(() => document.querySelector('#print-area').childElementCount + document.fonts.size), 0);
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
