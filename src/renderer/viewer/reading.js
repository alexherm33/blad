// Reading aloud, the part inside a document: which sentences there are, and showing the one that is read.
// The voice itself belongs to the window, because it goes on when another document is in view.
import { el } from '../dom.js';
import { FORMULA } from '../speech-math.mjs';
import { besideEachOther, linesOf, tablesByLines, tablesByTags } from '../speech-tables.mjs';
import { BULLET, edgesOf, joinPages, languageOf, marginOf, piecesOf, speakPage } from '../speech-text.mjs';
import { selectedParts } from './lining.js';
import { pdfjs } from './pdf.js';

/** So many pages on each side are looked at to find out what is a header. */
const AROUND = 2;
/** After the reader scrolled, the page isn't pulled away from under them for a while. */
const PATIENCE = 4000;

export class Reading {
  #doc = null;
  #language = null;
  #pieces = new Map();
  #pages = new Map();
  #now = null;
  #layer = null;
  #scrolled = -Infinity;

  constructor({ container, pdfViewer, eventBus, settings }) {
    this.container = container;
    this.pdfViewer = pdfViewer;
    this.settings = settings;
    // A page is drawn again after zooming, and only when it comes into view.
    eventBus.on('textlayerrendered', ({ pageNumber }) => this.#now?.pages.has(pageNumber) && this.#draw());
    for (const type of ['wheel', 'pointerdown']) container.addEventListener(type, () => (this.#scrolled = performance.now()), { passive: true, capture: true });
  }

  /** Another document, or the same one with other pages. */
  setDocument(doc) {
    this.clear();
    this.#doc = doc;
    this.#pieces.clear();
    this.#pages.clear();
    this.#language = doc.getMetadata().then(({ info }) => /^[a-z]{2}\b/i.exec(info.Language ?? '')?.[0].toLowerCase()).catch(() => undefined);
  }

  /** The settings that decide what is read were changed. */
  reset() {
    this.#pages.clear();
  }

  #piecesOn(number) {
    if (number < 1 || number > this.#doc.numPages) return Promise.resolve([]);
    if (!this.#pieces.has(number)) {
      const doc = this.#doc;
      // The same options as PDF.js uses for the text on the page, so that the pieces have the same numbers.
      this.#pieces.set(number, doc.getPage(number).then((page) => page.getTextContent({ includeMarkedContent: true, disableNormalization: true })).then(({ items }) => piecesOf(items)));
      for (const old of this.#pieces.keys()) if (this.#pieces.size > 24 && Math.abs(old - number) > 8) this.#pieces.delete(old);
    }
    return this.#pieces.get(number);
  }

  /** The tables on a page. What the document says about them comes first, then the lines that are drawn. */
  async #tablesOn(number, pieces) {
    const formulas = pieces.some(({ str }) => FORMULA.test(str));
    if (!formulas && !besideEachOther(pieces)) return {};
    try {
      const page = await this.#doc.getPage(number);
      const lines = formulas ? linesOf(await page.getOperatorList(), pdfjs.OPS, pieces[0].angle) : null;
      const bars = lines?.bars;
      if (!besideEachOther(pieces)) return { bars };
      const tables = tablesByTags(await page.getStructTree(), pieces);
      const known = new Set(tables.flat(3));
      const rest = pieces.filter((piece) => !known.has(piece));
      if (!besideEachOther(rest)) return { tables, bars };
      const drawn = lines ?? linesOf(await page.getOperatorList(), pdfjs.OPS, pieces[0].angle);
      return { tables: [...tables, ...tablesByLines(drawn, rest, BULLET)], rules: drawn.across, bars };
    } catch {
      // Without it the white between the words still tells a lot.
      return {};
    }
  }

  /** The language of a page. What the text tells comes first: many documents call themselves English and aren't. */
  async #languageOn(number) {
    const textOf = async (page) => (await this.#piecesOn(page)).map(({ str }) => str).join(' ');
    const mine = await textOf(number);
    return languageOf(mine) ?? languageOf([mine, await textOf(number - 1), await textOf(number + 1)].join(' ')) ?? (await this.#language);
  }

  async #raw(number) {
    const pieces = await this.#piecesOn(number);
    let skip;
    if (this.settings().speechSkip && pieces.length) {
      const around = [];
      for (let step = 1; step <= AROUND; step++) around.push(this.#piecesOn(number - step), this.#piecesOn(number + step));
      skip = marginOf(edgesOf(pieces), (await Promise.all(around)).filter((other) => other.length).map(edgesOf));
    }
    return speakPage(pieces, { skip, language: await this.#languageOn(number), sources: !this.settings().speechSources, ...(await this.#tablesOn(number, pieces)) });
  }

  /** The sentences of a page: [{ text, from, paragraph, language }]. One that runs on over the page is on the first one only. */
  page(number) {
    if (!this.#pages.has(number)) {
      const doc = this.#doc;
      this.#pages.set(
        number,
        (async () => {
          const [before, mine, after] = [await this.#raw(number - 1), await this.#raw(number), await this.#raw(number + 1)];
          if (doc !== this.#doc) return [];
          if (before.length) joinPages(before, mine, number);
          joinPages(mine, after, number + 1);
          return mine;
        })(),
      );
      for (const old of this.#pages.keys()) if (this.#pages.size > 12 && Math.abs(old - number) > 4) this.#pages.delete(old);
    }
    return this.#pages.get(number);
  }

  get pages() {
    return this.#doc?.numPages ?? 0;
  }

  /* ---------- what is selected ---------- */

  #divs(number) {
    return this.pdfViewer.getPageView(number - 1)?._textHighlighter?.textDivs ?? [];
  }

  /** The place of a spot in the text layer: [piece, offset], or null. */
  #placeOf(number, node, offset) {
    const divs = this.#divs(number);
    const index = divs.findIndex((div) => div.contains(node));
    if (index < 0) return null;
    // Search results cut a piece in parts.
    const walker = document.createTreeWalker(divs[index], NodeFilter.SHOW_TEXT);
    let before = 0;
    while (walker.nextNode() && walker.currentNode !== node) before += walker.currentNode.length;
    return [index, before + offset];
  }

  /** Per page what is selected: { page, from: [piece, offset], to: [piece, offset] }. */
  #selected() {
    return selectedParts(this.container, 'marker').flatMap(({ textLayer, from, to }) => {
      const page = Number(textLayer.closest('.page').dataset.pageNumber);
      const [first, last] = [this.#placeOf(page, ...from), this.#placeOf(page, ...to)];
      return first && last ? [{ page, from: first, to: last }] : [];
    });
  }

  get hasSelection() {
    return selectedParts(this.container, 'marker').length > 0;
  }

  /** Only the selected words, as sentences with the page they are on. */
  async selection() {
    const parts = this.#selected();
    const after = ([a, b], [c, d]) => a > c || (a === c && b >= d);
    const result = [];
    for (const { page, from, to } of parts) {
      const all = await this.page(page);
      // The first words may belong to a sentence that began on the page before.
      const before = page > 1 ? (await this.page(page - 1)).slice(-1) : [];
      for (const [group, sentences] of [[page - 1, before], [page, all]]) {
        for (const sentence of sentences) {
          const inside = sentence.from.map((place) => place && (place[2] ?? group) === page && after(place, from) && !after(place, to));
          const [start, end] = [inside.indexOf(true), inside.lastIndexOf(true) + 1];
          if (start < 0 || !/[\p{L}\p{N}]/u.test(sentence.text.slice(start, end))) continue;
          result.push({ ...sentence, page: group, text: sentence.text.slice(start, end), from: sentence.from.slice(start, end) });
        }
      }
    }
    return result;
  }

  /** The sentence at a spot on the page: { page, sentence }. The next one when there is none just there. */
  async sentenceAt(number, place) {
    const all = await this.page(number);
    const at = all.findIndex(({ from }) => from.some((one) => one && one.length === 2 && one[0] === place[0] && one[1] >= place[1]));
    if (at >= 0) return { page: number, sentence: at };
    // It is the end of one that began on the page before.
    const before = number > 1 ? await this.page(number - 1) : [];
    if (before.at(-1)?.from.some((one) => one?.[2] === number && one[0] === place[0])) return { page: number - 1, sentence: before.length - 1 };
    return all.length ? { page: number, sentence: 0 } : null;
  }

  async selectedPlace() {
    const [first] = this.#selected();
    return first ? this.sentenceAt(first.page, first.from) : null;
  }

  /** The sentence under the mouse, or null when there is no text there. */
  async placeUnder({ target, clientX, clientY }) {
    const number = Number(target.closest?.('.page')?.dataset.pageNumber);
    const caret = number && document.caretPositionFromPoint(clientX, clientY);
    const place = caret && this.#placeOf(number, caret.offsetNode, caret.offset);
    return place ? this.sentenceAt(number, place) : null;
  }

  /** The first sentence that is in view, so that reading begins where someone is looking. */
  async firstInView() {
    const number = this.pdfViewer.currentPageNumber;
    const all = await this.page(number);
    const top = this.container.getBoundingClientRect().top;
    const divs = this.#divs(number);
    const at = divs.length ? all.findIndex(({ from }) => from.some((place) => place && place.length === 2 && divs[place[0]]?.getBoundingClientRect().top >= top - 4)) : 0;
    return { page: number, sentence: Math.max(0, at) };
  }

  /* ---------- showing it ---------- */

  /**
   * Show what is read: a sentence, and in it the word from `word[0]` to `word[1]`. `avoid` is the part of the frame
   * where the player lies. `fresh` says that a new sentence begins, which may have to be brought into view.
   */
  show({ page, sentence, word, avoid, fresh }) {
    const pages = new Set(sentence.from.map((place) => place && (place[2] ?? page)).filter(Boolean));
    this.#now = { page, sentence, word, pages };
    this.#draw();
    if (fresh) this.#follow(avoid);
  }

  /** The colours or the page changed. */
  redraw() {
    this.#draw();
  }

  clear() {
    this.#now = null;
    for (const layer of this.#layer ?? []) layer.remove();
    this.#layer = null;
  }

  /** The boxes of some of the letters, in pixels of the window, one for each line. */
  #boxes(number, places) {
    const divs = this.#divs(number);
    const runs = [];
    for (const place of places) {
      const last = runs.at(-1);
      if (last && last.index === place[0] && place[1] >= last.to - 1) last.to = Math.max(last.to, place[1] + 1);
      else runs.push({ index: place[0], from: place[1], to: place[1] + 1 });
    }
    const boxes = [];
    const range = document.createRange();
    for (const { index, from, to } of runs) {
      const div = divs[index];
      if (!div?.isConnected) continue;
      const walker = document.createTreeWalker(div, NodeFilter.SHOW_TEXT);
      let before = 0;
      while (walker.nextNode()) {
        const { currentNode: node } = walker;
        const [start, end] = [Math.max(0, from - before), Math.min(node.length, to - before)];
        before += node.length;
        if (start >= end) continue;
        range.setStart(node, start);
        range.setEnd(node, end);
        for (const box of range.getClientRects()) if (box.width > 0.5 && box.height > 0.5) boxes.push(box);
      }
    }
    // Pieces of one line are drawn as one, or their edges would show where they overlap.
    const joined = [];
    for (const { left, top, right, bottom } of boxes) {
      const last = joined.at(-1);
      const flat = last && Math.min(last.bottom, bottom) - Math.max(last.top, top) > Math.min(last.bottom - last.top, bottom - top) * 0.6 && left > last.left - 1 && left - last.right < (bottom - top) * 1.6;
      if (flat) Object.assign(last, { right: Math.max(last.right, right), top: Math.min(last.top, top), bottom: Math.max(last.bottom, bottom) });
      else joined.push({ left, top, right, bottom });
    }
    return joined;
  }

  #draw() {
    for (const layer of this.#layer ?? []) layer.remove();
    this.#layer = null;
    const { speechMark, speechWords } = this.settings();
    if (!this.#now || !speechMark) return;
    const { page, sentence, word, pages } = this.#now;
    const layers = [];
    for (const number of pages) {
      const sheet = this.pdfViewer.getPageView(number - 1)?.div;
      if (!sheet) continue;
      const corner = sheet.getBoundingClientRect();
      const on = (from, to) => sentence.from.slice(from, to).filter((place) => place && (place[2] ?? page) === number);
      const layer = el('div', { class: 'speaking', 'aria-hidden': 'true' });
      const add = (places, kind) => {
        for (const { left, top, right, bottom } of this.#boxes(number, places)) {
          const part = (value, whole) => `${((value / whole) * 100).toFixed(3)}%`;
          layer.append(el('i', { class: kind, style: `left:${part(left - corner.left, corner.width)};top:${part(top - corner.top, corner.height)};width:${part(right - left, corner.width)};height:${part(bottom - top, corner.height)}` }));
        }
      };
      add(on(0, undefined), 'sentence');
      if (word && speechWords) add(on(...word), 'word');
      if (!layer.childElementCount) continue;
      sheet.append(layer);
      layers.push(layer);
    }
    this.#layer = layers;
  }

  /** Bring the sentence into view, clear of the player, unless the reader is looking somewhere else. */
  #follow(avoid) {
    if (!this.settings().speechFollow || performance.now() - this.#scrolled < PATIENCE) return;
    const { page } = this.#now;
    const room = this.container.getBoundingClientRect();
    let [top, bottom] = [room.top + 12, room.bottom - 12];
    if (avoid && avoid.right > room.left && avoid.left < room.right) {
      if (avoid.top + avoid.bottom > room.top + room.bottom) bottom = Math.min(bottom, avoid.top - 10);
      else top = Math.max(top, avoid.bottom + 10);
    }
    const marks = this.#layer?.[0] ? [...this.#layer[0].querySelectorAll('.sentence')].map((mark) => mark.getBoundingClientRect()) : this.#boxes(page, this.#now.sentence.from.filter((place) => place && place.length === 2));
    if (!marks.length) {
      // Not drawn yet: go to the page, and look again when its text is there.
      if (this.pdfViewer.currentPageNumber !== page) this.pdfViewer.currentPageNumber = page;
      const now = this.#now;
      let tries = 0;
      const again = () => {
        if (this.#now !== now && this.#now?.sentence !== now.sentence) return;
        if (this.#divs(page).some((div) => div.isConnected)) this.#follow(avoid);
        else if (++tries < 20) setTimeout(again, 100);
      };
      setTimeout(again, 100);
      return;
    }
    const [first, last] = [Math.min(...marks.map((mark) => mark.top)), Math.max(...marks.map((mark) => mark.bottom))];
    const left = Math.min(...marks.map((mark) => mark.left));
    const right = Math.max(...marks.map((mark) => mark.right));
    const move = { left: 0, top: 0 };
    if (first < top || last > bottom) move.top = first - top - Math.min((bottom - top) * 0.2, Math.max(0, bottom - top - (last - first)));
    if (left < room.left || right > room.right) move.left = left - room.left - 24;
    if (move.top || move.left) this.container.scrollBy({ ...move, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }
}
