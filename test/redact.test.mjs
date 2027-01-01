// Blacking out. Every hiding place in these PDFs has its own word, so a failure says where something was left.
import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import * as lib from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { takeOut } from '../src/renderer/redact-pdf.mjs';
import { nameGives, splitText, stillThere, tellingTerms } from '../src/renderer/redact-text.mjs';

const { PDFDocument, PDFName, PDFString, PDFHexString, PDFRawStream, PDFStream, PDFArray, PDFDict, PDFRef } = lib;
const N = PDFName.of;
const A4 = [0, 0, 595, 842];
const picture = (view = A4) => ({ view, width: 4, height: 4, gray: true, pixels: new Uint8Array(deflateSync(Buffer.alloc(16, 200))) });

/** Three pages that share one list of fonts and pictures, as many programs write them. Page 2 is the private one. */
async function nasty(extra = () => {}) {
  const doc = await PDFDocument.create();
  const { context } = doc;
  const font = await doc.embedFont(lib.StandardFonts.Helvetica);
  await font.embed();
  const stream = (text, dict = {}) => context.register(context.stream(text, dict));
  const image = (word) => context.register(PDFRawStream.of(context.obj({ Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceGray' }), new TextEncoder().encode(word)));
  const form = (text, more = {}) => stream(text, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 500, 500], ...more });
  const shared = context.obj({});
  const sharedRef = context.register(shared);
  shared.set(N('Font'), context.obj({ F1: font.ref }));
  shared.set(N('XObject'), context.obj({
    ImPublic: image('public-image'),
    ImSecret: image('SECRET-image'),
    // This one draws with the list of everything as well.
    FmPublic: form('BT /F1 12 Tf 50 600 Td (public form) Tj ET /ImPublic Do', { Resources: sharedRef }),
    FmSecret: form('BT /F1 12 Tf 50 600 Td (SECRET-form) Tj ET'),
    FmPlain: form('q 5 0 0 5 0 0 cm /ImNested Do Q'),
    ImNested: image('public-nested'),
  }));
  shared.set(N('Properties'), context.obj({ MC0: { ActualText: PDFString.of('SECRET-property') } }));
  const pages = [0, 1, 2].map(() => doc.addPage([595, 842]));
  const words = ['(public one) Tj ET /FmPublic Do /FmPlain Do', '(SECRET-text) Tj ET /ImSecret Do /FmSecret Do /Span /MC0 BDC EMC', '(public three) Tj ET'];
  const parent = pages[0].node.Parent();
  parent.set(N('Resources'), sharedRef);
  pages.forEach(({ node }, i) => {
    node.delete(N('Resources'));
    node.set(N('Contents'), context.obj([stream(`BT /F1 20 Tf 50 750 Td ${words[i]}`)]));
  });
  const [one, two, three] = pages;
  const pieces = (word) => context.obj({ Blad: { Private: PDFString.of(word) } });
  two.node.set(N('PieceInfo'), pieces('SECRET-pieces'));
  one.node.set(N('PieceInfo'), pieces('SECRET-pieces-one'));
  two.node.set(N('Thumb'), image('SECRET-thumb'));
  two.node.set(N('Metadata'), stream('SECRET-pagemeta'));
  two.node.set(N('AA'), context.obj({ O: { S: 'JavaScript', JS: PDFString.of('SECRET-pagescript') } }));

  const mark = (page, entries) => {
    const ref = context.register(context.obj({ Type: 'Annot', P: page.ref, Rect: [50, 100, 250, 140], ...entries }));
    const list = page.node.Annots() ?? context.obj([]);
    list.push(ref);
    page.node.set(N('Annots'), list);
    return ref;
  };
  const text = (word) => PDFHexString.fromText(word);
  const secretNote = mark(two, { Subtype: 'Text', Contents: text('SECRET-note'), T: text('SECRET-author') });
  const popup = mark(two, { Subtype: 'Popup', Parent: secretNote, Contents: text('SECRET-popup') });
  context.lookup(secretNote).set(N('Popup'), popup);
  mark(two, { Subtype: 'FreeText', Contents: text('SECRET-freetext'), AP: { N: form('(SECRET-look) Tj') } });
  mark(one, { Subtype: 'Text', Contents: text('public note') });
  mark(one, { Subtype: 'Link', Dest: PDFString.of('SECRET-name') });
  mark(one, { Subtype: 'Link', A: { S: 'GoTo', D: [three.ref, 'Fit'], Next: { S: 'JavaScript', JS: PDFString.of('SECRET-next') } } });
  mark(one, { Subtype: 'Link', A: { S: 'JavaScript', JS: PDFString.of('SECRET-linkscript') } });
  mark(one, { Subtype: 'Link', A: { S: 'URI', URI: PDFString.of('https://example.org/public') } });
  const file = { Type: 'Filespec', F: PDFString.of('x.txt'), EF: { F: stream('SECRET-attachment', { Type: 'EmbeddedFile' }) } };
  const attached = mark(one, { Subtype: 'FileAttachment', FS: file });
  mark(one, { Subtype: 'Popup', Parent: attached, Contents: text('SECRET-attachpopup') });

  // Fields: one on each page, one on both, one on no page, and a signature.
  const field = (entries) => context.register(context.obj({ FT: 'Tx', ...entries }));
  const widget = (page, entries) => mark(page, { Subtype: 'Widget', ...entries });
  const both = field({ T: text('both'), V: text('public both'), AA: { K: { S: 'JavaScript', JS: PDFString.of('SECRET-fieldscript') } } });
  context.lookup(both).set(N('Kids'), context.obj([widget(one, { Parent: both }), widget(two, { Parent: both, TU: text('SECRET-tooltip'), AP: { N: form('(SECRET-widgetlook) Tj') } })]));
  const fields = [
    widget(one, { FT: 'Tx', T: text('public field'), V: text('public value'), AP: { N: form('/F1 9 Tf (public value) Tj', { Resources: sharedRef }) } }),
    widget(two, { FT: 'Tx', T: text('SECRET-fieldname'), V: text('SECRET-value') }),
    both,
    field({ T: text('SECRET-nowhere'), V: text('SECRET-hiddenvalue') }),
    widget(three, { FT: 'Sig', T: text('sign'), V: { Type: 'Sig', Name: PDFString.of('SECRET-signer'), ByteRange: [0, 1, 2, 3], Contents: PDFHexString.of('00') } }),
  ];
  const { catalog } = doc;
  catalog.set(N('AcroForm'), context.obj({ Fields: fields, XFA: stream('SECRET-xfa'), DA: PDFString.of('/F1 0 Tf'), DR: { Font: { F1: font.ref }, XObject: { Im: image('SECRET-formlist') } } }));
  const item = context.register(context.obj({ Title: text('SECRET-bookmark'), Dest: [two.ref, 'Fit'] }));
  catalog.set(N('Outlines'), context.register(context.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 })));
  catalog.set(N('Names'), context.obj({
    Dests: { Kids: [context.register(context.obj({ Names: [PDFString.of('SECRET-name'), { D: [three.ref, 'XYZ', 0, 700, null] }] }))] },
    EmbeddedFiles: { Names: [PDFString.of('a'), file] },
    JavaScript: { Names: [PDFString.of('b'), { S: 'JavaScript', JS: PDFString.of('SECRET-script') }] },
  }));
  catalog.set(N('StructTreeRoot'), context.register(context.obj({ Type: 'StructTreeRoot', K: [{ S: 'P', Pg: two.ref, ActualText: text('SECRET-tag') }] })));
  catalog.set(N('Metadata'), stream('<x>SECRET-xmp</x>', { Type: 'Metadata', Subtype: 'XML' }));
  catalog.set(N('OpenAction'), context.obj({ S: 'JavaScript', JS: PDFString.of('SECRET-open') }));
  catalog.set(N('PageLabels'), context.obj({ Nums: [0, { S: 'r' }] }));
  doc.setTitle('SECRET-title');
  doc.setAuthor('SECRET-writer');
  stream('SECRET-orphan');
  await extra({ doc, context, pages, mark, text, form, image, stream, secretNote });
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}

/** Everything in the file as words: every string read, every stream unpacked. */
async function wordsIn(bytes, options) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ...options });
  const all = [Buffer.from(bytes).toString('latin1'), String(Object.values(doc.context.trailerInfo))];
  const add = (value, depth = 0) => {
    if (value instanceof PDFStream) {
      add(value.dict, depth);
      const raw = Buffer.from(value.contents ?? []);
      all.push(raw.toString('latin1'));
      try {
        all.push(Buffer.from(lib.decodePDFRawStream(value).decode()).toString('latin1'));
      } catch {}
    } else if (value instanceof PDFDict) value.entries().forEach(([key, one]) => (all.push(key.decodeText()), add(one, depth + 1)));
    else if (value instanceof PDFArray) value.asArray().forEach((one) => add(one, depth + 1));
    else if (value instanceof PDFString || value instanceof PDFHexString) all.push(value.decodeText(), value.asString());
  };
  for (const [, object] of doc.context.enumerateIndirectObjects()) add(object);
  return all.join('\n');
}
const secrets = (text) => [...new Set(text.match(/SECRET-[a-z]+/g))].sort();

async function blackedOut(bytes, pictures = new Map([[1, picture()]])) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const trimmed = await takeOut(doc, lib, pictures);
  return { bytes: await doc.save({ updateFieldAppearances: false }), trimmed };
}
async function look(bytes) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const doc = await task.promise;
  const pages = [];
  for (let number = 1; number <= doc.numPages; number++) {
    const page = await doc.getPage(number);
    const marks = await page.getAnnotations();
    pages.push({ text: (await page.getTextContent()).items.map(({ str }) => str).join('|'), marks, view: page.view, rotate: page.rotate, draws: (await page.getOperatorList()).fnArray.filter((fn) => fn === pdfjs.OPS.paintImageXObject || fn === pdfjs.OPS.paintInlineImageXObject).length });
  }
  const result = { pages, outline: await doc.getOutline(), info: (await doc.getMetadata()).info, fields: await doc.getFieldObjects(), files: await doc.getAttachments(), labels: await doc.getPageLabels() };
  await task.destroy();
  return result;
}

test('the nasty PDF has its words in all those places', async () => {
  const found = secrets(await wordsIn(await nasty()));
  assert.ok(found.length >= 35, `${found.length}: ${found}`);
});

test('nothing of a blacked-out page is left anywhere in the file', async () => {
  const { bytes } = await blackedOut(await nasty());
  assert.deepEqual(secrets(await wordsIn(bytes)), []);
});

test('the other pages stay as they were', async () => {
  const before = await look(await nasty());
  const { bytes } = await blackedOut(await nasty());
  const { pages, outline, info, fields, files, labels } = await look(bytes);
  assert.equal(pages.length, 3);
  assert.deepEqual([pages[0].text, pages[2].text], [before.pages[0].text, before.pages[2].text]);
  assert.match(pages[0].text, /public one.*public form/);
  assert.equal(pages[0].draws, before.pages[0].draws);
  assert.deepEqual(labels, ['i', 'ii', 'iii']);
  assert.deepEqual([outline, files, info.Title, info.Author], [null, null, undefined, undefined]);
  const names = Object.keys(fields instanceof Map ? Object.fromEntries(fields) : fields).sort();
  assert.deepEqual(names, ['both', 'public field', 'sign']);
  const marks = pages[0].marks;
  assert.ok(marks.some(({ contentsObj }) => contentsObj?.str === 'public note'));
  assert.ok(marks.some(({ url }) => url === 'https://example.org/public'));
  // A link by name still leads to its page, without the name.
  assert.equal(marks.filter(({ dest }) => Array.isArray(dest)).length, 2);
});

test('the page itself is one picture of the same size', async () => {
  const { bytes } = await blackedOut(await nasty());
  const page = (await look(bytes)).pages[1];
  assert.deepEqual([page.text, page.marks.length, page.draws, page.view], ['', 0, 1, A4]);
});

test('pages that shared a list of pictures are reported, so they can be compared', async () => {
  assert.deepEqual((await blackedOut(await nasty())).trimmed, [0, 2]);
});

test('every page can become a picture', async () => {
  const { bytes, trimmed } = await blackedOut(await nasty(), new Map([0, 1, 2].map((index) => [index, picture()])));
  const words = await wordsIn(bytes);
  assert.deepEqual([secrets(words), /public (one|three|form|value|note)|public-/.test(words), trimmed], [[], false, []]);
  assert.equal((await look(bytes)).fields, null);
});

test('a turned page with its own margins keeps its place and direction', async () => {
  const source = await nasty(({ pages: [, two], context }) => {
    two.setRotation(lib.degrees(90));
    two.node.set(N('CropBox'), context.obj([20, 30, 400, 500]));
  });
  const { bytes } = await blackedOut(source, new Map([[1, picture([20, 30, 400, 500])]]));
  const page = (await look(bytes)).pages[1];
  assert.deepEqual([page.view, page.rotate, page.draws], [[20, 30, 400, 500], 90, 1]);
});

test('an older version of a page inside the file goes as well', async () => {
  const source = await nasty();
  const doc = await PDFDocument.load(source, { updateMetadata: false, forIncrementalUpdate: true });
  const page = doc.getPage(1);
  page.node.set(N('Contents'), doc.context.register(doc.context.stream('BT ET')));
  const newer = await doc.saveIncremental(doc.takeSnapshot()).catch(() => null);
  const whole = newer ? Buffer.concat([Buffer.from(source), Buffer.from(newer)]) : Buffer.from(source);
  assert.deepEqual(secrets(await wordsIn((await blackedOut(whole)).bytes)), []);
});

test('when something of the page is reached from elsewhere, nothing is made', async () => {
  const source = await nasty(({ mark, pages, secretNote, text }) => mark(pages[0], { Subtype: 'Text', IRT: secretNote, Contents: text('public answer') }));
  await assert.rejects(blackedOut(source), /would be left/);
});

test('a page that can’t be read stops it, instead of guessing', async () => {
  const source = await nasty(({ pages, context }) => pages[0].node.set(N('Contents'), context.register(PDFRawStream.of(context.obj({ Filter: 'Crypt' }), new Uint8Array([1, 2, 3])))));
  await assert.rejects(blackedOut(source));
});

/* ---------- words ---------- */

const line = (str, x, y, size = 10, hasEOL = true) => ({ str, transform: [size, 0, 0, size, x, y], width: str.length * 5, height: size, hasEOL });
const box = (x, y, w, h) => ({ x: x / 200, y: y / 200, w: w / 200, h: h / 200 });
const VIEW = [0, 0, 200, 200];

test('words count as hidden when most of their letters are under a box', () => {
  const items = [line('Dear Jan Peeters, hello', 10, 150), line('Jan again', 10, 100)];
  // “Jan Peeters,” runs from 35 to 95, and the line is at 150 from below: 50 from above.
  const { hidden, rest } = splitText(items, VIEW, [box(34, 38, 62, 14)]);
  assert.deepEqual(hidden, ['Jan Peeters,']);
  assert.match(rest, /^Dear .* hello\nJan again\n$/);
  assert.ok(!/Peeters/.test(rest));
});
test('a name in two pieces is one name, and two lines are two', () => {
  const items = [line('Pee', 10, 150, 10, false), line('ters', 25, 150), line('Brussel', 10, 130)];
  assert.deepEqual(splitText(items, VIEW, [box(5, 30, 100, 50)]).hidden, ['Peeters', 'Brussel']);
});
test('what is beside or above a box is not hidden', () => {
  const items = [line('above', 10, 170), line('below', 10, 150), line('beside', 120, 150)];
  assert.deepEqual(splitText(items, VIEW, [box(8, 38, 40, 14)]).hidden, ['below']);
});
test('names, numbers and short pieces are worth looking for, loose small words are not', () => {
  assert.deepEqual(tellingTerms(['Jan Peeters,', '0470 12 34 56', 'the', 'jan@example.org']), ['Jan Peeters', '0470 12 34 56', 'jan@example.org', 'Peeters', '0470']);
  const long = 'this is a whole sentence about Marie and others that goes on';
  assert.deepEqual(tellingTerms([long]), ['Marie']);
});
test('a name is found inside a longer line', () => {
  assert.deepEqual(tellingTerms(['Name: Marie Peeters']), ['Name: Marie Peeters', 'Marie Peeters', 'Marie', 'Peeters']);
  assert.deepEqual(tellingTerms(['from Jan Peeters, Kerkstraat 12 in Gent today']), ['Jan Peeters', 'Peeters', 'Kerkstraat', 'Gent']);
});
test('it says on which pages a hidden name can still be read', () => {
  const pages = ['\ufffc\ufffc and more', 'Dear JAN  PEETERS', 'Peetersstraat', 'mr Peeters'];
  assert.deepEqual(stillThere(['Jan Peeters', 'Peeters'], pages), [{ term: 'Jan Peeters', pages: [2] }, { term: 'Peeters', pages: [2, 4] }]);
  assert.deepEqual(stillThere(['Jan Peeters', 'Peeters'], pages.slice(0, 2)), [{ term: 'Jan Peeters', pages: [2] }]);
});
test('the name of the file counts too', () => {
  assert.equal(nameGives('verslag_jan-peeters_2026.pdf', ['Jan Peeters']), true);
  assert.equal(nameGives('verslag.pdf', ['Jan Peeters']), false);
});
