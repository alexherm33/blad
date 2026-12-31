import { turnBox } from '../box-math.mjs';
import { el } from '../dom.js';
import { icon } from '../icons.js';
import { isSameOrder, moveOrder, plural } from '../page-math.mjs';
import { collectNotes } from './notes.js';

const THUMB = 132;
const DRAG_TYPE = 'application/x-blad-pages';
const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * The binder. Sheets are turned, moved, pulled out and put in right where
 * you see them; there is no separate "organise pages" screen.
 */
export class Rail {
  #doc = null;
  #abort = new AbortController();
  #sheets = [];
  #selected = new Set();
  #anchor = 0;
  #current = 0;
  #queue = [];
  #drawing = false;
  #observer;
  #drop = null;
  #notesStale = true;
  #notesTimer = 0;
  /** The closed boxes of “Cover the answers” by page, or null while it isn’t known which pages they are on. */
  #boxes = null;
  /** The printed page numbers, where the document has its own. */
  #labels = null;
  /** The keys were for the list when its sheets were replaced. */
  #hadKeys = false;
  /** The last thing done was something in the list, so the selection is what the reader pointed at. */
  #held = false;

  constructor({ root, actions, goTo, goToDestination, goToNote }) {
    this.root = root;
    this.actions = actions;
    this.goTo = goTo;
    this.goToDestination = goToDestination;
    this.goToNote = goToNote;
    this.list = root.querySelector('#sheets');
    this.tally = root.querySelector('#sheet-tally');
    this.panels = { pages: root.querySelector('#panel-pages'), outline: root.querySelector('#panel-outline'), notes: root.querySelector('#panel-notes') };
    this.notesList = root.querySelector('#notes-list');
    this.tabs = [...root.querySelectorAll('[role=tab]')];
    for (const tab of this.tabs) tab.addEventListener('click', () => this.show(tab.dataset.panel));

    this.#observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        const sheet = this.#sheets[target.dataset.index];
        if (!sheet || sheet.node !== target) continue;
        sheet.visible = isIntersecting;
        if (isIntersecting && !sheet.drawn && !this.#queue.includes(sheet)) this.#queue.push(sheet);
      }
      this.#draw();
    }, { root: this.list, rootMargin: '300px 0px' });

    this.list.addEventListener('click', (event) => this.#onClick(event));
    this.list.addEventListener('keydown', (event) => this.#onKey(event));
    this.list.addEventListener('contextmenu', (event) => {
      const node = event.target.closest('li');
      if (!node || this.actions.locked()) return;
      event.preventDefault();
      const index = Number(node.dataset.index);
      if (!this.#selected.has(index)) this.#select([index], index);
      this.actions.menu(event.clientX, event.clientY);
    });
    this.list.addEventListener('dragstart', (event) => this.#onDragStart(event));
    this.list.addEventListener('dragover', (event) => this.#onDragOver(event));
    this.list.addEventListener('dragleave', (event) => !this.list.contains(event.relatedTarget) && this.#mark(null));
    this.list.addEventListener('drop', (event) => this.#onDrop(event));
    this.list.addEventListener('dragend', () => this.#mark(null));
  }

  /** Zero-based indices the page actions apply to. */
  get selection() {
    return this.#selected.size ? [...this.#selected].sort((a, b) => a - b) : [this.#current];
  }

  setDocument(doc, selected = [], labels = null) {
    this.#abort.abort();
    this.#abort = new AbortController();
    this.#observer.disconnect();
    this.#queue = [];
    this.#doc = doc;
    this.#labels = labels;
    this.#notesStale = true;
    this.#sheets = [];
    this.#selected = new Set(selected.filter((index) => index < (doc?.numPages ?? 0)));
    this.#anchor = Math.min(...this.#selected, doc?.numPages ?? 0);
    this.#hadKeys = this.list.contains(document.activeElement);
    const { scrollTop } = this.list;
    this.list.replaceChildren();
    this.panels.outline.replaceChildren();
    if (!doc) return;
    for (let index = 0; index < doc.numPages; index++) {
      const paper = el('div', { class: 'paper' });
      const node = el('li', { role: 'option', tabindex: '-1', draggable: 'true', dataset: { index }, 'aria-label': `Page ${this.#label(index)}` }, paper, el('span', { class: 'stamp' }, this.#label(index)));
      this.#sheets.push({ index, node, paper, drawn: false, visible: false });
      this.list.append(node);
    }
    this.list.scrollTop = scrollTop;
    this.#paintSelection();
    for (const { node } of this.#sheets) this.#observer.observe(node);
    this.#loadOutline(doc);
    this.#loadAspect(doc);
    if (!this.panels.notes.hidden) this.#loadNotes();
  }

  setBoxes(boxes) {
    this.#boxes = boxes && Map.groupBy(boxes, ({ page }) => page);
    // Pictures that are there keep their boxes while the new places aren’t known.
    if (boxes) for (const sheet of this.#sheets) if (sheet.turn !== undefined) this.#cover(sheet);
  }

  setCurrent(page) {
    const previous = this.#sheets[this.#current]?.node;
    previous?.classList.remove('current');
    previous?.removeAttribute('aria-current');
    this.#current = page - 1;
    const node = this.#sheets[this.#current]?.node;
    if (!node) return;
    node.classList.add('current');
    node.setAttribute('aria-current', 'page');
    if (this.#hadKeys) {
      this.#hadKeys = false;
      if (!this.#selected.size) this.#select([this.#current], this.#current);
      const to = this.#sheets[this.#anchor].node;
      to.focus({ preventScroll: true });
      to.scrollIntoView({ block: 'nearest' });
    } else if (!this.#held) {
      if (this.#selected.size <= 1) this.#select([this.#current], this.#current);
      node.scrollIntoView({ block: 'nearest' });
    }
  }

  /** The reader went on in the document. From now on a single selected sheet is the page in view. */
  letGo() {
    this.#held = false;
  }

  /** The panel on show. */
  get panel() {
    return Object.keys(this.panels).find((name) => !this.panels[name].hidden);
  }

  show(name) {
    if (!this.panels[name]) return;
    for (const tab of this.tabs) tab.setAttribute('aria-selected', String(tab.dataset.panel === name));
    for (const [key, panel] of Object.entries(this.panels)) panel.hidden = key !== name;
    if (name === 'notes' && this.#notesStale) this.#loadNotes();
  }

  /** Something was marked, written or taken away. Several changes at once are looked up together. */
  notesChanged() {
    this.#notesStale = true;
    clearTimeout(this.#notesTimer);
    this.#notesTimer = setTimeout(() => this.#notesStale && !this.#abort.signal.aborted && !this.panels.notes.hidden && this.#loadNotes(), 250);
  }

  destroy() {
    this.#abort.abort();
    this.#observer.disconnect();
    this.#doc = null;
  }

  /* ---------- drawing ---------- */

  async #loadAspect(doc) {
    const page = await doc.getPage(1);
    const { width, height } = page.getViewport({ scale: 1 });
    if (doc === this.#doc) this.list.style.setProperty('--aspect', width / height);
  }

  async #draw() {
    if (this.#drawing) return;
    this.#drawing = true;
    const { signal } = this.#abort;
    try {
      while (this.#queue.length && !signal.aborted) {
        const sheet = this.#queue.shift();
        if (!sheet.visible || sheet.drawn) continue;
        sheet.drawn = true;
        const page = await this.#doc.getPage(sheet.index + 1);
        if (signal.aborted) return;
        const size = page.getViewport({ scale: 1 });
        const scale = Math.min(THUMB / size.width, (THUMB * 1.5) / size.height) * Math.min(devicePixelRatio, 2);
        const viewport = page.getViewport({ scale });
        const canvas = el('canvas', { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) });
        await page.render({ canvas, viewport }).promise;
        if (signal.aborted) return;
        sheet.paper.style.setProperty('--aspect', size.width / size.height);
        sheet.paper.replaceChildren(canvas);
        sheet.turn = page.rotate;
        // In the same go as the picture, so that it is never seen without them.
        this.#cover(sheet);
      }
    } catch (error) {
      if (!signal.aborted) console.warn('Thumbnail failed:', error.message);
    } finally {
      this.#drawing = false;
      if (this.#queue.length) this.#draw();
    }
  }

  #cover(sheet) {
    const { paper, turn, index } = sheet;
    // A picture without known boxes stays unseen: it might show what one covers.
    paper.classList.toggle('waiting', !this.#boxes);
    if (!this.#boxes) return;
    const boxes = this.#boxes.get(index) ?? [];
    const key = JSON.stringify(boxes);
    if (sheet.key === key) return;
    sheet.key = key;
    paper.querySelector('.paper-boxes')?.remove();
    if (!boxes.length) return;
    const nodes = boxes.map((box) => {
      const { x, y, w, h } = turnBox(box, turn);
      const node = el('div');
      Object.assign(node.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
      return node;
    });
    paper.append(el('div', { class: 'paper-boxes' }, ...nodes));
  }

  #label(index) {
    return this.#labels?.[index] || String(index + 1);
  }

  /* ---------- selecting ---------- */

  #select(indices, anchor) {
    this.#selected = new Set(indices);
    this.#anchor = anchor;
    this.#paintSelection();
  }

  #paintSelection() {
    for (const { node, index } of this.#sheets) {
      const on = this.#selected.has(index);
      node.classList.toggle('selected', on);
      node.setAttribute('aria-selected', String(on));
      node.tabIndex = index === this.#anchor ? 0 : -1;
    }
    const { selection } = this;
    this.tally.textContent = selection.length === 1 ? `Page ${this.#label(selection[0])}` : plural(selection.length, 'page');
  }

  #range(to) {
    const [start, end] = [Math.min(this.#anchor, to), Math.max(this.#anchor, to)];
    return Array.from({ length: end - start + 1 }, (_, step) => start + step);
  }

  // While pages are changing, a sheet's number may soon belong to another page.
  #onClick(event) {
    const node = event.target.closest('li');
    if (!node || this.actions.locked()) return;
    const index = Number(node.dataset.index);
    this.#held = true;
    if (event.shiftKey) {
      this.#selected = new Set(this.#range(index));
      this.#paintSelection();
    } else if (event.ctrlKey) {
      const next = new Set(this.#selected);
      if (!next.delete(index)) next.add(index);
      this.#select(next, index);
    } else {
      this.#select([index], index);
      this.goTo(index + 1);
    }
    node.focus({ preventScroll: true });
  }

  #onKey(event) {
    if (this.actions.locked()) return;
    this.#held = true;
    const index = Number(document.activeElement?.dataset?.index ?? this.#current);
    const last = this.#sheets.length - 1;
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    if (step && event.altKey) {
      const { selection } = this;
      const before = step < 0 ? selection[0] - 1 : selection.at(-1) + 2;
      if (before >= 0 && before <= last + 1) this.#move(selection, before);
    } else if (step || event.key === 'Home' || event.key === 'End') {
      const to = event.key === 'Home' ? 0 : event.key === 'End' ? last : Math.max(0, Math.min(last, index + step));
      if (event.shiftKey) {
        this.#selected = new Set(this.#range(to));
        this.#paintSelection();
      } else {
        this.#select([to], to);
        this.goTo(to + 1);
      }
      this.#sheets[to].node.focus();
    } else if (event.key === 'Delete') {
      this.actions.remove();
    } else if (event.key.toLowerCase() === 'a' && event.ctrlKey) {
      this.#select(this.#sheets.map((sheet) => sheet.index), index);
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  /* ---------- moving ---------- */

  #onDragStart(event) {
    const node = event.target.closest?.('li');
    if (!node) return;
    if (this.actions.locked()) return event.preventDefault();
    const index = Number(node.dataset.index);
    if (!this.#selected.has(index)) this.#select([index], index);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(DRAG_TYPE, 'pages');
  }

  #onDragOver(event) {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const node = event.target.closest('li') ?? this.list.lastElementChild;
    const { top, height } = node.getBoundingClientRect();
    this.#mark(Number(node.dataset.index) + (event.clientY > top + height / 2 ? 1 : 0));
  }

  #onDrop(event) {
    if (this.#drop === null) return;
    event.preventDefault();
    const before = this.#drop;
    this.#mark(null);
    this.#move(this.selection, before);
  }

  #mark(before) {
    this.#drop = before;
    this.list.querySelector('.drop-before')?.classList.remove('drop-before');
    this.list.querySelector('.drop-after')?.classList.remove('drop-after');
    if (before === null) return;
    if (before < this.#sheets.length) this.#sheets[before].node.classList.add('drop-before');
    else this.#sheets.at(-1).node.classList.add('drop-after');
  }

  #move(pages, before) {
    const order = moveOrder(this.#sheets.length, pages, before);
    if (!isSameOrder(order)) this.actions.reorder(order, pages.map((page) => order.indexOf(page)));
  }

  /* ---------- bookmarks and notes ---------- */

  async #loadOutline(doc) {
    const outline = await doc.getOutline().catch(() => null);
    if (doc !== this.#doc) return;
    if (!outline?.length) {
      this.panels.outline.replaceChildren(el('p', { class: 'empty' }, 'This document has no bookmarks.'));
      return;
    }
    const branch = (items, depth) =>
      el(
        'ul',
        {},
        ...items.map((item) => {
          const link = el('button', { type: 'button', class: 'outline-link', title: item.title }, item.title || 'Untitled');
          if (item.bold) link.style.fontWeight = '600';
          if (item.italic) link.style.fontStyle = 'italic';
          link.addEventListener('click', () => this.goToDestination(item));
          if (!item.items?.length) return el('li', {}, el('div', { class: 'outline-row' }, link));
          const children = branch(item.items, depth + 1);
          children.hidden = depth > 0 || item.count < 0;
          const toggle = el('button', { type: 'button', class: 'outline-toggle', 'aria-expanded': String(!children.hidden), 'aria-label': `Show what is under ${item.title}` }, icon('down'));
          toggle.addEventListener('click', () => {
            children.hidden = !children.hidden;
            toggle.setAttribute('aria-expanded', String(!children.hidden));
          });
          return el('li', {}, el('div', { class: 'outline-row' }, toggle, link), children);
        }),
      );
    this.panels.outline.replaceChildren(branch(outline, 0));
  }

  async #loadNotes() {
    const doc = this.#doc;
    if (!doc) return;
    this.#notesStale = false;
    const panel = this.notesList;
    if (!panel.childElementCount) panel.replaceChildren(el('p', { class: 'empty' }, 'Looking for notes…'));
    let notes;
    try {
      notes = await collectNotes(doc, this.#abort.signal);
    } catch {
      return;
    }
    if (doc !== this.#doc) return;
    if (!notes.length) {
      panel.replaceChildren(el('p', { class: 'empty' }, 'No notes yet. Highlight some text, then choose the speech bubble on the highlight to write one.'));
      return;
    }
    panel.replaceChildren(
      el(
        'ul',
        { class: 'notes' },
        ...notes.map((note) => {
          const date = typeof note.date === 'string' ? this.parseDate(note.date) : note.date;
          const about = [note.author || note.kind, date && !Number.isNaN(date.valueOf()) ? dateFormat.format(date) : null].filter(Boolean).join(', ');
          const button = el('button', { type: 'button', class: 'note' }, el('span', { class: 'note-about' }, el('b', { class: 'stamp' }, String(note.page)), about), el('span', { class: 'note-text' }, note.text));
          button.addEventListener('click', () => this.goToNote(note));
          return el('li', {}, button);
        }),
      ),
    );
  }

  parseDate = () => null;
}
