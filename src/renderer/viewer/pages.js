// Everything that changes which pages a PDF has. PDF.js rebuilds the document
// (forms, bookmarks and tags included); pdf-lib turns pages and makes blank ones.
import { addedLabels, labelRanges } from '../page-math.mjs';
import { putPicture, takeOut } from '../redact-pdf.mjs';
import { openPdf, pdfjs } from './pdf.js';

let pdfLib;
const loadPdfLib = () => (pdfLib ??= import('/pdf-lib/dist/pdf-lib.esm.min.js').then(mendDecryption));

/**
 * Two repairs to how pdf-lib reads a protected file.
 * It decrypts a string into plain bytes, but reads and writes it as if it still had its escapes. A bracket
 * or backslash among them then garbles the text, or everything written after it. Hex keeps the bytes as they are.
 * Only the parser knows which strings were decrypted, so this can't be repaired once the document is loaded.
 */
function mendDecryption(lib) {
  const { prototype } = lib.PDFObjectParser;
  const { parseString, parseDictOrStream } = prototype;
  prototype.parseString = function (ref) {
    const string = parseString.call(this, ref);
    if (!this.cryptoFactory || !ref) return string;
    return lib.PDFHexString.fromBytes(Uint8Array.from(string.asString(), (byte) => byte.charCodeAt(0)));
  };
  // The table of where everything is is never encrypted. Decrypting it loses the title and author.
  prototype.parseDictOrStream = function (ref) {
    const start = this.bytes.offset();
    const object = parseDictOrStream.call(this, ref);
    if (!this.cryptoFactory || !ref || !(object instanceof lib.PDFRawStream) || object.dict.lookup(lib.PDFName.of('Type')) !== lib.PDFName.of('XRef')) return object;
    this.bytes.moveTo(start);
    return parseDictOrStream.call(this);
  };
  return lib;
}

export async function blankPdf(width = 595.28, height = 841.89) {
  const { PDFDocument } = await loadPdfLib();
  const doc = await PDFDocument.create();
  doc.addPage([width, height]);
  return doc.save();
}

const MM = 72 / 25.4;

/** A page to write on: lined as in an exercise book, or squared. */
export async function notePdf(width, height, paper) {
  const { PDFDocument, pushGraphicsState, popGraphicsState, setLineWidth, setStrokingRgbColor, moveTo, lineTo, stroke } = await loadPdfLib();
  const doc = await PDFDocument.create();
  const short = Math.min(width, height);
  // On a very small or very large page, such as a poster, A4 spacing would look nothing like paper.
  const size = short < 300 || short > 1200 ? short / 595.28 : 1;
  const across = (y) => [moveTo(0, y), lineTo(width, y)];
  const down = (x) => [moveTo(x, 0), lineTo(x, height)];
  const lines = [];
  if (paper === 'squared') {
    const step = 5 * MM * size;
    // What doesn't fit is shared by opposite edges.
    for (let x = (width % step) / 2; x <= width; x += step) lines.push(...down(x));
    for (let y = (height % step) / 2; y <= height; y += step) lines.push(...across(y));
  } else {
    const step = 8 * MM * size;
    for (let y = height - 25 * MM * size; y > step / 2; y -= step) lines.push(...across(y));
    lines.push(...down(22 * MM * size));
  }
  // Drawn into the page itself, so there is nothing to select, find or move.
  doc.addPage([width, height]).pushOperators(pushGraphicsState(), setStrokingRgbColor(0.64, 0.72, 0.82), setLineWidth(0.5 * size), ...lines, stroke(), popGraphicsState());
  return doc.save();
}

/** Change a document with pdf-lib. `protection` ({ password, allowed }) is put back if it had any. */
async function rewrite(bytes, protection, change) {
  const lib = await loadPdfLib();
  const doc = await lib.PDFDocument.load(bytes, { updateMetadata: false, ...(protection && { password: protection.password ?? '' }) });
  await change(doc, lib);
  // pdf-lib can only write a protected document by encrypting it anew.
  if (protection) {
    tuckAway(doc.context, lib);
    doc.encrypt(encryption(protection));
  }
  return doc.save({ updateFieldAppearances: false });
}

/**
 * pdf-lib only encrypts streams and object streams. Strings in the dictionaries it writes outside those would be
 * read back as garbage, so whatever holds them becomes an object of its own, which goes into an object stream.
 */
function tuckAway(context, { PDFName, PDFDict, PDFArray, PDFString, PDFHexString, PDFStream, PDFCatalog, PDFPageTree, PDFPageLeaf }) {
  const type = (dict) => dict.get(PDFName.of('Type'));
  // A signature covers its own bytes, so it stays as it is.
  const holds = (value) =>
    value instanceof PDFString ||
    value instanceof PDFHexString ||
    (value instanceof PDFArray && value.asArray().some(holds)) ||
    (value instanceof PDFDict && type(value) !== PDFName.of('Sig') && value.values().some(holds));
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    const loose = object instanceof PDFStream || object instanceof PDFCatalog || object instanceof PDFPageTree || object instanceof PDFPageLeaf || ref.generationNumber;
    const dict = object instanceof PDFStream ? object.dict : object;
    // The table of where everything is stays unencrypted.
    if (!loose || !(dict instanceof PDFDict) || type(dict) === PDFName.of('XRef')) continue;
    for (const [key, value] of dict.entries()) if (holds(value)) dict.set(key, context.register(value));
  }
}

/** Pages become the pictures in `pictures`, and nothing of them stays in the file. Returns { data, trimmed }. */
export async function takeOutPages(bytes, pictures, protection) {
  let trimmed;
  const data = await rewrite(bytes, protection, async (doc, lib) => (trimmed = await takeOut(doc, lib, pictures)));
  return { data, trimmed };
}

/** A new PDF of pictures only, that never had anything else in it. Each has { view, rotate } of its page too. */
export async function picturesPdf(pictures, protection) {
  const lib = await loadPdfLib();
  const doc = await lib.PDFDocument.create({ updateMetadata: false });
  for (const picture of pictures) {
    const page = doc.addPage();
    page.setRotation(lib.degrees(picture.rotate));
    if (picture.userUnit !== 1) page.node.set(lib.PDFName.of('UserUnit'), doc.context.obj(picture.userUnit));
    await putPicture(doc, lib, page.node, picture);
  }
  if (protection) doc.encrypt(encryption(protection));
  return doc.save();
}

/** Turn pages by `angle` degrees clockwise. `pages` holds zero-based indices. */
export const turnPages = (bytes, pages, angle, protection) =>
  rewrite(bytes, protection, (doc, { degrees }) => {
    for (const index of pages) {
      const page = doc.getPage(index);
      page.setRotation(degrees((((page.getRotation().angle + angle) % 360) + 360) % 360));
    }
  });

/** Write the printed page numbers again after pages were put in after page `after`: PDF.js leaves them out then. */
export const addPageLabels = (bytes, labels, after, protection) =>
  rewrite(bytes, protection, (doc, { PDFName, PDFHexString }) => {
    const all = addedLabels(labels, after, doc.getPageCount() - labels.length);
    const nums = labelRanges(all).flatMap(([index, { S, P, St }]) => [index, doc.context.obj({ ...(S && { S }), ...(P && { P: PDFHexString.fromText(P) }), ...(St && { St }) })]);
    doc.catalog.set(PDFName.of('PageLabels'), doc.context.register(doc.context.obj({ Nums: nums })));
  });

/** Put the words read from scans on their pages, invisibly, right where they are in the picture. */
export const addHiddenText = (bytes, pages, protection) =>
  rewrite(bytes, protection, async (doc, lib) => {
    const font = await doc.embedFont(lib.StandardFonts.Helvetica);
    const known = new Set(font.getCharacterSet());
    const space = font.widthOfTextAtSize(' ', 1);
    const writable = (text) => [...text.normalize('NFKC')].filter((letter) => known.has(letter.codePointAt(0))).join('');
    for (const { index, words } of pages) {
      const page = doc.getPage(index);
      const name = page.node.newFontDictionary('BladScan', font.ref);
      const steps = [lib.pushGraphicsState(), lib.beginText(), lib.setTextRenderingMode(lib.TextRenderingMode.Invisible)];
      for (const word of words) {
        const text = writable(word.text);
        const natural = text && font.widthOfTextAtSize(text, 1);
        if (!natural) continue;
        // Without the rounding remainder, or readers don't recognise straight text as straight.
        const [cos, sin] = [Math.cos, Math.sin].map((of) => Math.round(of(word.angle) * 1e6) / 1e6);
        // A word gets its width by stretching it. On a slanted line PDF.js takes stretched words for
        // separate lines, so there the letter size does it.
        const size = cos && sin ? word.width / natural : word.size;
        steps.push(
          lib.setFontAndSize(name, size),
          lib.setCharacterSqueeze((word.width / natural / size) * 100),
          lib.setTextMatrix(cos, sin, -sin, cos, word.x, word.y),
          lib.showText(font.encodeText(text)),
        );
        // One space that fills the gap exactly, so that readers see neither none nor two.
        if (word.gap) steps.push(lib.setCharacterSqueeze((word.gap / (space * size)) * 100), lib.showText(font.encodeText(' ')));
      }
      page.pushOperators(...steps, lib.endText(), lib.popGraphicsState());
    }
  });

function encryption({ password, allowed }) {
  const flag = pdfjs.PermissionFlag;
  const may = (name) => !allowed || allowed.has(flag[name]);
  return {
    userPassword: password ?? '',
    // The author's own master password can't be read back, only replaced.
    ownerPassword: password || crypto.randomUUID(),
    permissions: {
      printing: may('PRINT_HIGH_QUALITY') ? 'highResolution' : may('PRINT') ? 'lowResolution' : false,
      modifying: may('MODIFY_CONTENTS'),
      copying: may('COPY'),
      annotating: may('MODIFY_ANNOTATIONS'),
      fillingForms: may('FILL_INTERACTIVE_FORMS'),
      contentAccessibility: may('COPY_FOR_ACCESSIBILITY'),
      documentAssembly: may('ASSEMBLE'),
    },
  };
}

/** Can PDF.js read this file at all? Resolves with a reason when it cannot. */
async function probe(file, askPassword) {
  const task = openPdf(file.data);
  let password = null;
  let refused = false;
  let attempts = 0;
  task.onPassword = async (retry) => {
    password = await askPassword(file.name, attempts++ > 0);
    if (password === null) {
      refused = true;
      task.destroy();
    } else {
      retry(password);
    }
  };
  try {
    await task.promise;
    return { password };
  } catch (error) {
    if (!refused) console.warn(`Skipping ${file.name}:`, error.message);
    return null;
  } finally {
    await task.destroy();
  }
}

/** Turn picked files ({ name, pdf, data }) into PDF.js page sources. */
export async function toSources(files, askPassword) {
  const sources = [];
  const skipped = [];
  for (const file of files) {
    if (file.pdf) {
      const readable = await probe(file, askPassword);
      if (readable) sources.push({ document: new Uint8Array(file.data), password: readable.password });
      else skipped.push(file.name);
    } else {
      try {
        sources.push({ image: await createImageBitmap(new Blob([file.data])) });
      } catch {
        skipped.push(file.name);
      }
    }
  }
  return { sources, skipped };
}

/**
 * PDF.js counts fields with the same name as one, so two copies of a form would share their answers.
 * Gives the fields of added sources a new name where `takenRootNames` or an earlier source has theirs.
 */
export async function separateForms(sources, takenRootNames) {
  const lib = await loadPdfLib();
  const taken = new Set(takenRootNames);
  const separate = [];
  for (const source of sources) {
    try {
      separate.push(source.document ? await renameTaken(lib, source, taken) : source);
    } catch (error) {
      console.warn('The fields of an added file keep their names:', error.message);
      separate.push(source);
    }
  }
  return separate;
}

/** The source with its colliding root fields renamed, scripts included. Adds its names to `taken`. */
async function renameTaken(lib, source, taken) {
  const { PDFDocument, PDFName, PDFDict, PDFArray, PDFString, PDFHexString, PDFRawStream, decodePDFRawStream } = lib;
  const doc = await PDFDocument.load(source.document, { updateMetadata: false, password: source.password ?? '' });
  const get = (dict, key) => dict?.lookup(PDFName.of(key));
  const dicts = (array) => (array instanceof PDFArray ? array.asArray().map((entry) => doc.context.lookup(entry)).filter((entry) => entry instanceof PDFDict) : []);
  const isText = (value) => value instanceof PDFString || value instanceof PDFHexString;

  const roots = dicts(get(get(doc.catalog, 'AcroForm'), 'Fields'))
    .map((field) => ({ field, title: get(field, 'T') }))
    .filter(({ title }) => isText(title))
    .map(({ field, title }) => ({ field, name: title.decodeText() }));
  const own = new Set(roots.map(({ name }) => name));
  const names = new Map();
  for (const name of own) {
    if (!taken.has(name)) continue;
    let number = 2;
    while (taken.has(`${name} (${number})`) || own.has(`${name} (${number})`)) number++;
    names.set(name, `${name} (${number})`);
  }
  for (const name of own) taken.add(names.get(name) ?? name);
  if (!names.size) return source;

  for (const { field, name } of roots) if (names.has(name)) field.set(PDFName.of('T'), PDFHexString.fromText(names.get(name)));

  const quoted = new RegExp(`(["'\x60])(${[...names.keys()].map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?=\\1|\\.)`, 'g');
  const renamed = (name) => {
    const [root] = name.split('.');
    return names.has(root) ? names.get(root) + name.slice(root.length) : name;
  };
  // AFSimple_Calculate also takes its fields as one string: "price, count".
  const listed = /(AFSimple_Calculate\s*\(\s*["']\w+["']\s*,\s*(?:new\s+Array\s*\(\s*|\[\s*)?)(["'])(.*?)\2/g;
  const rename = (script) =>
    script
      .replace(quoted, (_, quote, name) => quote + names.get(name))
      .replace(listed, (_, call, quote, list) => call + quote + list.split(/(\s*,\s*)/).map(renamed).join('') + quote);

  const seen = new Set();
  const once = (dict) => dict instanceof PDFDict && !seen.has(dict) && Boolean(seen.add(dict));
  const action = (dict) => {
    if (!once(dict)) return;
    const js = get(dict, 'JS');
    const held = js instanceof PDFRawStream ? PDFHexString.fromBytes(decodePDFRawStream(js).decode()) : js;
    if (isText(held)) {
      const script = held.decodeText();
      const changed = rename(script);
      if (changed !== script) dict.set(PDFName.of('JS'), PDFHexString.fromText(changed));
    }
    const next = get(dict, 'Next');
    for (const then of next instanceof PDFArray ? dicts(next) : [next]) action(then);
  };
  const triggers = (dict) => {
    const all = get(dict, 'AA');
    if (all instanceof PDFDict) for (const key of all.keys()) action(all.lookup(key));
  };
  const visited = new Set();
  const field = (dict) => {
    if (visited.has(dict)) return;
    visited.add(dict);
    action(get(dict, 'A'));
    triggers(dict);
    dicts(get(dict, 'Kids')).forEach(field);
  };
  dicts(get(get(doc.catalog, 'AcroForm'), 'Fields')).forEach(field);
  for (const page of doc.getPages()) {
    triggers(page.node);
    dicts(get(page.node, 'Annots')).forEach(field);
  }

  // Scripts of the document itself, kept in a tree of names.
  const tree = (node) => {
    if (!once(node)) return;
    dicts(get(node, 'Names')).forEach(action);
    dicts(get(node, 'Kids')).forEach(tree);
  };
  tree(get(get(doc.catalog, 'Names'), 'JavaScript'));
  action(get(doc.catalog, 'OpenAction'));
  triggers(doc.catalog);

  // Written without encryption, so it needs no password any more.
  return { ...source, document: await doc.save({ updateFieldAppearances: false }), password: null };
}

export async function mergeFiles(files, askPassword) {
  const { sources, skipped } = await toSources(files, askPassword);
  if (!sources.length) throw new Error('None of these files could be read.');
  const separate = await separateForms(sources, []);
  const task = openPdf(await blankPdf());
  try {
    const doc = await task.promise;
    const data = await doc.extractPages(separate);
    if (!data) throw new Error('One of these files is damaged in a way that can’t be repaired.');
    return { data, skipped };
  } finally {
    await task.destroy();
  }
}
