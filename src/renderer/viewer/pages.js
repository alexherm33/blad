// Everything that changes which pages a PDF has. PDF.js rebuilds the document
// (forms, bookmarks and tags included); pdf-lib turns pages and makes blank ones.
import { openPdf, pdfjs } from './pdf.js';

let pdfLib;
const loadPdfLib = () => (pdfLib ??= import('/pdf-lib/dist/pdf-lib.esm.min.js'));

export async function blankPdf(width = 595.28, height = 841.89) {
  const { PDFDocument } = await loadPdfLib();
  const doc = await PDFDocument.create();
  doc.addPage([width, height]);
  return doc.save();
}

/** Change a document with pdf-lib. `protection` ({ password, allowed }) is put back if it had any. */
async function rewrite(bytes, protection, change) {
  const lib = await loadPdfLib();
  const doc = await lib.PDFDocument.load(bytes, { updateMetadata: false, ...(protection && { password: protection.password ?? '' }) });
  await change(doc, lib);
  // pdf-lib can only write a protected document by encrypting it anew.
  if (protection) doc.encrypt(encryption(protection));
  return doc.save({ updateFieldAppearances: false });
}

/** Turn pages by `angle` degrees clockwise. `pages` holds zero-based indices. */
export const turnPages = (bytes, pages, angle, protection) =>
  rewrite(bytes, protection, (doc, { degrees }) => {
    for (const index of pages) {
      const page = doc.getPage(index);
      page.setRotation(degrees((((page.getRotation().angle + angle) % 360) + 360) % 360));
    }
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

export async function mergeFiles(files, askPassword) {
  const { sources, skipped } = await toSources(files, askPassword);
  if (!sources.length) throw new Error('None of these files could be read.');
  const task = openPdf(await blankPdf());
  try {
    const doc = await task.promise;
    const data = await doc.extractPages(sources);
    if (!data) throw new Error('One of these files is damaged in a way that can’t be repaired.');
    return { data, skipped };
  } finally {
    await task.destroy();
  }
}
