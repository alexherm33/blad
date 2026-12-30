// The selected text as one paragraph with where it comes from, to paste into an essay or your notes.
import { el } from '../dom.js';
import { icon } from '../icons.js';
import { tidy } from '../study.mjs';
import { selectedParts } from './lining.js';
import { pdfjs } from './pdf.js';
import { streamOf } from './marks.js';

/** A quotation that has its own quotation marks gets no second pair. */
const QUOTED = /^["“«„][^"“”«»„]*["”»“]$/;

/** The selected words of one page, with a new line wherever the page starts one. */
function wordsOf(textLayer, range) {
  const { words, stream } = streamOf(textLayer);
  let [text, between] = ['', ''];
  for (const part of stream) {
    if (typeof part === 'string') {
      between = part === '\n' || between === '\n' ? '\n' : ' ';
      continue;
    }
    const { node } = part;
    if (!range.intersectsNode(node)) continue;
    const said = node.data.slice(node === range.startContainer ? range.startOffset : 0, node === range.endContainer ? range.endOffset : node.length);
    if (!said) continue;
    text += (text ? between : '') + said;
    between = '';
  }
  return { text, page: words.pieces.map(({ node }) => node.data).join(' ') };
}

/** “the text” (name.pdf, p. 12), or null when no text is selected. `labels` are the printed page numbers. */
export function quotation(container, name, labels) {
  const parts = selectedParts(container, 'marker');
  if (!parts.length) return null;
  const range = document.getSelection().getRangeAt(0);
  const pages = parts.map(({ textLayer }) => wordsOf(textLayer, range));
  // Ligatures such as “ﬁ” are written out, as PDF.js does when you copy.
  let text = pdfjs.normalizeUnicode(tidy(pages.map(({ text }) => text).join('\n'), pages.map(({ page }) => page).join(' ')));
  if (!QUOTED.test(text)) text = `“${text.replace(/“/g, '‘').replace(/”/g, '’').replace(/"([^"]*)"/g, '‘$1’')}”`;
  const numbers = [parts[0], parts.at(-1)].map(({ textLayer }) => {
    const number = Number(textLayer.closest('.page').dataset.pageNumber);
    return labels?.[number - 1] || String(number);
  });
  const where = parts.length > 1 ? `pp. ${numbers.join('–')}` : `p. ${numbers[0]}`;
  return `${text} (${name}, ${where})`;
}

/** A third button in the bar PDF.js shows under selected text. PDF.js builds that bar once. */
export function addCopyButton(bar, copy) {
  if (bar.querySelector('.copyButton')) return;
  const button = el('button', { type: 'button', class: 'basic copyButton', title: 'Copy with source', 'aria-label': 'Copy with source', onclick: copy }, icon('copy'));
  bar.querySelector('.buttons').append(button);
}
