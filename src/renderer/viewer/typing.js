// What is being typed only counts once it is finished: scripts in a form work out a sum when the cursor
// leaves a field, and PDF.js takes a text box along when it is closed.

/** Where the cursor is: which line, and how far along it. */
function caretIn(box) {
  box.normalize();
  const { focusNode: node, focusOffset } = getSelection();
  if (!node || !box.contains(node)) return null;
  if (node === box) return { line: focusOffset, offset: 0 };
  let child = node;
  while (child.parentNode !== box) child = child.parentNode;
  const range = document.createRange();
  range.setStart(child, 0);
  range.setEnd(node, focusOffset);
  return { line: [...box.childNodes].indexOf(child), offset: range.toString().length };
}

function putCaret(box, { line, offset }) {
  const child = box.childNodes[Math.min(line, box.childNodes.length - 1)];
  if (!child) return;
  const texts = document.createTreeWalker(child, NodeFilter.SHOW_TEXT);
  for (let text = child.nodeType === Node.TEXT_NODE ? child : texts.nextNode(); text; text = texts.nextNode()) {
    if (offset <= text.length) return getSelection().collapse(text, offset);
    offset -= text.length;
  }
  getSelection().collapse(child, 0);
}

/**
 * Finish the field or text box with the cursor in it. `finishMarks` closes text boxes and drawings.
 * Returns a function that puts the cursor back where it was.
 */
export function finishTyping({ container, ui, finishMarks }) {
  const field = document.activeElement;
  const box = field?.matches('.freeTextEditor .internal') && container.contains(field) && [...(ui?.getEditors(Number(field.closest('.page').dataset.pageNumber) - 1) ?? [])].find(({ div }) => div?.contains(field));
  if (box) {
    const caret = caretIn(field);
    finishMarks();
    return () => {
      if (!box.div?.isConnected) return; // Nothing was in it.
      box.enterInEditMode();
      if (caret) putCaret(box.editorDiv, caret);
    };
  }
  finishMarks();
  if (!field?.matches('.annotationLayer :is(textarea, input:not([type=checkbox], [type=radio], [type=button]))')) return () => {};
  const { selectionStart, selectionEnd } = field;
  // Not blur(): PDF.js takes a field that loses the cursor to nothing for a window that is put aside.
  container.focus({ preventScroll: true });
  return () => {
    if (!field.isConnected) return;
    field.focus({ preventScroll: true });
    if (selectionStart !== null) field.setSelectionRange(selectionStart, selectionEnd);
  };
}
