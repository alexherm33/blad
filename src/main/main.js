'use strict';
const electron = require('electron');
const { app, BrowserWindow, dialog, ipcMain, nativeTheme, Notification, powerMonitor, protocol, safeStorage, screen, session, shell } = electron;
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pdfPathsFromArgv, readPdf, writeAtomic, explain, JsonStore } = require('./files.js');
const { findCovers, keepCovers } = require('./covers.js');
const { listFolder, readInFolder } = require('./folder.js');
const { fileKey, isPdfPath, cleanView, SessionStore, ClosedTabs, Pins, Habits, Thumbnails, statOf } = require('./library.js');
const { PUBLIC_SETTINGS, SETTING_DEFAULTS, cleanSettings } = require('./settings.js');
const { RecoveryStore } = require('./recovery.js');
const { usableBounds } = require('./bounds.js');
const { FocusTimer, timerNews } = require('./timer.js');
const { StudyTime } = require('./study-time.js');
const { Sync } = require('./sync.js');
const { Updater } = require('./updates.js');
const { VoiceFiles } = require('./voice-files.js');
const { Speaker } = require('./speaker.js');
const THEMES = require('../renderer/themes.json');

const ORIGIN = 'app://blad';
const RENDERER = path.join(__dirname, '..', 'renderer');
const MODULES = path.join(__dirname, '..', '..', 'node_modules');
/** Folders outside the renderer that the window may read from. */
const MOUNTS = {
  '/pdfjs/': path.join(MODULES, 'pdfjs-dist'),
  '/pdf-lib/': path.join(MODULES, '@cantoo', 'pdf-lib'),
  '/ocr/engine/': path.join(MODULES, 'tesseract.js', 'dist'),
  '/ocr/core/': path.join(MODULES, 'tesseract.js-core'),
};
const LANGUAGE_FILE = /^\/ocr\/languages\/((nld|eng|fra|deu)\.traineddata\.gz)$/;
const MAX_RECENTS = 40;
const MAX_REOPEN = 30;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
};

// A PDF is untrusted input. Nothing in the window may reach the network.
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src blob:",
  "font-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "frame-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
]);

// Used by the automated tests, so they never touch the real settings.
if (process.env.BLAD_USER_DATA) app.setPath('userData', process.env.BLAD_USER_DATA);

let win = null;
let rendererReady = false;
let closeConfirmed = false;
let queuedPaths = [];
let settings;
let recents;
let covers;
let sessions;
let closedTabs;
let pins;
let habits;
/** How long someone studied. */
let studyTime;
/** With another computer, through a folder. */
let sync;
let thumbnails;
let voices;
let speaker;
let recovery;
let timer;
let updater;
/** Files the user picked, dropped or launched. Only these may be written without a dialog. */
const writable = new Set();

const samePath = (a, b) => a.toLowerCase() === b.toLowerCase();
const isWritable = (file) => [...writable].some((known) => samePath(known, file));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv, cwd) => {
    openPaths(pdfPathsFromArgv(argv.slice(1), cwd));
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(start);
}

function openPaths(paths) {
  if (!paths.length) return;
  if (rendererReady && win) win.webContents.send('open-files', paths);
  else queuedPaths.push(...paths);
}

async function start() {
  app.setAppUserModelId('be.blad.reader');
  const userData = app.getPath('userData');
  await fs.mkdir(userData, { recursive: true });
  settings = await new JsonStore(path.join(userData, 'settings.json'), {
    theme: 'system',
    movingBackground: true,
    darkPages: false,
    rail: true,
    railWidth: 208,
    splitAt: 0.5,
    defaultZoom: 'page-width',
    bounds: null,
    maximized: false,
    signatures: null,
    stamps: [],
    scanLanguages: null,
    colourNames: {},
    summaryOrder: 'page',
    paper: 'lined',
    searchFolder: null,
    timer: null,
    autoUpdate: true,
    reopen: null,
    ...SETTING_DEFAULTS,
  }).load();
  Object.assign(settings.data, SETTING_DEFAULTS, cleanSettings(settings.data));
  timer = new FocusTimer(settings.data.timer, showTimer);
  powerMonitor.on('resume', () => timer.check());
  studyTime = await new StudyTime(path.join(userData, 'study.json')).load({ on: settings.data.studyTime });
  powerMonitor.on('lock-screen', () => studyTime.look(false));
  powerMonitor.on('unlock-screen', () => studyTime.look(Boolean(win?.isFocused())));
  recovery = new RecoveryStore(path.join(userData, 'recovery'));
  recents = await new JsonStore(path.join(userData, 'recents.json'), { files: [] }).load();
  if (!Array.isArray(recents.data.files)) recents.data.files = [];
  covers = await new JsonStore(path.join(userData, 'covers.json'), { files: [] }).load();
  if (!Array.isArray(covers.data.files)) covers.data.files = [];
  sessions = await new SessionStore(path.join(userData, 'session.json')).load();
  closedTabs = await new ClosedTabs(path.join(userData, 'closed.json')).load({ remember: settings.data.rememberClosed, limit: settings.data.closedLimit });
  pins = await new Pins(path.join(userData, 'pinned.json')).load();
  habits = await new Habits(path.join(userData, 'habits.json')).load();
  thumbnails = new Thumbnails(path.join(userData, 'thumbnails'));
  sync = new Sync(path.join(userData, 'sync.json'), withSync, { changed: showSync });
  await atMost(1500, sync.load()); // So that a document opens where it was left on the other computer.
  nativeTheme.themeSource = theme().scheme ?? 'system';

  protocol.handle('app', serve);
  session.defaultSession.setPermissionRequestHandler((_contents, permission, done) => done(permission === 'clipboard-sanitized-write'));

  updater = new Updater({
    folder: path.join(userData, 'updates'),
    version: app.getVersion(),
    // Looked up when called, so the tests can put something else there.
    fetch: (...args) => electron.net.fetch(...args),
    spawn: (...args) => childProcess.spawn(...args),
    onChange: (state) => win?.webContents.send('update', state),
  });
  const folder = path.join(userData, 'voices');
  voices = new VoiceFiles({
    folder,
    list: require('./voices.json'),
    fetch: (...args) => electron.net.fetch(...args),
    onChange: (state) => win?.webContents.send('voices', state),
  });
  speaker = new Speaker({ start: () => electron.utilityProcess.fork(path.join(__dirname, 'voice-process.js'), [folder], { serviceName: 'Blad voices' }) });
  // Someone asked for the voices, and closed Blad before they were in.
  voices.look().then((cut) => cut && setTimeout(() => voices.download(), 10_000));
  updater.tidy();
  lookForUpdates();

  // What was open before an update. Forgotten before it is opened, so that a crash can't repeat for ever.
  const { reopen } = settings.data;
  if (reopen) {
    settings.data.reopen = null;
    await settings.flush();
    // When Blad goes on where it stopped, the session has them, with more about them.
    if (settings.data.startup !== 'continue') queuedPaths.push(...(await savedFiles(reopen)));
  }
  queuedPaths.push(...pdfPathsFromArgv(process.argv.slice(1), process.cwd()));
  createWindow();
}

async function serve(request) {
  const url = new URL(request.url);
  let name;
  try {
    name = decodeURIComponent(url.pathname);
  } catch {
    return new Response('Not found', { status: 404 });
  }
  const mount = Object.keys(MOUNTS).find((prefix) => name.startsWith(prefix));
  let root = MOUNTS[mount] ?? RENDERER;
  let relative = mount ? name.slice(mount.length) : name;
  const language = LANGUAGE_FILE.exec(name);
  if (language) {
    root = path.join(MODULES, '@tesseract.js-data', language[2], '4.0.0_best_int');
    relative = language[1];
  }
  const file = path.join(root, relative);
  if (url.host !== 'blad' || !file.startsWith(root + path.sep)) return new Response('Not found', { status: 404 });
  try {
    return new Response(await fs.readFile(file), {
      headers: {
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'content-security-policy': CSP,
        'x-content-type-options': 'nosniff',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

const theme = () => THEMES.find(({ id }) => id === settings.data.theme) ?? THEMES[0];
/** The colours of the theme, or of the one that Windows asks for. */
const themeColors = () => (theme().strip ? theme() : THEMES.find(({ id }) => id === (nativeTheme.shouldUseDarkColors ? 'dark' : 'light')));
/** Behind the buttons that Windows draws. A picture runs on underneath them. */
const titleBarColors = () => {
  const { strip, ink, picture } = themeColors();
  return { color: picture ? '#00000000' : strip, symbolColor: ink, height: 40 };
};

function createWindow() {
  const { bounds, maximized } = settings.data;
  win = new BrowserWindow({
    width: 1240,
    height: 860,
    // The automated tests put their window out of sight on purpose.
    ...(process.env.BLAD_USER_DATA ? bounds : usableBounds(bounds, screen.getAllDisplays().map(({ workArea }) => workArea))),
    minWidth: 480,
    minHeight: 400,
    show: false,
    title: 'Blad',
    backgroundColor: themeColors().strip,
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarColors(),
    icon: app.isPackaged ? undefined : path.join(__dirname, '..', '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.removeMenu();
  if (maximized) win.maximize();
  // During the tests somebody may be typing in another program. Those keys must not end up here.
  win.once('ready-to-show', () => (process.env.BLAD_USER_DATA ? win.showInactive() : win.show()));

  const { webContents } = win;
  webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  const stayHome = (event) => {
    if (!event.url.startsWith(`${ORIGIN}/`)) event.preventDefault();
  };
  webContents.on('will-navigate', stayHome);
  webContents.on('will-frame-navigate', stayHome);
  webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    rendererReady = false;
    studyTime.leave();
    dialog.showErrorBox('Blad ran into a problem', `The window stopped working (${details.reason}) and will reload. It then offers your unsaved changes back.`);
    win?.webContents.reload();
  });

  // Otherwise a document that never finishes would keep the window from closing.
  let asking = false;
  webContents.on('unresponsive', async () => {
    if (asking || !win) return;
    asking = true;
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      message: 'Blad isn’t responding',
      detail: 'It may still be working on a large document. If you close it, Blad offers your unsaved changes back the next time.',
      buttons: ['Keep waiting', 'Close Blad'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    asking = false;
    if (response === 1) win?.destroy();
  });

  win.on('close', (event) => {
    settings.data.maximized = win.isMaximized();
    if (!win.isFullScreen()) settings.data.bounds = win.getNormalBounds();
    settings.changed();
    if (closeConfirmed || !rendererReady) return;
    event.preventDefault();
    win.webContents.send('close-request');
  });
  win.on('closed', () => {
    win = null;
    studyTime.leave();
  });
  win.on('blur', () => studyTime.look(false));
  win.on('focus', () => {
    studyTime.look(true);
    sync.look();
    win.flashFrame(false);
    notice?.close(); // It would stay behind in the notification centre.
    notice = null;
  });
  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false));

  win.loadURL(`${ORIGIN}/index.html?theme=${theme().id}`);
}

function showThemeInTitleBar() {
  win?.setTitleBarOverlay(titleBarColors());
  win?.setBackgroundColor(themeColors().strip);
}
nativeTheme.on('updated', showThemeInTitleBar);

app.on('window-all-closed', async () => {
  await Promise.all([settings, recents, covers, sessions, closedTabs, pins, habits, studyTime, sync].map((store) => store?.flush()));
  app.quit();
});

function openExternal(target) {
  let url;
  try {
    url = new URL(target);
  } catch {
    return;
  }
  if (['https:', 'http:', 'mailto:'].includes(url.protocol)) shell.openExternal(url.href);
}

/* ---------- requests from the window ---------- */

function handle(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!event.senderFrame?.url.startsWith(`${ORIGIN}/`)) throw new Error('Unknown sender');
    return handler(...args);
  });
}

const PDF_FILTER = [{ name: 'PDF documents', extensions: ['pdf'] }];

handle('files:pick', async (options = {}) => {
  const extensions = options.images ? ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] : ['pdf'];
  const result = await dialog.showOpenDialog(win, {
    title: options.title,
    buttonLabel: options.button,
    filters: [{ name: options.images ? 'PDF documents and images' : 'PDF documents', extensions }],
    properties: options.multiple === false ? ['openFile'] : ['openFile', 'multiSelections'],
  });
  if (!options.images) return result.canceled ? [] : result.filePaths;
  // Images are only ever read straight from this dialog, never by path from the window.
  const files = [];
  for (const file of result.canceled ? [] : result.filePaths) {
    files.push({ name: path.basename(file), pdf: /\.pdf$/i.test(file), data: await fs.readFile(file) });
  }
  return files;
});

handle('files:read', async (file, { remember = true } = {}) => {
  if (typeof file !== 'string' || !/\.pdf$/i.test(file)) return { ok: false, message: explain({ code: 'NOT_PDF' }) };
  const full = path.resolve(file);
  try {
    const { data, mtimeMs } = await readPdf(full);
    writable.add(full);
    await atMost(400, sync.look());
    const known = recents.data.files.find((entry) => samePath(entry.path, full));
    const pinned = pins.find(full)?.view;
    // A pinned document opens just as it was left. The page rail is as it is everywhere.
    const left = pinned ? { ...pinned, rail: undefined } : known ? { page: known.page, scale: known.scale } : null;
    const elsewhere = sync.pageElsewhere(full);
    if (remember) {
      shownPages.delete(fileKey(full));
      touchRecent(full);
      pins.note(full, { opened: Date.now() });
    }
    return {
      ok: true,
      path: full,
      name: path.basename(full),
      data,
      mtimeMs,
      // This computer may never have had it open.
      view: elsewhere ? { ...left, page: elsewhere } : left,
      elsewhere,
    };
  } catch (error) {
    return { ok: false, missing: error.code === 'ENOENT', name: path.basename(full), message: explain(error) };
  }
});

handle('files:save', async ({ path: file, data, mtimeMs, force }) => {
  if (!isWritable(file)) return { ok: false, message: 'Use Save as for this document.' };
  try {
    if (!force) {
      const current = await fs.stat(file).catch(() => null);
      if (current && Math.abs(current.mtimeMs - mtimeMs) > 1) return { ok: false, changed: true };
    }
    return { ok: true, mtimeMs: await writeAtomic(file, data) };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
});

/**
 * `source` is the document that something new was made from. That one is never replaced by it.
 * `taken` are the documents in other tabs, where someone may be at work.
 */
handle('files:save-as', async ({ name, dir, data, kind = 'pdf', source, taken = [] }) => {
  const folder = dir || app.getPath('documents');
  const result = await dialog.showSaveDialog(win, {
    defaultPath: path.join(folder, path.basename(name)),
    filters: kind === 'pdf' ? PDF_FILTER : [],
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  let file = result.filePath;
  if (kind === 'pdf' && !/\.pdf$/i.test(file)) {
    file += '.pdf';
    // Windows asked about the name without it, so nobody agreed to replacing this one.
    if (await fs.stat(file).catch(() => null)) return { ok: false, message: `There already is a ${path.basename(file)} in this folder. Choose another name, or pick that file in the list to replace it.` };
  }
  if (source && samePath(path.resolve(file), path.resolve(source))) return { ok: false, message: `This would replace ${path.basename(source)} itself. Choose another name.` };
  if (taken.some((other) => samePath(path.resolve(file), path.resolve(other)))) return { ok: false, message: `${path.basename(file)} is open in another tab. Close it there first, or choose another name.` };
  try {
    const mtimeMs = await writeAtomic(file, data);
    if (kind === 'pdf') {
      writable.add(file);
      touchRecent(file);
    }
    return { ok: true, path: file, name: path.basename(file), mtimeMs };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
});

/* A sound file. The place is chosen first, because making it can take long. Only such a place can be written to. */
const sounds = new Set();
handle('sound:choose', async ({ name, dir }) => {
  const extension = path.extname(name).slice(1) === 'wav' ? 'wav' : 'm4a';
  const result = await dialog.showSaveDialog(win, {
    defaultPath: path.join(dir || app.getPath('documents'), path.basename(name)),
    filters: [{ name: 'Sound', extensions: [extension] }],
  });
  if (result.canceled || !result.filePath) return null;
  let file = path.resolve(result.filePath);
  if (path.extname(file).toLowerCase() !== `.${extension}`) {
    file += `.${extension}`;
    // Windows asked about the name without it, so nobody agreed to replacing this one.
    for (let number = 2; await fs.stat(file).catch(() => null); number++) file = `${path.resolve(result.filePath)} (${number}).${extension}`;
  }
  sounds.add(file);
  return { path: file, name: path.basename(file) };
});
handle('sound:write', async ({ path: file, data }) => {
  if (!sounds.has(file)) return { ok: false, message: 'Choose a place for the sound file first.' };
  try {
    await writeAtomic(file, data);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
});

/* Search a folder. The window only gets what is in the folder that the user picked. */
handle('folder:pick', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Choose a folder to search',
    buttonLabel: 'Choose folder',
    defaultPath: settings.data.searchFolder ?? undefined,
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  settings.data.searchFolder = result.filePaths[0];
  settings.changed();
  return result.filePaths[0];
});
handle('folder:list', () => (settings.data.searchFolder ? listFolder(settings.data.searchFolder) : null));
handle('folder:read', (file) => readInFolder(settings.data.searchFolder, file));

handle('files:show', (file) => {
  if (isWritable(file) || sounds.has(file)) shell.showItemInFolder(file);
});

function touchRecent(file) {
  const { files } = recents.data;
  const index = files.findIndex((entry) => samePath(entry.path, file));
  const entry = index >= 0 ? files.splice(index, 1)[0] : { path: file };
  files.unshift({ ...entry, path: file, opened: Date.now() });
  files.length = Math.min(files.length, MAX_RECENTS);
  recents.changed();
  app.addRecentDocument(file);
}

handle('recents:list', () =>
  recents.data.files.map((entry) => ({ ...entry, name: path.basename(entry.path), dir: path.dirname(entry.path) })),
);
handle('recents:forget', (file) => {
  recents.data.files = recents.data.files.filter((entry) => !samePath(entry.path, file));
  recents.changed();
});
handle('recents:clear', () => {
  recents.data.files = [];
  app.clearRecentDocuments();
  recents.changed();
});
/** The page on which each open document is, to notice that someone turned it. */
const shownPages = new Map();
handle('recents:view', (file, { page, pages, scale, view }) => {
  // Opening or closing a document is not reading on, or it would win from the computer where someone did.
  const before = shownPages.get(fileKey(file));
  shownPages.set(fileKey(file), page);
  if (before && before !== page) sync.note('places', file, { page });
  pins.note(file, { view: { ...view, page, pages, scale } });
  const entry = recents.data.files.find((known) => samePath(known.path, file));
  if (!entry) return;
  Object.assign(entry, { page, pages, scale });
  recents.changed();
});

/* Where the answers are covered, per file. Kept apart from the recent files, so clearing that list leaves them. */
handle('covers:get', (file) => {
  const found = findCovers(covers.data.files, file);
  if (found) covers.changed(); // Now the one used last.
  return found;
});
handle('covers:set', (file, kept) => {
  if (keepCovers(covers.data.files, file, kept)) covers.changed();
  sync.note('covers', file, kept?.boxes?.length ? kept : null);
});

/* Copies of unsaved work */
handle('recovery:write', (copy) => recovery.write(copy));
handle('recovery:remove', (id) => recovery.remove(id));
handle('recovery:list', () => recovery.list());
handle('recovery:read', async (id) => {
  const copy = await recovery.read(id);
  // This path was written down by Blad itself when the user had the file open.
  if (copy.path) writable.add(copy.path);
  return copy;
});

/* What was open, closed and pinned */

/** Everything the window needs to know when it starts. `mode` says what to do with it. */
handle('session:start', async () => {
  sessions.turn();
  const session = sessions.previous;
  const wanted = settings.data.startup;
  if (wanted === 'home') return { mode: 'home', session };
  if (wanted === 'pinned') return { mode: (await sessions.begin()) ? 'pinned' : 'home', session, files: pins.files.map((entry) => ({ path: entry.path, view: entry.view })) };
  if (!session || sessions.emptied) return { mode: 'home', session };
  if (wanted === 'ask') return { mode: 'ask', session };
  // It didn't get through this twice, so one of the documents may be the cause.
  return (await sessions.begin()) ? { mode: 'continue', session } : { mode: 'ask', session, stuck: true };
});
handle('session:save', (state) => sessions.save(state));
handle('session:settled', () => sessions.settled());

handle('closed:list', () => closedTabs.files.map((entry) => ({ ...entry, name: path.basename(entry.path), dir: path.dirname(entry.path) })));
handle('closed:add', (entry) => closedTabs.add(entry));
handle('closed:remove', (id) => closedTabs.remove(id));

// Both without looking at the disk: a drive that is gone can take long to say so.
handle('pins:list', () => pins.files.map(({ path: file, label, view, opened, pinned }) => ({ path: file, label, view, opened, pinned, name: path.basename(file), dir: path.dirname(file) })));
handle('pins:paths', () => pins.files.map((entry) => entry.path));
/** Is it still there? Only for files that are pinned. */
handle('pins:look', async (file) => {
  const stats = isPdfPath(file) && pins.find(file) ? await statOf(file) : null;
  return { there: Boolean(stats), mtimeMs: stats?.mtimeMs ?? null, size: stats?.size ?? null };
});
handle('pins:add', async (file) => {
  const known = recents.data.files.find((entry) => isPdfPath(file) && samePath(entry.path, file));
  const added = await pins.add(file, { view: known && cleanView(known), opened: known?.opened });
  if (added) sync.note('pins', file, { label: null });
  return added;
});
handle('pins:remove', async (file) => {
  pins.remove(file);
  sync.note('pins', file, null);
  await thumbnails.remove(file);
});
handle('pins:order', (paths) => pins.order(paths));
handle('pins:rename', (file, label) => {
  pins.rename(file, label);
  const entry = pins.find(file);
  if (entry) sync.note('pins', file, { label: entry.label });
});

/** The user shows where a document went. Every list in which it was gets the new place. */
handle('files:locate', async (file) => {
  if (!isPdfPath(file)) return null;
  const result = await dialog.showOpenDialog(win, {
    title: `Where is ${path.basename(file)}?`,
    buttonLabel: 'Use this file',
    defaultPath: path.dirname(file),
    filters: PDF_FILTER,
    properties: ['openFile'],
  });
  const to = result.canceled ? null : result.filePaths[0];
  if (!to) return null;
  sessions.relink(file, to);
  closedTabs.relink(file, to);
  await pins.relink(file, to);
  const pin = pins.find(to);
  if (pin && !samePath(file, to)) {
    sync.note('pins', file, null);
    sync.note('pins', to, { label: pin.label });
  }
  const { files } = recents.data;
  const entry = files.find((known) => samePath(known.path, file));
  if (entry && !files.some((known) => samePath(known.path, to))) entry.path = to;
  else recents.data.files = files.filter((known) => !samePath(known.path, file) || samePath(file, to));
  recents.changed();
  return to;
});

/* Small pictures of pinned documents. Only of files that are pinned, and only while the user wants them. */
const mayPicture = (file) => settings.data.pinnedPreviews && isPdfPath(file) && Boolean(pins.find(file));
handle('thumbs:get', (file, mtimeMs) => (mayPicture(file) ? thumbnails.get(file, mtimeMs) : null));
handle('thumbs:set', async (file, mtimeMs, data) => {
  if (mayPicture(file) && Number.isFinite(mtimeMs) && data instanceof Uint8Array) await thumbnails.set(file, mtimeMs, data);
});

handle('speech:place', (file) => (settings.data.speechResume && isPdfPath(file) ? habits.spokenIn(file) : null));
handle('speech:keep', (file, place) => {
  if (isPdfPath(file) && (settings.data.speechResume || !place)) habits.speak(file, place);
});
handle('commands:used', () => habits.commands);
handle('commands:use', (id) => {
  if (settings.data.rememberCommands) habits.use(id);
});

/** One thing at a time, as the user asked. The documents themselves are never touched. */
const FORGET = {
  sessions: () => sessions.clear(),
  closed: () => closedTabs.clear(),
  places: async () => {
    for (const entry of recents.data.files) for (const key of ['page', 'pages', 'scale']) delete entry[key];
    sync.forgetPlaces();
    await Promise.all([recents.flush(), pins.forgetPlaces()]);
  },
  spoken: () => habits.clear('spoken'),
  thumbnails: () => thumbnails.clear(),
  commands: () => habits.clear('commands'),
  study: () => {
    sync.forgetStudy();
    return studyTime.clear();
  },
};
handle('privacy:forget', async (what) => {
  if (!Object.hasOwn(FORGET, what)) return false;
  await FORGET[what]();
  return true;
});

// The folder to search is only told to the window. Picking it is the one way to change it.
handle('settings:get', () => Object.fromEntries([...PUBLIC_SETTINGS, 'searchFolder'].map((key) => [key, settings.data[key]])));
handle('settings:set', (changes) => {
  const sound = cleanSettings(changes);
  // The divider's place is a share of the window.
  if ('splitAt' in changes && !(changes.splitAt > 0 && changes.splitAt < 1)) delete changes.splitAt;
  if ('paper' in changes && !['lined', 'squared'].includes(changes.paper)) delete changes.paper;
  for (const key of Object.keys(SETTING_DEFAULTS)) delete changes[key];
  Object.assign(changes, sound);
  for (const key of PUBLIC_SETTINGS) if (key in changes) settings.data[key] = changes[key];
  if ('theme' in changes) {
    nativeTheme.themeSource = theme().scheme ?? 'system';
    showThemeInTitleBar(); // Between two dark themes Windows itself notices no change.
  }
  if ('autoUpdate' in changes) lookForUpdates();
  if ('rememberClosed' in changes || 'closedLimit' in changes) closedTabs.set({ remember: settings.data.rememberClosed, limit: settings.data.closedLimit });
  if (changes.pinnedPreviews === false) thumbnails.clear();
  if (changes.speechResume === false) habits.clear('spoken');
  if (changes.rememberCommands === false) habits.clear('commands');
  if ('studyTime' in changes) studyTime.set(settings.data.studyTime);
  settings.changed();
});

/* Updates */

/** Not while developing or testing: only an installed Blad looks by itself. */
function lookForUpdates() {
  updater.automatic(settings.data.autoUpdate !== false && app.isPackaged && !process.env.BLAD_USER_DATA);
}

/** The PDF files in this list that are there. */
async function savedFiles(paths) {
  const found = [];
  for (const file of Array.isArray(paths) ? paths.slice(0, MAX_REOPEN) : []) {
    if (typeof file !== 'string' || !path.isAbsolute(file) || !/\.pdf$/i.test(file)) continue;
    if (await fs.stat(file).then((stats) => stats.isFile(), () => false)) found.push(file);
  }
  return found;
}

handle('update:state', () => updater.state);
handle('update:check', () => updater.check({ byHand: true }));
handle('update:install', async (paths) => {
  // Written down first: the installer ends Blad soon after it starts.
  settings.data.reopen = await savedFiles(paths);
  await Promise.all([settings, covers, recents, sessions, closedTabs, pins, habits, studyTime, sync].map((store) => store.flush()));
  const result = await updater.install();
  if (!result.ok) {
    settings.data.reopen = null;
    await settings.flush();
  }
  return result;
});

/* Sync with another computer */

/** Wait for it, but not for long: a folder on a slow drive may not hold anything up. */
const atMost = (ms, job) => Promise.race([job, new Promise((resolve) => setTimeout(resolve, ms))]);

/** What of Blad goes along, and how news from the other computer gets its place here. */
const withSync = {
  seed: () => ({
    places: [
      ...recents.data.files.filter(({ page }) => page).map(({ path: file, page, opened }) => ({ file, value: { page }, at: opened })),
      ...pins.files.filter(({ view }) => view?.page).map(({ path: file, view, opened, pinned }) => ({ file, value: { page: view.page }, at: opened ?? pinned })),
    ],
    pins: pins.files.map(({ path: file, label, pinned }) => ({ file, value: { label }, at: pinned })),
    covers: covers.data.files.map(({ path: file, pages, boxes }) => ({ file, value: { pages, boxes } })),
  }),
  days: () => studyTime.state.days,
  forgetDays: (day) => studyTime.forgetDays(day),
  async apply(kind, file, value) {
    if (kind === 'places') {
      const entry = recents.data.files.find((known) => samePath(known.path, file));
      if (entry) {
        if (value) entry.page = value.page;
        else for (const key of ['page', 'pages', 'scale']) delete entry[key];
        recents.changed();
      }
      pins.turnTo(file, value?.page);
    } else if (kind === 'covers') {
      if (keepCovers(covers.data.files, file, value ?? { pages: 1, boxes: [] })) covers.changed();
    } else if (!value) {
      pins.remove(file);
      await thumbnails.remove(file);
    } else {
      // The list of pins may arrive before the document itself does.
      if (!pins.find(file) && !((await statOf(file)) && (await pins.add(file)))) return false;
      pins.rename(file, value.label);
    }
    return true;
  },
};

function showSync(news = {}) {
  win?.webContents.send('sync', sync.state, { ...news, places: news.places?.map((file) => ({ path: file, page: sync.pageElsewhere(file) })) });
}

handle('sync:state', () => sync.state);
handle('sync:join', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Choose a folder that is on both computers',
    buttonLabel: 'Use this folder',
    defaultPath: sync.state.folder ?? process.env.OneDrive ?? undefined,
    properties: ['openDirectory'],
  });
  const folder = result.canceled ? null : result.filePaths[0];
  return folder ? sync.join(folder) : sync.state;
});
handle('sync:leave', () => sync.leave());

/* Focus timer */

/**
 * What a test run uses instead of a notification. A real one makes Electron point the Blad shortcut in the
 * Start menu at the copy that is running, so testing another copy would take the shortcut away from the installed one.
 */
class QuietNotice extends EventEmitter {
  constructor({ title, body }) {
    super();
    Object.assign(this, { title, body });
  }
  show() {
    app.emit('quiet-notice', this);
  }
  close() {}
}
const Notice = process.env.BLAD_USER_DATA ? QuietNotice : Notification;

/** Kept, because a notification that is cleaned up no longer hears a click. */
let notice = null;

function showTimer(state, ended) {
  studyTime?.timer(state);
  const news = ended && { ended, ...timerNews(ended, state) };
  win?.webContents.send('timer', state, news);
  if (!news || !win || win.isFocused()) return;
  // The window plays the sound, so Windows doesn't have to.
  notice?.close();
  notice = new Notice({ title: news.title, body: news.body, silent: true });
  notice.on('click', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  notice.show();
  win.flashFrame(true);
}

handle('timer', (action, value) => {
  if (action === 'set') {
    timer.set(value);
    settings.data.timer = timer.options;
    settings.changed();
  } else if (action === 'choose') timer.choose(value);
  else if (['start', 'pause', 'reset', 'clearRounds'].includes(action)) timer[action]();
  return timer.state;
});

/* Study time */

handle('study:at', (now) => studyTime.at(now));
handle('study:get', () => {
  const { days, ...state } = studyTime.state;
  return { ...state, days: sync.withOthers(days), others: sync.state.others };
});

// Signatures are encrypted with the Windows account, so copying the file elsewhere is useless.
handle('signatures:get', () => {
  const { signatures } = settings.data;
  if (!signatures || !safeStorage.isEncryptionAvailable()) return [];
  try {
    return JSON.parse(safeStorage.decryptString(Buffer.from(signatures, 'base64')));
  } catch {
    return [];
  }
});
handle('signatures:set', (list) => {
  if (!safeStorage.isEncryptionAvailable()) return false;
  settings.data.signatures = list.length ? safeStorage.encryptString(JSON.stringify(list)).toString('base64') : null;
  settings.changed();
  return true;
});

handle('window:print', ({ landscape = false, name = 'Document' } = {}) =>
  new Promise((resolve) => {
    win.setTitle(name);
    win.webContents.print({ silent: false, printBackground: true, landscape, margins: { marginType: 'none' } }, (ok, reason) => {
      win?.setTitle('Blad');
      resolve({ ok, reason });
    });
  }),
);
/** What the window has put in its print area, as a PDF with page numbers. */
handle('window:pdf', () =>
  win.webContents.printToPDF({
    pageSize: ['US', 'CA'].includes(app.getLocaleCountryCode()) ? 'Letter' : 'A4',
    printBackground: true,
    margins: { top: 0.75, bottom: 0.85, left: 0.8, right: 0.8 }, // Inches.
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate: '<div style="width: 100%; padding-right: 0.8in; text-align: right; font: 9px Bahnschrift, sans-serif; color: #4c5d54"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    generateTaggedPDF: true,
    generateDocumentOutline: true,
  }),
);
handle('window:fullscreen', (on) => win.setFullScreen(Boolean(on)));
handle('window:ready', () => {
  rendererReady = true;
  const paths = queuedPaths;
  queuedPaths = [];
  return paths;
});
handle('window:close-confirmed', () => {
  closeConfirmed = true;
  win.close();
});
handle('system:default-apps', () => shell.openExternal('ms-settings:defaultapps'));
/* Natural voices. The text goes to another process on this computer, and nowhere else. */
handle('voices:state', () => voices.state);
handle('voices:download', () => void voices.download());
handle('voices:stop', () => voices.stop());
handle('voices:remove', async () => {
  await speaker.end(); // Windows doesn't delete files that are in use.
  await voices.remove();
});
handle('voices:say', (text) => {
  if (voices.state.status !== 'ready') throw new Error('The voices aren’t here');
  return speaker.say(text);
});
handle('voices:hush', () => speaker.hush());

handle('system:speech', () => shell.openExternal('ms-settings:speech'));
handle('system:about', () => ({ version: app.getVersion(), packaged: app.isPackaged }));
