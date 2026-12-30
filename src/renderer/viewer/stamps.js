// Rubber stamps, drawn as sharp pictures that other readers show the same way.
import { pdfjs } from './pdf.js';

export const STAMPS = ['Approved', 'Paid', 'Received', 'Draft', 'Copy', 'Confidential'];
export const MAX_LENGTH = 32;
const FACE = 'Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif';
const SHARPNESS = 6; // 72 × 6 = 432 dots per inch.
const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export const today = () => dayFormat.format(new Date());

/** Returns the picture as a data address, and its size on paper in points. */
export function drawStamp(text, { color, date }) {
  const canvas = document.createElement('canvas');
  const pen = canvas.getContext('2d');
  const word = text.toLocaleUpperCase();
  const [large, small] = [`700 22px ${FACE}`, `600 10px ${FACE}`];
  const measure = (value, font, spacing) => {
    pen.font = font;
    pen.letterSpacing = spacing;
    return pen.measureText(value).width;
  };
  const width = Math.ceil(Math.max(measure(word, large, '1.5px'), date ? measure(date, small, '0.6px') : 0)) + 26;
  const height = date ? 50 : 38;
  canvas.width = width * SHARPNESS;
  canvas.height = height * SHARPNESS;
  pen.scale(SHARPNESS, SHARPNESS);
  pen.strokeStyle = pen.fillStyle = color;
  pen.lineWidth = 2.5;
  pen.beginPath();
  pen.roundRect(2, 2, width - 4, height - 4, 5);
  pen.stroke();
  pen.textAlign = 'center';
  pen.textBaseline = 'alphabetic';
  // Spacing also follows the last letter, so move over by half of it.
  const write = (value, font, spacing, y) => {
    pen.font = font;
    pen.letterSpacing = `${spacing}px`;
    pen.fillText(value, width / 2 + spacing / 2, y);
  };
  write(word, large, 1.5, 27);
  if (date) write(date, small, 0.6, 41);
  return { url: canvas.toDataURL('image/png'), width, height };
}

/** What PDF.js needs to put a picture upright on the page, around a point in PDF coordinates. */
export function stampMark({ url, width, height }, [x, y], rotation, label) {
  const [w, h] = rotation % 180 ? [height, width] : [width, height];
  return {
    annotationType: pdfjs.AnnotationEditorType.STAMP,
    bitmapUrl: url,
    isSvg: false,
    rect: [x - w / 2, y - h / 2, x + w / 2, y + h / 2],
    rotation,
    size: [width, height],
    accessibilityData: { decorative: false, altText: label },
  };
}
