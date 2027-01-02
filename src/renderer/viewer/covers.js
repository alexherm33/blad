// Cover the answers: boxes over solutions or labels, and a click shows what is under one. Blad keeps them
// per file. They only lie over the pages and previews on screen: never in the PDF, never printed, and nothing to save.
import { el } from '../dom.js';
import { icon } from '../icons.js';
import { invertMap, moveBoxes, turnBox } from '../box-math.mjs';
import { pdfjs } from './pdf.js';

/** Smaller than this, in pixels on screen, it was a click. */
const SMALL = 6;
const MAX_BOXES = 500;
const STEPS = 100;
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** Which edges a corner moves. */
const CORNERS = { nw: [0, 0], ne: [1, 0], sw: [0, 1], se: [1, 1] };

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const plain = ({ page, x, y, w, h }) => ({ page, x, y, w, h });
const inOrder = (a, b) => a.page - b.page || a.y - b.y || a.x - b.x;
/** How much two rectangles on screen have in common. */
const shared = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

export class Covers {
  /** { page, x, y, w, h, open } */
  boxes = [];
  editing = false;
  #selected = null;
  #undo = [];
  #redo = [];
  #layers = new Map();
  #nodes = new WeakMap();
  /** Which order of pages is on screen, and which one the file on disk has. */
  #arrangement = 0;
  #onDisk = 0;
  #arrangements = 0;
  #drag = null;
  /** While the document is replaced, the page numbers of the boxes don’t fit it. */
  #off = false;
  /** What black-out.js, which makes its boxes the same way, does differently. */
  modes = ['covering'];
  layerClass = 'box-layer';
  faceLabel = 'Covered. Press Enter to look';

  constructor({ bar, container, pdfViewer, eventBus, blad, file, toast, onUnkept, onDraw }) {
    Object.assign(this, { bar, container, pdfViewer, blad, file, toast, onUnkept, onDraw });
    for (const type of ['rotationchanging', 'pagesloaded', 'pagerendered', 'annotationlayerrendered', 'linkannotationsadded', 'annotationeditorlayerrendered']) eventBus.on(type, () => this.draw());
    // Marking and covering don't go together.
    eventBus.on('annotationeditormodechanged', ({ mode }) => mode !== pdfjs.AnnotationEditorType.NONE && this.stop());
    container.addEventListener('pointerdown', (event) => this.#press(event), { capture: true });
  }

  get anyOpen() {
    return this.boxes.some(({ open }) => open);
  }

  /**
   * What was kept for this file. A safety copy brings the boxes that fit its own pages. An older one doesn’t,
   * and it may have other pages than the file, so then they must at least be as many.
   */
  async load(pages) {
    const { path, recovery } = this.file;
    // The pages of a safety copy may not be those of the file, so nothing is written until it is saved.
    if (recovery) this.#onDisk = -1;
    const copy = recovery ? (await this.blad.readRecovery(recovery).catch((error) => console.warn('Could not read the boxes:', error.message)))?.covers : null;
    const kept = copy ?? (path ? await this.blad.getCovers(path).catch((error) => console.warn('Could not read the boxes:', error.message)) : null);
    if (kept && (!recovery || kept.pages === pages)) this.boxes = kept.boxes.filter(({ page }) => page < pages).map((box) => ({ ...box, open: false }));
    this.resume();
  }

  /** They were changed on another computer. Not while someone is at work on them here: then these are the newest. */
  async reload() {
    if (this.editing || this.#drag || this.#off || this.#arrangement !== this.#onDisk) return;
    const open = new Set(this.boxes.filter((box) => box.open).map((box) => JSON.stringify(plain(box))));
    const pages = this.pdfViewer.pagesCount;
    const kept = await this.blad.getCovers(this.file.path);
    if (this.editing || this.#off || pages !== this.pdfViewer.pagesCount) return;
    this.boxes = (kept?.boxes ?? []).filter(({ page }) => page < pages).map((box) => ({ ...box, open: open.has(JSON.stringify(plain(box))) }));
    this.#undo = [];
    this.#redo = [];
    this.#selected = null;
    this.draw();
  }

  /** The pages are there, and the boxes fit them. */
  resume() {
    this.#off = false;
    this.draw();
  }

  /** The boxes as they belong to the pages on screen now. */
  forCopy() {
    return { pages: this.pdfViewer.pagesCount, boxes: this.boxes.map(plain) };
  }

  /** Keep the boxes for this file. */
  write() {
    const { path } = this.file;
    // After a change of pages the numbers only fit once that has been saved.
    if (!path || this.#arrangement !== this.#onDisk) return void this.onUnkept();
    this.blad.setCovers(path, { pages: this.pdfViewer.pagesCount, boxes: this.boxes.map(plain) }).catch((error) => console.warn('Could not keep the boxes:', error.message));
  }

  /** The document was saved, maybe under another name. */
  saved() {
    this.#onDisk = this.#arrangement;
    this.write();
  }

  /**
   * The pages changed: `map` says where each one went, `after` how many there are now, and `extra` are boxes
   * that come back with their pages. Returns what `move` needs to go back.
   */
  move({ map, extra = [], arrangement }, after) {
    const same = map.length === after && map.every((page, index) => page === index) && !extra.length;
    const before = this.#arrangement;
    this.#arrangement = arrangement ?? (same ? before : ++this.#arrangements);
    const { kept, lost } = moveBoxes(this.boxes, map);
    this.boxes = [...kept, ...extra];
    // Their page numbers are of before.
    this.#undo = [];
    this.#redo = [];
    this.#selected = null;
    this.#off = false;
    this.draw();
    this.write();
    return { map: invertMap(map, after), extra: lost, arrangement: before };
  }

  /* ---------- on the pages ---------- */

  /** Off the pages, which are about to be replaced. */
  clear() {
    this.#drag?.abort();
    this.#off = true;
    this.onDraw(null);
    for (const { node, watch } of this.#layers.values()) {
      watch.disconnect();
      node.remove();
    }
    this.#layers.clear();
  }

  draw() {
    if (this.#off) return;
    this.onDraw(this.boxes.filter(({ open }) => !open));
    const pages = new Map();
    for (const box of [...this.boxes].sort(inOrder)) {
      if (!pages.has(box.page)) pages.set(box.page, []);
      pages.get(box.page).push(box);
    }
    for (const [page, { node, watch }] of this.#layers) {
      if (pages.has(page)) continue;
      watch.disconnect();
      node.remove();
      this.#layers.delete(page);
    }
    for (const [page, boxes] of pages) {
      const view = this.pdfViewer.getPageView(page);
      if (!view) continue;
      const layer = this.#layers.get(page) ?? this.#layer(page, view.div);
      const nodes = boxes.map((box) => this.#node(box, view.viewport.rotation));
      for (const old of [...layer.node.children]) if (!nodes.includes(old)) old.remove();
      // Moving an element takes the focus from it, so only what is out of place moves.
      nodes.forEach((node, at) => layer.node.children[at] !== node && layer.node.insertBefore(node, layer.node.children[at] ?? null));
    }
    this.#shield();
    this.#drawBar();
  }

  /** Links, fields and marks under a closed box can't be reached: Tab would go there, and a note would show. */
  #shield() {
    for (const thing of this.container.querySelectorAll('.annotationLayer > *, .annotationEditorLayer > *')) {
      const area = thing.getBoundingClientRect();
      // In a document that isn't shown nothing has a size.
      if (!area.width || !area.height) continue;
      const boxes = thing.closest('.page')?.querySelectorAll(':scope > .box-layer > .box:not(.open):not(.preview)') ?? [];
      const covered = [...boxes].some((box) => shared(area, box.getBoundingClientRect()) > (area.width * area.height) / 4);
      if (covered === 'covered' in thing.dataset || (covered && thing.inert)) continue;
      thing.inert = covered;
      if (covered) thing.dataset.covered = '';
      else delete thing.dataset.covered;
    }
  }

  /** Would these selected words give away what is under a closed box? */
  hides(range) {
    if (!range) return false;
    for (const { node } of this.#layers.values()) {
      const textLayer = node.parentNode?.querySelector(':scope > .textLayer');
      if (!textLayer || !range.intersectsNode(textLayer)) continue;
      const boxes = [...node.querySelectorAll(':scope > .box:not(.open)')].map((box) => box.getBoundingClientRect());
      const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
      while (boxes.length && walker.nextNode()) {
        const text = walker.currentNode;
        if (!range.intersectsNode(text)) continue;
        const part = document.createRange();
        part.setStart(text, text === range.startContainer ? range.startOffset : 0);
        part.setEnd(text, text === range.endContainer ? range.endOffset : text.length);
        if (!part.toString().trim()) continue;
        // A box that only just touches a line doesn't hide it.
        for (const line of part.getClientRects()) if (boxes.some((box) => Math.min(line.right, box.right) - Math.max(line.left, box.left) > 4 && Math.min(line.bottom, box.bottom) - Math.max(line.top, box.top) > line.height / 2)) return true;
      }
    }
    return false;
  }

  #layer(page, div) {
    const node = el('div', { class: this.layerClass });
    div.append(node);
    // PDF.js empties a page to draw it anew. This puts the boxes back before anyone sees that.
    const watch = new MutationObserver(() => node.parentNode !== div && div.append(node));
    watch.observe(div, { childList: true });
    const layer = { node, watch };
    this.#layers.set(page, layer);
    return layer;
  }

  #node(box, rotation) {
    let node = this.#nodes.get(box);
    if (!node) {
      const face = el('button', { type: 'button', class: 'box-face', 'aria-label': this.faceLabel, onclick: () => this.#click(box) });
      const again = el('button', { type: 'button', class: 'box-again', tabindex: '-1', title: 'Cover it again', 'aria-label': 'Cover it again', onclick: () => this.#turnOver(box) }, icon('cover'));
      const remove = el('button', { type: 'button', class: 'box-remove', title: 'Remove this box (Del)', 'aria-label': 'Remove this box', onclick: () => this.#remove(box) }, icon('close'));
      const handles = Object.keys(CORNERS).map((corner) => el('span', { class: `box-handle ${corner}`, dataset: { corner }, 'aria-hidden': 'true' }));
      node = el('div', { class: 'box' }, face, again, remove, ...handles);
      this.#nodes.set(box, node);
    }
    node.box = box;
    this.#place(node, turnBox(box, rotation));
    node.classList.toggle('open', box.open);
    node.classList.toggle('selected', box === this.#selected);
    node.firstChild.setAttribute('aria-pressed', String(box.open));
    return node;
  }

  #place(node, { x, y, w, h }) {
    Object.assign(node.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
    node.classList.toggle('high', y < 0.04); // At the top of the page the × goes underneath.
  }

  /* ---------- looking ---------- */

  #click(box) {
    if (this.editing) this.#select(box);
    else this.#turnOver(box);
  }

  #turnOver(box) {
    box.open = !box.open;
    this.draw();
  }

  showAll(open = true) {
    for (const box of this.boxes) box.open = open;
    this.draw();
  }

  /* ---------- making and changing ---------- */

  start() {
    if (this.editing) return;
    this.editing = true;
    this.#undo = [];
    this.#redo = [];
    document.body.classList.add(...this.modes);
    this.bar.hidden = false;
    this.draw();
    this.container.focus({ preventScroll: true });
  }

  stop() {
    if (!this.editing) return;
    this.editing = false;
    this.#drag?.abort();
    this.#selected = null;
    document.body.classList.remove(...this.modes);
    this.bar.hidden = true;
    this.bar.replaceChildren();
    this.draw();
    this.container.focus({ preventScroll: true });
  }

  /** Remember how it was, then change it. */
  #change(change, remember = true) {
    const before = this.boxes.map((box) => ({ ...box }));
    change();
    if (remember) {
      this.#undo.push(before);
      if (this.#undo.length > STEPS) this.#undo.shift();
      this.#redo = [];
    }
    this.draw();
    this.write();
    return before;
  }

  #step(from, to) {
    if (!from.length) return;
    const at = this.#selected ? this.boxes.indexOf(this.#selected) : -1;
    to.push(this.boxes);
    this.boxes = from.pop();
    this.#selected = this.boxes[at] ?? null;
    this.draw();
    this.write();
    this.#focus();
  }

  undo() {
    this.#step(this.#undo, this.#redo);
  }

  redo() {
    this.#step(this.#redo, this.#undo);
  }

  #select(box) {
    this.#selected = box;
    this.draw();
    this.#focus();
  }

  #focus() {
    const node = this.#selected && this.#nodes.get(this.#selected);
    (node?.firstChild ?? this.container).focus({ preventScroll: true });
  }

  #remove(box) {
    this.#change(() => {
      this.boxes = this.boxes.filter((other) => other !== box);
      if (this.#selected === box) this.#selected = null;
    });
    this.container.focus({ preventScroll: true });
  }

  removeAll() {
    const count = this.boxes.length;
    this.#change(() => {
      this.boxes = [];
      this.#selected = null;
    });
    const step = this.#undo.at(-1);
    this.toast(count === 1 ? 'Removed the box' : `Removed ${count} boxes`, { label: 'Undo', run: () => this.#undo.at(-1) === step && this.undo() });
    this.container.focus({ preventScroll: true });
  }

  /** Keys while boxes are being made. Returns whether the key was for that. */
  key(event) {
    const { key, target } = event;
    if (!this.editing) return false;
    if (key === 'Escape') return (this.#drag ? this.#drag.abort() : this.stop(), true);
    const box = this.#selected;
    // In the rail the same keys are about pages.
    if (!box || !(target === document.body || this.container.contains(target))) return false;
    if (key === 'Delete' || key === 'Backspace') return (this.#remove(box), true);
    if (!ARROWS[key]) return false;
    const view = this.pdfViewer.getPageView(box.page);
    const { width, height } = view.div.getBoundingClientRect();
    const far = event.shiftKey ? 10 : 1;
    const shown = turnBox(box, view.viewport.rotation);
    shown.x = clamp(shown.x + (ARROWS[key][0] * far) / width, 0, 1 - shown.w);
    shown.y = clamp(shown.y + (ARROWS[key][1] * far) / height, 0, 1 - shown.h);
    // A key that is held down is one step to undo.
    this.#change(() => Object.assign(box, turnBox(shown, (360 - view.viewport.rotation) % 360)), !event.repeat);
    return true;
  }

  /** A press on a page: a new box, or moving or resizing the one under it. */
  #press(event) {
    const node = event.target.closest?.('.box');
    if (event.button !== 0 || !event.isPrimary) return;
    // Outside the mode a box only takes its click, and the keys stay where they were.
    if (node && !this.editing) return event.preventDefault();
    const page = event.target.closest?.('.page');
    if (!this.editing || !page || event.target.closest('.box-remove')) return void (node && event.preventDefault());
    event.preventDefault();
    event.stopPropagation();
    this.container.focus({ preventScroll: true });
    this.#drag?.abort();

    const index = Number(page.dataset.pageNumber) - 1;
    const { rotation } = this.pdfViewer.getPageView(index).viewport;
    const area = page.getBoundingClientRect();
    const spot = ({ clientX, clientY }) => [clamp((clientX - area.left) / area.width, 0, 1), clamp((clientY - area.top) / area.height, 0, 1)];
    const from = spot(event);
    const box = node?.box;
    const start = box && turnBox(box, rotation);
    const corner = CORNERS[event.target.dataset.corner];
    const least = [SMALL / area.width, SMALL / area.height];
    if (box) this.#select(box);
    else if (this.#selected) {
      this.#selected = null;
      this.draw();
    }
    let preview = null;
    let next = null;
    const shape = (to) => {
      if (!box) {
        const [w, h] = [0, 1].map((axis) => Math.abs(to[axis] - from[axis]));
        return w >= least[0] && h >= least[1] ? { x: Math.min(from[0], to[0]), y: Math.min(from[1], to[1]), w, h } : null;
      }
      const [dx, dy] = [0, 1].map((axis) => to[axis] - from[axis]);
      if (!corner) return { ...start, x: clamp(start.x + dx, 0, 1 - start.w), y: clamp(start.y + dy, 0, 1 - start.h) };
      // The edge opposite the corner that is held stays where it is.
      const edge = (at, size, by, far, min) => {
        const moved = far ? clamp(at + size + by, at + min, 1) : clamp(at + by, 0, at + size - min);
        return far ? [at, moved - at] : [moved, at + size - moved];
      };
      const [x, w] = edge(start.x, start.w, dx, corner[0], Math.min(least[0], start.w));
      const [y, h] = edge(start.y, start.h, dy, corner[1], Math.min(least[1], start.h));
      return { ...start, x, y, w, h };
    };
    const stop = new AbortController();
    const { signal } = stop;
    this.#drag = {
      abort: () => {
        stop.abort();
        preview?.remove();
        this.#drag = null;
        this.draw();
      },
    };
    const move = (moved) => {
      if (moved.pointerId !== event.pointerId) return;
      const to = spot(moved);
      // A hand that only clicks moves a little too.
      if (box && !next && Math.hypot((to[0] - from[0]) * area.width, (to[1] - from[1]) * area.height) < 3) return;
      next = shape(to);
      if (!box) {
        preview ??= page.appendChild(el('div', { class: this.layerClass }, el('div', { class: 'box preview' }, el('div', { class: 'box-face' }))));
        preview.hidden = !next;
        if (next) this.#place(preview.firstChild, next);
      } else this.#place(node, next);
    };
    window.addEventListener('pointermove', move, { signal, capture: true });
    window.addEventListener('pointerup', (up) => {
      if (up.pointerId !== event.pointerId) return;
      move(up);
      this.#drag.abort();
      if (!next) return;
      const placed = turnBox(next, (360 - rotation) % 360);
      if (box) return void this.#change(() => Object.assign(box, placed));
      if (this.boxes.length >= MAX_BOXES) return void this.toast(`A document can have up to ${MAX_BOXES} boxes.`);
      const made = { page: index, ...placed, open: false };
      this.#change(() => {
        this.boxes.push(made);
        this.#selected = made;
      });
      this.#focus();
    }, { signal, capture: true });
    window.addEventListener('pointercancel', () => this.#drag.abort(), { signal, capture: true });
  }

  /* ---------- the bar ---------- */

  /** What is in the bar while boxes are made. `button` makes one. */
  barParts(button) {
    return [
      el('p', {}, 'Drag a box over what you want to cover.'),
      this.boxes.length ? (this.anyOpen ? button('Cover all again', () => this.showAll(false)) : button('Show all', () => this.showAll())) : null,
      this.boxes.length ? button('Remove all', () => this.removeAll()) : null,
      button('Done', () => this.stop(), 'primary'),
    ];
  }

  #drawBar() {
    if (!this.editing) return;
    const button = (label, run, kind = '') => el('button', { type: 'button', class: `button ${kind}`, dataset: { does: label }, onclick: run }, label);
    const had = this.bar.contains(document.activeElement) && document.activeElement.dataset.does;
    this.bar.replaceChildren(...this.barParts(button).filter(Boolean));
    // Show all and Cover all again take each other’s place.
    const other = { 'Show all': 'Cover all again', 'Cover all again': 'Show all' };
    if (had) [...this.bar.querySelectorAll('button')].find(({ dataset }) => dataset.does === had || dataset.does === other[had])?.focus();
  }
}
