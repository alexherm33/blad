// PDF.js core plus the options every document is opened with.
import * as pdfjs from '/pdfjs/build/pdf.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/build/pdf.worker.mjs';
const at = (folder) => new URL(`/pdfjs/${folder}/`, location.href).href;

export { pdfjs };
export const WASM_URL = at('wasm');

/** `worker` is shared by whoever reads many files one after another. */
export function openPdf(bytes, { password, worker } = {}) {
  return pdfjs.getDocument({
    data: new Uint8Array(bytes),
    password,
    worker,
    cMapUrl: at('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: at('standard_fonts'),
    iccUrl: at('iccs'),
    wasmUrl: WASM_URL,
    enableXfa: true,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
}
