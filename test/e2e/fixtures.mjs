// Makes the PDFs the app tests work on.
import fs from 'node:fs/promises';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { PDFDocument, PDFName, PDFString, StandardFonts, rgb } from '@cantoo/pdf-lib';

const WORDS = 'The sheet lies flat on the desk while the reader turns to the next page and marks a line in red pencil'.split(' ');

function prose(page, font, seed, top) {
  let y = top;
  for (let line = 0; line < 26 && y > 60; line++) {
    const text = Array.from({ length: 12 }, (_, i) => WORDS[(seed * 7 + line * 5 + i) % WORDS.length]).join(' ');
    page.drawText(text, { x: 56, y, size: 11, font, color: rgb(0.1, 0.1, 0.1) });
    y -= 20;
  }
}

export async function report(pages = 12) {
  const doc = await PDFDocument.create();
  doc.setTitle('Desk report');
  doc.setAuthor('Test author');
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let number = 1; number <= pages; number++) {
    const page = doc.addPage(number === 4 ? [841.89, 595.28] : [595.28, 841.89]);
    const { height } = page.getSize();
    page.drawText(`Chapter ${number}`, { x: 56, y: height - 90, size: 26, font: bold });
    page.drawText(`marker-${number}`, { x: 420, y: height - 90, size: 11, font });
    prose(page, font, number, height - 130);
  }
  addOutline(doc);
  addLink(doc);
  return doc.save();
}

function addOutline(doc) {
  const { context } = doc;
  const pages = doc.getPages();
  const root = context.nextRef();
  const chosen = pages.filter((_, index) => index % 3 === 0);
  const refs = chosen.map(() => context.nextRef());
  refs.forEach((ref, index) => {
    context.assign(ref, context.obj({
      Title: PDFString.of(`Part ${index + 1}`),
      Parent: root,
      Dest: [chosen[index].ref, 'XYZ', null, null, null],
      ...(index > 0 && { Prev: refs[index - 1] }),
      ...(index < refs.length - 1 && { Next: refs[index + 1] }),
    }));
  });
  context.assign(root, context.obj({ Type: 'Outlines', First: refs[0], Last: refs.at(-1), Count: refs.length }));
  doc.catalog.set(PDFName.of('Outlines'), root);
}

function addLink(doc) {
  const [first] = doc.getPages();
  const target = doc.getPage(Math.min(6, doc.getPageCount() - 1));
  const link = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [56, 740, 220, 780], Border: [0, 0, 0], Dest: [target.ref, 'Fit'] }));
  first.node.set(PDFName.of('Annots'), doc.context.obj([link]));
}

export async function form() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Registration', { x: 56, y: 760, size: 22, font });
  const fields = doc.getForm();
  const name = fields.createTextField('person.name');
  name.addToPage(page, { x: 56, y: 690, width: 260, height: 24 });
  const agree = fields.createCheckBox('agree');
  agree.addToPage(page, { x: 56, y: 640, width: 18, height: 18 });
  // price × count, worked out by a script inside the PDF, as many real forms do.
  for (const [id, y] of [['price', 590], ['count', 550], ['total', 510]]) {
    fields.createTextField(id).addToPage(page, { x: 56, y, width: 120, height: 22 });
  }
  const total = fields.getTextField('total');
  const script = 'event.value = Number(this.getField("price").value) * Number(this.getField("count").value);';
  total.acroField.dict.set(PDFName.of('AA'), doc.context.obj({ C: { S: 'JavaScript', JS: PDFString.of(script) } }));
  fields.acroForm.dict.set(PDFName.of('CO'), doc.context.obj([total.ref]));
  return doc.save();
}

/**
 * Damaged at the end, as some old programs leave it: the last lines hold an unfinished code.
 * Readers can open it, but anything written after that point is lost to them.
 */
export function damaged() {
  const text = 'BT 10 20 TD /F1 20 Tf (Damaged goods) Tj ET';
  return Buffer.from(`%PDF-1.7
1 0 obj
<< /Pages 2 0 R /Type /Catalog >>
endobj
2 0 obj
<< /Kids [3 0 R] /Count 1 /Type /Pages >>
endobj
3 0 obj
<< /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Type /Page >>
endobj
4 0 obj
<< /BaseFont /Times-Roman /Subtype /Type1 /Encoding /WinAnsiEncoding /Type /Font >>
endobj
5 0 obj
<< /Length ${text.length} >>
stream
${text}
endstream
endobj
trailer
<< /Root 1 0 R /Size 6 /ID [<904e5a162f03815bfbf836e313c7e`);
}

export async function locked() {
  const doc = await PDFDocument.load(await report(3));
  doc.encrypt({ userPassword: 'letmein', ownerPassword: 'owner', permissions: { modifying: false } });
  return doc.save();
}

export async function secret() {
  const doc = await PDFDocument.load(await report(5));
  doc.encrypt({ userPassword: 'letmein', ownerPassword: 'owner', permissions: { printing: 'highResolution', modifying: true, documentAssembly: true, annotating: true, copying: true, fillingForms: true } });
  return doc.save();
}

/** A plain green 60×40 PNG. */
function png(width = 60, height = 40) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([30, 91, 69]))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
export const PNG = png();

export async function writeAll(dir) {
  await fs.mkdir(dir, { recursive: true });
  const all = {
    'report.pdf': await report(),
    'long.pdf': await report(600),
    'form.pdf': await form(),
    'locked.pdf': await locked(),
    'secret.pdf': await secret(),
    'damaged.pdf': damaged(),
    'broken.pdf': Buffer.from('%PDF-1.7\nthis is not really a document'),
    'not-a-pdf.pdf': Buffer.from('hello'),
  };
  for (const [name, data] of Object.entries(all)) await fs.writeFile(path.join(dir, name), data);
}
