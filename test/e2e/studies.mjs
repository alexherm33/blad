// Makes a PDF that was studied in another program: highlights, lines and notes the way others write them.
import { PDFArray, PDFDocument, PDFHexString, PDFName, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { createCanvas } from '@napi-rs/canvas';

const YELLOW = [1, 1, 0];
const PINK = [1, 0.6, 0.8];
const RED = [0.9, 0.1, 0.1];

/** The corners of a box in the order of the standard, of Acrobat, or turned a quarter. */
const ORDERS = { standard: [0, 1, 2, 3], acrobat: [3, 2, 0, 1], odd: [2, 1, 3, 0] };
function quad([x1, y1, x2, y2], order = 'acrobat') {
  const corners = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
  return ORDERS[order].flatMap((at) => corners[at]);
}

/** The corners of a box around words, and a highlight over them. */
function marker(doc, font, size) {
  const { context } = doc;
  return (page, [x1, y1, x2, y2], color, rest) => {
    const annotation = context.obj({ Type: 'Annot', Subtype: 'Highlight', Rect: [x1, y1, x2, y2], F: 4, C: color, ...(!rest && { QuadPoints: quad([x1, y1, x2, y2]) }), ...rest });
    const list = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (list) list.push(context.register(annotation));
    else page.node.set(PDFName.of('Annots'), context.obj([context.register(annotation)]));
  };
}

/** Course material with difficult spots: a title with a shadow, signs above each other, a large picture, long page names and a passage over two pages. */
export async function material() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const mark = marker(doc, font);
  const { context } = doc;
  doc.catalog.set(PDFName.of('PageLabels'), context.obj({ Nums: [0, { S: 'D', P: PDFHexString.fromText('Appendix A-') }] }));
  const one = doc.addPage([595, 842]);
  one.drawText('Shadow title', { x: 60.7, y: 779.3, size: 20, font });
  one.drawText('Shadow title', { x: 60, y: 780, size: 20, font });
  mark(one, [58, 774, 60 + font.widthOfTextAtSize('Shadow title', 20) + 2, 798], YELLOW);
  one.drawText('v', { x: 60, y: 740, size: 14, font });
  one.drawText('n', { x: 67.5, y: 736, size: 8, font });
  one.drawText('2', { x: 67.5, y: 746, size: 8, font });
  mark(one, [59, 733, 74, 754], [0, 0, 0]);
  const canvas = createCanvas(400, 400);
  const ink = canvas.getContext('2d');
  ink.fillStyle = '#25a';
  ink.arc(200, 200, 190, 0, 7);
  ink.fill();
  one.drawImage(await doc.embedPng(await canvas.encode('png')), { x: 40, y: 180, width: 500, height: 500 });
  mark(one, [40, 180, 540, 680], PINK, { Subtype: 'Ink', IT: 'InkHighlight', InkList: [[290, 430, 290, 431]], BS: { W: 490 } });
  one.drawText('This passage starts at the bottom', { x: 60, y: 40, size: 14, font });
  const two = doc.addPage([595, 842]);
  two.drawText('and goes on at the top.', { x: 60, y: 790, size: 14, font });
  two.drawText('Then comes something else.', { x: 60, y: 760, size: 14, font });
  return doc.save();
}

export async function studied() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const { context } = doc;
  const size = 14;
  const box = (text, x, y, before = '') => {
    const from = x + font.widthOfTextAtSize(before, size);
    return [from, y - 3, from + font.widthOfTextAtSize(text, size), y + 11];
  };
  const mark = (page, Subtype, boxes, color, { note, order, by, ...rest } = {}) => {
    const all = boxes.flat();
    const Rect = [Math.min(...all.filter((_, i) => i % 2 === 0)), Math.min(...all.filter((_, i) => i % 2)), Math.max(...all.filter((_, i) => i % 2 === 0)), Math.max(...all.filter((_, i) => i % 2))];
    const annotation = context.obj({ Type: 'Annot', Subtype, Rect, F: 4, C: color, ...(Subtype !== 'Text' && !rest.InkList && { QuadPoints: boxes.flatMap((one) => quad(one, order)) }), ...rest });
    if (note) annotation.set(PDFName.of('Contents'), PDFHexString.fromText(note));
    if (by) annotation.set(PDFName.of('T'), PDFHexString.fromText(by));
    const list = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray) ?? page.node.set(PDFName.of('Annots'), context.obj([])) ?? page.node.lookup(PDFName.of('Annots'));
    list.push(context.register(annotation));
  };
  const write = (page, lines, x, y, step = 24) => lines.forEach((line, at) => page.drawText(line, { x, y: y - at * step, size, font }));

  // 1. Definitions and terms, one split over two lines.
  let page = doc.addPage([595, 842]);
  write(page, ['Osmosis is the movement of water through a mem-', 'brane. A cell with a lot of salt draws water in.', 'The well-known example is a raisin.', 'Diffusion needs no energy at all.'], 60, 760);
  mark(page, 'Highlight', [box('movement of water through a mem-', 60, 760, 'Osmosis is the '), box('brane', 60, 736)], YELLOW);
  mark(page, 'Highlight', [box('Osmosis', 60, 760)], PINK, { order: 'standard', note: 'Learn this\nby heart' });
  mark(page, 'Highlight', [box('Diffusion', 60, 688)], PINK, { order: 'odd' });
  mark(page, 'Underline', [box('raisin', 60, 712, 'The well-known example is a ')], RED);
  mark(page, 'StrikeOut', [box('at all', 60, 688, 'Diffusion needs no energy ')], RED);
  mark(page, 'Text', [[500, 700, 520, 720]], YELLOW, { note: 'Will this be on the exam?', by: 'Teacher' });

  // 2. Two columns, marked in the second one first.
  page = doc.addPage([595, 842]);
  write(page, ['Left one', 'Left two', 'Left three'], 60, 700);
  write(page, ['Right one', 'Right two', 'Right three'], 330, 700);
  mark(page, 'Highlight', [box('Right one', 330, 700)], YELLOW);
  mark(page, 'Highlight', [box('three', 60, 652, 'Left ')], YELLOW);

  // 3. A page that lies on its side, with text that stands up straight on it.
  page = doc.addPage([842, 595]);
  page.setRotation(degrees(90));
  page.drawText('Turned words here', { x: 300, y: 100, size, font, rotate: degrees(90) });
  const wide = font.widthOfTextAtSize('Turned ', size);
  mark(page, 'Highlight', [[289, 100 + wide, 303, 100 + wide + font.widthOfTextAtSize('words', size)]], YELLOW);

  // 4. A picture, partly marked by hand, on a page that counts in larger units.
  page = doc.addPage([297, 421]);
  page.node.set(PDFName.of('UserUnit'), context.obj(2));
  page.drawText('Big units', { x: 40, y: 380, size, font });
  mark(page, 'Highlight', [box('units', 40, 380, 'Big ')], YELLOW);
  const canvas = createCanvas(200, 100);
  const ink = canvas.getContext('2d');
  ink.fillStyle = '#d22';
  ink.fillRect(0, 0, 200, 100);
  page.drawImage(await doc.embedPng(await canvas.encode('png')), { x: 40, y: 200, width: 200, height: 100 });
  mark(page, 'Ink', [[50, 240, 230, 260]], PINK, { IT: 'InkHighlight', InkList: [[56, 250, 224, 250]], BS: { W: 12 } });
  mark(page, 'Ink', [[50, 370, 60, 390]], PINK, { InkList: [[56, 380, 58, 385]] });
  return doc.save();
}
