// The documents that someone wants at hand, at the top of the home screen.
import { ask, el, isTyping } from './dom.js';
import { icon } from './icons.js';
import { Menu } from './menu.js';

const DRAG_TYPE = 'application/x-blad-pin';
/** Twice the width of a tile, so that it is sharp on a screen that enlarges everything. */
const PICTURE = 340;
/** Reading a bigger file only to draw its first page takes too long. */
const TOO_BIG = 150 * 1024 * 1024;
const SEARCH_FROM = 7;

/**
 * `settings` gives the settings of now and `change` changes them. `open` opens paths, `changed` tells that
 * something was pinned or let go, and `when` puts a time in words.
 */
export function pinnedSection({ blad, root, settings, change, open, changed, when }) {
  const $ = (id) => root.querySelector(`#${id}`);
  const list = $('pins');
  const search = $('pins-search');
  let entries = [];
  /** Per path: is it there, since when, and its picture. Kept, so that the list doesn't flicker. */
  const known = new Map();
  let round = 0;
  let drawing = false;
  const waiting = [];

  const nameOf = (entry) => entry.label ?? entry.name;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

  function sorted() {
    const { pinnedSort } = settings();
    if (pinnedSort === 'name') return [...entries].sort((a, b) => collator.compare(nameOf(a), nameOf(b)));
    if (pinnedSort === 'opened') return [...entries].sort((a, b) => (b.opened ?? 0) - (a.opened ?? 0));
    return entries;
  }

  function tile(entry) {
    const { path, name, dir, view, opened } = entry;
    const { there, picture, locked } = known.get(path) ?? {};
    const gone = there === false;
    const read = view?.page && view.pages ? view.page / view.pages : 0;
    const sheet = el('span', { class: 'pin-sheet', 'aria-hidden': 'true' }, picture ? el('img', { src: picture, alt: '', draggable: 'false' }) : icon('file'));
    if (read) sheet.append(el('i', { class: 'pin-read', style: `width: ${Math.round(read * 100)}%` }));
    const place = gone ? 'Not found' : view?.page ? (view.pages ? `${view.page} / ${view.pages}` : `Page ${view.page}`) : '';
    const words = [
      nameOf(entry),
      gone ? 'not found' : null,
      !gone && view?.page ? `page ${view.page}${view.pages ? ` of ${view.pages}, ${Math.round(read * 100)}% read` : ''}` : null,
      locked ? 'protected' : null,
      opened ? `last opened ${when(opened)}` : null,
    ];
    const main = el(
      'button',
      { type: 'button', class: 'pin-open', title: `${path}${opened ? `\nLast opened: ${when(opened)}` : ''}`, 'aria-label': words.filter(Boolean).join(', ') },
      sheet,
      el('span', { class: 'pin-words' }, el('strong', {}, nameOf(entry)), el('span', { class: 'pin-dir' }, dir)),
      el('span', { class: `pin-place${gone ? '' : ' stamp'}` }, place),
      el('span', { class: 'pin-opened' }, opened ? when(opened) : ''),
    );
    main.addEventListener('click', () => (known.get(path)?.there === false ? askWhere(entry) : open([path])));
    const unpin = el('button', { type: 'button', class: 'pin-off', title: 'Unpin', 'aria-label': `Unpin ${nameOf(entry)}` }, icon('pin'));
    unpin.addEventListener('click', () => letGo(entry));
    const node = el('li', { class: gone ? 'gone' : null, draggable: settings().pinnedSort === 'own' ? 'true' : null, dataset: { path } }, main, unpin);
    const openMenu = (x, y) => {
      menuEntry = entry;
      menu.openAt(x, y);
    };
    node.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const box = main.getBoundingClientRect();
      // The menu key has no place of its own.
      if (event.clientX || event.clientY) openMenu(event.clientX, event.clientY);
      else openMenu(box.left + 20, box.top + 20);
    });
    node.addEventListener('keydown', (event) => {
      if (event.key === 'Delete') letGo(entry);
      else if (event.key === 'F2') rename(entry);
      else if (event.altKey && ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'].includes(event.key)) move(entry, /Up|Left/.test(event.key) ? -1 : 1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    return node;
  }

  /* ---------- drawing ---------- */

  /** The tile that is on its way to another place. */
  let dragged = null;

  function paint() {
    const { showPinned, pinnedOpen, pinnedLayout, pinnedSort } = settings();
    root.hidden = !showPinned || !entries.length;
    if (root.hidden) return;
    $('pins-toggle').setAttribute('aria-expanded', String(pinnedOpen));
    $('pins-body').hidden = $('pins-tools').hidden = !pinnedOpen;
    list.className = `pins ${pinnedLayout}`;
    $('pins-sort').value = pinnedSort;
    const other = pinnedLayout === 'grid' ? 'list' : 'grid';
    const words = other === 'list' ? 'Show as a list' : 'Show with pictures';
    const layout = $('pins-layout');
    layout.replaceChildren(icon(other));
    layout.title = words;
    layout.setAttribute('aria-label', words);
    search.hidden = entries.length < SEARCH_FROM;
    if (search.hidden) search.value = '';
    const wanted = search.value.trim().toLocaleLowerCase();
    const shown = sorted().filter((entry) => !wanted || `${nameOf(entry)} ${entry.name}`.toLocaleLowerCase().includes(wanted));
    const held = document.activeElement?.closest('#pins li')?.dataset.path;
    list.replaceChildren(...shown.map(tile));
    $('pins-none').hidden = shown.length > 0;
    if (held) list.querySelector(`li[data-path="${CSS.escape(held)}"] .pin-open`)?.focus({ preventScroll: true });
  }

  function repaint(path) {
    const entry = entries.find((other) => other.path === path);
    const old = [...list.children].find((node) => node.dataset.path === path);
    if (!entry || !old || old === dragged) return;
    const had = old.contains(document.activeElement);
    const fresh = tile(entry);
    old.replaceWith(fresh);
    if (had) fresh.querySelector('.pin-open').focus({ preventScroll: true });
  }

  /** The list is there at once. Whether the files are still there comes after, each when it is known. */
  async function draw() {
    const mine = ++round;
    entries = await blad.pins.list();
    if (mine !== round) return;
    for (const path of [...known.keys()]) if (!entries.some((entry) => entry.path === path)) forget(path);
    paint();
    if (root.hidden || !settings().pinnedOpen) return;
    waiting.length = 0;
    await Promise.all(entries.map((entry) => look(entry, mine)));
  }

  function forget(path) {
    URL.revokeObjectURL(known.get(path)?.picture);
    known.delete(path);
  }

  async function look({ path }, mine) {
    const { there, mtimeMs, size } = await blad.pins.look(path);
    if (mine !== round) return;
    const before = known.get(path);
    if (before && before.there === there && before.mtimeMs === mtimeMs && (before.picture || before.tried) && settings().pinnedPreviews) return;
    URL.revokeObjectURL(before?.picture);
    const now = { there, mtimeMs, size };
    known.set(path, now);
    if (there && settings().pinnedPreviews && settings().pinnedLayout === 'grid') {
      const data = await blad.thumbnail.get(path, mtimeMs);
      if (data) now.picture = URL.createObjectURL(new Blob([data], { type: 'image/webp' }));
      else waiting.push(path);
    }
    if (mine !== round) return;
    if (before?.there !== there || before?.picture || now.picture) repaint(path);
    makePictures();
  }

  /** One at a time, and only while the home screen is on view. */
  async function makePictures() {
    if (drawing) return;
    drawing = true;
    try {
      while (waiting.length && root.checkVisibility()) {
        const path = waiting.shift();
        const now = known.get(path);
        if (!now?.there || now.picture || now.tried) continue;
        now.tried = true;
        if (now.size > TOO_BIG) continue;
        const data = await firstPage(path, now).catch((error) => console.warn('No picture for a pinned document:', error.message));
        if (!data || known.get(path) !== now || !settings().pinnedPreviews) continue;
        await blad.thumbnail.set(path, now.mtimeMs, data);
        now.picture = URL.createObjectURL(new Blob([data], { type: 'image/webp' }));
        repaint(path);
      }
    } finally {
      drawing = false;
    }
  }

  /** What is in a protected document stays there: that gets no picture. */
  async function firstPage(path, now) {
    const file = await blad.readFile(path, { remember: false });
    if (!file.ok) return null;
    const { openPdf } = await import('./viewer/pdf.js');
    const task = openPdf(file.data);
    task.onPassword = () => {
      now.locked = true;
      task.destroy();
    };
    try {
      const doc = await task.promise;
      const page = await doc.getPage(1);
      const { width } = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PICTURE / width });
      const canvas = el('canvas', { width: PICTURE, height: Math.min(Math.ceil(viewport.height), PICTURE * 1.5) });
      await page.render({ canvas, viewport }).promise;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85));
      return blob && new Uint8Array(await blob.arrayBuffer());
    } catch (error) {
      if (now.locked) return null;
      throw error;
    } finally {
      await task.destroy();
    }
  }

  /* ---------- what can be done with one ---------- */

  let menuEntry = null;
  const menu = new Menu(() => {
    const at = entries.indexOf(menuEntry);
    const gone = known.get(menuEntry.path)?.there === false;
    const still = settings().pinnedSort !== 'own' ? 'Choose “Own order” to move them.' : false;
    return [
      gone ? { label: 'Show where it is…', run: () => locate(menuEntry) } : { label: 'Open', run: () => open([menuEntry.path]) },
      { label: 'Another name here…', key: 'F2', run: () => rename(menuEntry) },
      { label: 'Show in folder', disabled: gone && 'The file isn’t there.', run: () => blad.showInFolder(menuEntry.path) },
      '-',
      { label: 'Move forward', key: 'Alt+←', disabled: still || at === 0, run: () => move(menuEntry, -1) },
      { label: 'Move back', key: 'Alt+→', disabled: still || at === entries.length - 1, run: () => move(menuEntry, 1) },
      '-',
      { label: 'Unpin', key: 'Del', run: () => letGo(menuEntry) },
    ];
  });

  async function letGo(entry) {
    const at = [...list.children].findIndex((node) => node.dataset.path === entry.path);
    await blad.pins.remove(entry.path);
    await changed();
    (list.children[Math.min(at, list.children.length - 1)]?.querySelector('.pin-open') ?? null)?.focus();
  }

  /** Only in Blad. The file keeps its own name. */
  async function rename(entry) {
    const input = el('input', { class: 'field', type: 'text', 'aria-label': 'Name on the home screen', value: nameOf(entry), maxlength: '200', autocomplete: 'off' });
    const answer = await ask({
      title: 'Name on the home screen',
      text: `The file itself keeps its name: ${entry.name}`,
      content: input,
      buttons: [{ label: 'Cancel', value: null }, entry.label ? { label: 'Use the file name', value: 'file' } : null, { label: 'Change', value: 'name', kind: 'primary' }].filter(Boolean),
    });
    if (!answer) return;
    const name = input.value.trim();
    await blad.pins.rename(entry.path, answer === 'name' && name !== entry.name ? name : null);
    draw();
  }

  async function askWhere(entry) {
    const answer = await ask({
      title: `${nameOf(entry)} isn’t there any more`,
      text: `It may have been moved, renamed or deleted, or its drive isn’t connected. It was here: ${entry.path}`,
      buttons: [{ label: 'Unpin', value: 'unpin' }, { label: 'Try again', value: 'again' }, { label: 'Show where it is…', value: 'locate', kind: 'primary' }],
    });
    if (answer === 'unpin') letGo(entry);
    if (answer === 'locate') locate(entry);
    if (answer === 'again') {
      known.delete(entry.path);
      draw();
    }
  }

  async function locate(entry) {
    if (await blad.locate(entry.path)) await changed();
  }

  async function move(entry, step) {
    if (settings().pinnedSort !== 'own') return;
    const at = entries.indexOf(entry);
    const to = at + step;
    if (at < 0 || to < 0 || to >= entries.length) return;
    entries.splice(to, 0, entries.splice(at, 1)[0]);
    paint();
    list.querySelector(`li[data-path="${CSS.escape(entry.path)}"] .pin-open`)?.focus();
    await blad.pins.order(entries.map(({ path }) => path));
  }

  /* ---------- dragging ---------- */

  list.addEventListener('dragstart', (event) => {
    dragged = event.target.closest?.('li');
    if (!dragged) return;
    event.dataTransfer.setData(DRAG_TYPE, dragged.dataset.path);
    event.dataTransfer.effectAllowed = 'move';
    dragged.classList.add('dragged');
  });
  /** Before which tile it would land: null is the end. */
  function landing({ clientX, clientY }) {
    const grid = settings().pinnedLayout === 'grid';
    return [...list.children].find((node) => {
      const box = node.getBoundingClientRect();
      if (clientY > box.bottom) return false;
      return grid ? clientY < box.top || clientX < box.left + box.width / 2 : clientY < box.top + box.height / 2;
    }) ?? null;
  }
  list.addEventListener('dragover', (event) => {
    if (!dragged || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    const before = landing(event);
    for (const node of list.children) node.classList.toggle('before', node === before);
    list.classList.toggle('at-end', !before);
  });
  const endDrag = () => {
    const path = dragged?.dataset.path;
    dragged?.classList.remove('dragged');
    dragged = null;
    if (path) repaint(path); // What changed meanwhile.
    for (const node of list.children) node.classList.remove('before');
    list.classList.remove('at-end');
  };
  list.addEventListener('dragend', endDrag);
  list.addEventListener('drop', async (event) => {
    if (!dragged) return;
    event.preventDefault();
    const before = landing(event)?.dataset.path;
    const { path } = dragged.dataset;
    endDrag();
    if (before === path) return;
    const entry = entries.splice(entries.findIndex((other) => other.path === path), 1)[0];
    const to = before ? entries.findIndex((other) => other.path === before) : entries.length;
    entries.splice(to, 0, entry);
    paint();
    await blad.pins.order(entries.map((other) => other.path));
  });

  /* ---------- the head ---------- */

  $('pins-toggle').addEventListener('click', () => change({ pinnedOpen: !settings().pinnedOpen }));
  $('pins-sort').addEventListener('change', ({ target }) => change({ pinnedSort: target.value }));
  $('pins-layout').addEventListener('click', () => change({ pinnedLayout: settings().pinnedLayout === 'grid' ? 'list' : 'grid' }));
  $('pins-all').addEventListener('click', () => open(sorted().filter(({ path }) => known.get(path)?.there !== false).map(({ path }) => path)));
  search.addEventListener('input', paint);
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !search.value || !isTyping(event.target)) return;
    search.value = '';
    paint();
  });

  return {
    draw,
    /** Previews were turned off, or cleared. */
    forgetPictures() {
      for (const path of [...known.keys()]) forget(path);
    },
  };
}
