import { pdfjs } from './pdf.js';

const DPI = 200;
const MAX_SIDE = 6000;

/** Draw pages, with everything the user added, as images for the printer. */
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

export const release = (pages) => pages.forEach(({ url }) => URL.revokeObjectURL(url));
