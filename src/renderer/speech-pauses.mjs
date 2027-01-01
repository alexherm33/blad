// How long to wait before a sentence, in seconds. The voices themselves are silent for a moment after each one already.
const SENTENCE = 0.15;
const PARAGRAPH = 0.55;
/** A paragraph may go on over the page. */
const PAGE = 0.4;
/** Cells and rows of a table follow each other sooner. */
const ROW = 0.1;

/** Both are { page, paragraph, row }. Without a sentence before it there is nothing to wait for. */
export function pauseBetween(before, sentence) {
  if (!before) return 0;
  if (before.row && sentence.row) return ROW;
  if (before.page !== sentence.page) return PAGE;
  return before.paragraph === sentence.paragraph ? SENTENCE : PARAGRAPH;
}
