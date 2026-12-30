// Test yourself: what is highlighted is covered, and comes back when the reader has tried to recall it.
// The covers lie over the pages on screen. The PDF itself is not touched.
import { el } from '../dom.js';
import { icon } from '../icons.js';
import { pdfjs } from './pdf.js';

const SVG = 'http://www.w3.org/2000/svg';
/** From an unturned page to one that was turned clockwise, both one wide and one high. */
const TURNS = { 0: '1 0 0 1 0 0', 90: '0 1 -1 0 1 0', 180: '-1 0 0 -1 1 1', 270: '0 -1 1 0 0 1' };
/** Room for the bar at the bottom, and some air at the top. */
const [ABOVE, BELOW] = [50, 120];

const svg = (tag, props, ...children) => {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(props)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};

export class Quiz {
  #cards = [];
  /** The cards of this round. After the first one, that can be only those that were not known. */
  #round = [];
  #hidden = new Set();
  #current = null;
  #layers = new Map();
  #abort = null;
  /** The key that is down, when it was for the test. */
  #held = null;
  /** The button that was last clicked with the mouse. */
  #clicked = null;

  /** `titleOf(colour)` is what the reader calls a colour. */
  constructor({ bar, container, pdfViewer, eventBus, titleOf }) {
    Object.assign(this, { bar, container, pdfViewer, titleOf });
    eventBus.on('rotationchanging', () => this.#turn());
    // Marking and testing don't go together.
    eventBus.on('annotationeditormodechanged', ({ mode }) => mode !== pdfjs.AnnotationEditorType.NONE && this.stop());
  }

  get running() {
    return Boolean(this.#abort);
  }

  /** Starts at the page that is on screen. Returns false when there is nothing to test. */
  start(marks) {
    this.stop();
    // The same words marked twice are one question.
    const cards = new Map();
    for (const { kind, order, ...mark } of marks) {
      const { page, text, shape } = mark;
      const id = `${page} ${text ? `${order} ${text}` : shape}`;
      if ((kind === 'highlight' || kind === 'box') && shape && !cards.has(id)) cards.set(id, { ...mark, shown: false, knew: null });
    }
    this.#cards = [...cards.values()];
    if (!this.#cards.length) return false;
    this.#abort = new AbortController();
    window.addEventListener('pointerdown', ({ target }) => (this.#clicked = target.closest('button, a')), { capture: true, signal: this.#abort.signal });
    this.#hidden.clear();
    this.#lay();
    this.#begin(this.#cards);
    this.bar.hidden = false;
    document.body.classList.add('quizzing');
    this.container.focus({ preventScroll: true }); // Space is for the test now, not for the button that started it.
    return true;
  }

  stop() {
    if (!this.running) return;
    this.#abort.abort();
    this.#abort = null;
    for (const layer of this.#layers.values()) layer.remove();
    this.#layers.clear();
    this.#cards = this.#round = [];
    this.#current = null;
    this.bar.hidden = true;
    this.bar.replaceChildren();
    document.body.classList.remove('quizzing');
    this.container.focus({ preventScroll: true });
  }

  /** Space shows the words, the arrows say whether you knew them. Returns whether the key was for the test. */
  key(event) {
    // Held down a little too long, an arrow would go on to scroll, or in full screen turn the page.
    if (event.repeat && event.key === this.#held) return true;
    const taken = this.#take(event);
    this.#held = taken ? event.key : null;
    return taken;
  }

  #take({ key, target }) {
    if (key === 'Escape') return this.stop(), true;
    const press = key === ' ' || key === 'Enter';
    // Space presses a button that was reached with Tab. One that was clicked, to zoom for example, only happens to have the focus.
    const button = target.closest?.('button, a');
    if ((press && button && button !== this.#clicked) || !this.#current) return false;
    if (press) {
      const card = this.#current;
      if (!card.shown) this.#show(card);
      this.#lookAt(card); // You may have read on.
      return true;
    }
    if (!this.#current.shown || !['ArrowLeft', 'ArrowRight'].includes(key)) return false;
    this.#answer(key === 'ArrowRight');
    return true;
  }

  /* ---------- the covers ---------- */

  #lay() {
    const { signal } = this.#abort;
    for (const [page, cards] of Map.groupBy(this.#cards, (card) => card.page)) {
      const sheet = svg('g', {});
      const layer = svg('svg', { class: 'covers', viewBox: '0 0 1 1', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, svg('defs', {}), sheet);
      for (const card of cards) {
        card.cover = svg('path', { d: card.shape, style: `--mark: ${card.css}` });
        card.cover.addEventListener('click', ({ clientX, clientY }) => {
          // A cut-out still takes the mouse. Someone who points at the word in it doesn't ask for the sentence.
          const spot = new DOMPoint(clientX, clientY).matrixTransform(card.cover.getScreenCTM().inverse());
          if (!card.within.some((other) => this.#open(other) && other.cover.isPointInFill(spot))) this.#pick(card);
        });
        sheet.append(card.cover);
      }
      const { div } = this.pdfViewer.getPageView(page - 1);
      div.append(layer);
      this.#layers.set(page, layer);
      // PDF.js empties a page to draw it anew. This puts the covers back before anyone sees that.
      const watch = new MutationObserver(() => layer.parentNode !== div && div.append(layer));
      watch.observe(div, { childList: true });
      signal.addEventListener('abort', () => watch.disconnect());
      // A term inside a marked sentence is a question of its own, so it lies on top of that sentence.
      for (const card of cards) card.box = card.cover.getBBox();
      const size = ({ box }) => box.width * box.height;
      const bySize = [...cards].sort((a, b) => size(b) - size(a));
      sheet.append(...bySize.map(({ cover }) => cover));
      bySize.forEach((card, at) => (card.within = bySize.slice(at + 1).filter(({ box }) => box.x < card.box.x + card.box.width && card.box.x < box.x + box.width && box.y < card.box.y + card.box.height && card.box.y < box.y + box.height)));
    }
    this.#turn();
  }

  #turn() {
    for (const [page, layer] of this.#layers) {
      const { turn } = this.#cards.find((card) => card.page === page);
      layer.lastChild.setAttribute('transform', `matrix(${TURNS[(turn + this.pdfViewer.pagesRotation) % 360]})`);
    }
  }

  /** Is this card out of the way? */
  #open(card) {
    return card.shown || !this.#round.includes(card);
  }

  #paint() {
    const over = !this.#current;
    for (const card of this.#cards) {
      const { cover } = card;
      cover.classList.toggle('open', this.#open(card));
      cover.setAttribute('d', this.#open(card) ? card.outline : card.shape);
      cover.classList.toggle('current', card === this.#current);
      cover.classList.toggle('missed', over && card.knew === false && this.#round.includes(card));
    }
    // Words that were shown must not stay under the cover of the sentence around them.
    for (const [page, layer] of this.#layers) {
      const holes = [];
      for (const card of this.#cards.filter((one) => one.page === page)) {
        const open = this.#open(card) ? [] : card.within.filter((other) => this.#open(other));
        if (!open.length) {
          card.cover.removeAttribute('mask');
          continue;
        }
        const id = `hole-${page}-${holes.length}`;
        holes.push(svg('mask', { id, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: 1, height: 1 }, svg('path', { d: 'M0 0H1V1H0Z', fill: '#fff' }), ...open.map(({ shape }) => svg('path', { d: shape, fill: '#000' }))));
        card.cover.setAttribute('mask', `url(#${id})`);
      }
      layer.firstChild.replaceChildren(...holes);
    }
    this.#drawBar();
  }

  /** Bring a card to where the eyes are, if it isn't in sight. */
  #lookAt({ page, cover }) {
    const { container, pdfViewer } = this;
    if (!container.contains(cover)) pdfViewer.currentPageNumber = page; // One page at a time.
    const box = cover.getBoundingClientRect();
    const view = container.getBoundingClientRect();
    // Of a passage that doesn't fit, the beginning has to be in sight.
    const long = box.height > view.height - ABOVE - BELOW;
    const high = long ? box.top < view.top || box.top > view.bottom - BELOW : box.top < view.top + ABOVE || box.bottom > view.bottom - BELOW;
    const aside = box.left < view.left || box.right > view.right;
    container.scrollBy({
      top: high ? box.top - view.top - (long ? ABOVE : view.height * 0.35) : 0,
      left: aside ? box.left - view.left - Math.max(20, (view.width - box.width) / 2) : 0,
      behavior: 'instant',
    });
  }

  /* ---------- asking ---------- */

  #begin(cards) {
    this.base = cards;
    for (const card of cards) Object.assign(card, { shown: false, knew: null });
    this.#deal();
    const { currentPageNumber } = this.pdfViewer;
    this.#go(this.#round.find(({ page }) => page >= currentPageNumber) ?? this.#round[0]);
  }

  #deal() {
    this.#round = this.base.filter(({ colour }) => !this.#hidden.has(colour));
  }

  #go(card) {
    this.#current = card ?? null;
    if (card) card.shown = false; // Seen before, but never answered.
    this.#paint();
    if (card) this.#lookAt(card);
    else this.bar.querySelector('.primary').focus();
  }

  #pick(card) {
    this.#current = card;
    this.#show(card);
  }

  #show(card) {
    card.shown = true;
    this.#paint();
    this.container.focus({ preventScroll: true });
  }

  #answer(knew) {
    this.#current.knew = knew;
    this.#next();
    if (this.#current) this.container.focus({ preventScroll: true });
  }

  /** The first card after this one that has no answer yet. */
  #next() {
    const at = this.#cards.indexOf(this.#current);
    const open = this.#round.filter(({ knew }) => knew === null);
    this.#go(open.find((card) => this.#cards.indexOf(card) > at) ?? open[0]);
  }

  #toggle(colour, withKey) {
    if (!this.#hidden.delete(colour)) this.#hidden.add(colour);
    this.#deal();
    if (this.#current && this.#round.includes(this.#current)) this.#paint();
    else this.#next();
    if (withKey) [...this.bar.querySelectorAll('.swatches button')].find(({ dataset }) => dataset.colour === colour)?.focus();
    else if (this.#current) this.container.focus({ preventScroll: true });
  }

  /* ---------- the bar ---------- */

  #drawBar() {
    const { bar } = this;
    const button = (label, key, run, kind = '') => el('button', { type: 'button', class: `button ${kind}`, onclick: run }, label, key ? el('kbd', {}, key) : null);
    const done = this.#round.filter(({ knew }) => knew !== null).length;
    const missed = this.#round.filter(({ knew }) => knew === false);
    const total = this.#round.length;
    const stop = el('button', { type: 'button', class: 'quiz-stop', title: 'Stop the test (Esc)', 'aria-label': 'Stop the test', onclick: () => this.stop() }, icon('close'));
    if (!this.#current) {
      const all = this.#round.filter(({ knew }) => knew).length;
      bar.replaceChildren(
        el('p', { role: 'status' }, missed.length ? `You knew ${all} of ${total}.` : total === 1 ? 'You knew it.' : `You knew all ${total}.`),
        ...(missed.length ? [button('Start again', null, () => this.#begin(this.#cards)), button(missed.length === 1 ? 'Practise the other one' : `Practise the other ${missed.length}`, null, () => this.#begin(missed), 'primary')] : [button('Start again', null, () => this.#begin(this.#cards)), button('Done', null, () => this.stop(), 'primary')]),
        stop,
      );
      return;
    }
    const { shown, text } = this.#current;
    bar.replaceChildren(
      ...[
        el('span', { class: 'stamp', title: `${done} of ${total} answered` }, `${done + 1} / ${total}`),
        this.#colours(),
        // The covers can't be seen by a screen reader, so it hears the words when they are shown.
        el('span', { class: 'unseen', role: 'status' }, shown ? text : ''),
        ...(shown ? [button('Not yet', '←', () => this.#answer(false)), button('I knew it', '→', () => this.#answer(true), 'primary')] : [button(text ? 'Show the words' : 'Show it', 'Space', () => this.#show(this.#current), 'primary')]),
        stop,
      ].filter(Boolean),
    );
  }

  /** Which colours are part of the test. At least one stays. */
  #colours() {
    const colours = new Map(this.base.map(({ colour, css }) => [colour, css]));
    if (colours.size < 2) return null;
    const on = [...colours.keys()].filter((colour) => !this.#hidden.has(colour));
    return el(
      'div',
      { class: 'swatches', role: 'group', 'aria-label': 'Colours to test' },
      ...[...colours].map(([colour, css]) => {
        const checked = on.includes(colour);
        const title = this.titleOf(colour);
        return el('button', { type: 'button', role: 'checkbox', 'aria-checked': String(checked), disabled: checked && on.length === 1, 'aria-label': title, title: checked ? `Leave out ${title}` : `Test ${title} as well`, style: `--swatch: ${css}`, dataset: { colour }, onclick: ({ detail }) => this.#toggle(colour, !detail) });
      }),
    );
  }
}
