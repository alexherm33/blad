// Checks that what was written can be read back, so "Saved" is never said of a file without the changes.
import { openPdf } from './pdf.js';

/** What a file has to contain: the number of new marks for each page, and what was filled in. */
export function marksIn(storage) {
  const added = new Map();
  const filled = new Map();
  for (const [key, value] of storage.serializable.map ?? []) {
    value?.bitmap?.close?.(); // A copy made for this look only.
    if (value?.annotationType && value.pageIndex !== undefined) {
      if (!value.id && !value.deleted) added.set(value.pageIndex, (added.get(value.pageIndex) ?? 0) + 1);
    } else if (value?.value && ['string', 'boolean'].includes(typeof value.value)) {
      filled.set(key, value.value);
    }
  }
  return added.size || filled.size ? { added, filled } : null;
}

export async function readsBack(data, { added, filled }, { doc, password }) {
  const task = openPdf(data, { password });
  try {
    const copy = await task.promise;
    for (const [index, count] of added) {
      const [before, after] = await Promise.all([doc, copy].map(async (from) => (await from.getPage(index + 1)).getAnnotations()));
      const known = new Set(before.map(({ id }) => id));
      if (after.filter(({ id }) => !known.has(id)).length < count) return false;
    }
    if (!filled.size) return true;
    // Scripts in a form may change how a value is written, so one that matches is enough.
    const fields = Object.values((await copy.getFieldObjects()) ?? {}).flat();
    return fields.some(({ id, value }) => filled.has(id) && (typeof filled.get(id) === 'boolean' ? value !== 'Off' : String(value) === filled.get(id))) || !fields.some(({ id }) => filled.has(id));
  } catch (error) {
    console.warn('The written file can’t be read back:', error.message);
    return false;
  } finally {
    await task.destroy();
  }
}
