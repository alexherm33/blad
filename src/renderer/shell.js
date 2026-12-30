import { ask, el, isTyping } from './dom.js';
import { fillIcons, icon } from './icons.js';
import { arrangeFiles } from './combine.js';
import { chooseTheme, miniature, themeName, wear } from './themes.js';
import { moveScene } from './scenes.js';
import { closeTimer, startTimer } from './timer.js';

const { blad } = window;
const $ = (id) => document.getElementById(id);
const tabs = [];
let active = null;
let settings = await blad.getSettings();

fillIcons();

/* ---------- tabs ---------- */

function createTab(file) {
  const frame = el('iframe', { title: file.name });
  const name = el('button', { type: 'button', class: 'tab-name', role: 'tab' });
  const close = el('button', { type: 'button', class: 'tab-close' }, icon('close'));
  const tab = { file, frame, name, close, dirty: false, api: null, element: el('div', { class: 'tab', role: 'presentation' }, name, close) };
  name.addEventListener('click', () => {
    activate(tab);
    tab.api?.onShow(); // Also for the tab that was active already: the keys are for the document.
  });
  close.addEventListener('click', () => closeTab(tab));
  tab.element.addEventListener('auxclick', (event) => event.button === 1 && closeTab(tab));
  tabs.push(tab);
  $('tabs').append(tab.element);
  label(tab);
  activate(tab);
  frame.src = 'viewer/viewer.html';
  $('frames').append(frame);
  return tab;
}

function label(tab) {
  const { name, path } = tab.file;
  tab.name.textContent = name;
  tab.name.title = path ?? `${name} (not saved yet)`;
  tab.close.title = 'Close (Ctrl+W)';
  tab.close.setAttribute('aria-label', `Close ${name}${tab.dirty ? ', unsaved changes' : ''}`);
  tab.frame.title = name;
  tab.element.classList.toggle('dirty', tab.dirty);
}

function activate(tab) {
  if (active === tab) return;
  active?.api?.onHide();
  active = tab;
  for (const other of tabs) {
    const on = other === tab;
    other.element.classList.toggle('active', on);
    other.frame.classList.toggle('active', on);
    other.name.setAttribute('aria-selected', String(on));
  }
  $('home').hidden = Boolean(tab);
  if (tab) {
    $('home-button').removeAttribute('aria-current');
    tab.element.scrollIntoView({ inline: 'nearest' });
    tab.api?.onShow();
  } else {
    $('home-button').setAttribute('aria-current', 'page');
    drawRecents();
  }
}

/** Returns false when the user decides to keep the document open. */
async function settle(tab) {
  tab.api?.finishMark();
  await tab.api?.idle();
  if (!tab.dirty) return true;
  activate(tab);
  const answer = await ask({
    title: `Save changes to ${tab.file.name}?`,
    text: 'If you don’t save, your changes since the last save are lost.',
    buttons: [
      { label: 'Don’t save', value: 'discard', kind: 'danger' },
      { label: 'Cancel', value: null },
      { label: 'Save', value: 'save', kind: 'primary' },
    ],
  });
  if (answer === 'save') return tab.api.save();
  return answer === 'discard';
}

async function closeTab(tab) {
  if (tab.closing) return;
  tab.closing = true;
  const settled = await settle(tab).catch(() => false);
  tab.closing = false;
  if (!settled) return;
  dropTab(tab);
}

function dropTab(tab) {
  const index = tabs.indexOf(tab);
  if (index < 0) return;
  tabs.splice(index, 1);
  tab.api?.forget();
  tab.api?.destroy();
  tab.element.remove();
  tab.frame.remove();
  if (active === tab) {
    active = undefined; // Not null: that is the home screen, which has to be drawn again.
    activate(tabs[index] ?? tabs[index - 1] ?? null);
  }
}

function cycle(step) {
  if (!tabs.length) return;
  const index = tabs.indexOf(active);
  activate(tabs[(index + step + tabs.length) % tabs.length]);
}

/* ---------- opening ---------- */

/** Paths that are being read right now, so that an impatient second click doesn't open them again. */
const coming = new Set();

async function openPaths(paths) {
  for (const path of paths) {
    const key = path.toLowerCase();
    const open = tabs.find((tab) => tab.file.path?.toLowerCase() === key);
    if (open) activate(open);
    if (open || coming.has(key)) continue;
    coming.add(key);
    let file;
    try {
      file = await blad.readFile(path);
      if (file.ok) createTab(file);
    } finally {
      coming.delete(key);
    }
    if (file.ok) continue;
    const buttons = [{ label: 'OK', value: null, kind: 'primary' }];
    if (file.missing) buttons.unshift({ label: 'Remove from list', value: 'forget' });
    const answer = await ask({ title: `Can’t open ${file.name ?? 'this file'}`, text: file.message, buttons });
    if (answer === 'forget') {
      await blad.forgetRecent(path);
      drawRecents();
    }
  }
}

/** After a crash: offer back what was never saved. */
async function offerRecovery() {
  const copies = await blad.listRecovery();
  if (!copies.length) return;
  const answer = await ask({
    title: 'Blad stopped before your changes were saved',
    text: copies.length === 1 ? 'It kept a copy of this document:' : 'It kept copies of these documents:',
    content: el('ul', { class: 'copies' }, ...copies.map(({ name, savedAt }) => el('li', {}, el('strong', {}, name), el('span', {}, when(savedAt))))),
    buttons: [
      { label: copies.length === 1 ? 'Delete the copy' : 'Delete the copies', value: 'delete', kind: 'danger' },
      { label: 'Decide later', value: null },
      { label: 'Restore', value: 'restore', kind: 'primary' },
    ],
  });
  for (const { id, name } of answer ? copies : []) {
    try {
      if (answer === 'delete') await blad.removeRecovery(id);
      else {
        const { data, path, mtimeMs, page, scale } = await blad.readRecovery(id);
        createTab({ name, path, data, mtimeMs, view: { page, scale }, unsaved: true, recovery: id });
      }
    } catch (error) {
      console.error(error);
      await ask({ title: `Can’t restore ${name}`, text: error.message, buttons: [{ label: 'OK', value: null, kind: 'primary' }] });
    }
  }
}

/** One Windows dialog at a time, however often the button or the key is pressed. */
let picking = false;
async function pickFiles(options) {
  if (picking) return [];
  picking = true;
  try {
    return await blad.pickFiles(options);
  } finally {
    picking = false;
  }
}
const openPicker = async () => openPaths(await pickFiles({ title: 'Open a PDF', button: 'Open' }));

function openDropped(files) {
  const paths = [...files].map((file) => blad.pathOf(file)).filter((path) => /\.pdf$/i.test(path));
  if (paths.length) openPaths(paths);
  else ask({ title: 'That isn’t a PDF', text: 'Blad opens PDF files. To turn pictures into a PDF, use Combine files on the home screen.', buttons: [{ label: 'OK', value: null, kind: 'primary' }] });
}

async function combine() {
  const pick = () => pickFiles({ title: 'Choose PDFs and images', button: 'Add', images: true });
  const picked = await pick();
  if (!picked.length) return;
  const list = await arrangeFiles(picked, pick);
  if (!list) return;
  $('combine').disabled = true;
  try {
    const { mergeFiles } = await import('./viewer/pages.js');
    const { data, skipped } = await mergeFiles(list, askPassword);
    createTab({ name: 'Combined.pdf', path: null, data, unsaved: true });
    if (skipped.length) {
      ask({ title: 'Some files were left out', text: `These could not be read: ${skipped.join(', ')}.`, buttons: [{ label: 'OK', value: null, kind: 'primary' }] });
    }
  } catch (error) {
    console.error(error);
    ask({ title: 'Can’t combine these files', text: error.message, buttons: [{ label: 'OK', value: null, kind: 'primary' }] });
  } finally {
    $('combine').disabled = false;
  }
}

async function askPassword(name, wrong) {
  const input = el('input', { class: 'field', type: 'password', 'aria-label': 'Password', autocomplete: 'off' });
  const answer = await ask({
    title: `${name} is protected`,
    text: wrong ? 'That password is not right. Try again.' : 'Enter the password to use this file.',
    content: input,
    buttons: [
      { label: 'Skip this file', value: null },
      { label: 'Unlock', value: 'unlock', kind: 'primary' },
    ],
  });
  return answer ? input.value : null;
}

/* ---------- home ---------- */

const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

function when(stamp) {
  if (!stamp) return '';
  const date = new Date(stamp);
  const midnight = new Date().setHours(0, 0, 0, 0);
  if (stamp >= midnight) return `Today ${timeFormat.format(date)}`;
  if (stamp >= midnight - 86_400_000) return 'Yesterday';
  return dayFormat.format(date);
}

async function drawRecents() {
  const files = await blad.recents();
  $('recents').hidden = $('clear-recents').hidden = files.length === 0;
  $('no-recents').hidden = files.length > 0;
  $('recents').tBodies[0].replaceChildren(
    ...files.map((file) => {
      const open = el('button', { type: 'button', class: 'recent', title: file.path }, el('strong', {}, file.name), el('span', {}, file.dir));
      open.addEventListener('click', () => openPaths([file.path]));
      const forget = el('button', { type: 'button', class: 'forget', title: 'Remove from list', 'aria-label': `Remove ${file.name} from the list` }, icon('close'));
      forget.addEventListener('click', async () => {
        await blad.forgetRecent(file.path);
        drawRecents();
      });
      return el(
        'tr',
        {},
        el('td', {}, open),
        el('td', { class: 'stamp' }, file.pages ? `${file.page} / ${file.pages}` : ''),
        el('td', {}, when(file.opened)),
        el('td', {}, forget),
      );
    }),
  );
}

$('home-button').addEventListener('click', () => activate(null));
$('tabs').addEventListener('wheel', ({ deltaX, deltaY }) => ($('tabs').scrollLeft += deltaX || deltaY), { passive: true });
$('new-tab').addEventListener('click', openPicker);
$('open').addEventListener('click', openPicker);
$('combine').addEventListener('click', combine);
$('default-app').addEventListener('click', () => blad.openDefaultApps());
$('clear-recents').addEventListener('click', async () => {
  await blad.clearRecents();
  drawRecents();
});
$('theme').addEventListener('click', pickTheme);
showTheme();

function showTheme() {
  wear(document.documentElement, settings);
  const moves = settings.movingBackground !== false && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  moveScene(document.querySelector('.scene'), moves ? settings.theme : null);
  $('theme').replaceChildren(miniature(settings.theme), themeName(settings));
}

async function pickTheme() {
  await chooseTheme(settings, changeSettings);
  active?.api?.onShow();
}

function changeSettings(changes) {
  settings = { ...settings, ...changes };
  if ('theme' in changes || 'movingBackground' in changes) showTheme();
  blad.setSettings(changes);
  for (const tab of tabs) tab.api?.onSettings(settings);
}

/* ---------- printing ---------- */

async function print({ name, pages }) {
  const area = $('print-area');
  const images = pages.map(({ url }) => el('img', { src: url, alt: '' }));
  area.replaceChildren(...images.map((image) => el('div', {}, image)));
  try {
    await Promise.all(images.map((image) => image.decode()));
    // Chromium prints the frame that has the focus. Without this it would print the
    // toolbar and whatever is on screen instead of these sheets.
    document.activeElement?.blur();
    window.focus();
    area.focus();
    return await blad.print({ name, landscape: pages[0].width > pages[0].height });
  } finally {
    area.replaceChildren();
    active?.api?.onShow();
  }
}

/* ---------- keyboard, drag and drop, closing ---------- */

/** Shortcuts that belong to the window. Viewer frames forward their keys here first. */
function shortcut(event) {
  if (event.key === 'Escape' && closeTimer()) {
    event.preventDefault();
    event.stopPropagation(); // One thing at a time: not also the tool or the text under it.
    return true;
  }
  const ctrl = event.ctrlKey && !event.altKey;
  if (!ctrl) return false;
  const key = event.key.toLowerCase();
  if (key === 'o' || key === 't') openPicker();
  else if (key === 'w' || key === 'f4') active && closeTab(active);
  else if (key === 'tab' || key === 'pagedown' || key === 'pageup') cycle(key === 'pageup' || event.shiftKey ? -1 : 1);
  else if (/^[1-9]$/.test(key) && event.shiftKey) return false;
  else return false;
  event.preventDefault();
  return true;
}
window.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]')) return;
  if (isTyping(event.target) && !event.ctrlKey) return;
  // With the focus on a tab, Ctrl+S and the like are still meant for the document.
  if (!shortcut(event) && (event.ctrlKey || /^F\d+$/.test(event.key))) active?.api?.onKey(event);
});

const carriesFiles = (event) => event.dataTransfer?.types.includes('Files');
let dragging;
// Windows doesn't always say that a file was taken out of the window again, so the hint goes once the dragging stops.
window.addEventListener('dragover', (event) => {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  $('drop-hint').hidden = false;
  clearTimeout(dragging);
  dragging = setTimeout(() => ($('drop-hint').hidden = true), 700);
});
window.addEventListener('drop', (event) => {
  clearTimeout(dragging);
  $('drop-hint').hidden = true;
  if (!carriesFiles(event)) return;
  event.preventDefault();
  openDropped(event.dataTransfer.files);
});

let closing = false;
blad.onCloseRequest(async () => {
  if (closing) return;
  closing = true;
  try {
    for (const tab of [...tabs]) if (!(await settle(tab))) return;
    for (const tab of tabs) tab.api?.rememberView();
    await Promise.all(tabs.map((tab) => tab.api?.forget()));
    await blad.closeWindow();
  } finally {
    closing = false;
  }
});
blad.onOpenFiles(openPaths);
blad.onFullScreen((on) => {
  document.body.classList.toggle('fullscreen', on);
  active?.api?.onFullScreen(on);
});

/* ---------- what a document frame can ask of the window ---------- */

window.connectViewer = (frameWindow) => {
  const tab = tabs.find(({ frame }) => frame.contentWindow === frameWindow);
  frameWindow.addEventListener('pointerdown', closeTimer, true);
  return {
    file: tab.file,
    settings,
    blad,
    isActive: () => active === tab,
    ready(api) {
      tab.api = api;
      tab.file.data = null; // The frame has its own copy now.
      if (active === tab && !document.querySelector('dialog[open]')) api.onShow();
    },
    update(changes) {
      if ('dirty' in changes) tab.dirty = changes.dirty;
      if ('path' in changes) tab.file.path = changes.path;
      if ('name' in changes) tab.file.name = changes.name;
      label(tab);
    },
    close: () => dropTab(tab),
    openBytes: (name, data, password) => createTab({ name, path: null, data, password, unsaved: true }),
    openDropped,
    openPicker,
    pickFiles,
    shortcut,
    changeSettings,
    pickTheme,
    print,
  };
};

activate(null);
$('home').hidden = false;
$('home-button').setAttribute('aria-current', 'page');
await startTimer(() => active?.api?.onShow());
await drawRecents();
const asked = await blad.ready();
await offerRecovery();
openPaths(asked);
