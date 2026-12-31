import { ask, el, withArrows } from '../dom.js';
import { icon } from '../icons.js';
import { pdfjs } from './pdf.js';
import { selectedParts } from './lining.js';
import './moving.js';
import { pdfPoint } from './shapes.js';
import { makeSignature, preview, startHeight } from './signature.js';
import { MAX_LENGTH, STAMPS, drawStamp, stampMark, today } from './stamps.js';

const { AnnotationEditorType: Mode, AnnotationEditorParamsType: Param } = pdfjs;

export const HIGHLIGHTS = { Yellow: '#FFE45C', Green: '#9BE58B', Blue: '#8FD3FF', Pink: '#FFB0D0', Orange: '#FFC078' };
export const HIGHLIGHT_OPTION = Object.entries(HIGHLIGHTS).map(([name, color]) => `${name.toLowerCase()}=${color}`).join(',');
const INKS = { Red: '#C62B20', Blue: '#1F4FA8', Black: '#16191A', Green: '#1E7A46', Orange: '#D9740B' };

const NOT_SHOWN = 'That didn’t work. Try again once the page is shown.';

const MODES = { select: Mode.NONE, highlight: Mode.HIGHLIGHT, draw: Mode.INK, text: Mode.FREETEXT, image: Mode.STAMP, stamp: Mode.STAMP, sign: Mode.SIGNATURE };
/** Tools that come in several kinds: { kind: [label, icon] }. The first is what you start with. */
const KINDS = {
  highlight: { marker: ['Highlight', 'highlight'], underline: ['Underline', 'underline'], strike: ['Strike out', 'strike'] },
  draw: { pen: ['Pen', 'draw'], line: ['Line', 'line'], arrow: ['Arrow', 'arrow'], box: ['Box', 'box'] },
};
const TOOL_OF = Object.fromEntries(Object.entries(KINDS).flatMap(([tool, kinds]) => Object.keys(kinds).map((kind) => [kind, tool])));
const HINTS = {
  marker: 'Select text to highlight it. Drag over a picture to colour it freehand.',
  underline: 'Select the text to underline.',
  strike: 'Select the text to strike out.',
  line: 'Drag from one end to the other. Hold Shift to keep it straight.',
  arrow: 'Drag towards what the arrow should point at. Hold Shift to keep it straight.',
  box: 'Drag from corner to corner. Hold Shift for a square.',
  stamp: 'Pick a stamp. Drag it into place afterwards.',
  text: 'Click where the text should go.',
  image: 'Drag to move, pull a corner to resize.',
  sign: 'Pick a signature. Drag it into place afterwards.',
};
/** Start value of every option in the strip. */
const defaults = {
  [Param.HIGHLIGHT_COLOR]: HIGHLIGHTS.Yellow,
  [Param.HIGHLIGHT_THICKNESS]: 12,
  /** Underlines and highlights share a PDF.js option, but not a colour. */
  lining: INKS.Red,
  stamp: INKS.Red,
  [Param.INK_COLOR]: INKS.Red,
  [Param.INK_THICKNESS]: 2,
  [Param.INK_OPACITY]: 1,
  [Param.FREETEXT_COLOR]: INKS.Black,
  [Param.FREETEXT_SIZE]: 12,
};

const manager = pdfjs.AnnotationEditorUIManager.prototype;

// Not every program gives a note a window of its own. PDF.js then says that a mark has none: its note opened
// empty, and what was written there replaced the old one. The words of a text box are not a note.
const { deserialize } = pdfjs.AnnotationEditorLayer.prototype;
pdfjs.AnnotationEditorLayer.prototype.deserialize = async function (data) {
  const { contentsObj, richText, subtype, it, inkLists } = data.data ?? {};
  if (it === 'InkHighlight' && inkLists?.length) data.data.inkLists = [longEnough(inkLists[0])];
  // For a text box PDF.js takes the lowest line for the first one, and showed the words a line or more too low.
  // With more lines, start at the top of the box, where the words go when it is saved.
  if (subtype === 'FreeText' && data.textContent?.length > 1 && !data.data.rotation) {
    const { rect, defaultAppearanceData } = data.data;
    data.textPosition = [data.textPosition[0], rect[3] - rect[1] - defaultAppearanceData.fontSize];
  }
  const mark = await deserialize.call(this, data);
  if (mark && !mark.comment && contentsObj?.str && subtype !== 'FreeText') mark.setCommentData({ comment: contentsObj.str, popupRef: true, richText });
  return mark;
};

/**
 * The points of a freehand highlight, at least so far apart that PDF.js can draw around them. It never got to
 * the end of a shorter one, so with a dot of another program on the page, Blad stood still with the first tool.
 */
function longEnough(points) {
  const least = 10.2;
  let [far, x, y] = [0, 1, 0];
  for (let i = 2; i + 1 < points.length; i += 2) {
    const [dx, dy] = [points[i] - points[0], points[i + 1] - points[1]];
    const distance = Math.hypot(dx, dy);
    if (distance > far) [far, x, y] = [distance, dx / distance, dy / distance];
  }
  if (far >= least) return points;
  const middle = [points[0] + (x * far) / 2, points[1] + (y * far) / 2];
  return [-1, 1].flatMap((side) => [middle[0] + (side * x * least) / 2, middle[1] + (side * y * least) / 2]);
}

// A text box without words says that there is nothing to write, also when it has to go from the file.
const { registerEditorTypes, undo, redo } = manager;
const patched = new WeakSet();
/** PDF.js's pen. */
let pen = null;
manager.registerEditorTypes = function (types) {
  pen = types.find(({ _type }) => _type === 'ink');
  const { prototype } = types.find(({ _type }) => _type === 'freetext');
  if (!patched.has(prototype)) {
    patched.add(prototype);
    const { serialize } = prototype;
    prototype.serialize = function (...args) {
      if (this.deleted && this.annotationElementId) return this.serializeDeleted();
      const saved = serialize.apply(this, args);
      if (saved && !args[0]) keepBox(this, saved);
      return saved;
    };
  }
  // PDF.js puts the border of a mark around it. Blad counts borders inside a box, which made a picture or stamp
  // 4 pixels smaller on screen than it is in the file.
  const stamp = types.find(({ _type }) => _type === 'stamp').prototype;
  if (!patched.has(stamp)) {
    patched.add(stamp);
    const { render } = stamp;
    stamp.render = function () {
      const div = render.call(this);
      div.style.boxSizing = 'content-box';
      return div;
    };
  }
  return registerEditorTypes.call(this, types);
};

// Esc halfway through a stroke: PDF.js finished the drawing with the button still down, and the next stroke was
// lost. Only the stroke under way is dropped, the ones before it stay.
window.addEventListener('keydown', (event) => {
  const layer = event.key === 'Escape' ? pen?._currentParent : null;
  if (!layer?.div?.classList.contains('drawing')) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const id = pen._currentDrawId;
  // Ending the stroke makes it a step to undo. Undo it at once instead, so that redo can't bring it back.
  layer.addCommands = ({ undo: drop }) => drop();
  try {
    pen._endDraw(null);
  } finally {
    delete layer.addCommands;
  }
  // With nothing left there is no drawing, and a next Esc puts the pen away.
  if (!layer.div.closest('.page').querySelector(`#path_${id}`)?.getAttribute('d')) layer.endDrawingSession(true);
}, { capture: true });

/**
 * A text box from the file that only got another colour stays where it was. PDF.js wrote down the box as it lays it
 * out itself, which for the box of another program can be somewhere else.
 */
function keepBox({ _initialData: was, _hasBeenMoved }, saved) {
  if (!was?.rect || _hasBeenMoved || ['value', 'fontSize', 'pageIndex'].some((part) => saved[part] !== was[part])) return;
  const [left, bottom, right, top] = was.rect;
  // PDF.js shrinks the letters when its lines don't fit. A box without room for them gets longer downwards.
  const needed = was.rotation ? 0 : 1.35 * saved.fontSize * saved.value.split('\n').length;
  saved.rect = [left, Math.min(bottom, top - needed), right, top];
}

/** The marks and the kind of the last change of colour or size. After undoing something, a next change is a new step. */
const lastChange = new WeakMap();
for (const [name, step] of Object.entries({ undo, redo })) {
  manager[name] = function () {
    lastChange.delete(this);
    return step.call(this);
  };
}

// PDF.js counts on the current page being drawn. While it isn't, a highlight on another page in
// sight would fail, and so would letting go of a mark, after which no tool worked any more.
const { get: currentLayer } = Object.getOwnPropertyDescriptor(manager, 'currentLayer');
const NOT_DRAWN = { div: el('div'), hasTextLayer: () => false, canCreateNewEmptyEditor: () => false, endDrawingSession: () => null };
Object.defineProperty(manager, 'currentLayer', {
  configurable: true,
  get() {
    return currentLayer.call(this) ?? NOT_DRAWN;
  },
});

export class Tools {
  current = 'select';
  /** PDF.js's own manager of the marks in this document. */
  ui = null;
  #kinds = { highlight: 'marker', draw: 'pen' };
  /** Images and stamps share a PDF.js mode. This remembers which of the two was asked for. */
  #asked = null;
  #dated = false;
  #stamped = 0;
  #values = { ...defaults };
  /** Options of the mark that is selected right now, or null. The tool keeps its own. */
  #shown = null;
  #latest = {};
  #selected = false;
  #waiting = null;
  #editing = false;
  #pressed = false;
  #outdated = false;

  constructor({ buttons, strip, eventBus, pdfViewer, blad, stamps, onError, onBar, onUse }) {
    /** Whatever else is going on gives way to a tool. */
    this.onUse = onUse;
    this.buttons = buttons;
    this.strip = strip;
    this.eventBus = eventBus;
    this.pdfViewer = pdfViewer;
    this.blad = blad;
    /** Stamps with the user's own words: { list(), keep(list) }. */
    this.stamps = stamps;
    this.onError = onError;
    /** Called with the bar under selected text before it is seen. */
    this.onBar = onBar;
    this.chooser = el('input', { type: 'file', accept: [...pdfjs.SupportedImageMimeTypes].join(','), hidden: true });
    this.chooser.addEventListener('change', () => this.#placeImage(this.chooser.files[0]));
    document.body.append(this.chooser);
    // Pasted and dropped pictures go the same way as chosen ones.
    for (const way of ['paste', 'drop']) {
      const other = manager[way];
      const place = (event, file) => (event.preventDefault(), this.#placeImage(file));
      manager[way] = function (event) {
        const picture = [...(event.clipboardData ?? event.dataTransfer).files].find(({ type }) => pdfjs.SupportedImageMimeTypes.has(type));
        return picture ? place(event, picture) : other.call(this, event);
      };
    }
    // From the button under selected text PDF.js first changes tools. The page may be drawn anew, or be gone, by then.
    const page = pdfjs.AnnotationEditorLayer.prototype;
    const { createAndAddNewEditor } = page;
    const nowOf = (layer) => (layer.div ? layer : this.ui.getLayer(layer.pageIndex));
    const gone = () => (this.onError(NOT_SHOWN), null);
    page.createAndAddNewEditor = function (...args) {
      const layer = nowOf(this);
      return layer?.div ? createAndAddNewEditor.apply(layer, args) : gone();
    };
    // While a page is drawn anew, the mark on it that has the focus loses it. PDF.js then always gives it back. But by the
    // time someone is reading again, a mark that gets the focus asks for its tool, and the highlighter was back by itself.
    const focused = new WeakMap();
    page.pause = function (on) {
      const { activeElement } = document;
      if (on) return void (this.div.contains(activeElement) && focused.set(this, activeElement));
      const mark = focused.get(this);
      focused.delete(this);
      if (mark) setTimeout(() => document.activeElement === document.body && pdfViewer.annotationEditorMode !== Mode.NONE && mark.focus({ preventScroll: true }));
    };
    // PDF.js keeps the marks of a page in reading order by taking one out and putting it back. A text box someone types
    // in then lost the cursor: letters went missing, came first, or chose a tool. So that box moves without leaving the page.
    const { moveEditorInDOM } = page;
    page.moveEditorInDOM = function (editor) {
      if (!editor.isAttachedToDOM || !editor.div.contains(document.activeElement)) return moveEditorInDOM.call(this, editor);
      const marks = [...this.div.children];
      for (const mark of marks) {
        mark.before = (moved) => this.div.moveBefore(moved, mark);
        mark.after = (moved) => this.div.moveBefore(moved, mark.nextSibling);
      }
      // Moving keeps the focus, but not where the cursor is.
      const selection = getSelection();
      const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
      try {
        moveEditorInDOM.call(this, editor);
      } finally {
        for (const mark of marks) {
          delete mark.before;
          delete mark.after;
        }
      }
      if (editor.div.contains(anchorNode) && editor.div.contains(focusNode)) selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    };
    for (const button of buttons) button.addEventListener('click', () => this.use(button.dataset.tool));
    this.#watchStrip();
    eventBus.on('annotationeditoruimanager', ({ uiManager }) => this.#attach(uiManager));
    eventBus.on('annotationeditormodechanged', ({ mode }) => this.#onMode(mode));
    eventBus.on('annotationeditorparamschanged', ({ details }) => {
      this.#latest = Object.fromEntries([...details].filter(([, value]) => value !== undefined && value !== null));
      queueMicrotask(() => this.#onSelection());
    });
    eventBus.on('editingstateschanged', ({ details }) => {
      if ('hasSelectedEditor' in details) this.#selected = details.hasSelectedEditor;
      queueMicrotask(() => this.#onSelection());
    });
    // PDF.js asks for this when a highlight is made from the floating button or a mark is double-clicked.
    eventBus.on('switchannotationeditormode', (event) => {
      if (event.mode === Mode.HIGHLIGHT && this.current !== 'highlight') this.#kinds.highlight = 'marker';
      this.#switch(event);
    });
    eventBus.on('showannotationeditorui', ({ mode }) => this.#switch({ mode }));
  }

  /** The kind of the active tool, such as 'underline' or 'arrow'. */
  get kind() {
    return this.#kinds[this.current] ?? this.current;
  }

  /** The shape to draw, or undefined when PDF.js does the drawing. */
  get shape() {
    return this.current === 'draw' && this.kind !== 'pen' ? this.kind : undefined;
  }

  get pen() {
    return { color: this.#values[Param.INK_COLOR], thickness: this.#values[Param.INK_THICKNESS], opacity: this.#values[Param.INK_OPACITY] };
  }

  get textColor() {
    return this.#values[Param.FREETEXT_COLOR];
  }

  /** Takes a tool, or straight away one of its kinds. Asking for what is already active puts it down. */
  use(name) {
    this.onUse?.();
    if (name === 'image') return this.chooser.click();
    const tool = TOOL_OF[name] ?? name;
    if (tool === this.current) {
      if (tool === name || name === this.kind) return this.#switch({ mode: Mode.NONE });
      return this.#useKind(name);
    }
    if (tool !== name) this.#kinds[tool] = name;
    this.#asked = tool;
    // Between images and stamps PDF.js has nothing to switch.
    if (MODES[tool] === this.pdfViewer.annotationEditorMode) return this.#onMode(MODES[tool]);
    return this.#switch({ mode: MODES[tool] });
  }

  #useKind(kind) {
    this.ui.endCurrentEditing();
    this.ui.unselectAll();
    this.#kinds[this.current] = kind;
    this.#onMode(MODES[this.current]);
  }

  #attach(ui) {
    this.ui = ui;
    const change = ui.updateParams.bind(ui);
    ui.updateParams = (type, value) => this.#change(type, value, change);
    const parts = () => selectedParts(this.pdfViewer.container, this.lining ? this.kind : 'marker');
    // PDF.js asks this to hang its two buttons under the selected text. When that runs on, they belong on the last page.
    ui.getSelectionBoxes = (textLayer) => {
      const last = parts().at(-1);
      if (last) queueMicrotask(() => {
        const bar = textLayer.querySelector(':scope > .editToolbar');
        if (!bar) return;
        this.onBar(bar);
        if (last.textLayer !== textLayer) last.textLayer.append(bar);
      });
      return last?.boxes ?? null;
    };
    ui.highlightSelection = (methodOfCreation = '', comment = false) => {
      const selected = parts();
      if (!selected.length) return;
      document.getSelection().empty();
      if (ui.getMode() !== Mode.NONE) return this.#mark(selected, methodOfCreation, comment);
      ui.switchToMode(Mode.HIGHLIGHT, () => {
        this.#mark(selected, methodOfCreation, comment);
        ui.showAllEditors('highlight', true, true);
      });
    };
  }

  /** Marks the selected text: once on every page it is on, and as one step. */
  #mark(selected, methodOfCreation, comment) {
    let mark;
    this.#asOneStep(() => {
      for (const { textLayer, text, from, to, boxes } of selected) {
        const layer = this.ui.getLayer(Number(textLayer.closest('.page')?.dataset.pageNumber) - 1);
        if (!layer) this.onError(NOT_SHOWN);
        else mark = layer.createAndAddNewEditor({ x: 0, y: 0 }, false, { methodOfCreation, boxes, text, anchorNode: from[0], anchorOffset: from[1], focusNode: to[0], focusOffset: to[1] }) ?? mark;
      }
    });
    if (comment) mark?.editComment();
  }

  /** Whatever `run` changes is undone together. */
  #asOneStep(run, options) {
    const { ui } = this;
    const { addCommands } = ui;
    const steps = [];
    ui.addCommands = (step) => {
      if (step.mustExec) step.cmd();
      steps.push(step);
    };
    try {
      run();
    } finally {
      ui.addCommands = addCommands;
    }
    if (!steps.length) return;
    ui.addCommands({
      cmd: () => steps.forEach(({ cmd }) => cmd()),
      undo: () => steps.toReversed().forEach(({ undo: back }) => back()),
      post: () => steps.forEach(({ post }) => post?.()),
      mustExec: false,
      ...options,
    });
  }

  /**
   * Another colour or size right after the last one is the same step. PDF.js only looks at the kind of change:
   * undo then gave the colour back to one mark, while the last one was changed on another.
   */
  #change(type, value, change) {
    const { ui } = this;
    const marks = [...this.pdfViewer.pdfDocument.annotationStorage].filter(([, mark]) => mark.div && mark.isSelected).map(([id]) => id);
    if (!marks.length) return change(type, value);
    const what = [type, ...marks].join();
    const again = lastChange.get(ui) === what;
    this.#asOneStep(() => change(type, value), { type, overwriteIfSameType: again, keepUndo: again });
    lastChange.set(ui, what);
  }

  /** Is the highlighter used to underline or strike out? */
  get lining() {
    return this.current === 'highlight' && this.kind !== 'marker';
  }

  /** Where the marks of a page go. Right after a jump or a change the page may still have to be drawn. */
  async #layerOf(pageIndex) {
    for (let wait = 0; !this.ui.getLayer(pageIndex)?.div && wait < 40; wait++) await new Promise((resolve) => setTimeout(resolve, 50));
    const layer = this.ui.getLayer(pageIndex);
    if (!layer?.div) this.onError(NOT_SHOWN);
    return layer?.div ? layer : null;
  }

  /** Put a finished mark on a page, as one step that can be undone. */
  async place(pageIndex, { size, ...data }) {
    const { ui } = this;
    // Read a picture first. PDF.js trips when the page is gone by the time it has read one.
    const picture = data.bitmapUrl ? await ui.imageManager.getFromUrl(data.bitmapUrl) : null;
    const editor = await (await this.#layerOf(pageIndex))?.deserialize({ pageIndex, ...data });
    if (!editor) return null;
    // On a turned page PDF.js mixes up the width and height of a picture.
    if (size) [editor.width, editor.height] = size.map((side, axis) => side / editor.pageDimensions[axis]);
    // Marks report themselves to the undo list, pictures as soon as they are read.
    if (editor.parent) editor.parent.addOrRebuild(editor);
    else ui.rebuild(editor);
    if (picture) ui.imageManager.deleteId(picture.id); // The mark holds on to it from here.
    return editor;
  }

  /** Back to reading, for example after the document was reloaded. */
  reset() {
    this.#onMode(Mode.NONE);
  }

  #switch({ mode, ...rest }) {
    if (this.pdfViewer.annotationEditorMode === Mode.DISABLE) {
      this.onError('This document can’t be marked up.');
      return Promise.resolve();
    }
    if (this.pdfViewer.annotationEditorMode === mode) return Promise.resolve();
    this.#waiting?.resolve();
    this.#waiting = { mode, ...Promise.withResolvers() };
    const { promise } = this.#waiting;
    this.#editing = Boolean(rest.editId);
    this.pdfViewer.annotationEditorMode = { mode, ...rest };
    return promise;
  }

  #onMode(mode) {
    const fits = Object.keys(MODES).filter((name) => MODES[name] === mode);
    this.current = fits.includes(this.#asked) ? this.#asked : fits[0] ?? 'select';
    this.#asked = null;
    for (const button of this.buttons) button.setAttribute('aria-pressed', String(button.dataset.tool === this.current));
    document.body.dataset.tool = this.current;
    document.body.dataset.kind = this.kind;
    // When an existing mark was opened for editing, leave its own colour and size alone.
    if (!this.#editing) for (const [type, value] of this.#paramsOf(this.current)) this.#send(type, value);
    this.#editing = false;
    this.#shown = null;
    this.#drawStrip();
    if (this.#waiting?.mode === mode) {
      this.#waiting.resolve();
      this.#waiting = null;
    }
  }

  #paramsOf(tool) {
    const wanted = {
      highlight: [Param.HIGHLIGHT_COLOR, Param.HIGHLIGHT_THICKNESS],
      draw: [Param.INK_COLOR, Param.INK_THICKNESS, Param.INK_OPACITY],
      text: [Param.FREETEXT_COLOR, Param.FREETEXT_SIZE],
    }[tool];
    return (wanted ?? []).map((type) => [type, this.#values[this.#keyOf(type)]]);
  }

  #keyOf(type) {
    return type === Param.HIGHLIGHT_COLOR && this.lining ? 'lining' : type;
  }

  #send(type, value) {
    this.eventBus.dispatch('switchannotationeditorparams', { source: this, type, value });
  }

  /** With a mark selected this changes only that mark, otherwise what the tool makes next. */
  #set(type, value) {
    if (this.#shown) this.#shown[type] = value;
    else this.#values[this.#keyOf(type)] = value;
    if (type !== 'stamp') this.#send(type, value);
  }

  #value(type) {
    return this.#shown?.[type] ?? this.#values[this.#keyOf(type)];
  }

  /**
   * A mark was selected or let go. PDF.js also announces its own defaults this way,
   * so the values only count while something is selected.
   */
  #onSelection() {
    const next = this.#selected ? { ...this.#shown, ...this.#latest } : null;
    if (JSON.stringify(next) === JSON.stringify(this.#shown)) return;
    this.#shown = next;
    this.#drawStrip();
  }

  /* ---------- the strip under the toolbar ---------- */

  /**
   * Pressing a control makes PDF.js finish the line you were drawing, and select it. Redrawing the
   * strip for that would take the control away before the click is complete.
   */
  #watchStrip() {
    this.strip.addEventListener('pointerdown', () => {
      this.#pressed = true;
      // With the pen in hand, a colour is meant for the next line, not for the one just drawn.
      if (this.current === 'draw' && !this.#selected) {
        this.ui.endCurrentEditing();
        this.ui.unselectAll();
      }
    }, { capture: true });
    const release = () => {
      this.#pressed = false;
      if (this.#outdated) this.#drawStrip();
    };
    this.strip.addEventListener('click', () => (this.#pressed = false), { capture: true });
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => this.#pressed && setTimeout(release), { capture: true });
  }

  #drawStrip() {
    const { current } = this;
    this.#outdated = this.#pressed;
    if (this.#pressed) return;
    // Redrawing under the pointer would cut off a slider mid-drag.
    if (this.strip.dataset.tool === current && this.strip.contains(document.activeElement) && document.activeElement.type === 'range') return;
    this.strip.dataset.tool = current;
    this.strip.hidden = current === 'select';
    const parts = {
      highlight: () => {
        const lined = Object.values(INKS).includes(this.#value(Param.HIGHLIGHT_COLOR).toUpperCase());
        return [this.#kindPicker(), this.#swatches(lined ? INKS : HIGHLIGHTS, Param.HIGHLIGHT_COLOR), lined ? null : this.#slider('Freehand width', Param.HIGHLIGHT_THICKNESS, 8, 24)];
      },
      draw: () => [this.#kindPicker(), this.#swatches(INKS, Param.INK_COLOR), this.#slider('Thickness', Param.INK_THICKNESS, 1, 20), this.#slider('Opacity', Param.INK_OPACITY, 0.1, 1, 0.05)],
      text: () => [this.#swatches(INKS, Param.FREETEXT_COLOR), this.#slider('Size', Param.FREETEXT_SIZE, 6, 72)],
      image: () => [el('button', { type: 'button', class: 'button', onclick: () => this.chooser.click() }, 'Add another image')],
      stamp: () => [this.#stampRack()],
      sign: () => [this.#signatures()],
    }[current];
    const nameOf = (control) => control.getAttribute('aria-label') ?? control.closest('label')?.textContent ?? control.textContent;
    const focused = this.strip.contains(document.activeElement) ? nameOf(document.activeElement) : null;
    this.strip.replaceChildren(...(parts ? [...parts(), HINTS[this.kind] && el('p', { class: 'hint' }, HINTS[this.kind])].filter(Boolean) : []));
    if (focused) [...this.strip.querySelectorAll('button, input')].find((control) => nameOf(control) === focused)?.focus();
  }

  #kindPicker() {
    return withArrows(el(
      'div',
      { class: 'kinds', role: 'radiogroup', 'aria-label': 'Kind' },
      ...Object.entries(KINDS[this.current]).map(([kind, [label, image]]) => {
        const button = el('button', { type: 'button', role: 'radio', 'aria-checked': String(kind === this.kind), dataset: { kind } }, icon(image), label);
        button.addEventListener('click', () => {
          if (kind === this.kind) return;
          this.#useKind(kind);
          this.strip.querySelector('.kinds [aria-checked=true]')?.focus();
        });
        return button;
      }),
    ));
  }

  #swatches(colors, type) {
    return withArrows(el(
      'div',
      { class: 'swatches', role: 'radiogroup', 'aria-label': 'Colour' },
      ...Object.entries(colors).map(([name, color]) => {
        const chosen = this.#value(type).toUpperCase() === color.toUpperCase();
        const button = el('button', { type: 'button', role: 'radio', 'aria-checked': String(chosen), 'aria-label': name, title: name, style: `--swatch: ${color}` });
        button.addEventListener('click', () => {
          this.#set(type, color);
          this.#drawStrip();
          this.strip.querySelector('.swatches [aria-checked=true]')?.focus();
        });
        return button;
      }),
    ));
  }

  #slider(label, type, min, max, step = 1) {
    const value = this.#value(type);
    const output = el('output', { class: 'stamp' });
    const show = (number) => (output.value = max === 1 ? `${Math.round(number * 100)}%` : String(Math.round(number)));
    const input = el('input', { type: 'range', min, max, step, value });
    show(value);
    input.addEventListener('input', () => {
      show(input.valueAsNumber);
      this.#set(type, input.valueAsNumber);
    });
    return el('label', { class: 'slider' }, label, input, output);
  }

  /* ---------- images ---------- */

  async #placeImage(file) {
    this.chooser.value = '';
    if (!file) return;
    const { imageManager } = this.ui;
    const picture = await imageManager.getFromFile(file);
    if (!picture) return this.onError(`${file.name} is not a picture Blad can read.`);
    for (let placed = false; !placed; ) {
      const layer = await this.#layerOf(this.pdfViewer.currentPageNumber - 1);
      if (!layer) break;
      if (this.current !== 'image') {
        this.#asked = 'image';
        if (this.pdfViewer.annotationEditorMode === Mode.STAMP) this.#onMode(Mode.STAMP);
        else await this.#switch({ mode: Mode.STAMP });
      }
      // The page may be drawn anew by now, or the user took up another tool, which would make a mark of its own kind.
      placed = Boolean(layer.div) && this.ui.getMode() === Mode.STAMP;
      if (placed) layer.addNewEditor({ bitmapFile: file });
      else if (this.pdfViewer.annotationEditorMode === Mode.DISABLE) break;
      else await new Promise((resolve) => setTimeout(resolve, 20));
    }
    imageManager.deleteId(picture.id); // The mark holds on to it from here.
  }

  /* ---------- stamps ---------- */

  #stampRack() {
    const rack = el('div', { class: 'stamps' });
    const own = el('input', { class: 'field', type: 'text', maxlength: MAX_LENGTH, placeholder: 'Your own words', 'aria-label': 'Your own words', autocomplete: 'off' });
    const add = el('button', { type: 'button', class: 'button' }, 'Stamp it');
    const dated = el('input', { type: 'checkbox' });
    dated.checked = this.#dated;
    dated.addEventListener('change', () => (this.#dated = dated.checked));
    const stamp = (text) => this.#placeStamp(text);
    const fill = () =>
      rack.replaceChildren(
        ...STAMPS.map((text) => this.#stampButton(text, stamp)),
        ...this.stamps.list().map((text) => {
          const remove = el('button', { type: 'button', class: 'signature-remove', title: 'Remove this stamp', 'aria-label': `Remove the stamp ${text}` }, icon('close'));
          remove.addEventListener('click', () => {
            this.stamps.keep(this.stamps.list().filter((other) => other !== text));
            fill();
          });
          return el('span', { class: 'signature-slot' }, this.#stampButton(text, stamp), remove);
        }),
      );
    add.addEventListener('click', () => {
      const text = own.value.trim().replace(/\s+/g, ' ');
      if (!text) return own.focus();
      const known = [...STAMPS, ...this.stamps.list()].some((other) => other.toLowerCase() === text.toLowerCase());
      if (!known) this.stamps.keep([...this.stamps.list(), text].slice(-6));
      own.value = '';
      fill();
      stamp(text);
    });
    own.addEventListener('keydown', (event) => event.key === 'Enter' && add.click());
    fill();
    return el('div', { class: 'stamp-tools' }, rack, el('div', { class: 'stamp-options' }, this.#swatches(INKS, 'stamp'), el('label', { class: 'check' }, dated, 'With today’s date'), own, add));
  }

  #stampButton(text, onclick) {
    return el('button', { type: 'button', class: 'rubber', style: `--stamp: ${this.#values.stamp}`, title: `Stamp “${text}” on the page`, onclick: () => onclick(text) }, text);
  }

  /** In the middle of what is visible of the current page. */
  async #placeStamp(text) {
    const { pdfViewer } = this;
    const index = pdfViewer.currentPageNumber - 1;
    const { div, viewport } = pdfViewer.getPageView(index);
    const [page, view] = [div.getBoundingClientRect(), pdfViewer.container.getBoundingClientRect()];
    const middle = (low, high, from, to) => (Math.max(low, from) + Math.min(high, to)) / 2;
    const shift = (this.#stamped++ % 5) * 14;
    const spot = [middle(page.left, page.right, view.left, view.right) + shift, middle(page.top, page.bottom, view.top, view.bottom) + shift];
    const picture = drawStamp(text, { color: this.#values.stamp, date: this.#dated ? today() : null });
    const mark = await this.place(index, stampMark(picture, pdfPoint(pdfViewer, div)(spot), viewport.rotation, `Stamp: ${text}`));
    if (mark) this.ui.setSelected(mark);
  }

  /* ---------- signatures ---------- */

  #signatures() {
    const row = el('div', { class: 'signatures' });
    const fill = (saved) =>
      row.replaceChildren(
        ...saved.map((signature) => {
          const place = el('button', { type: 'button', class: 'signature', title: 'Put this signature on the page', 'aria-label': 'Put this signature on the page' }, preview(signature));
          place.addEventListener('click', () => this.#placeSignature(signature));
          const remove = el('button', { type: 'button', class: 'signature-remove', title: 'Delete this signature', 'aria-label': 'Delete this signature' }, icon('close'));
          remove.addEventListener('click', async () => {
            const sure = await ask({
              title: 'Delete this signature?',
              text: 'Documents you already signed keep it.',
              buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, kind: 'danger' }],
            });
            if (!sure) return;
            const rest = (await this.blad.getSignatures()).filter(({ id }) => id !== signature.id);
            await this.blad.setSignatures(rest);
            fill(rest);
          });
          return el('span', { class: 'signature-slot' }, place, remove);
        }),
        el('button', { type: 'button', class: 'button', onclick: () => this.#newSignature(fill) }, 'New signature'),
      );
    this.blad.getSignatures().then(fill);
    return row;
  }

  async #newSignature(fill) {
    const made = await makeSignature();
    if (!made) return;
    if (made.keep) {
      const all = [...(await this.blad.getSignatures()), made.signature];
      if (await this.blad.setSignatures(all)) fill(all);
      else this.onError('The signature can’t be kept, because Windows encryption is not available.');
    }
    this.#placeSignature(made.signature);
  }

  #placeSignature({ id, curves, thickness, width, height, areContours }) {
    this.#send(Param.CREATE, {
      signatureData: {
        lines: { curves: curves.map((points) => ({ points })), thickness, width, height },
        mustSmooth: false,
        areContours,
        description: 'Signature',
        uuid: id,
        heightInPage: startHeight({ curves }),
      },
    });
  }
}
