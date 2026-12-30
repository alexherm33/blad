// Checks that what was written can be read back, so "Saved" is never said of a file without the changes.
import { openPdf } from './pdf.js';

/** Whether there is anything in it that isn't in the file. Marks that were only looked at don't count. */
export function hasWork(storage) {
  const { map } = storage.serializable;
  for (const value of map?.values() ?? []) value?.bitmap?.close?.(); // A copy made for this look only.
  return Boolean(map?.size);
}

/** What a file has to contain: the number of new marks for each page, and what was filled in. */
export function marksIn(storage) {
  const added = new Map();
  const filled = new Map();
  for (const [key, value] of storage.serializable.map ?? []) {
    value?.bitmap?.close?.(); // A copy made for this look only.
    if (value?.annotationType && value.pageIndex !== undefined) {
      if (!value.id && !value.deleted) added.set(value.pageIndex, (added.get(value.pageIndex) ?? 0) + 1);
    } else if (['string', 'boolean'].includes(typeof value?.value)) {
      filled.set(key, value.value);
    }
  }
  return added.size || filled.size ? { added, filled } : null;
}

/** The boxes of a field that hold something. A field with several also has an entry for them together. */
export const boxesOf = (fields, name) => (fields?.get(name) ?? []).filter((field) => field.value !== undefined);

/** Whether this box says what was entered. A button keeps a state, not the value itself. */
function holds(field, value) {
  if (typeof value !== 'boolean') return String(field.value ?? '') === value;
  return value === (field.type === 'radiobutton' ? field.value === field.exportValues : field.value !== 'Off');
}

/** Null when nothing in it could tell: no new marks, and no field that differs from before. */
export async function readsBack(data, { added, filled }, { doc, password }) {
  const task = openPdf(data, { password });
  try {
    const copy = await task.promise;
    for (const [index, count] of added) {
      const [before, after] = await Promise.all([doc, copy].map(async (from) => (await from.getPage(index + 1)).getAnnotations()));
      const known = new Set(before.map(({ id }) => id));
      if (after.filter(({ id }) => !known.has(id)).length < count) return false;
    }
    // By name and place: a document that was written anew has other numbers.
    const [here, there] = filled.size ? await Promise.all([doc, copy].map((from) => from.getFieldObjects())) : [];
    const wanted = [...(here?.keys() ?? [])].flatMap((name) => boxesOf(here, name).flatMap((field, i) => {
      const value = filled.get(field.id);
      // What was there already proves nothing, and a password is never written to the file.
      return value === undefined || field.password || holds(field, value) ? [] : [{ name, i, value }];
    }));
    if (!wanted.length) return added.size ? true : null;
    // Scripts in a form may change how a value is written, so one that matches is enough.
    return wanted.some(({ name, i, value }) => {
      const field = boxesOf(there, name)[i];
      return Boolean(field) && holds(field, value);
    });
  } catch (error) {
    console.warn('The written file can’t be read back:', error.message);
    return false;
  } finally {
    await task.destroy();
  }
}
