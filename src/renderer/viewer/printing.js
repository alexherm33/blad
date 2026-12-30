import { pdfjs } from './pdf.js';

const DPI = 200;
const MAX_SIDE = 6000;
const SVG = 'http://www.w3.org/2000/svg';

/** Draw pages, with everything the user added, for the printer. */
export async function drawForPrint(doc, pageNumbers, { onProgress, signal }) {
  const storage = doc.annotationStorage.print;
  const layers = doc.getOptionalContentConfig({ intent: 'print' });
  const pages = [];
  let landscape = null;
  try {
    for (const [index, number] of pageNumbers.entries()) {
      signal.throwIfAborted();
      onProgress(index, pageNumbers.length);
      const page = await doc.getPage(number);
      let viewport = page.getViewport({ scale: 1 });
      const wide = viewport.width > viewport.height;
      landscape ??= wide;
      // The printer gets one paper direction, so turn pages that lie the other way.
      if (wide !== landscape) viewport = page.getViewport({ scale: 1, rotation: (viewport.rotation + 90) % 360 });
      if (doc.isPureXfa) {
        pages.push(await layOut(doc, page, viewport));
        continue;
      }
      const scale = Math.min(DPI / 72, MAX_SIDE / Math.max(viewport.width, viewport.height));
      viewport = viewport.clone({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({
        canvas,
        viewport,
        intent: 'print',
        annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE,
        printAnnotationStorage: storage,
        optionalContentConfigPromise: layers,
      }).promise;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      pages.push({ url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height });
      canvas.width = canvas.height = 0;
    }
    return pages;
  } catch (error) {
    release(pages);
    throw error;
  }
}

/**
 * An XFA form has nothing to draw: its pages are HTML. An SVG around one fits it
 * on the sheet the way object-fit does for an image.
 */
async function layOut(doc, page, { width, height, rotation }) {
  const svg = (name, attributes, ...children) => {
    const node = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    node.append(...children);
    return node;
  };
  const turned = rotation % 180 !== 0;
  const size = { width: turned ? height : width, height: turned ? width : height };
  const layer = document.createElement('div');
  // A copy, because rendering changes the data that the screen is built from too.
  pdfjs.XfaLayer.render({ div: layer, xfaHtml: structuredClone(await page.getXfa()), annotationStorage: doc.annotationStorage, intent: 'print' });
  // What the form only shows on paper is hidden by the screen's style.
  for (const node of layer.querySelectorAll('.xfaPrintOnly')) node.classList.remove('xfaPrintOnly');
  const holder = document.createElement('div');
  holder.style.cssText = `position: relative; width: ${size.width}px; height: ${size.height}px`;
  holder.append(layer);
  const body = svg('foreignObject', size, holder);
  if (turned) body.setAttribute('transform', `translate(${width} 0) rotate(90)`);
  const node = svg('svg', { class: 'xfa-sheet', viewBox: `0 0 ${width} ${height}` }, body);
  // The window that prints has neither these styles nor the fonts of the document.
  return { node, width, height, css: xfaStyles(), fonts: [...document.fonts] };
}

/** Only the rules for XFA, so nothing else in the window that prints changes. */
const xfaStyles = () =>
  [...document.styleSheets]
    .filter(({ href }) => href?.endsWith('/pdf_viewer.css'))
    .flatMap((sheet) => [...sheet.cssRules])
    .map((rule) => rule.cssText)
    .filter((css) => css.includes('.xfa'))
    .join('\n');

export const release = (pages) => pages.forEach(({ url }) => url && URL.revokeObjectURL(url));
