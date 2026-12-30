import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test, { after, before } from 'node:test';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { launch } from './app.mjs';
import { openWith, until } from './helpers.mjs';

const template = `<template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="form1" layout="tb"><pageSet><pageArea name="Page1"><contentArea w="8.5in" h="11in"/><medium stock="default" short="8.5in" long="11in"/></pageArea></pageSet><subform name="part" w="8in" h="10in"><field name="who" x="1in" y="2in" w="4in" h="0.4in"><ui><textEdit/></ui></field></subform></subform></template>`;
// Things that look like tags where they are none, and letters of more than one byte.
const datasets = `<!-- </xdp:xdp> Zoë --><xfa:datasets xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/" note="a > b"><xfa:data><form1><part><who/></part></form1></xfa:data></xfa:datasets>`;
const xdp = `<?xml version="1.0" encoding="UTF-8"?><xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/">\n${template}\n${datasets}\n</xdp:xdp>`;

/** An XFA form with all its XML in one stream. */
async function form() {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const { context } = doc;
  doc.catalog.set(PDFName.of('NeedsRendering'), context.obj(true));
  doc.catalog.set(PDFName.of('AcroForm'), context.register(context.obj({ XFA: context.register(context.stream(Buffer.from(xdp))), Fields: [] })));
  return doc.save({ updateFieldAppearances: false });
}

let t, bytes;
before(async () => {
  t = await launch([]);
  bytes = await form();
  await fs.writeFile(t.doc('xfa.pdf'), bytes);
});
after(() => t?.stop());

async function opened() {
  await openWith(t, 'xfa.pdf');
  const frame = await (await t.page.waitForSelector('iframe.active')).contentFrame();
  await frame.waitForSelector('.xfaLayer input');
  return frame;
}

async function fillAndSave(frame, text) {
  await frame.click('.xfaLayer input');
  await t.page.keyboard.press('Control+a');
  await t.page.keyboard.type(text);
  await t.page.keyboard.press('Control+s');
  await until(frame, 'the file to be saved', () => !viewer.dirty && !document.body.classList.contains('busy'));
}

test('a form with its XML in one stream is filled in, saved and opened again, twice', async () => {
  let frame = await opened();
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  assert.deepEqual(await fs.readFile(t.doc('xfa.pdf')), Buffer.from(bytes), 'opening left the file alone');
  for (const [before, text] of [['', 'Robin'], ['Robin', 'Noor Zoë']]) {
    assert.equal(await frame.inputValue('.xfaLayer input'), before);
    await fillAndSave(frame, text);
    await t.page.keyboard.press('Control+w');
    await t.page.waitForSelector('iframe.active', { state: 'detached' });
    frame = await opened();
  }
  assert.equal(await frame.inputValue('.xfaLayer input'), 'Noor Zoë');
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
