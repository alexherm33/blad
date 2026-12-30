// Keeps a copy of unsaved work outside the document, for when Blad or Windows stops without warning.
import { pdfjs } from './pdf.js';
import { inkOf, pdfPoint, unfinishedDrawings } from './shapes.js';

/** PDF.js only takes marks along whose name starts like this, and doesn't export it. */
const MARK = 'pdfjs_internal_editor_';
const WAIT = 3000;
/** Copying a huge file takes long, so do it less often: at most a twentieth of the time. */
const REST = 20;

export class SafetyCopy {
  #timer = null;
  #cost = 0;
  #stopped = false;
  #complained = false;

  /** `write(id)` makes the copy. `mayRun()` says whether the user's hands are off the page. */
  constructor({ id = crypto.randomUUID(), blad, write, mayRun, onError }) {
    Object.assign(this, { id, blad, write, mayRun, onError });
  }

  /** Something changed: make a copy soon. */
  touch(wait = Math.max(WAIT, this.#cost * REST)) {
    if (!this.#stopped) this.#timer ??= setTimeout(() => this.#run(), wait);
  }

  async #run() {
    this.#timer = null;
    if (!this.mayRun()) return this.touch(400);
    const start = performance.now();
    try {
      await this.write(() => !this.#stopped);
      this.#cost = performance.now() - start;
    } catch (error) {
      if (this.#stopped) return;
      console.warn('No safety copy:', error.message);
      if (!this.#complained) this.onError(error);
      this.#complained = true;
    }
  }

  /** Everything is saved, or thrown away on purpose. */
  clear() {
    clearTimeout(this.#timer);
    this.#timer = null;
    return this.blad.removeRecovery(this.id);
  }

  stop() {
    this.#stopped = true;
    return this.clear();
  }
}

/**
 * Text being typed, lines being drawn and a note being written are not part of the document until they are finished.
 * Lend them to it while `read` collects the marks, without disturbing the user.
 */
export function withUnfinished({ doc, pdfViewer, ui, pen, note, read }) {
  const storage = doc.annotationStorage;
  const undo = [];
  const lend = (data) => {
    const key = `${MARK}unfinished_${undo.length}`;
    storage.setValue(key, data);
    undo.push(() => storage.remove(key));
  };
  if (ui) {
    for (const { pageIndex, strokes } of unfinishedDrawings(pdfViewer, ui)) lend({ ...inkOf(strokes, pen), pageIndex });
    const typing = unfinishedText(pdfViewer, ui);
    if (typing && storage.has(typing.editor.id)) {
      typing.editor.serialize = () => ({ ...Object.getPrototypeOf(typing.editor).serialize.call(typing.editor), ...typing.data });
      undo.push(() => delete typing.editor.serialize);
    } else if (typing) lend(typing.data);
  }
  if (note) undo.push(lendNote(storage, note));
  try {
    return read();
  } finally {
    for (const step of undo) step();
  }
}

/** Returns how to take it back. */
function lendNote(storage, { editor, text }) {
  if (typeof editor.serialize === 'function') {
    // These are what PDF.js looks at when it writes a mark.
    const borrowed = { hasEditedComment: true, comment: { text, deleted: false } };
    const own = Object.keys(borrowed).map((name) => [name, Object.getOwnPropertyDescriptor(editor, name)]);
    for (const [name, value] of Object.entries(borrowed)) Object.defineProperty(editor, name, { configurable: true, get: () => value });
    return () => {
      for (const [name, before] of own) {
        delete editor[name];
        if (before) Object.defineProperty(editor, name, before);
      }
    };
  }
  // A mark in the file, while no tool is in use.
  const known = new Set([...storage].map(([key]) => key));
  const before = editor.comment;
  editor.comment = text;
  return () => {
    editor.comment = before;
    for (const [key] of [...storage]) if (!known.has(key)) storage.remove(key);
  };
}

function unfinishedText(pdfViewer, ui) {
  const field = pdfViewer.container.querySelector('.freeTextEditor .internal[contenteditable="true"]');
  const value = field?.innerText.replace(/\n+$/, '');
  if (!value?.trim()) return null;
  const page = field.closest('.page');
  const pageIndex = Number(page.dataset.pageNumber) - 1;
  const editor = [...ui.getEditors(pageIndex)].find(({ div }) => div?.contains(field));
  if (!editor) return null;
  const toPdf = pdfPoint(pdfViewer, page);
  const box = field.getBoundingClientRect();
  const [[x1, y1], [x2, y2]] = [toPdf([box.left, box.top]), toPdf([box.right, box.bottom])];
  const style = getComputedStyle(field);
  const color = style.color.match(/[\d.]+/g).slice(0, 3).map(Number);
  const { viewport } = pdfViewer.getPageView(pageIndex);
  return {
    editor,
    data: {
      annotationType: pdfjs.AnnotationEditorType.FREETEXT,
      color,
      fontSize: parseFloat(style.fontSize) / viewport.scale,
      value,
      pageIndex,
      rect: [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)],
      rotation: editor.rotation,
    },
  };
}
