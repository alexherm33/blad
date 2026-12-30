// PDF.js can only save an XFA form whose XML is split into packets, as most are. A form that
// has it in one stream is split that way before it is shown. The file changes only on saving.
import { openPdf } from './pdf.js';

/** Comments, CDATA and instructions are matched so that nothing inside them counts as a tag. */
const MARKUP = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!|<(\/?)([^\s/>!?]+)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;

/** Cut the XML before every child of the root and before its end tag. The text itself stays as it is. */
function packets(xml) {
  const cuts = [];
  let depth = 0;
  for (const match of xml.matchAll(MARKUP)) {
    const [tag, closing, name, rest] = match;
    if (tag === '<!') return null; // A DOCTYPE can't be spread over packets.
    if (!name) continue;
    const local = name.slice(name.indexOf(':') + 1);
    if (closing) {
      if (--depth === 0) cuts.push({ at: match.index, name: 'postamble' });
      continue;
    }
    const empty = rest.endsWith('/');
    if (depth === 0 && (local !== 'xdp' || empty)) return null;
    if (depth === 1) cuts.push({ at: match.index, name: local });
    if (!empty) depth++;
  }
  if (depth !== 0 || !cuts.some(({ name }) => name === 'template')) return null;
  const all = [{ at: 0, name: 'preamble' }, ...cuts];
  return all.map(({ at, name }, i) => ({ name, text: xml.slice(at, all[i + 1]?.at) }));
}

function decode(bytes) {
  const wide = (bytes[0] === 0xff && bytes[1] === 0xfe && 'utf-16le') || (bytes[0] === 0xfe && bytes[1] === 0xff && 'utf-16be');
  const text = new TextDecoder(wide || 'utf-8', { fatal: true }).decode(bytes);
  // The packets are written as UTF-8, so the declaration must not say otherwise.
  return wide ? text.replace(/^(<\?xml[^>]*?encoding=["'])utf-16(?:le|be)?/i, '$1UTF-8') : text;
}

/** The document with its XFA in packets, or null when there is nothing to change. */
async function inPackets(bytes) {
  const { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, PDFString, decodePDFRawStream } = await import('/pdf-lib/dist/pdf-lib.esm.min.js');
  // A protected document is refused here, and so stays as it is.
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const { context } = doc;
  const form = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  const xfa = form?.lookup(PDFName.of('XFA'));
  if (!xfa || xfa instanceof PDFArray || !(xfa instanceof PDFStream)) return null;
  const parts = packets(decode(decodePDFRawStream(xfa).decode()));
  if (!parts) return null;
  const encoder = new TextEncoder();
  form.set(PDFName.of('XFA'), context.obj(parts.flatMap(({ name, text }) => [PDFString.of(name), context.register(context.flateStream(encoder.encode(text)))])));
  return doc.save({ updateFieldAppearances: false });
}

/** An XFA form that can be saved, in place of the one just opened. Whatever goes wrong, that one stays. */
export async function savableXfa(task, doc) {
  let next;
  try {
    const bytes = await inPackets(await doc.getData());
    if (bytes) {
      next = openPdf(bytes);
      const changed = await next.promise;
      if (changed.isPureXfa && changed.numPages === doc.numPages) {
        await task.destroy();
        return { task: next, doc: changed };
      }
    }
  } catch (error) {
    console.warn('This form stays as it is:', error.message);
  }
  await next?.destroy();
  return { task, doc };
}
