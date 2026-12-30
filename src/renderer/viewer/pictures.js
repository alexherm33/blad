// PDF.js takes a while to read a picture: when it is placed, and again after undo and redo. While
// the user is still choosing a file it even keeps an empty frame. None of these can be saved yet.
import { pdfjs } from './pdf.js';

/** The marks on the pages that will be a picture, but aren't one yet. */
export function unread(storage) {
  const waiting = [];
  for (const [, mark] of storage) {
    if (mark?.constructor?._editorType !== pdfjs.AnnotationEditorType.STAMP) continue;
    try {
      const copy = mark.serialize(false, {});
      if (!copy || copy.id || copy.deleted) continue; // Was in the file already.
      if (copy.bitmap) copy.bitmap.close();
      else waiting.push(mark);
    } catch {
      waiting.push(mark); // A drawing in SVG that isn't there yet.
    }
  }
  return waiting;
}

/** Wait until everything is read. False if that takes longer than `patience`. */
export async function allRead(storage, patience) {
  for (const start = performance.now(); unread(storage).length; ) {
    if (performance.now() - start > patience) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}

/** Let PDF.js collect the marks as if these weren't there. */
export function without(marks, collect) {
  for (const mark of marks) mark.serialize = () => null;
  try {
    return collect();
  } finally {
    for (const mark of marks) delete mark.serialize;
  }
}
