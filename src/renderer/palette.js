// Everything Blad can do, under one key: Ctrl+K. It does nothing itself. The commands come from the documents and
// the window, and are the same ones as in the menus.
import { el } from './dom.js';
import { icon } from './icons.js';
import { readQuery, search } from './palette-match.mjs';

const KINDS = [
  { kind: 'all', sign: '', label: 'Everything' },
  { kind: 'commands', sign: '>', label: 'Commands' },
  { kind: 'open', sign: '@', label: 'Open documents' },
  { kind: 'pinned', sign: '*', label: 'Pinned' },
  { kind: 'bookmarks', sign: '#', label: 'Bookmarks' },
  { kind: 'page', sign: ':', label: 'Page' },
];
const EMPTY = {
  all: 'Nothing has that name.',
  commands: 'There is no such command.',
  open: 'No open document has that name.',
  pinned: 'No pinned document has that name.',
  bookmarks: 'This document has no such bookmark.',
  page: 'Type the number of a page.',
};

/**
 * `sources` gives the entries of a kind: { commands(), open(), pinned(), bookmarks(), recent(), page(text) }. An entry is
 * { id, label, about, key, icon, group, words, checked, disabled, weight, run }. `opening` and `closed` see to the keys.
 */
export function commandPalette({ blad, sources, remember, opening, closed }) {
  const input = el('input', { type: 'text', class: 'palette-input', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list', 'aria-autocomplete': 'list', 'aria-label': 'What do you want to do?', placeholder: 'What do you want to do?', autocomplete: 'off', spellcheck: 'false' });
  const list = el('ul', { id: 'palette-list', class: 'palette-list', role: 'listbox', 'aria-label': 'Results' });
  const none = el('p', { class: 'palette-none', role: 'status', hidden: true });
  const tabs = el('div', { class: 'palette-kinds', role: 'group', 'aria-label': 'Look in' }, ...KINDS.map(({ kind, sign, label }) => el('button', { type: 'button', dataset: { kind }, onclick: () => pick(sign) }, sign ? el('kbd', {}, sign) : null, label)));
  const dialog = el('dialog', { class: 'palette', 'aria-label': 'Commands' }, el('div', { class: 'palette-head' }, icon('find'), input), list, none, tabs);

  let shown = [];
  let at = 0;
  let pool = null;
  let used = {};
  let round = 0;

  function pick(sign) {
    input.value = sign + readQuery(input.value).query;
    input.focus();
    draw();
  }

  /** Gathered once each time it opens, so that typing stays quick. */
  async function entriesFor(kind) {
    if (kind === 'all') {
      const parts = await Promise.all(['commands', 'open', 'pinned', 'recent'].map(entriesFor));
      const known = new Set();
      return parts.flat().filter(({ path }) => !path || (!known.has(path) && known.add(path)));
    }
    pool[kind] ??= Promise.resolve(sources[kind]()).catch((error) => (console.error(error), []));
    return pool[kind];
  }

  async function draw() {
    const mine = ++round;
    const { kind, query } = readQuery(input.value);
    for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.dataset.kind === kind));
    let found;
    if (kind === 'page') found = sources.page(query);
    else {
      const all = await entriesFor(kind);
      if (mine !== round || !dialog.open) return;
      const free = !query && (kind === 'all' || kind === 'commands');
      // With nothing typed: what is used most, and then what fits the moment.
      if (free) {
        // The commands that are used most, then the documents, then the rest.
        const [commands, documents] = [search(all.filter((entry) => !entry.path && !entry.disabled), '', { used, limit: 200 }), all.filter((entry) => entry.path)];
        found = [...commands.slice(0, 7), ...documents.slice(0, 7), ...commands.slice(7)];
      } else found = search(all, query, { used });
      const number = kind === 'all' && /^\d{1,6}$/.test(query) ? sources.page(query) : [];
      found = [...number, ...found];
    }
    shown = found;
    at = Math.max(0, shown.findIndex((entry) => !entry.disabled));
    list.replaceChildren(...shown.map((entry, index) => row(entry, index)));
    none.hidden = shown.length > 0;
    none.textContent = none.hidden ? '' : (sources.hint?.(kind) ?? EMPTY[kind]);
    list.scrollTop = 0;
    mark();
  }

  function row(entry, index) {
    const { label, about, key, group, checked, disabled } = entry;
    const reason = typeof disabled === 'string' ? disabled : null;
    const node = el(
      'li',
      { id: `palette-${index}`, role: 'option', 'aria-disabled': disabled ? 'true' : null, 'aria-checked': checked === undefined ? null : String(Boolean(checked)) },
      icon(entry.icon ?? 'file'),
      el('span', { class: 'palette-words' }, el('span', { class: 'palette-label' }, label), reason || about ? el('small', {}, reason ?? about) : null),
      checked ? el('span', { class: 'palette-on' }, 'on') : null,
      el('span', { class: 'palette-group' }, group ?? ''),
      key ? el('kbd', {}, key) : null,
    );
    node.addEventListener('pointermove', () => at !== index && ((at = index), mark(false)));
    node.addEventListener('click', () => {
      at = index;
      choose();
    });
    return node;
  }

  function mark(scroll = true) {
    for (const [index, node] of [...list.children].entries()) node.setAttribute('aria-selected', String(index === at));
    const node = list.children[at];
    if (node) input.setAttribute('aria-activedescendant', node.id);
    else input.removeAttribute('aria-activedescendant');
    if (scroll) node?.scrollIntoView({ block: 'nearest' });
  }

  function choose() {
    const entry = shown[at];
    if (!entry || entry.disabled) return;
    if (entry.fill !== undefined) {
      input.value = entry.fill;
      return draw();
    }
    close();
    if (remember() && entry.id) blad.commands.use(entry.id);
    // The keys are back at the document by now, so that a selection or a tool is as it was.
    entry.run();
  }

  function close() {
    if (dialog.open) dialog.close();
    dialog.remove(); // Hidden, its field would keep the keys for a moment, and the next one pressed would be lost.
    finish(); // At once, so that what a command does with the keys comes after it.
  }
  function finish() {
    if (!pool) return;
    pool = null;
    round++;
    list.replaceChildren();
    closed();
  }
  dialog.addEventListener('close', () => dialog.open || close());
  dialog.addEventListener('click', (event) => event.target === dialog && close());
  input.addEventListener('input', draw);

  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    const { key } = event;
    if ((event.ctrlKey && key.toLowerCase() === 'k') || key === 'Escape') {
      event.preventDefault();
      return close();
    }
    if (key === 'Enter' && event.target === input && !event.isComposing) {
      event.preventDefault();
      return choose();
    }
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[key];
    // In the field these two are for the text, as long as there is any.
    const edge = !input.value && { Home: 0, End: shown.length - 1 }[key];
    if ((!step && typeof edge !== 'number') || !shown.length) return;
    event.preventDefault();
    if (typeof edge === 'number') at = edge;
    else if (Math.abs(step) === 1) at = (at + step + shown.length) % shown.length;
    else at = Math.max(0, Math.min(shown.length - 1, at + step));
    input.focus();
    mark();
  });

  return async function open(start = '') {
    if (dialog.open) return close();
    used = remember() ? await blad.commands.used() : {};
    if (document.querySelector('dialog[open]')) return;
    pool = {};
    input.value = start;
    opening();
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
    draw();
  };
}
