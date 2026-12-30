import { el } from '../dom.js';

/**
 * Notes that hang on a highlight, drawing or text box. This is the
 * "comment manager" PDF.js calls into; it ships the hooks but no interface.
 */
export class NoteManager {
  #dialog;
  #input;
  #remove;
  #editor = null;
  #uiManager = null;
  #popup = null;
  #popupEditor = null;
  #pinned = false;

  /**
   * `onChange` when the list of notes may differ, `onWrite` when the user wrote or deleted one,
   * `onTyping` and `onCancel` while one is written, `onSave` for Ctrl+S.
   */
  constructor({ onChange, onWrite, onTyping, onCancel, onSave }) {
    this.onChange = onChange;
    this.onWrite = onWrite;
    this.onCancel = onCancel;
    this.#input = el('textarea', { class: 'field', rows: 4, 'aria-label': 'Note', placeholder: 'Write a note' });
    this.#remove = el('button', { type: 'button', class: 'button danger', onclick: () => this.#finish(null) }, 'Delete note');
    this.#dialog = el(
      'dialog',
      { class: 'note-dialog', 'aria-label': 'Note' },
      this.#input,
      el(
        'div',
        { class: 'actions' },
        this.#remove,
        el('button', { type: 'button', class: 'button', onclick: () => this.#cancel() }, 'Cancel'),
        el('button', { type: 'button', class: 'button primary', onclick: () => this.#finish(this.#input.value.trim()) }, 'Save note'),
      ),
    );
    this.#dialog.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter' && event.ctrlKey) this.#finish(this.#input.value.trim());
      if (event.key.toLowerCase() !== 's' || !event.ctrlKey || event.altKey) return;
      event.preventDefault();
      this.finish();
      onSave();
    });
    this.#input.addEventListener('input', onTyping);
    this.#dialog.addEventListener('cancel', () => onCancel());
    this.#dialog.addEventListener('close', () => {
      this.#uiManager?.addEditListeners();
      this.#uiManager = this.#editor = null;
    });
    document.body.append(this.#dialog);
  }

  #cancel() {
    this.#dialog.close();
    this.onCancel();
  }

  /** Save the note that is being written, if there is one. Only a button deletes a note. */
  finish() {
    if (!this.#dialog.open) return;
    const text = this.#input.value.trim();
    if (text) this.#finish(text, false);
    else this.#cancel();
  }

  /** The note that is being written: { editor, text }. */
  get writing() {
    const text = this.#dialog.open && this.#editor && this.#input.value.trim();
    return text && text !== textOf(this.#editor) ? { editor: this.#editor, text } : null;
  }

  #finish(text, goBack = true) {
    const editor = this.#editor;
    const had = editor && textOf(editor);
    this.#dialog.close();
    if (!editor || (text ?? '') === (had ?? '')) return;
    editor.comment = text || null;
    if (goBack) editor.focusCommentButton();
    this.destroyPopup();
    this.onChange();
    this.onWrite();
  }

  /* ---------- called by PDF.js ---------- */

  get dialogElement() {
    return this.#dialog;
  }

  setSidebarUiManager() {}
  showSidebar() {}
  hideSidebar() {}

  showDialog(uiManager, editor, x, y) {
    this.#uiManager = uiManager;
    this.#editor = editor;
    // Otherwise Backspace in the note would delete the highlight it belongs to.
    uiManager?.removeEditListeners();
    const text = textOf(editor);
    this.#input.value = text;
    this.#remove.hidden = !text;
    this.destroyPopup();
    this.#dialog.showModal();
    const { width, height } = this.#dialog.getBoundingClientRect();
    this.#dialog.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
    this.#dialog.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
    this.#input.focus();
  }

  updateComment() {
    this.onChange();
  }

  updatePopupColor() {}

  removeComments() {
    this.destroyPopup();
    this.onChange();
  }

  toggleCommentPopup(editor, isSelected, visibility, isEditable = true) {
    if (!editor) return this.destroyPopup();
    const same = this.#popupEditor === editor;
    if (isSelected && visibility === undefined) {
      if (same && this.#pinned) return this.destroyPopup();
      this.#show(editor, isEditable);
      this.#pinned = true;
      return undefined;
    }
    if (visibility === true) {
      if (!same) this.#show(editor, isEditable);
    } else if (visibility === false && same && !this.#pinned) {
      this.destroyPopup();
    }
    return undefined;
  }

  makeCommentColor(color, opacity = 1) {
    if (!color) return null;
    const rgb = typeof color === 'string' ? color : `rgb(${[...color].join(' ')})`;
    return `color-mix(in srgb, ${rgb} ${Math.round(Math.max(opacity, 0.5) * 100)}%, white)`;
  }

  destroyPopup() {
    this.#popup?.remove();
    this.#popupEditor?.setCommentButtonStates?.({ selected: false, hasPopup: false });
    this.#popup = this.#popupEditor = null;
    this.#pinned = false;
  }

  destroy() {
    this.#uiManager = this.#editor = null; // Closing reports back later, when PDF.js is gone.
    if (this.#dialog.open) this.#dialog.close();
    this.destroyPopup();
  }

  #show(editor, isEditable) {
    this.destroyPopup();
    const text = textOf(editor);
    if (!text) return;
    this.#popupEditor = editor;
    editor.setCommentButtonStates?.({ selected: true, hasPopup: true });
    const anchor = (editor.elementBeforePopup ?? editor.div?.querySelector('.annotationCommentButton') ?? editor.div)?.getBoundingClientRect();
    this.#popup = el('div', { class: 'note-popup', role: 'note' }, el('p', {}, text));
    if (isEditable) {
      this.#popup.append(el('button', { type: 'button', class: 'link', onclick: () => editor.editComment() }, 'Edit note'));
    }
    this.#popup.addEventListener('pointerdown', (event) => event.stopPropagation());
    document.body.append(this.#popup);
    const { width, height } = this.#popup.getBoundingClientRect();
    if (!anchor) return;
    this.#popup.style.left = `${Math.max(8, Math.min(anchor.left, innerWidth - width - 8))}px`;
    // The buttons of a selected mark hang below it as well. They have no height while they are hidden.
    const buttons = editor.div?.querySelector('.editToolbar')?.getBoundingClientRect();
    const below = Math.max(anchor.bottom, buttons?.height ? buttons.bottom : 0) + 6;
    this.#popup.style.top = `${below + height > innerHeight - 8 ? Math.max(8, anchor.top - height - 6) : below}px`;
  }
}

const textOf = (editor) => {
  const { comment } = editor;
  return (typeof comment === 'object' ? comment?.text : comment) ?? '';
};

/** In a file, the words of a text box are its note, unless it was given one. So they are before that as well. */
const wordsIn = (editor) => (editor?.editorType === 'freetext' && editor.serialize()?.value) || '';

const KINDS = {
  Text: 'Note',
  FreeText: 'Text',
  Highlight: 'Highlight',
  Underline: 'Underline',
  Squiggly: 'Underline',
  StrikeOut: 'Strikethrough',
  Ink: 'Drawing',
  Stamp: 'Stamp',
  Square: 'Box',
  Circle: 'Circle',
  Line: 'Line',
  Polygon: 'Shape',
  PolyLine: 'Line',
  Caret: 'Insertion',
};

/**
 * The marks in the document, page by page: those in the file, as they are now, and the ones just added.
 * Yields { page, marks: [{ page, rect, subtype, kind, note, author, date, colour, quads, ink, thickness, added }] }.
 */
export async function* marksOf(doc, signal) {
  const pending = new Map();
  const added = new Map();
  for (const [key, value] of doc.annotationStorage) {
    if (typeof value?.getData !== 'function') continue;
    pending.set(value.annotationElementId ?? key, value);
    if (value.annotationElementId || value.deleted) continue;
    const mark = newMark(value);
    if (!added.has(mark.page)) added.set(mark.page, []);
    added.get(mark.page).push(mark);
  }
  for (let number = 1; number <= doc.numPages; number++) {
    signal?.throwIfAborted();
    const page = await doc.getPage(number);
    const marks = added.get(number) ?? [];
    for (const annotation of await page.getAnnotations()) {
      if (!KINDS[annotation.subtype]) continue;
      const edited = pending.get(annotation.id);
      if (edited?.deleted) continue;
      marks.push({
        page: number,
        rect: annotation.rect,
        subtype: annotation.it === 'InkHighlight' ? 'Highlight' : annotation.subtype,
        kind: KINDS[annotation.subtype],
        note: (edited?.hasEditedComment ? (edited.hasDeletedComment ? '' : textOf(edited)) : wordsIn(edited) || annotation.contentsObj?.str) ?? '',
        author: annotation.titleObj?.str ?? '',
        date: annotation.modificationDate,
        // PDF.js only hands out what is different from the file.
        colour: (edited?.editorType === 'highlight' && edited.serialize()?.color) || annotation.color,
        quads: annotation.quadPoints,
        ink: annotation.inkLists,
        thickness: annotation.borderStyle?.rawWidth ?? annotation.borderStyle?.width,
        added: false,
      });
    }
    yield { page: number, marks };
  }
}

function newMark(editor) {
  // PDF.js can only describe a mark that has a note.
  const { contentsObj, modificationDate } = editor.hasComment ? editor.getData() : {};
  const mark = { page: editor.pageIndex + 1, rect: editor.getPDFRect(), subtype: null, kind: contentsObj?.str ? 'Your note' : 'Text', note: contentsObj?.str || wordsIn(editor), author: '', date: modificationDate, added: true };
  if (editor.editorType !== 'highlight') return mark;
  const { quadPoints, outlines, color, thickness } = editor.serialize() ?? {};
  return { ...mark, subtype: 'Highlight', colour: color, quads: quadPoints, ink: outlines?.points, thickness };
}

/** Every written note in the document: those in the file plus the ones just added. */
export async function collectNotes(doc, signal) {
  const notes = [];
  for await (const { marks } of marksOf(doc, signal)) {
    for (const { page, rect, note, kind, author, date } of marks) if (note.trim()) notes.push({ page, rect, text: note, kind, author, date });
  }
  return notes.sort((a, b) => a.page - b.page || b.rect[3] - a.rect[3]);
}
