// A click on a line of a table of contents goes to its page, also when the PDF has no link there.
// The links are only on screen: nothing is written into the document.
import { contentsLines, hasHeading, isContents, romanValue, searchLines, squeeze } from '../contents-math.mjs';
import { pdfjs } from './pdf.js';

/** How far the printed numbers may be from the pages of the file, at first. */
const OFFSETS = [...Array(31).keys(), -1, -2, -3];
const NEARBY = [0, 1, 2, -1];
const SECTION = /^\s*(?:\d+(?:\.\d+)*\.?|[A-Z]\.|[IVX]+\.)\s+/;

let made = 0;

export function watchContents({ eventBus, pdfViewer, labelsOf, onLinks }) {
  /** What was read of each document. It goes when the document does. */
  const documents = new WeakMap();
  const seen = new WeakSet();

  function cacheOf(doc) {
    let cache = documents.get(doc);
    if (!cache) documents.set(doc, (cache = { pages: new Map(), labels: labelsOf(doc) }));
    return cache;
  }

  /** The text of a page is read once, however often it is asked for. */
  function read(doc, index) {
    const { pages } = cacheOf(doc);
    if (!pages.has(index)) {
      pages.set(index, doc.getPage(index + 1).then((page) => page.getTextContent()).then(({ items }) => {
        const contents = isContents(contentsLines(items), { heading: hasHeading(items) });
        const lines = searchLines(items);
        return { contents, lines, text: lines.map(({ text }) => text).join('') };
      }));
    }
    return pages.get(index);
  }

  /** A page that lists titles is not where they are. */
  const listing = ({ ok, leaders, heading, entries }) => ok && (leaders || heading || entries.length >= 5);

  /** The line of a page where a title stands: the largest, which is the heading rather than a mention. */
  function lineWith(lines, text, title, atStart) {
    let best = null;
    let from = 0;
    const starts = lines.map((line) => (from += line.text.length) - line.text.length);
    for (let at = text.indexOf(title); at >= 0; at = text.indexOf(title, at + 1)) {
      const index = starts.findLastIndex((start) => start <= at);
      if (atStart && starts[index] !== at) continue;
      if (!best || lines[index].h > best.h) best = lines[index];
    }
    return best;
  }

  /** The first of these pages with the title: preferably at the start of a line. */
  async function search(job, entry, pages) {
    const titles = [...new Set([squeeze(entry.title), squeeze(entry.title.replace(SECTION, ''))])].filter((title) => title.length >= 4);
    if (!titles.length) return null;
    for (const atStart of [true, false]) {
      for (const index of pages) {
        if (index < 0 || index >= job.doc.numPages || index === job.index) continue;
        const { contents, lines, text } = await read(job.doc, index);
        if (job.gone()) throw new Stopped();
        if (listing(contents)) continue;
        for (const title of titles) {
          const line = lineWith(lines, text, title, atStart);
          if (line) return { index, line };
        }
      }
    }
    return null;
  }

  /** Where the PDF's own links on this row lead: a dest, null when there are none, false to leave the row alone. */
  async function own(job, [x0, y0, x1, y1]) {
    const overlapping = job.annotations.filter(({ subtype, rect: [a, b, c, d] }) => subtype === 'Link' && Math.min(x1, c) > Math.max(x0, a) && Math.min(y1, d) - Math.max(y0, b) > Math.min(y1 - y0, d - b) / 2);
    const places = new Map();
    for (const { dest, url, unsafeUrl, action, attachment, setOCGState, resetForm } of overlapping) {
      if (url || unsafeUrl || action || attachment || setOCGState || resetForm) return false;
      if (!dest) continue;
      try {
        const explicit = typeof dest === 'string' ? await job.doc.getDestination(dest) : dest;
        const page = explicit?.[0];
        const index = Number.isInteger(page) ? page : await job.doc.getPageIndex(page);
        if (index >= 0 && index < job.doc.numPages) places.set(JSON.stringify(explicit), { dest, index });
      } catch {
        // A link that leads nowhere counts as none.
      }
    }
    // The title and the number may each have a link, to the same page but not to quite the same spot.
    if (new Set([...places.values()].map(({ index }) => index)).size > 1) return false;
    return places.values().next().value ?? null;
  }

  /** Is this page the next one of a table of contents that began, with its heading, a few pages back? */
  async function continues(job) {
    for (let index = job.index - 1; index >= Math.max(0, job.index - 20); index--) {
      const { contents } = await read(job.doc, index);
      if (job.gone()) throw new Stopped();
      if (!contents.ok) return false;
      if (contents.heading) return true;
    }
    return false;
  }

  /** For every entry the dest of its link. */
  async function targets(job, { entries, leaders, heading }) {
    const labels = await cacheOf(job.doc).labels;
    const number = ({ label }) => (/^\d+$/.test(label) ? Number(label) : null);

    // How the printed numbers relate to the pages of the file: what most of the first titles say.
    const found = [];
    for (const entry of entries.filter((one) => number(one) !== null && !labels?.includes(one.label)).slice(0, 3)) {
      const place = await search(job, entry, OFFSETS.map((offset) => number(entry) - 1 + offset));
      if (place) found.push(place.index - (number(entry) - 1));
    }
    const often = (offset) => found.filter((one) => one === offset).length;
    let offset = found.toSorted((a, b) => often(b) - often(a))[0] ?? 0;

    const links = [];
    let sought = 0;
    let hits = 0;
    for (const entry of entries) {
      const real = await own(job, entry.rect);
      if (real === false) continue;
      const looked = squeeze(entry.title).length >= 4;
      if (looked) sought++;
      if (real) {
        if (looked) hits++;
        links.push({ entry, ...real });
        continue;
      }
      const labelled = labels?.indexOf(entry.label) ?? -1;
      const value = number(entry);
      let index = null;
      if (labelled >= 0) index = labelled;
      else if (value !== null) index = value - 1 + offset;
      else if (!labels) index = romanValue(entry.label) === null ? null : romanValue(entry.label) - 1;
      const around = labelled < 0 && value !== null ? NEARBY.map((step) => index + step) : [index];
      const place = index === null ? null : await search(job, entry, around);
      if (place) {
        hits++;
        index = place.index;
        if (labelled < 0 && value !== null) offset = index - (value - 1);
      }
      if (index === null || index < 0 || index >= job.doc.numPages || index === job.index) continue;
      const [left, top] = place ? place.line.point : [null, null];
      // No zoom in the dest, so the user keeps theirs.
      links.push({ entry, index, dest: [index, { name: 'XYZ' }, place && job.turned ? left : null, top, null] });
    }
    // Without a heading the titles themselves must show that this is a table of contents: a price list has dots too.
    if (!heading && !(sought && hits >= (leaders ? 0.3 : 0.6) * sought) && !(await continues(job))) return [];
    return links.map(({ entry, index, dest }) => ({
      id: `contents_link_${made++}`,
      annotationType: pdfjs.AnnotationType.LINK,
      rect: entry.rect,
      rotation: 0,
      borderStyle: null,
      dest,
      overlaidText: `${entry.title}, page ${labels?.[index] ?? index + 1}`,
    }));
  }

  async function link(view) {
    const builder = view.annotationLayer;
    const doc = pdfViewer.pdfDocument;
    if (!builder?.annotationLayer || !doc || seen.has(builder)) return;
    seen.add(builder);
    // The page view was thrown away, or the document replaced.
    const gone = () => pdfViewer.pdfDocument !== doc || view.annotationLayer !== builder;
    try {
      const index = view.id - 1;
      const { contents } = await read(doc, index);
      if (!contents.ok || gone()) return;
      const annotations = await view.pdfPage.getAnnotations();
      const job = { doc, index, annotations, gone, turned: view.pdfPage.rotate !== 0 };
      const links = await targets(job, contents);
      if (!links.length || gone()) return;
      await builder.annotationLayer.addLinkAnnotations(links);
      builder.div.hidden = false;
      onLinks();
    } catch (error) {
      // A strange PDF just gets no extra links.
      if (!(error instanceof Stopped) && !gone()) console.warn('No links for the table of contents:', error.message);
    }
  }

  eventBus.on('linkannotationsadded', ({ source }) => link(source));
}

class Stopped extends Error {}
