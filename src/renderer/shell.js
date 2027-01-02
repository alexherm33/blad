import { ask, el, isTyping } from './dom.js';
import { fillIcons, icon } from './icons.js';
import { Menu, closeMenus } from './menu.js';
import { arrangeFiles } from './combine.js';
import { folderSearch } from './folder-dialog.js';
import { fraction, watchDivider } from './divider.js';
import { pinnedSection } from './pinned.js';
import { chooseTheme, miniature, themeName, wear } from './themes.js';
import { moveScene } from './scenes.js';
import { commandPalette } from './palette.js';
import { settingsDialog } from './settings-dialog.js';
import { SPEEDS, speechPlayer } from './speech.js';
import { soundRecorder } from './recording.js';
import { closeTimer, startTimer } from './timer.js';
import { startNatural } from './natural.js';
import { startStudyLine, studyTimeDialog } from './study-dialog.js';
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

/**
 * A file without `data` is `lazy`: it is read when its tab is first shown, so that many tabs open at once.
 * Until it has been read, or when it can't be, the tab only knows its name and how it was shown.
 */
function createTab(file, { show = true, at = tabs.length } = {}) {
  const frame = el('iframe', { title: file.name });
  const name = el('button', { type: 'button', class: 'tab-name', role: 'tab' });
  const close = el('button', { type: 'button', class: 'tab-close' }, icon('close'));
  const tab = { file, frame, name, close, dirty: false, api: null, element: el('div', { class: 'tab', role: 'presentation' }, name, close) };
  tab.arrived = new Promise((resolve) => (tab.arrive = resolve)); // When the frame can be asked things.
  tab.opened = new Promise((resolve) => (tab.wasOpened = resolve));
  name.addEventListener('click', () => {
    choose(tab);
    giveKeys(); // Also for the tab that was active already.
  });
  close.addEventListener('click', () => closeTab(tab));
  tab.element.addEventListener('auxclick', (event) => event.button === 1 && closeTab(tab));
  tab.element.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    tabMenu.openFor(tab, event.clientX, event.clientY);
  });
  $('tabs').insertBefore(tab.element, tabs[at]?.element ?? null);
  tabs.splice(at, 0, tab);
  used = true;
  label(tab);
  $('frames').append(frame);
  if (file.data) wake(tab);
  if (show) activate(tab);
  else layout();
  return tab;
}

const lazyTab = (path, view, options) => createTab({ path, name: path.split(/[\\/]/).at(-1), view, lazy: true }, options);

/** From here on the document is really opened. */
function wake(tab) {
  if (tab.awake) return;
  tab.awake = true;
  tab.frame.src = 'viewer/viewer.html';
}

function label(tab) {
  const { name, path } = tab.file;
  tab.name.textContent = name;
  tab.name.title = path ?? `${name} (not saved yet)`;
  tab.close.title = 'Close (Ctrl+W)';
  tab.close.setAttribute('aria-label', `Close ${name}${tab.dirty ? ', unsaved changes' : ''}`);
  tab.frame.title = name;
  tab.element.classList.toggle('dirty', tab.dirty);
  keepSession();
  if (tab === active) tellStudyTime();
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
  tellStudyTime(true);
}

/** Put every document in its place. */
function layout() {
  const full = document.body.classList.contains('fullscreen');
  if (inPair(active)) split.last = active === split.left ? 'left' : 'right';
  const beside = inPair(active) && roomy.matches && !full;
  for (const tab of tabs) {
    const on = tab === active;
    const shown = beside && !on && inPair(tab);
    if (on || shown) wake(tab);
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
  keepSession();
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
  await keepClosed(tab);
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
  speech.gone(tab);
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
    if (open?.file.lazy) {
      // It is read by its own tab. If that didn't work before, this is a good time to try again.
      if (land && !index && choices === before) land(open);
      open.api?.again();
      continue;
    }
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

/* ---------- what was open before ---------- */

/** Not before everything from the last time is back, and not after the last word when the window closes. */
let keeping = false;
/** Something was open since Blad started. If not, what was open before that still counts. */
let used = false;
let keepTimer;
/** What was open the last time, for as long as nobody asked for it. */
let earlier = null;

const viewOf = (tab) => tab.api?.viewState() ?? tab.file.view ?? null;

function sessionNow() {
  const kept = tabs.filter((tab) => tab.file.path);
  return {
    tabs: kept.map((tab) => ({ path: tab.file.path, view: viewOf(tab) })),
    active: kept.indexOf(active),
    split: split && { left: kept.indexOf(split.left), right: kept.indexOf(split.right), last: split.last },
  };
}

function keepSession() {
  if (!keeping || keepTimer) return;
  keepTimer = setTimeout(() => {
    keepTimer = null;
    if (keeping && used) blad.session.save(sessionNow());
  }, 700);
}

/** Open what was open, in the same order. What is open already stays, and isn't opened twice. */
function openSession(session) {
  const known = new Map(tabs.filter((tab) => tab.file.path).map((tab) => [tab.file.path.toLowerCase(), tab]));
  const opened = session.tabs.map(({ path, view }) => known.get(path.toLowerCase()) ?? lazyTab(path, view, { show: false }));
  // Side by side comes from the session too, unless there is a pair already.
  const pair = session.split && !split ? { left: opened[session.split.left], right: opened[session.split.right], last: session.split.last } : null;
  for (const tab of opened) {
    tabs.push(...tabs.splice(tabs.indexOf(tab), 1));
    $('tabs').append(tab.element);
  }
  if (pair) split = pair;
  activate(opened[session.active] ?? null);
  layout();
}

const namesOf = (session) => session.tabs.map(({ path }) => path.split(/[\\/]/).at(-1));

async function restoreEarlier() {
  if (!earlier) return askHere({ title: 'There is nothing to restore', text: 'Blad remembers which documents are open when you close it.', buttons: [{ label: 'OK', value: null, kind: 'primary' }] });
  const session = earlier;
  earlier = null;
  choices++;
  openSession(session);
  showHomeExtras();
  giveKeys();
}

/** How Blad starts is a setting. The home screen is what it always did. */
async function startSession() {
  const { mode, session, stuck, files } = await blad.session.start();
  earlier = session;
  if (mode === 'ask') {
    const names = namesOf(session);
    const more = names.length - 8;
    const answer = await ask({
      title: stuck ? 'Blad stopped twice while opening these' : 'Go on where you stopped?',
      text: stuck ? 'One of them may be the cause. You can open them again, or start with the home screen.' : names.length === 1 ? 'This document was open:' : 'These documents were open:',
      content: el('ul', { class: 'copies' }, ...names.slice(0, 8).map((name) => el('li', {}, el('strong', {}, name))), more > 0 ? el('li', {}, `and ${more} more`) : null),
      buttons: [{ label: 'Go to the home screen', value: null }, { label: 'Open them', value: 'open', kind: 'primary' }],
    });
    if (answer) await restoreEarlier();
  } else if (mode === 'continue') await restoreEarlier();
  else if (mode === 'pinned' && files.length) openSession({ tabs: files, active: 0, split: null });
  showHomeExtras();
  // Whatever crashes Blad does so soon. After that the next start needn't be careful.
  const settled = () => blad.session.settled();
  if (active?.file.lazy) active.opened.then(() => setTimeout(settled, 1500));
  else settled();
}

/* ---------- tabs that were closed ---------- */

/** Only a tab that the user closed. What was not saved is gone, and isn't kept here either. */
async function keepClosed(tab) {
  if (!tab.file.path) return;
  await blad.closed.add({
    path: tab.file.path,
    at: tabs.indexOf(tab),
    view: viewOf(tab),
    beside: inPair(tab) ? partner(tab).file.path : null,
    side: tab === split?.left ? 'left' : 'right',
  });
  showHomeExtras();
}

/** One at a time, however fast the keys are pressed. */
let reopening = Promise.resolve();
const reopen = (id) => (reopening = reopening.then(() => reopenNow(id)).catch((error) => console.error(error)));

async function reopenNow(id) {
  const entries = await blad.closed.list();
  for (const entry of id ? entries.filter((other) => other.id === id) : entries) {
    await blad.closed.remove(entry.id);
    const same = (path) => tabs.find((tab) => path && tab.file.path?.toLowerCase() === path.toLowerCase());
    const open = same(entry.path);
    if (open && !id) continue; // It came back in another way.
    choices++;
    const tab = open ?? lazyTab(entry.path, entry.view, { at: Math.min(entry.at ?? tabs.length, tabs.length) });
    if (open) activate(open);
    const other = same(entry.beside);
    if (!open && other && !split) entry.side === 'left' ? startSplit(tab, other) : startSplit(other, tab);
    if (split && inPair(tab)) activate(tab);
    break;
  }
  showHomeExtras();
  giveKeys();
}

let closedEntries = [];
const closedMenu = new Menu(() => {
  if (!closedEntries.length) return [{ label: 'No tabs were closed yet', disabled: true }];
  const names = closedEntries.map(({ name }) => name.toLowerCase());
  return [
    { label: 'Reopen the last one', key: 'Ctrl+Shift+T', run: () => reopen() },
    '-',
    ...closedEntries.map(({ id, name, dir, view, closed }) => {
      const twice = names.filter((other) => other === name.toLowerCase()).length > 1;
      return { label: name, note: [twice ? dir : null, view?.page ? `Page ${view.page}` : null, `closed ${ago(closed)}`].filter(Boolean).join(' · '), run: () => reopen(id) };
    }),
    '-',
    { label: 'Clear this list', run: async () => (await blad.forget('closed'), showHomeExtras()) },
  ];
});

async function showClosed(anchor) {
  closedEntries = await blad.closed.list();
  if (document.body.classList.contains('fullscreen')) blad.setFullScreen(false);
  const { left, bottom } = (anchor instanceof Element ? anchor : (active?.element ?? $('home-button'))).getBoundingClientRect();
  closedMenu.openAt(left, bottom + 4);
}

function ago(stamp) {
  const minutes = Math.round((Date.now() - stamp) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`;
  return when(stamp).replace('Yesterday', 'yesterday');
}

/* ---------- the menu of a tab ---------- */

let menuTab = null;
const tabMenu = new Menu(() => {
  const { path } = menuTab.file;
  return [
    { label: 'Pinned to the home screen', checked: isPinned(path), disabled: !path && 'This document isn’t saved yet.', run: () => togglePin(path) },
    { label: 'Show in folder', disabled: !path && 'This document isn’t saved yet.', run: () => blad.showInFolder(path) },
    '-',
    { label: 'Close', key: 'Ctrl+W', run: () => closeTab(menuTab) },
    { label: 'Reopen closed tab', key: 'Ctrl+Shift+T', run: () => reopen() },
    { label: 'Recently closed…', run: () => showClosed(menuTab.element) },
  ];
});
tabMenu.openFor = (tab, x, y) => {
  menuTab = tab;
  tabMenu.openAt(x, y);
};

/* ---------- pinned ---------- */

const keyOf = (path) => path?.replace(/\//g, '\\').toLowerCase();
let pinned = new Set((await blad.pins.paths()).map(keyOf));
const isPinned = (path) => pinned.has(keyOf(path));

async function togglePin(path) {
  if (!path) return;
  if (isPinned(path)) await blad.pins.remove(path);
  else await blad.pins.add(path);
  await pinsChanged();
}

async function pinsChanged() {
  pinned = new Set((await blad.pins.paths()).map(keyOf));
  if (!active) await drawRecents();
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

/* ---------- reading aloud ---------- */

startNatural(blad).catch((error) => console.error(error));
const speech = speechPlayer({
  blad,
  root: $('player'),
  settings: () => settings,
  change: changeSettings,
  goTo: (tab) => {
    choose(tab);
    giveKeys();
  },
  giveKeys: () => giveKeys(),
  isShown: (tab) => tab === active || tab.frame.classList.contains('shown'),
});
speech.onChange(() => {
  for (const tab of tabs) tab.api?.onReading(speech.tab === tab ? speech.state : null);
  tellStudyTime();
});

const recorder = soundRecorder({ blad, root: $('recording'), speech, showVoices: () => showSettings('reading') });

/** The button and the key: begin, or else pause and go on. */
function toggleReading(tab) {
  if (speech.tab === tab && speech.state !== 'stopped') speech.toggle();
  else speech.start(tab);
}

/* ---------- study time ---------- */

/** Often enough to know that someone is there. */
const TELL_EVERY = 10_000;
let usedAt = -Infinity;
let told = '';
/** What is on screen and what is read aloud. The main process keeps the time, as it does for the timer. */
function tellStudyTime(used = false) {
  const named = (tab) => (tab ? { path: tab.file.path, name: tab.file.name } : null);
  const now = { shown: named(active), voice: ['playing', 'waiting'].includes(speech.state) ? named(speech.tab) : null };
  const same = JSON.stringify(now);
  if (!used && same === told) return;
  if (used) usedAt = performance.now();
  told = same;
  blad.studyTime.at({ ...now, used });
}
let pointer = '';
/** Anything that someone does in a document, or in the window around it. */
function noticeUse(target) {
  const noticed = (event) => {
    // The browser also reports a move when the page scrolls under a mouse that lies still.
    if (event.type === 'pointermove' && pointer === (pointer = `${event.screenX} ${event.screenY}`)) return;
    if (active && performance.now() - usedAt > TELL_EVERY) tellStudyTime(true);
  };
  for (const type of ['pointerdown', 'pointermove', 'wheel', 'keydown']) target.addEventListener(type, noticed, { capture: true, passive: true });
}
noticeUse(window);

const showStudyTime = studyTimeDialog({ blad, opening: () => holdKeys(), closed: () => backToDocument(), showPrivacy: () => showSettings('privacy') });
startStudyLine({
  blad,
  show() {
    closeTimer();
    showStudyTime();
  },
});

/* ---------- another computer ---------- */

let syncState = await blad.sync.state();
blad.onSync(async (state, { pins, places = [], covers = [] }) => {
  syncState = state;
  showSettings.synced();
  if (pins) await pinsChanged();
  else if (places.length && !active) drawRecents();
  const same = (tab, path) => keyOf(tab.file.path) === keyOf(path);
  for (const tab of tabs) {
    const place = places.find(({ path }) => same(tab, path));
    if (place?.page) tab.api?.readElsewhere(place.page);
    if (covers.some((path) => same(tab, path))) tab.api?.coversElsewhere();
  }
});
/** What the window shows after someone joined or left. */
async function syncWith(how) {
  syncState = await how();
  await pinsChanged();
  return syncState;
}

/* ---------- settings ---------- */

const showSettings = settingsDialog({
  blad,
  sync: { state: () => syncState, join: () => syncWith(blad.sync.join), leave: () => syncWith(blad.sync.leave) },
  settings: () => settings,
  change: changeSettings,
  quiet: () => speech.pause(),
  opening: () => holdKeys(),
  closed: () => backToDocument(),
  forgotten(what) {
    if (what === 'sessions') earlier = null;
    if (what === 'thumbnails') pinnedDocuments.forgetPictures();
    if (!active) drawRecents();
    else showHomeExtras();
  },
});

/** Behind a window the document loses the keys. Afterwards they go back to the very field they were in. */
let held = null;
function holdKeys() {
  held = active?.frame.contentDocument?.activeElement ?? null;
}
function backToDocument() {
  const field = held;
  held = null;
  if (active && field?.isConnected && field !== field.ownerDocument.body && field.ownerDocument.defaultView === active.frame.contentWindow) field.focus({ preventScroll: true });
  else giveKeys();
}

/**
 * A document may take the keys when it is ready with something, such as opening or turning pages. An open window gets them
 * back at once, or Escape and what is typed would go to the document behind it.
 */
let inWindow = null;
document.addEventListener('focusin', ({ target }) => (inWindow = target.closest('dialog[open]') ? target : null));
window.addEventListener('blur', () => {
  const was = inWindow;
  // Not in the middle of the change, or the keys would still go to the document.
  setTimeout(() => {
    if (document.activeElement?.tagName !== 'IFRAME') return; // Another program.
    const open = [...document.querySelectorAll('dialog[open]:modal')].at(-1);
    if (!open) return;
    window.focus();
    (open.contains(was) ? was : open.querySelector('input, button, select, [tabindex]'))?.focus({ preventScroll: true });
  });
});

/* ---------- all commands ---------- */

const quicker = (step) => {
  const at = SPEEDS.findIndex((speed) => speed >= settings.speechRate);
  speech.set({ speechRate: SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, (at < 0 ? SPEEDS.length - 1 : at) + step))] });
};

/** What the window itself can do. The rest comes from the document. */
function windowCommands() {
  const path = active?.file.path;
  const noTab = !active && 'Open a document first.';
  const reading = speech.state;
  const silent = (!reading || reading === 'stopped') && 'Nothing is being read.';
  const pair = inPair(active);
  return [
    { id: 'open', label: 'Open a PDF…', key: 'Ctrl+O', group: 'File', icon: 'file', words: 'file document browse', run: openPicker },
    { id: 'combine', label: 'Combine files into one PDF…', group: 'File', icon: 'combine', words: 'merge join append images pdfs', run: combine },
    { id: 'close', label: 'Close this document', key: 'Ctrl+W', group: 'File', icon: 'close', words: 'tab', disabled: noTab, run: () => closeTab(active) },
    { id: 'reopen', label: 'Reopen closed tab', key: 'Ctrl+Shift+T', group: 'File', icon: 'reopen', words: 'undo close document back', run: () => reopen() },
    { id: 'closed', label: 'Recently closed…', group: 'File', icon: 'reopen', words: 'closed tabs history documents', run: () => showClosed() },
    { id: 'restore', label: 'Restore the last session', group: 'File', icon: 'reopen', words: 'recover previous session tabs yesterday continue where i left off', disabled: !earlier && 'There is nothing to restore.', run: restoreEarlier },
    { id: 'pin', label: isPinned(path) ? 'Unpin this document' : 'Pin this document', group: 'File', icon: 'pin', words: 'favourite favorite star keep pinned home', disabled: noTab || (!path && 'This document isn’t saved yet.'), run: () => togglePin(path) },
    { id: 'pinned', label: 'Show the pinned documents', group: 'File', icon: 'pin', words: 'favourites favorites manage pins home', run: showPins },
    { id: 'home', label: 'Go to the home screen', group: 'Go to', icon: 'home', words: 'start recent', run: () => choose(null) },
    { id: 'page', label: 'Go to page…', group: 'Go to', icon: 'pages', words: 'number jump', disabled: noTab, fill: ':' },
    { id: 'next-tab', label: 'Next document', key: 'Ctrl+Tab', group: 'Go to', icon: 'file', words: 'switch tab', disabled: tabs.length < 2 && 'Only one document is open.', run: () => (cycle(1), giveKeys()) },
    { id: 'previous-tab', label: 'Previous document', key: 'Ctrl+Shift+Tab', group: 'Go to', icon: 'file', words: 'switch tab', disabled: tabs.length < 2 && 'Only one document is open.', run: () => (cycle(-1), giveKeys()) },
    { id: 'folder', label: 'Search a folder…', key: 'Ctrl+Shift+F', group: 'Go to', icon: 'folder', words: 'find in all files pdfs everywhere', run: () => searchFolder() },
    { id: 'split', label: pair ? 'Stop side by side' : 'Side by side…', key: 'F8', group: 'View', icon: 'split', words: 'split two documents compare next to each other', disabled: noTab || (document.body.classList.contains('fullscreen') && 'Leave full screen first.'), run: sideBySide },
    { id: 'swap', label: 'Swap sides', group: 'View', icon: 'split', words: 'split left right exchange', disabled: !pair && 'Only with two documents side by side.', run: swapSides },
    { id: 'half', label: 'Go to the other half', key: 'F6', group: 'View', icon: 'split', words: 'split switch pane', disabled: !pair && 'Only with two documents side by side.', run: otherHalf },
    { id: 'theme', label: 'Change the theme…', group: 'View', icon: 'theme', words: 'colours colors dark night light background appearance', run: pickTheme },
    { id: 'read-pause', label: reading === 'playing' ? 'Pause reading' : 'Go on reading', group: 'Read aloud', icon: reading === 'playing' ? 'pause' : 'play', words: 'speech speak voice resume continue', disabled: silent, run: speech.toggle },
    { id: 'read-stop', label: 'Stop reading', group: 'Read aloud', icon: 'stop', words: 'speech speak voice quiet silence', disabled: silent, run: speech.stop },
    { id: 'read-voice', label: 'Choose another voice…', group: 'Read aloud', icon: 'speaker', words: 'speech speak change language', run: () => (reading ? speech.chooseVoice() : showSettings('reading')) },
    { id: 'read-faster', label: 'Read faster', group: 'Read aloud', icon: 'nextParagraph', words: 'speech speed rate change', disabled: settings.speechRate >= SPEEDS.at(-1) && 'This is as fast as it goes.', run: () => quicker(1) },
    { id: 'read-slower', label: 'Read slower', group: 'Read aloud', icon: 'previousParagraph', words: 'speech speed rate change', disabled: settings.speechRate <= SPEEDS[0] && 'This is as slow as it goes.', run: () => quicker(-1) },
    { id: 'timer', label: 'Focus timer', group: 'Study', icon: 'timer', words: 'pomodoro break clock concentrate', run: () => $('timer-panel').showPopover({ source: $('timer') }) },
    { id: 'sync', label: 'Sync with another computer…', group: 'Blad', icon: 'folder', words: 'onedrive dropbox cloud laptop desktop synchronise synchronize same settings', run: () => showSettings('sync') },
    { id: 'study-time', label: 'Study time…', group: 'Study', icon: 'timer', words: 'how long studied hours minutes today week statistics', run: () => showStudyTime() },
    { id: 'settings', label: 'Settings…', key: 'Ctrl+,', group: 'Blad', icon: 'settings', words: 'options preferences configure', run: () => showSettings() },
    { id: 'startup', label: 'How Blad starts…', group: 'Blad', icon: 'settings', words: 'startup behaviour behavior launch session settings', run: () => showSettings('general') },
    { id: 'reading-settings', label: 'Settings for reading aloud…', group: 'Blad', icon: 'settings', words: 'speech voices speed colour highlight', run: () => showSettings('reading') },
    { id: 'privacy', label: 'What Blad remembers…', group: 'Blad', icon: 'settings', words: 'privacy clear history forget delete', run: () => showSettings('privacy') },
    { id: 'voices', label: 'Natural voices…', group: 'Read aloud', icon: 'speaker', words: 'voice speech download better human robot speak', run: () => showSettings('reading') },
    { id: 'updates', label: 'Check for updates', group: 'Blad', icon: 'update', words: 'new version upgrade', run: () => (choose(null), $('update-check').click()) },
    { id: 'default-app', label: 'Always open PDFs with Blad…', group: 'Blad', icon: 'file', words: 'default app windows', run: () => blad.openDefaultApps() },
  ];
}

const documentEntry = (group, run) => ({ path, name, label, dir }) => ({ path: keyOf(path), label: label ?? name, words: label ? name : '', about: dir ?? path, icon: group === 'Pinned' ? 'pin' : 'file', group, run: () => run(path) });
const showCommands = commandPalette({
  blad,
  remember: () => settings.rememberCommands,
  opening: () => holdKeys(),
  closed: () => backToDocument(),
  sources: {
    commands: () => [...windowCommands(), ...(active?.api?.commands() ?? [])].map((entry) => ({ ...entry, weight: 0.05 + (entry.weight ?? 0) })),
    open: () => tabs.map((tab) => ({ path: keyOf(tab.file.path) ?? tab.file.name, label: tab.file.name, about: tab.file.path ?? 'Not saved yet', icon: 'file', group: tab === active ? 'On screen' : 'Open', run: () => (choose(tab), giveKeys()) })),
    pinned: async () => (await blad.pins.list()).map(documentEntry('Pinned', (path) => openPaths([path]))),
    recent: async () => (await blad.recents()).map(documentEntry('Recent', (path) => openPaths([path]))),
    bookmarks: () => active?.api?.bookmarks() ?? [],
    page(text) {
      const found = active?.api?.findPage(text);
      if (!found || !text) return [];
      if (!found.number) return [{ label: `Page ${text}`, icon: 'pages', group: 'Go to', disabled: `This document has ${found.pages} ${found.pages === 1 ? 'page' : 'pages'}.` }];
      return [{ label: `Go to page ${text}`, about: `of ${found.pages}`, icon: 'pages', group: 'Go to', run: found.go }];
    },
    hint: (kind) => (!active && ['all', 'commands'].includes(kind) ? 'Nothing here has that name. There are more commands when a document is open.' : !active && ['bookmarks', 'page'].includes(kind) ? 'Open a document first.' : undefined),
  },
});

/** The pinned documents, unfolded, with the keys on the first. */
async function showPins() {
  choose(null);
  if (!pinned.size) return askHere({ title: 'Nothing is pinned yet', text: 'Pin a document with the pin next to it on the home screen, or in the menu of its tab.', buttons: [{ label: 'OK', value: null, kind: 'primary' }] });
  if (!settings.pinnedOpen || !settings.showPinned) changeSettings({ pinnedOpen: true, showPinned: true });
  await drawRecents();
  await pinnedDocuments.draw();
  $('pins').querySelector('.pin-open')?.focus();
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

/** What is only there when there is something to come back to. */
async function showHomeExtras() {
  $('restore').hidden = !earlier;
  $('show-closed').hidden = !(await blad.closed.list()).length;
}

const pinnedDocuments = pinnedSection({ blad, root: $('pinned'), settings: () => settings, change: changeSettings, open: openPaths, changed: pinsChanged, when });

async function drawRecents() {
  showHomeExtras();
  pinnedDocuments.draw();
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
      const kept = isPinned(file.path);
      const pin = el('button', { type: 'button', class: 'forget', title: kept ? 'Unpin' : 'Pin to the top', 'aria-label': `Pin ${file.name}`, 'aria-pressed': String(kept) }, icon('pin'));
      pin.addEventListener('click', async () => {
        await togglePin(file.path);
        [...$('recents').querySelectorAll('.recent')].find((other) => other.title === file.path)?.closest('tr').querySelector('[aria-pressed]').focus();
      });
      return el(
        'tr',
        {},
        el('td', {}, open),
        el('td', { class: 'stamp' }, file.pages ? `${file.page} / ${file.pages}` : ''),
        el('td', {}, when(file.opened)),
        el('td', {}, el('div', { class: 'row-actions' }, pin, forget)),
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
$('restore').addEventListener('click', restoreEarlier);
$('show-closed').addEventListener('click', () => showClosed($('show-closed')));
$('settings').addEventListener('click', () => showSettings());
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
  if (changes.pinnedPreviews === false) pinnedDocuments.forgetPictures();
  if (!active && Object.keys(changes).some((key) => /^(showPinned|pinned)/.test(key))) pinnedDocuments.draw();
  blad.setSettings(changes);
  if ('autoUpdate' in changes) $('auto-update').checked = changes.autoUpdate;
  for (const tab of tabs) tab.api?.onSettings(settings);
  speech.onSettings(changes);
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
  if (key === 'k' && !event.shiftKey) showCommands();
  else if (key === ',') showSettings();
  else if (key === 'f' && event.shiftKey) searchFolder();
  else if (key === 't' && event.shiftKey) reopen();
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
let started = false;
/** Close the window, if `last` still agrees after the questions. It gets the files that are open. One at a time. */
async function closeAll(last) {
  if (closing) return;
  closing = true;
  try {
    if (!(await recorder.settle()) || !(await settleAll())) return;
    if (last && !(await last(tabs.map((tab) => tab.file.path).filter(Boolean)))) return;
    if (keeping && used) await blad.session.save(sessionNow());
    keeping = false;
    for (const tab of tabs) tab.api?.rememberView();
    await Promise.all(tabs.map((tab) => tab.api?.forget()));
    await blad.closeWindow();
  } finally {
    closing = false;
    if (started) keeping = true;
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
  frameWindow.addEventListener('pointerdown', closeMenus, true);
  frameWindow.addEventListener('pointerdown', () => take(tab), true);
  // Something dropped on a half is meant for that one, as a click is: its keys undo a picture, and a PDF takes its place.
  frameWindow.addEventListener('drop', () => take(tab), true);
  frameWindow.addEventListener('focus', () => arrived(tab), true);
  trackTab(frameWindow);
  noticeUse(frameWindow);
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
      if (active === tab) api.onShow();
    },
    /** What is in the file. It is read now, unless that was done before the tab was made. */
    async load() {
      const { data } = tab.file;
      if (data) {
        tab.file.data = null; // The frame has its own copy now.
        return { ok: true, data };
      }
      const read = await blad.readFile(tab.file.path);
      if (!read.ok) return read;
      Object.assign(tab.file, { path: read.path, name: read.name, mtimeMs: read.mtimeMs, view: tab.file.view ?? read.view });
      // Read on elsewhere since then. Where on that page, this computer doesn't know.
      if (read.elsewhere) {
        const { x, y, ...view } = tab.file.view ?? {};
        tab.file.view = { ...view, page: read.elsewhere };
      }
      label(tab);
      return { ok: true, data: read.data };
    },
    /** It opened, or it turned out that it can't. */
    opened({ waiting = false } = {}) {
      tab.file.lazy = waiting;
      tab.wasOpened();
      keepSession();
    },
    viewed: keepSession,
    /** Another document, or the same one with other pages. */
    pagesChanged: () => speech.changed(tab),
    readAloud: (from) => speech.start(tab, from),
    saveSound: () => recorder.start(tab),
    toggleReading: () => toggleReading(tab),
    /** The user shows where the file went. */
    async locate() {
      const path = await blad.locate(tab.file.path);
      if (!path) return null;
      const other = tabs.find((one) => one !== tab && one.file.path?.toLowerCase() === path.toLowerCase());
      if (other) {
        dropTab(tab);
        choose(other);
        return 'open';
      }
      tab.file.path = path;
      tab.file.name = path.split(/[\\/]/).at(-1);
      label(tab);
      pinsChanged();
      return 'moved';
    },
    isPinned: () => isPinned(tab.file.path),
    togglePin: () => togglePin(tab.file.path),
    showClosed: () => showClosed(tab.element),
    showCommands: () => showCommands(),
    showSettings: () => showSettings(),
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
await startSession();
started = keeping = true;
openPaths(asked);
