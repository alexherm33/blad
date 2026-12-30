// Makes PDFs of scanned paper: pictures of text, a little crooked, grey and noisy.
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { report } from './fixtures.mjs';

export const DUTCH = ['Geachte mevrouw Peeters,', 'Hierbij ontvangt u de offerte voor het herstel', 'van één dakgoot en twee ramen aan de zuidkant.', 'De prijs bedraagt € 1.250,00 inclusief btw.', 'Met vriendelijke groeten,', 'Schrijnwerkerij Vandenbroucke'];
export const ENGLISH = ['Minutes of the meeting on Thursday', 'The treasurer reported a surplus of 48 pounds.', 'Nobody objected to the new opening hours.', 'The next gathering takes place in September.'];

const [WIDTH, HEIGHT] = [595.28, 841.89];
const DPI = 200;
/** Where the first line starts, in points from the top left of the paper. */
export const START = { x: 72, y: 110, step: 30, size: 14 };

async function paper(lines, { tilt = 0.6 } = {}) {
  const scale = DPI / 72;
  const canvas = createCanvas(Math.round(WIDTH * scale), Math.round(HEIGHT * scale));
  const ink = canvas.getContext('2d');
  ink.fillStyle = '#f4f2ec';
  ink.fillRect(0, 0, canvas.width, canvas.height);
  ink.scale(scale, scale);
  ink.rotate((tilt * Math.PI) / 180);
  ink.fillStyle = '#2b2b2b';
  ink.font = `${START.size}px "Times New Roman"`;
  lines.forEach((line, index) => ink.fillText(line, START.x, START.y + index * START.step));
  const image = ink.getImageData(0, 0, canvas.width, canvas.height);
  let seed = 7;
  for (let at = 0; at < image.data.length; at += 4) {
    seed = (seed * 16807) % 2147483647;
    const speck = (seed % 25) - 12;
    for (let part = 0; part < 3; part++) image.data[at + part] += speck;
  }
  ink.putImageData(image, 0, 0);
  return canvas.encode('jpeg', 70);
}

/** 1 Dutch, 2 English with a typed stamp, 3 English on a turned page, 4 an ordinary page with text. */
export async function scan() {
  const doc = await PDFDocument.create();
  const put = async (lines, options) => doc.embedJpg(await paper(lines, options));
  doc.addPage([WIDTH, HEIGHT]).drawImage(await put(DUTCH), { x: 0, y: 0, width: WIDTH, height: HEIGHT });
  const second = doc.addPage([WIDTH, HEIGHT]);
  second.drawImage(await put(ENGLISH, { tilt: -0.4 }), { x: 0, y: 0, width: WIDTH, height: HEIGHT });
  second.drawText('Received 12 March', { x: 300, y: 300, size: 16, font: await doc.embedFont(StandardFonts.Helvetica) });
  // The paper lies on its side in the file, and the page is turned to show it upright.
  const third = doc.addPage([HEIGHT, WIDTH]);
  third.drawImage(await put(ENGLISH, { tilt: 0 }), { x: HEIGHT, y: 0, width: WIDTH, height: HEIGHT, rotate: degrees(90) });
  third.setRotation(degrees(90));
  const [text] = await doc.copyPages(await PDFDocument.load(await report(1)), [0]);
  doc.addPage(text);
  return doc.save();
}

/** Many pages, to have time to stop. */
export async function thickScan(pages = 12) {
  const doc = await PDFDocument.create();
  const picture = await doc.embedJpg(await paper(ENGLISH));
  for (let number = 0; number < pages; number++) doc.addPage([WIDTH, HEIGHT]).drawImage(picture, { x: 0, y: 0, width: WIDTH, height: HEIGHT });
  return doc.save();
}

export async function lockedScan() {
  const doc = await PDFDocument.create();
  doc.addPage([WIDTH, HEIGHT]).drawImage(await doc.embedJpg(await paper(DUTCH)), { x: 0, y: 0, width: WIDTH, height: HEIGHT });
  doc.encrypt({ userPassword: 'letmein', ownerPassword: 'owner', permissions: { printing: 'highResolution', modifying: true, documentAssembly: true, annotating: true, copying: true, fillingForms: true } });
  return doc.save();
}

/** One page for each angle. */
export async function tilted(angles) {
  const doc = await PDFDocument.create();
  for (const tilt of angles) doc.addPage([WIDTH, HEIGHT]).drawImage(await doc.embedJpg(await paper(DUTCH, { tilt })), { x: 0, y: 0, width: WIDTH, height: HEIGHT });
  return doc.save();
}
