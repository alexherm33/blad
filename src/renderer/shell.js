import { ask, el, isTyping } from './dom.js';
import { fillIcons, icon } from './icons.js';
import { arrangeFiles } from './combine.js';
import { folderSearch } from './folder-dialog.js';
import { fraction, watchDivider } from './divider.js';
import { chooseTheme, miniature, themeName, wear } from './themes.js';
import { moveScene } from './scenes.js';
import { closeTimer, startTimer } from './timer.js';
import { startUpdates } from './updates.js';

const { blad } = window;
const $ = (id) => document.getElementById(id);
const tabs = [];
let active = null;
/** Two documents side by side: { left, right, last }, or null. `active` has the keys, `last` is its half. */
let split = null;
/** Narrower than this, only the document in use is shown. */
const roomy = matchMedia('(min-width: 760px)');
/** Set while Tab is down: then it is the user who moves the keys to another frame. */
let tabbing = false;
/** Counts the times the user went to a tab. Opening files doesn't take someone away from the tab they chose meanwhile. */
let choices = 0;
let settings = await blad.getSettings();

fillIcons();

/* ---------- tabs ---------- */

/** The keys are for the document on screen, unless the window asks something. */
const giveKeys = () => active?.api?.onShow();

function createTab(file, { show = true, at = tabs.length } = {}) {
  const frame = el('iframe', { title: file.name });
  const name = el('button', { type: 'button', class: 'tab-name', role: 'tab' });
  const close = el('button', { type: 'button', class: 'tab-close' }, icon('close'));
  const tab = { file, frame, name, close, dirty: false, api: null, element: el('div', { class: 'tab', role: 'presentation' }, name, close) };
  tab.arrived = new Promise((resolve) => (tab.arrive = resolve)); // When the frame can be asked things.
  name.addEventListener('click', () => {
    choose(tab);
    giveKeys(); // Also for the tab that was active already.
  });
  close.addEventListener('click', () => closeTab(tab));
  tab.element.addEventListener('auxclick', (event) => event.button === 1 && closeTab(tab));
  $('tabs').insertBefore(tab.element, tabs[at]?.element ?? null);
  tabs.splice(at, 0, tab);
  label(tab);
  if (show) activate(tab);
  else layout();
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

function choose(tab) {
  choices++;
  activate(tab);
}

const inPair = (tab) => Boolean(split) && (tab === split.left || tab === split.right);
const partner = (tab) => (tab === split.left ? split.right : split.left);

/** `aside` shows a document on its own without giving it a half, for a question about it. */
function activate(tab, { keys = true, aside = false } = {}) {
  if (active === tab) return;
  const old = active;
  if (split && tab && !aside && !inPair(tab)) split[split.last] = tab; // A third document takes the half that was in use.
  // From one half to the other nothing is put away, so tools and half-written text stay. Only the menus close.
  if (inPair(tab) && inPair(old)) {
    old.api?.closeMenus();
    old.api?.leaveField();
  } else for (const left of new Set([old, ...(split && !inPair(tab) ? [split.left, split.right] : [])])) left?.api?.onHide();
  active = tab;
  layout();
  // Full screen shows the document in use, so that goes along. Or F6 would leave the other one stuck in it.
  if (document.body.classList.contains('fullscreen')) {
    old?.api?.onFullScreen(false);
    tab?.api?.onFullScreen(true);
    // The home screen has nothing to show there, and no way back.
    if (!tab) blad.setFullScreen(false);
  }
  $('home').hidden = Boolean(tab);
  if (tab) {
    $('home-button').removeAttribute('aria-current');
    tab.element.scrollIntoView({ inline: 'nearest' });
    if (keys) tab.api?.onShow();
  } else {
    $('home-button').setAttribute('aria-current', 'page');
    drawRecents();
  }
}

/** Put every document in its place. */
function layout() {
  const full = document.body.classList.contains('fullscreen');
  if (inPair(active)) split.last = active === split.left ? 'left' : 'right';
  const beside = inPair(active) && roomy.matches && !full;
  for (const tab of tabs) {
    const on = tab === active;
    const shown = beside && !on && inPair(tab);
    // A half keeps its width while it is out of sight, so that its pages aren't fitted again for nothing.
    const side = inPair(tab) && roomy.matches && !(full && on) ? (tab === split.left ? 'left' : 'right') : null;
    if (side) tab.frame.dataset.side = side;
    else delete tab.frame.dataset.side;
    tab.element.classList.toggle('active', on);
    tab.element.classList.toggle('shown', shown);
    tab.frame.classList.toggle('active', on);
    tab.frame.classList.toggle('shown', shown);
    tab.name.setAttribute('aria-selected', String(on));
    if (shown) tab.name.setAttribute('aria-description', 'shown beside it');
    else tab.name.removeAttribute('aria-description');
  }
  $('divider').hidden = !beside;
  if (beside) $('frames').dataset.active = split.last;
  else delete $('frames').dataset.active;
  divider.tell();
}

/* ---------- side by side ---------- */

const divider = watchDivider({
  bar: $('divider'),
  frames: $('frames'),
  at: settings.splitAt,
  save: (splitAt) => {
    settings = { ...settings, splitAt: fraction(splitAt) };
    blad.setSettings({ splitAt: settings.splitAt });
  },
  done: () => giveKeys(),
});
roomy.addEventListener('change', layout);

/** A click or Tab in the other half. The keys follow it, and what was clicked keeps them. */
function take(tab) {
  if (!tab.frame.classList.contains('shown')) return;
  choices++;
  activate(tab, { keys: false });
  tab.frame.contentWindow.focus(); // Some tools keep a press from moving the focus.
}

/** The keyboard arrived in the other half. Unless the user brought it there, it goes back. */
function arrived(tab) {
  if (!tab.frame.classList.contains('shown')) return;
  if (tabbing) take(tab);
  else active.frame.contentWindow.focus();
}

function startSplit(left, right) {
  if (left === right || !tabs.includes(left) || !tabs.includes(right)) return;
  if (split) endSplit(left);
  split = { left, right, last: 'left' };
  choices++;
  activate(right);
  layout(); // Also when it was the one in use already.
  giveKeys();
}

/** `stays` gets the whole window. */
function endSplit(stays) {
  const other = inPair(stays) ? partner(stays) : null;
  split = null;
  other?.api?.onHide();
  layout();
}

function swapSides() {
  if (!inPair(active)) return;
  split = { left: split.right, right: split.left, last: split.last === 'left' ? 'right' : 'left' };
  layout();
  giveKeys();
}

function otherHalf() {
  if (!inPair(active)) return;
  choose(partner(active));
  giveKeys();
}

async function sideBySide() {
  const left = active;
  if (!left || document.body.classList.contains('fullscreen')) return;
  if (inPair(left)) {
    endSplit(left);
    giveKeys();
    return;
  }
  const others = tabs.filter((tab) => tab !== left);
  let picked = null;
  if (others.length) {
    const list = el('ul', { class: 'choices' }, ...others.map((tab, index) => {
      const button = el('button', { type: 'button', title: tab.file.path ?? `${tab.file.name} (not saved yet)`, autofocus: index === 0 }, el('span', {}, tab.file.name));
      if (tab.dirty) button.append(el('i', { 'aria-hidden': 'true' }), el('span', { class: 'sr' }, ', unsaved changes'));
      button.addEventListener('click', () => {
        picked = tab;
        button.closest('dialog').close();
      });
      return el('li', {}, button);
    }));
    const answer = await ask({
      title: 'Which PDF goes on the right?',
      content: list,
      buttons: [{ label: 'Cancel', value: null }, { label: 'Open another PDF…', value: 'open' }],
    });
    if (picked) return startSplit(left, picked);
    if (answer !== 'open') return giveKeys();
  }
  const paths = await pickFiles({ title: 'Open a PDF', button: 'Open' });
  if (!paths.length) return giveKeys();
  await openPaths(paths, (right) => startSplit(left, right));
  giveKeys();
}

/** Ask something, and give the keys back to the document afterwards. */
async function askHere(question) {
  const answer = await ask(question);
  giveKeys();
  return answer;
}

/** Wait until the document has finished what it was doing. It may have a question that nobody has seen yet. */
async function idle(tab) {
  let done = false;
  const waiting = Promise.resolve(tab.api?.idle()).then(() => (done = true));
  while (!done) {
    await Promise.race([waiting, new Promise((resolve) => setTimeout(resolve, 250))]);
    if (!done && tab.api.isAsking()) activate(tab, { aside: true });
  }
}

/** Resolves with false when the user decides to keep the document open, and with true when nothing had to be asked. Asks once, also when the window is closed meanwhile. */
const settle = (tab) => (tab.settling ??= settleNow(tab).finally(() => (tab.settling = null)));

async function settleNow(tab) {
  tab.api?.finishMark();
  await idle(tab);
  if (!tab.dirty) return true;
  activate(tab, { aside: true });
  const answer = await ask({
    title: `Save changes to ${tab.file.name}?`,
    text: 'If you don’t save, your changes since the last save are lost.',
    buttons: [
      { label: 'Don’t save', value: 'discard', kind: 'danger' },
      { label: 'Cancel', value: null },
      { label: 'Save', value: 'save', kind: 'primary' },
    ],
  });
  if (answer === 'save') {
    if (!(await tab.api.save())) return false;
    const rest = await settleNow(tab); // Something may have been added while it was being written.
    return rest === true ? 'saved' : rest;
  }
  if (answer === 'discard') return 'discard';
  giveKeys();
  return false;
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
  // Without one of the two there is no pair. A third document that goes leaves the pair as it was.
  let next = split?.[split.last];
  if (inPair(tab)) {
    next = partner(tab);
    split = null;
  }
  tabs.splice(index, 1);
  tab.api?.forget();
  tab.api?.destroy();
  tab.element.remove();
  tab.frame.remove();
  if (active === tab) {
    active = undefined; // Not null: that is the home screen, which has to be drawn again.
    activate(next ?? tabs[index] ?? tabs[index - 1] ?? null);
  } else {
    layout();
    giveKeys(); // The button that was clicked is gone.
  }
}

function cycle(step) {
  if (!tabs.length) return;
  const index = tabs.indexOf(active);
  if (index < 0) choose(tabs.at(step < 0 ? -1 : 0)); // From the home screen.
  else choose(tabs[(index + step + tabs.length) % tabs.length]);
}

/* ---------- opening ---------- */

/** Paths that are being read right now, so that an impatient second click doesn't open them again. */
const coming = new Set();

/** `land` gets the tab of the first file, which then isn't shown the usual way. */
async function openPaths(paths, land) {
  const before = choices;
  for (const [index, path] of paths.entries()) {
    const key = path.toLowerCase();
    const isIt = (tab) => tab.file.path?.toLowerCase() === key;
    const open = tabs.find(isIt);
    if (open && !land && choices === before) activate(open);
    if (coming.has(key)) continue;
    coming.add(key);
    let file;
    try {
      file = await blad.readFile(path);
      const now = tabs.find(isIt);
      if (file.ok && now) await refresh(now, file);
      else if (file.ok) createTab(file, { show: !land && choices === before });
    } finally {
      coming.delete(key);
    }
    const got = tabs.find(isIt);
    if (land && !index && got && choices === before) land(got);
    if (file.ok || open) continue;
    const buttons = [{ label: 'OK', value: null, kind: 'primary' }];
    if (file.missing) buttons.unshift({ label: 'Remove from list', value: 'forget' });
    const answer = await askHere({ title: `Can’t open ${file.name ?? 'this file'}`, text: file.message, buttons });
    if (answer === 'forget') {
      await blad.forgetRecent(path);
      drawRecents();
    }
  }
}

/** Someone opens a file that is open already. If another program wrote it since, show what is in it now. */
async function refresh(tab, file) {
  if (!tab.file.mtimeMs || Math.abs(file.mtimeMs - tab.file.mtimeMs) <= 1 || tab.closing) return;
  tab.api?.finishMark();
  await idle(tab);
  if (Math.abs(file.mtimeMs - tab.file.mtimeMs) <= 1 || !tabs.includes(tab)) return; // It was Blad itself.
  if (tab.dirty) {
    await askHere({
      title: `${tab.file.name} was changed by another program`,
      text: 'You still see the version with your own unsaved changes. When you save it, you can choose to keep both.',
      buttons: [{ label: 'OK', value: null, kind: 'primary' }],
    });
    return;
  }
  const at = tabs.indexOf(tab);
  const show = active === tab;
  const fresh = createTab(file, { show: false, at: at + 1 });
  if (inPair(tab)) split[tab === split.left ? 'left' : 'right'] = fresh; // It keeps its half.
  if (show) activate(fresh);
  dropTab(tab);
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
      await askHere({ title: `Can’t restore ${name}`, text: error.message, buttons: [{ label: 'OK', value: null, kind: 'primary' }] });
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
  else askHere({ title: 'That isn’t a PDF', text: 'Blad opens PDF files. To turn pictures into a PDF, use Combine files on the home screen.', buttons: [{ label: 'OK', value: null, kind: 'primary' }] });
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
      askHere({ title: 'Some files were left out', text: `These could not be read: ${skipped.join(', ')}.`, buttons: [{ label: 'OK', value: null, kind: 'primary' }] });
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

/* ---------- search a folder ---------- */

const openSearch = folderSearch({ blad, open: openFound, closed: () => giveKeys() });

/** `words` come from the find bar of a document. */
function searchFolder(words) {
  if (document.querySelector('dialog[open]')) return;
  // The window has nothing to show over one page on the whole screen.
  if (document.body.classList.contains('fullscreen')) blad.setFullScreen(false);
  openSearch(words);
}

/** Open the file of a result like any other file, and show the words there. */
async function openFound({ path, ...found }) {
  await openPaths([path]);
  const tab = tabs.find((other) => other.file.path?.toLowerCase() === path.toLowerCase());
  if (!tab) return giveKeys(); // It could not be opened, and the user was told.
  await tab.arrived;
  await tab.api.showFound(found);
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

$('home-button').addEventListener('click', () => choose(null));
// The tab on screen stays in sight when the window gets smaller.
new ResizeObserver(() => active?.element.scrollIntoView({ inline: 'nearest' })).observe($('tabs'));
// A menu in the document only closes by itself for a click in the document.
window.addEventListener('pointerdown', () => active?.api?.closeMenus(), { capture: true });
$('tabs').addEventListener('wheel', ({ deltaX, deltaY }) => ($('tabs').scrollLeft += deltaX || deltaY), { passive: true });
$('new-tab').addEventListener('click', openPicker);
$('open').addEventListener('click', openPicker);
$('combine').addEventListener('click', combine);
$('search-folder').addEventListener('click', () => searchFolder());
$('default-app').addEventListener('click', () => blad.openDefaultApps());
$('clear-recents').addEventListener('click', async () => {
  await blad.clearRecents();
  drawRecents();
});
$('theme').addEventListener('click', pickTheme);
const stillness = matchMedia('(prefers-reduced-motion: reduce)');
stillness.addEventListener('change', showTheme);
showTheme();

function showTheme() {
  wear(document.documentElement, settings);
  const moves = settings.movingBackground !== false && !stillness.matches;
  moveScene(document.querySelector('.scene'), moves ? settings.theme : null);
  $('theme').replaceChildren(miniature(settings.theme), themeName(settings));
}

async function pickTheme() {
  await chooseTheme(settings, changeSettings);
  giveKeys();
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
  // A sheet is a picture of a page, or for an XFA form the page itself.
  const sheets = pages.map(({ url, node }) => (node ? document.adoptNode(node) : el('img', { src: url, alt: '' })));
  area.replaceChildren(...sheets.map((sheet) => el('div', {}, sheet)));
  const { css, fonts = [] } = pages[0];
  if (css) area.firstChild.prepend(el('style', {}, css));
  const lent = fonts.filter((font) => !document.fonts.has(font));
  try {
    for (const font of lent) document.fonts.add(font);
    await Promise.all(sheets.filter((sheet) => sheet.matches('img')).map((image) => image.decode()));
    // A picture inside a form that can't be read is left out, as on screen.
    await Promise.all([...area.querySelectorAll('svg img')].map((image) => image.decode().catch(() => {})));
    // Chromium prints the frame that has the focus. Without this it would print the
    // toolbar and whatever is on screen instead of these sheets.
    document.activeElement?.blur();
    window.focus();
    area.focus();
    return await blad.print({ name, landscape: pages[0].width > pages[0].height });
  } finally {
    area.replaceChildren();
    for (const font of lent) document.fonts.delete(font);
    giveKeys();
  }
}

/** Turn a sheet into a PDF. Its title becomes that of the PDF. */
async function toPdf(sheet, title) {
  const area = $('print-area');
  const { title: before } = document;
  area.replaceChildren(document.adoptNode(sheet));
  document.title = title;
  try {
    await Promise.all([...sheet.querySelectorAll('img')].map((image) => image.decode()));
    return await blad.toPdf();
  } finally {
    area.replaceChildren();
    document.title = before;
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
  if ((event.key === 'F6' || event.key === 'F8') && !event.ctrlKey && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    if (!event.repeat) (event.key === 'F8' ? sideBySide : otherHalf)();
    return true;
  }
  const ctrl = event.ctrlKey && !event.altKey;
  if (!ctrl) return false;
  const key = event.key.toLowerCase();
  if (key === 'f' && event.shiftKey) searchFolder();
  else if (key === 'o' || key === 't') openPicker();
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

/** Ask about every unsaved document. Resolves with false when the user wants to stay. */
async function settleAll() {
  // Again after every question: while one document is being saved, someone may go on in another.
  const given = new Set();
  for (let asked = true; asked; ) {
    asked = false;
    for (const tab of [...tabs]) {
      if (given.has(tab)) continue;
      const answer = await settle(tab);
      if (!answer) return false;
      if (answer === 'discard') given.add(tab);
      asked ||= answer !== true;
    }
  }
  return true;
}

let closing = false;
/** Close the window, if `last` still agrees after the questions. It gets the files that are open. One at a time. */
async function closeAll(last) {
  if (closing) return;
  closing = true;
  try {
    if (!(await settleAll())) return;
    if (last && !(await last(tabs.map((tab) => tab.file.path).filter(Boolean)))) return;
    for (const tab of tabs) tab.api?.rememberView();
    await Promise.all(tabs.map((tab) => tab.api?.forget()));
    await blad.closeWindow();
  } finally {
    closing = false;
  }
}
blad.onCloseRequest(() => closeAll());
blad.onOpenFiles(openPaths);
blad.onFullScreen((on) => {
  document.body.classList.toggle('fullscreen', on);
  layout();
  active?.api?.onFullScreen(on);
});

const trackTab = (target) => {
  for (const type of ['keydown', 'keyup']) target.addEventListener(type, (event) => event.key === 'Tab' && (tabbing = type === 'keydown' && !event.ctrlKey), true);
  target.addEventListener('pointerdown', () => (tabbing = false), true);
};
trackTab(window);

/* ---------- what a document frame can ask of the window ---------- */

window.connectViewer = (frameWindow) => {
  const tab = tabs.find(({ frame }) => frame.contentWindow === frameWindow);
  frameWindow.addEventListener('pointerdown', closeTimer, true);
  frameWindow.addEventListener('pointerdown', () => take(tab), true);
  // Something dropped on a half is meant for that one, as a click is: its keys undo a picture, and a PDF takes its place.
  frameWindow.addEventListener('drop', () => take(tab), true);
  frameWindow.addEventListener('focus', () => arrived(tab), true);
  trackTab(frameWindow);
  return {
    file: tab.file,
    settings,
    blad,
    isActive: () => active === tab,
    /** On screen next to the document that has the keys. */
    isBeside: () => tab.frame.classList.contains('shown'),
    isSplit: () => inPair(tab),
    isFullScreen: () => document.body.classList.contains('fullscreen'),
    sideBySide,
    swapSides,
    /** The window itself has a question open. */
    isAsking: () => Boolean(document.querySelector('dialog[open]')),
    /** What is open in the other tabs. */
    otherPaths: ({ unsaved = false } = {}) => tabs.filter((other) => other !== tab && other.file.path && (!unsaved || other.dirty)).map((other) => other.file.path),
    ready(api) {
      tab.api = api;
      tab.arrive();
      tab.file.data = null; // The frame has its own copy now.
      if (active === tab) api.onShow();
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
    searchFolder,
    pickFiles,
    shortcut,
    changeSettings,
    pickTheme,
    print,
    toPdf,
    /** Open a file that was just written. A tab that still shows what was in it before makes way. */
    openWritten(path) {
      const old = tabs.find((other) => other !== tab && !other.dirty && other.file.path?.toLowerCase() === path.toLowerCase());
      if (old) dropTab(old);
      return openPaths([path]);
    },
  };
};

activate(null);
$('home').hidden = false;
$('home-button').setAttribute('aria-current', 'page');
await startTimer(giveKeys);
await startUpdates({ settings, changeSettings, closeAll, giveKeys });
await drawRecents();
const asked = await blad.ready();
await offerRecovery();
openPaths(asked);
