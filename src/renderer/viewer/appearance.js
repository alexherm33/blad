// PDF.js gives a text box no appearance when a line has letters outside WinAnsi, and readers then show
// a black frame without them. This adds one: a picture of the text as it looks on screen, and the same
// text unseen on top of it, to select, search and edit again.
import { blankPdf } from './pages.js';
import { openPdf } from './pdf.js';

/** What PDF.js can write itself. A box with anything else is ours to draw. */
const OUTSIDE = /[^\n -~¡-¬®-ÿ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/;
/** As PDF.js spaces the lines of a text box. */
const LINE = 1.35;

/** The text boxes written here, new or changed, that need drawing. */
export function textBoxes(storage) {
  const boxes = [];
  for (const [, entry] of storage) {
    const editor = typeof entry?.serialize === 'function';
    if (editor && entry.constructor._type !== 'freetext') continue;
    const box = editor ? entry.serialize() : entry;
    // 3 is what PDF.js calls a text box.
    if (box?.annotationType === 3 && !box.deleted && OUTSIDE.test(box.value)) boxes.push(box);
  }
  return boxes;
}

/** The bytes with the boxes drawn in, added at the end. Whatever goes wrong, the bytes as they were. */
export async function withAppearances(bytes, boxes, password) {
  try {
    const drawn = await draw(bytes, boxes, password);
    await compare(bytes, drawn, boxes, password);
    return drawn;
  } catch (error) {
    console.warn('A text box is saved without its appearance:', error.message);
    return bytes;
  }
}

async function draw(bytes, boxes, password) {
  await blankPdf(); // Loads pdf-lib with the repairs a protected file needs.
  const lib = await import('/pdf-lib/dist/pdf-lib.esm.min.js');
  // The key of a protected file is only known to the parser. What is added must be encrypted with it.
  const { prototype } = lib.PDFObjectParser;
  const { parseString } = prototype;
  let keys;
  prototype.parseString = function (ref) {
    keys ??= this.cryptoFactory;
    return parseString.call(this, ref);
  };
  let doc;
  try {
    // PDF.js may hand its bytes on to a worker afterwards, so pdf-lib gets a copy.
    doc = await lib.PDFDocument.load(bytes.slice(), { updateMetadata: false, forIncrementalUpdate: true, password: password ?? '' });
  } finally {
    prototype.parseString = parseString;
  }
  const { context } = doc;
  // pdf-lib forgets where a file says how it is encrypted, and what it adds must say that too.
  if (keys) context.trailerInfo.Encrypt = encryptRef(lib, bytes);
  const snapshot = doc.takeSnapshot();
  const fontRef = context.nextRef();
  const letters = new Map();
  const used = new Set();
  for (const box of boxes) {
    const found = find(lib, doc, box, used);
    if (!found) throw new Error('A text box is not where it should be.');
    used.add(found.dict);
    found.dict.set(lib.PDFName.of('AP'), context.obj({ N: await appearance(lib, doc, box, fontRef, letters) }));
    if (found.ref) snapshot.markRefForSave(found.ref);
    else snapshot.markRefForSave(doc.getPage(box.pageIndex).ref);
  }
  addFont(lib, context, fontRef, letters);
  await doc.flush();
  if (keys) encrypt(lib, context, snapshot, keys);
  // A protected file gets no object streams: those are encrypted in another way.
  return doc.commit(keys ? { useObjectStreams: false } : {});
}

function encryptRef({ PDFRef }, bytes) {
  const end = new TextDecoder('latin1').decode(bytes.subarray(-4096));
  const found = [...end.matchAll(/\/Encrypt\s+(\d+)\s+(\d+)\s+R/g)].at(-1);
  if (!found) throw new Error('How this document is encrypted is not known.');
  return PDFRef.of(Number(found[1]), Number(found[2]));
}

/** The annotation PDF.js wrote for this box. */
function find({ PDFName, PDFDict, PDFArray }, doc, { pageIndex, rect, value }, used) {
  const annots = doc.getPage(pageIndex).node.Annots();
  let found = null;
  for (let i = 0; i < (annots?.size() ?? 0); i++) {
    const dict = annots.lookup(i);
    if (!(dict instanceof PDFDict) || used.has(dict) || dict.lookup(PDFName.of('Subtype')) !== PDFName.of('FreeText')) continue;
    const at = dict.lookup(PDFName.of('Rect'), PDFArray);
    if (rect.some((n, side) => Math.abs(at.lookup(side).asNumber() - n) > 0.01)) continue;
    const ref = annots.get(i) === dict ? null : annots.get(i);
    // Two boxes can lie exactly on each other. A comment takes the place of the contents, so those count second.
    if (dict.lookup(PDFName.of('Contents'))?.decodeText?.() === value) return { dict, ref };
    found ??= { dict, ref };
  }
  return found;
}

/** A form XObject laid out as PDF.js lays out its own, so it reads where the text is in the same way. */
async function appearance(lib, doc, { value, fontSize, color, rect, rotation }, fontRef, letters) {
  const [x1, y1, x2, y2] = rect;
  const turn = ((rotation % 360) + 360) % 360;
  const [width, height] = turn % 180 ? [y2 - y1, x2 - x1] : [x2 - x1, y2 - y1];
  const [matrix, left, bottom] = {
    0: [[1, 0, 0, 1], x1, y1],
    90: [[0, 1, -1, 0], y1, -x2],
    180: [[-1, 0, 0, -1], -x2, -y2],
    270: [[0, -1, 1, 0], -y2, x1],
  }[turn];

  const lines = value.split('\n');
  const canvas = document.createElement('canvas');
  const ink = canvas.getContext('2d');
  // The font of a text box on screen.
  const font = (size) => `${size}px sans-serif`;
  ink.font = font(100);
  const widest = (Math.max(...lines.map((line) => ink.measureText(line).width)) * fontSize) / 100;
  // PDF.js makes the letters smaller when they don't fit. A point too wide is only rounding.
  const size = fontSize * Math.min(1, (width + 1) / widest, height / (LINE * fontSize * lines.length) + 0.001);

  const scale = Math.min(4, 4000 / Math.max(width, height));
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  ink.scale(canvas.width / width, canvas.height / height);
  ink.font = font(size);
  ink.fillStyle = `rgb(${color.join(',')})`;
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ink.measureText('x');
  lines.forEach((line, i) => ink.fillText(line, 0, i * LINE * size + (LINE * size - up - down) / 2 + up));
  const picture = await doc.embedPng(canvas.toDataURL('image/png'));

  ink.font = font(1000);
  const code = (letter) => {
    if (!letters.has(letter)) {
      const wide = /[\p{Mn}\p{Me}\p{Cf}]/u.test(letter) ? 0 : Math.round(ink.measureText(letter).width);
      letters.set(letter, { id: letters.size + 1, wide });
    }
    return letters.get(letter).id.toString(16).padStart(4, '0');
  };
  const number = (n) => +n.toFixed(4);
  const content = [
    'q',
    `${matrix.join(' ')} 0 0 cm`,
    `q ${number(width)} 0 0 ${number(height)} ${number(left)} ${number(bottom)} cm /Im Do Q`,
    'BT',
    `3 Tr /F ${number(size)} Tf`,
    // An empty line gets a space, or it is gone when the box is edited again.
    ...lines.map((line, i) => `1 0 0 1 ${number(left)} ${number(bottom + height - size - i * LINE * size)} Tm <${[...inReadingOrder(line || ' ')].map(code).join('')}> Tj`),
    'ET',
    'Q',
  ].join('\n');
  return doc.context.register(doc.context.flateStream(content, {
    Type: 'XObject',
    Subtype: 'Form',
    BBox: rect,
    Matrix: [1, 0, 0, 1, -x1, -y1],
    Resources: { XObject: { Im: picture.ref }, Font: { F: fontRef } },
  }));
}

/** Readers expect Hebrew and Arabic as it lies on the page, from left to right, and turn it round themselves. */
const inReadingOrder = (line) =>
  line.replace(/[\p{Script=Hebrew}\p{Script=Arabic}](?:[\p{Script=Hebrew}\p{Script=Arabic}\p{M} .,:;!?'"-]*[\p{Script=Hebrew}\p{Script=Arabic}\p{M}])?/gu, (run) => [...run].reverse().join(''));

/** A font that is never drawn, so has no shapes: only the width of each letter and which letter it is. */
function addFont({ PDFString }, context, fontRef, letters) {
  const all = [...letters];
  const utf16 = (text) => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0')).join('');
  const chars = [];
  for (let from = 0; from < all.length; from += 100) {
    const some = all.slice(from, from + 100);
    chars.push(`${some.length} beginbfchar`, ...some.map(([letter, { id }]) => `<${id.toString(16).padStart(4, '0')}> <${utf16(letter)}>`), 'endbfchar');
  }
  const map = [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '/CMapName /Adobe-Identity-UCS def /CMapType 2 def',
    '1 begincodespacerange <0000> <FFFF> endcodespacerange',
    ...chars,
    'endcmap CMapName currentdict /CMap defineresource pop end end',
  ].join('\n');
  const descriptor = context.register(context.obj({ Type: 'FontDescriptor', FontName: 'BladText', Flags: 4, FontBBox: [0, -212, 1000, 905], ItalicAngle: 0, Ascent: 905, Descent: -212, CapHeight: 716, StemV: 80 }));
  const descendant = context.register(context.obj({
    Type: 'Font',
    Subtype: 'CIDFontType2',
    BaseFont: 'BladText',
    CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
    FontDescriptor: descriptor,
    CIDToGIDMap: 'Identity',
    W: [1, all.map(([, { wide }]) => wide)],
  }));
  context.assign(fontRef, context.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'BladText', Encoding: 'Identity-H', DescendantFonts: [descendant], ToUnicode: context.register(context.flateStream(map)) }));
}

/** Encrypt every string and stream that is about to be added, each with the key for its object. */
function encrypt({ PDFArray, PDFDict, PDFHexString, PDFStream, PDFString }, context, snapshot, keys) {
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!snapshot.shouldSave(ref.objectNumber)) continue;
    const cipher = keys.createCipherTransform(ref.objectNumber, ref.generationNumber);
    const scrambled = (bytes) => {
      let text = '';
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return Uint8Array.from(cipher.encryptString(text), (char) => char.charCodeAt(0));
    };
    const walk = (value) => {
      if (value instanceof PDFString || value instanceof PDFHexString) return PDFHexString.fromBytes(scrambled(value.asBytes()));
      if (value instanceof PDFArray) for (let i = 0; i < value.size(); i++) value.set(i, walk(value.get(i)));
      else if (value instanceof PDFDict) for (const [key, inner] of value.entries()) value.set(key, walk(inner));
      else if (value instanceof PDFStream) {
        walk(value.dict);
        value.updateContents(scrambled(value.getContents()));
      }
      return value;
    };
    const changed = walk(object);
    if (changed !== object) context.assign(ref, changed);
  }
}

/** Nothing may have got lost in the adding: read both and hold them side by side. */
async function compare(before, after, boxes, password) {
  const tasks = [before, after].map((bytes) => openPdf(bytes.slice(), { password }));
  try {
    const [was, is] = await Promise.all(tasks.map((task) => task.promise));
    const pages = [...new Set(boxes.map(({ pageIndex }) => pageIndex))];
    const state = async (doc) => {
      const marks = await Promise.all(pages.map(async (index) => (await doc.getPage(index + 1)).getAnnotations()));
      const fields = await doc.getFieldObjects();
      return {
        same: JSON.stringify([
          doc.numPages,
          marks.map((all) => all.map(({ id, subtype, contentsObj, fieldValue }) => [id, subtype, contentsObj?.str, fieldValue])),
          [...(fields ?? [])].map(([name, all]) => [name, all.map(({ value }) => value)]),
        ]),
        drawn: marks.flat().filter(({ subtype, hasAppearance }) => subtype === 'FreeText' && hasAppearance).length,
      };
    };
    const [old, now] = [await state(was), await state(is)];
    if (old.same !== now.same || now.drawn < Math.max(old.drawn, boxes.length)) throw new Error('The document reads differently with it.');
  } finally {
    await Promise.all(tasks.map((task) => task.destroy()));
  }
}
