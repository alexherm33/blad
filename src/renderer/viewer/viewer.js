import { ask, el, isTyping } from '../dom.js';
import { fillIcons, icon } from '../icons.js';
import { wear } from '../themes.js';
import { formatPages, orderToPageInfo, parsePages, plural } from '../page-math.mjs';
import { pdfjs, openPdf, WASM_URL } from './pdf.js';
import { addHiddenText, addPageLabels, blankPdf, notePdf, separateForms, toSources, turnPages } from './pages.js';
import { textBoxes, withAppearances } from './appearance.js';
import { boxesOf, hasWork, marksIn, readsBack } from './proof.js';
import { allRead, unread, without } from './pictures.js';
import { drawForPrint, release } from './printing.js';
import { savableXfa } from './xfa.js';
import { FindBar } from './find.js';
import { NoteManager } from './notes.js';
import { Rail } from './rail.js';
import { HIGHLIGHT_OPTION, Tools } from './tools.js';
import { watchSelecting } from './selecting.js';
import { watchContents } from './contents.js';
import { unfinishedDrawings, watchShapes } from './shapes.js';
import { SafetyCopy, withUnfinished } from './safety.js';
import { finishTyping } from './typing.js';
import { Quiz } from './quiz.js';
import { Covers } from './covers.js';
import { pageMap } from '../box-math.mjs';
import { StudySummary } from './study.js';
import { addCopyButton, quotation } from './copying.js';
import { askPaper } from './paper.js';
import { selectedParts, watchLines } from './lining.js';
import { collectMarks } from './marks.js';
import { anyPicture, askLanguages, pagesWithoutText, readPages } from './ocr.js';
import { EventBus, LinkTarget, PDFFindController, PDFLinkService, PDFScriptingManager, PDFViewer, ScrollMode, SpreadMode } from '/pdfjs/web/pdf_viewer.mjs';

const host = window.parent.connectViewer(window);
const { blad, file } = host;
const $ = (id) => document.getElementById(id);
const container = $('container');

// Beside the document in use this one is on screen, so a focus() here would take the keys away.
for (const kind of [HTMLElement, SVGElement]) {
  const { focus } = kind.prototype;
  kind.prototype.focus = function (options) {
    if (!host.isBeside()) focus.call(this, options);
  };
}

const UNDO_STEPS = 8;
const UNDO_BYTES = 400 * 1024 * 1024;

let doc = null;
let task = null;
let password = host.file.password;
let dirty = false;
let touched = false;
/** Counts changes, to tell whether any came in while the document was being written. */
let revision = 0;
let writtenRevision = 0;
/** Set while Blad itself moves marks around for a safety copy. */
let borrowing = false;
let pointerHeld = false;
/** Recognising text in scans, while it runs: { stop }. */
let reading = null;
/** Resolves with whether this document has scanned pages. Looked up once, when first needed. */
let scans = null;
let running = Promise.resolve();
/** Page changes under way or waiting. Until they finish, page numbers in the rail are out of date. */
let changing = 0;
let gone = false;
let editState = {};
/** Page numbers as printed in the document (i, ii, 1, 2…), when they differ from the count. */
let labels = null;
let settings = host.settings;
const pageUndo = [];
const pageRedo = [];
/** The revision right after the last page change: anything later is work done since. */
let pagesChangedAt = 0;
/** Do marks survive when they are written behind the document? Known after the first time. */
let appendable = null;
const trail = [];

fillIcons();

/* ---------- PDF.js ---------- */

const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.BLANK, externalLinkRel: 'noopener noreferrer nofollow' });
const findController = new PDFFindController({ eventBus, linkService });
const scripting = new PDFScriptingManager({ eventBus, sandboxBundleSrc: '/pdfjs/build/pdf.sandbox.mjs', wasmUrl: WASM_URL });
const notes = new NoteManager({
  onChange: () => rail.notesChanged(),
  onWrite: () => changed(),
  onTyping: () => safety.touch(),
  onCancel: () => dirty || safety.clear(),
  onSave: () => save(),
});

/** Files that sit inside the PDF are saved through the normal Windows dialog, never opened. */
const downloadManager = {
  openOrDownloadData: (data, name) => saveAttachment(data, name),
  downloadData: (data, name) => saveAttachment(data, name),
  download: () => saveAs(),
};
async function saveAttachment(data, name) {
  const result = await blad.saveAs({ name: name || 'attachment', data, kind: 'attachment' });
  if (result.ok) toast(`Saved ${result.name}`);
  else if (!result.canceled) toast(result.message);
}

const pdfViewer = new PDFViewer({
  container,
  viewer: $('viewer'),
  eventBus,
  linkService,
  findController,
  scriptingManager: scripting,
  downloadManager,
  commentManager: notes,
  imageResourcesPath: '/pdfjs/web/images/',
  annotationEditorMode: pdfjs.AnnotationEditorType.NONE,
  annotationEditorHighlightColors: HIGHLIGHT_OPTION,
  enableHighlightFloatingButton: true,
  enableSelectionRendering: false, // Drawn by selecting.js, as one band a line.
  removePageBorders: true,
});
linkService.setViewer(pdfViewer);
scripting.setViewer(pdfViewer);

// Remember where a link was followed from, so Alt+Left can go back.
let returning = null;
const goToDestination = linkService.goToDestination.bind(linkService);
linkService.goToDestination = (dest) => {
  returning?.abort();
  trail.push(pdfViewer.currentPageNumber);
  if (trail.length > 50) trail.shift();
  return goToDestination(dest);
};

const findBar = new FindBar({ root: $('findbar'), eventBus, onClose: () => container.focus({ preventScroll: true }), findScans: hasScans, onScans: makeSearchable, onFolder: (words) => host.searchFolder(words) });
/** True once the document is there, false when it never came. */
let arrive;
const loaded = new Promise((resolve) => (arrive = resolve));
const tools = new Tools({
  buttons: [...document.querySelectorAll('button[data-tool]')],
  strip: $('strip'),
  eventBus,
  pdfViewer,
  blad,
  stamps: { list: () => settings.stamps ?? [], keep: (stamps) => host.changeSettings({ stamps }) },
  onError: toast,
  onBar: (bar) => addCopyButton(bar, copyWithSource),
  onUse: () => covers.stop(), // Choosing a tool ends covering.
});
watchSelecting({ container, eventBus, ready: () => ['select', 'highlight'].includes(tools.current) });
watchShapes({ container, pdfViewer, tools });
watchLines({ container, pdfViewer, tools });
// Links that come late must be covered like the others.
watchContents({ eventBus, pdfViewer, labelsOf: printedNumbers, onLinks: () => covers.draw() });
const rail = new Rail({
  root: $('rail'),
  goTo: (page) => (pdfViewer.currentPageNumber = page),
  goToDestination: (item) => {
    if (item.url) window.open(item.url);
    else if (item.dest) linkService.goToDestination(item.dest);
  },
  goToNote: goToMark,
  actions: {
    locked: () => changing > 0,
    reorder: (order, selected) => rebuild([orderToPageInfo(order)], { done: 'Pages moved', focus: selected }),
    remove: () => removePages(rail.selection),
    menu: (x, y) => sheetMenu.openAt(x, y),
  },
});
rail.parseDate = (text) => pdfjs.PDFDateString.toDateObject(text);

function goToMark({ page, rect }) {
  linkService.goToXY(page, rect[0], rect[3] + 60);
}
/** In a narrow window the rail lies over the page. */
const clearPage = () => isNarrow() && showRail(false, false);
/** Waits until this document is the one on screen. What takes the focus before that, takes the keys from another. */
async function inFront() {
  while (!gone && !host.isActive()) await new Promise((resolve) => setTimeout(resolve, 100));
}

/* ---------- studying ---------- */

const quiz = new Quiz({ bar: $('quiz'), container, pdfViewer, eventBus, titleOf: (colour) => settings.colourNames?.[colour] || colour });
// Boxes that aren't kept for the file yet go along in the safety copy.
const covers = new Covers({ bar: $('covering'), container, pdfViewer, eventBus, blad, file, toast, onUnkept: () => safety.touch(), onDraw: (boxes) => rail.setBoxes(boxes) });
const summary = new StudySummary({
  info: () => ({ doc, name: file.name, labels }),
  names: { get: () => settings, set: (changes) => host.changeSettings(changes) },
  inFront,
  onGo(mark) {
    clearPage();
    goToMark(mark);
  },
  // With boxes the marks are gathered again, so that each box gets its place among them.
  onTest: (marks) => (covers.boxes.length ? testYourself() : testMarks(marks)),
  toPdf: host.toPdf,
  async savePdf(name, data) {
    const result = await blad.saveAs({ name, dir: folderOf(file.path), data, source: file.path, taken: host.otherPaths({ unsaved: true }) });
    if (result.ok) toast(`Saved ${result.name}`, { label: 'Open', run: () => host.openWritten(result.path) });
    else if (!result.canceled) throw new Error(result.message);
    return result.ok;
  },
});

async function openSummary() {
  await running; // Pages may be on the move.
  if (!doc || gone) return;
  finishMark();
  quiz.stop();
  summary.open();
}

async function testYourself() {
  if (!doc) return;
  const marks = await whileBusy('Looking for highlights…', () => collectMarks(doc, { boxes: covers.boxes }));
  if (marks) await testMarks(marks);
}

async function testMarks(marks) {
  await inFront(); // While it looked, the user may have gone to another document.
  if (gone || document.querySelector('dialog[open]')) return;
  if (tools.current !== 'select') await tools.use('select');
  covers.stop();
  covers.showAll(false); // They come back covered after the test.
  if (quiz.start(marks)) return clearPage();
  const answer = await ask({
    title: 'Nothing to test yet',
    text: 'Highlight the words you want to learn, or put boxes over them with More > Cover the answers. Blad then covers them, and you try to recall each one.',
    buttons: [{ label: 'Close', value: null }, { label: 'Start highlighting', value: true, kind: 'primary' }],
  });
  if (answer && tools.current !== 'highlight') tools.use('marker');
}

async function coverAnswers() {
  if (!doc || presenting()) return;
  if (covers.editing) return covers.stop();
  quiz.stop();
  if (tools.current !== 'select') await tools.use('select');
  covers.start();
}

$('summary').addEventListener('click', openSummary);
$('quiz-start').addEventListener('click', testYourself);

/* ---------- opening ---------- */

async function open(bytes, view = {}, selected) {
  let canceled = false;
  let attempts = 0;
  let next = openPdf(bytes, { password });
  next.onPassword = async (retry) => {
    const answer = await askPassword(attempts++ > 0);
    if (answer === null) {
      canceled = true;
      next.destroy();
      return;
    }
    password = answer;
    retry(answer);
  };
  let opened;
  try {
    opened = await next.promise;
  } catch (error) {
    if (canceled) return 'canceled';
    throw error;
  }
  if (opened.isPureXfa) ({ task: next, doc: opened } = await savableXfa(next, opened));
  if (gone) {
    next.destroy();
    return 'canceled';
  }
  const previous = task;
  task = next;
  doc = opened;
  editState = {};
  scans = null;
  appendable = null;
  trail.length = 0;
  notes.destroy();
  quiz.stop();
  summary.close();
  covers.clear();
  watchChanges(doc.annotationStorage);

  const ready = new Promise((resolve) => eventBus.on('pagesinit', resolve, { once: true }));
  linkService.setDocument(doc);
  pdfViewer.setDocument(doc);
  tools.reset();
  await ready;
  labels = await printedNumbers(opened);
  pdfViewer.currentScaleValue = view.scale || settings.defaultZoom;
  if (view.spread) pdfViewer.spreadMode = view.spread;
  if (view.rotation) pdfViewer.pagesRotation = view.rotation;
  if (view.page > 1) pdfViewer.currentPageNumber = Math.min(view.page, doc.numPages);
  if (view.place && view.place.page === view.page && (await rotationOf(view.page)) === view.place.rotate) returnTo(view.place);
  rail.setDocument(doc, selected, labels);
  rail.setCurrent(pdfViewer.currentPageNumber);
  showPage();
  findBar.refresh();
  await previous?.destroy();
  return 'opened';
}

const rotationOf = async (page) => (await doc.getPage(page)).rotate;
const pageCorner = (page) => {
  const { left, top } = pdfViewer.getPageView(page - 1).div.getBoundingClientRect();
  return { left, top };
};
/** Scroll until the page lies where it lay before. */
function returnTo({ page, left, top }) {
  const now = pageCorner(page);
  container.scrollBy({ left: now.left - left, top: now.top - top, behavior: 'instant' });
}

async function printedNumbers(opened) {
  const all = await opened.getPageLabels().catch(() => null);
  return all?.length === opened.numPages && all.some((label, index) => label && label !== String(index + 1)) ? all : null;
}

function watchChanges(storage) {
  let adopting = false;
  const setValue = storage.setValue.bind(storage);
  storage.setValue = (key, value) => {
    // Taking up a tool makes the marks that are in the file editable. That changes nothing yet.
    adopting = Boolean(value?.annotationElementId) && !storage.has(key);
    setValue(key, value);
    adopting = false;
  };
  storage.onSetModified = () => {
    // Forms may fill themselves in while opening. That is not the user's change.
    if (!touched || adopting) queueMicrotask(() => storage.resetModified());
    else changed();
  };
}
for (const type of ['pointerdown', 'keydown', 'paste', 'drop']) {
  window.addEventListener(type, () => (touched = true), { capture: true });
}
window.addEventListener('pointerdown', () => (pointerHeld = true), { capture: true });
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => (pointerHeld = false), { capture: true });
window.addEventListener('blur', ({ target }) => target === window && (pointerHeld = false));

async function askPassword(wrong) {
  await inFront();
  if (gone) return null;
  const input = el('input', { class: 'field', type: 'password', 'aria-label': 'Password', autocomplete: 'off' });
  const answer = await ask({
    title: 'This document is protected',
    text: wrong ? 'That password is not right. Try again.' : `Enter the password for ${file.name}.`,
    content: input,
    buttons: [{ label: 'Cancel', value: false }, { label: 'Open', value: true, kind: 'primary' }],
  });
  return answer ? input.value : null;
}

/* ---------- saving ---------- */

function setDirty(value) {
  dirty = value;
  $('save').disabled = !dirty && Boolean(file.path);
  host.update({ dirty });
}

/** The user changed something. */
function changed() {
  if (borrowing) return;
  revision++;
  pageRedo.length = 0;
  // "Undo" in a message was about the change before this one.
  $('toast').querySelector('button')?.remove();
  setDirty(true);
  safety.touch();
  rail.notesChanged();
}

const safety = new SafetyCopy({
  id: file.recovery,
  blad,
  mayRun: () => !pointerHeld && !changing,
  write: (wanted) => quietly(async () => {
    const worthIt = () => dirty || notes.writing;
    if (!doc || !worthIt()) return;
    // Everything else is kept safe without a picture that takes long, or that is still being chosen.
    await allRead(doc.annotationStorage, 2000);
    const data = await collect(true);
    if (!wanted() || !worthIt()) return;
    await blad.writeRecovery({ id: safety.id, data, covers: covers.forCopy(), name: file.name, path: file.path, mtimeMs: file.mtimeMs, page: pdfViewer.currentPageNumber, scale: pdfViewer.currentScaleValue });
  }),
  onError: () => toast('Blad can’t keep a safety copy of your changes right now. Save often.'),
});

/**
 * PDF.js keeps a drawing or text box in progress to itself until the tool changes.
 * Finish it first, or it would be missing from the file. The same goes for a note.
 */
function finishMark() {
  notes.finish();
  uiManager?.endCurrentEditing();
}
container.addEventListener('pointerup', ({ target }) => {
  // A finished mark reports itself. This is for a line that may still be continued.
  if (tools.current === 'draw' && target.closest?.('.annotationEditorLayer') && unfinishedDrawings(pdfViewer, uiManager).length) changed();
});
container.addEventListener('input', ({ target }) => {
  if (target.closest?.('.annotationEditorLayer')) changed();
});

/** The document as it is on screen, marks and form entries included. Whoever is typing can go on, unless the pages are about to change. */
async function currentBytes({ goOn = true } = {}) {
  const putBack = finishTyping({ container, ui: uiManager, finishMarks: finishMark });
  await scripting.dispatchWillSave().catch(() => {});
  if (goOn && host.isActive()) putBack();
  if (!(await allRead(doc.annotationStorage, 15_000))) throw new Error('A picture on the page is still being read. Try again in a moment.');
  writtenRevision = revision;
  return collect();
}

/** Marks and pages as a PDF. For a safety copy, whatever is still being typed or drawn goes along. */
async function collect(unfinished = false) {
  const { data, boxes } = await writtenWhole(unfinished);
  return boxes.length ? withAppearances(data, boxes, password) : data;
}

/** What `write` gives, once it is sure that the changes can be read back from it. */
async function writtenWhole(unfinished) {
  const written = await write(unfinished);
  const { data, marks } = written;
  if (appendable !== null || !marks) return written;
  // PDF.js adds changes at the end of the file. In some damaged files readers never get that
  // far, and the changes would be lost without a word. Then the whole document is written anew.
  const found = await readsBack(data, marks, { doc, password });
  if (found === null) return written; // Nothing to tell by yet.
  appendable = found;
  if (appendable) return written;
  const anew = await write(unfinished);
  if (anew.data && (await readsBack(anew.data, anew.marks, { doc, password })) !== false) return anew;
  appendable = null;
  throw new Error('This file is damaged in a way that keeps your changes from being added to it.');
}

async function write(unfinished) {
  const storage = doc.annotationStorage;
  let marks = null;
  let boxes = [];
  const read = () => {
    if (!storage.size) return doc.getData();
    marks = marksIn(storage);
    boxes = textBoxes(storage);
    return appendable === false ? writeAnew() : doc.saveDocument();
  };
  let data;
  borrowing = true;
  try {
    data = without(unread(storage), () => (unfinished ? withUnfinished({ doc, pdfViewer, ui: uiManager, pen: tools.pen, note: notes.writing, read }) : read()));
  } finally {
    borrowing = false;
    // From here on every change is news again, also while the PDF is being put together.
    storage.resetModified();
  }
  const bytes = await data.catch((error) => {
    if (!doc.isPureXfa) throw error;
    console.warn('This form can’t be saved:', error.message);
    throw new Error('Blad can’t save what you filled in in this kind of form. Print it to keep it on paper.');
  });
  return { data: bytes, marks, boxes };
}

const isMark = ([key, value]) => typeof value?.serialize === 'function' || key.startsWith('pdfjs_internal_editor_');
const formEntries = () => [...doc.annotationStorage].filter((entry) => !isMark(entry));

/** Every page put together again. PDF.js does that without what was filled in, so that is added afterwards. */
async function writeAnew() {
  const entries = formEntries().map(([id, value]) => [id, { ...value }]);
  // Right away: what is still being typed or drawn is only lent to the document for a moment.
  const extracting = doc.extractPages([allPages()]);
  const names = entries.length ? await doc.getFieldObjects() : null;
  const data = await extracting;
  if (!data || !names) return data;
  return withCopy(data, async (copy) => {
    // The fields got other numbers, but their names and their order stayed.
    const fields = await copy.getFieldObjects();
    const ids = new Map([...names.keys()].flatMap((name) => boxesOf(names, name).map(({ id }, i) => [id, boxesOf(fields, name)[i]?.id])));
    for (const [id, value] of entries) if (ids.get(id)) copy.annotationStorage.setValue(ids.get(id), value);
    return copy.annotationStorage.size ? copy.saveDocument() : data;
  });
}

async function withCopy(bytes, use) {
  const copying = openPdf(bytes, { password });
  try {
    return await use(await copying.promise);
  } finally {
    await copying.destroy();
  }
}

/** Pages put together from `sources`. `written` is this document as it would be saved now, with what was filled in. */
// A text box that is drawn afterwards is only in `written` as well.
const extract = (sources, written) => (formEntries().length || textBoxes(doc.annotationStorage).length ? withCopy(written, (copy) => copy.extractPages(sources)) : doc.extractPages(sources));

/** The document was written as it was at `writtenRevision`. */
function wasWritten() {
  setDirty(revision !== writtenRevision);
  if (!dirty) safety.clear();
  // What is in the file now is no longer what an undone page change goes back to.
  for (const step of [...pageUndo, ...pageRedo]) step.dirty = true;
  covers.saved();
}

let uiManager = null;
eventBus.on('annotationeditoruimanager', (event) => {
  uiManager = event.uiManager;
  // PDF.js only reports the first change after saving, and never a mark that was moved or recoloured.
  const add = uiManager.addCommands.bind(uiManager);
  const reporting = (step) => () => {
    step();
    changed();
  };
  uiManager.addCommands = (command) => {
    add({ ...command, cmd: reporting(command.cmd), undo: reporting(command.undo) });
    changed();
  };
});

async function save() {
  await running;
  if (!doc) return false;
  if (!file.path) return saveAs();
  if (!dirty) finishMark();
  if (!dirty) return true;
  return whileBusy('Saving…', async () => {
    const data = await currentBytes();
    let result = await blad.save({ path: file.path, data, mtimeMs: file.mtimeMs });
    if (result.changed) {
      const answer = await ask({
        title: 'This file was changed by another program',
        text: `${file.name} on disk is newer than the one you opened. Saving here replaces those changes.`,
        buttons: [{ label: 'Cancel', value: null }, { label: 'Replace', value: 'force', kind: 'danger' }, { label: 'Save a copy', value: 'copy', kind: 'primary' }],
      });
      if (answer === 'copy') return writeCopy(data);
      if (answer === 'force') result = await blad.save({ path: file.path, data, force: true });
    }
    if (!result.ok) {
      if (result.message) await failed('Can’t save this document', result.message);
      return false;
    }
    file.mtimeMs = result.mtimeMs;
    wasWritten();
    scripting.dispatchDidSave();
    toast('Saved');
    return true;
  });
}

const saveAs = () => (doc ? whileBusy('Saving…', async () => writeCopy(await currentBytes())) : false);

async function writeCopy(data) {
  const result = await blad.saveAs({ name: file.name, dir: folderOf(file.path), data, taken: host.otherPaths() });
  if (!result.ok) {
    if (!result.canceled) await failed('Can’t save this document', result.message);
    return false;
  }
  Object.assign(file, { path: result.path, name: result.name, mtimeMs: result.mtimeMs });
  host.update({ path: result.path, name: result.name });
  wasWritten();
  rememberView();
  toast(`Saved as ${result.name}`);
  return true;
}

const folderOf = (path) => path?.replace(/[\\/][^\\/]*$/, '');
const failed = (title, text) => ask({ title, text, buttons: [{ label: 'OK', value: null, kind: 'primary' }] });

/* ---------- changing pages ---------- */

const allPages = () => ({ document: null });

/** Some documents can't be rebuilt, or their author has locked the pages. */
async function mayChangePages() {
  if (doc.isPureXfa) {
    toast('Pages of this kind of form can’t be changed.');
    return false;
  }
  const allowed = await doc.getPermissions(); // null: no restrictions
  const { MODIFY_CONTENTS, ASSEMBLE } = pdfjs.PermissionFlag;
  if (allowed && ![...allowed].some((flag) => flag === MODIFY_CONTENTS || flag === ASSEMBLE)) {
    toast('The author of this document doesn’t allow changing its pages.');
    return false;
  }
  return true;
}

async function protection() {
  const { info } = await doc.getMetadata();
  return info.EncryptFilterName ? { password, allowed: await doc.getPermissions() } : null;
}

/**
 * Rebuild the document from page sources, or with `change(bytes)`.
 * The version before is kept, so every page change can be undone.
 */
async function rebuild(sources, options) {
  // A second click while pages are changing would act on the wrong pages.
  if (!doc || changing || isReading()) return;
  changing++;
  try {
    if (await mayChangePages()) await rebuildNow(sources, options);
  } finally {
    changing--;
  }
}

/** What is typed or drawn while the pages are replaced would go with the old ones. So nothing is, for that moment. */
async function holdingStill(job) {
  const putBack = finishTyping({ container, ui: uiManager, finishMarks: finishMark });
  const wasHere = container.contains(document.activeElement);
  container.inert = true;
  try {
    return await job();
  } catch (error) {
    container.inert = false;
    putBack();
    throw error;
  } finally {
    container.inert = false;
    if (wasHere && host.isActive() && !document.querySelector('dialog[open]')) {
      if (!container.contains(document.activeElement)) container.focus({ preventScroll: true });
    }
  }
}

async function rebuildNow(sources, options) {
  await whileBusy('Changing pages…', () => holdingStill(() => putTogether(sources, options)));
}

async function putTogether(sources, { change, spare, done, focus, page }) {
  const before = await currentBytes({ goOn: false });
  let after = sources ? await extract(sources, before) : before;
  if (!after) throw new Error('The pages could not be rebuilt. The file may be damaged.');
  if (change) {
    const written = after;
    const apply = (how) => how(written).catch((error) => changeAnew(written, how, error));
    after = await apply(change).catch((error) => {
      if (!spare) throw error;
      console.warn('The page numbers could not be kept:', error.message);
      return apply(spare);
    });
  }
  const step = { bytes: before, page: pdfViewer.currentPageNumber, dirty };
  const count = doc.numPages;
  pageUndo.push(step);
  let size = pageUndo.reduce((sum, { bytes }) => sum + bytes.byteLength, 0);
  while (pageUndo.length > UNDO_STEPS || (pageUndo.length > 1 && size > UNDO_BYTES)) size -= pageUndo.shift().bytes.byteLength;
  await open(after, { ...(await currentView()), page: page ?? (focus ? focus[0] + 1 : pdfViewer.currentPageNumber) }, focus);
  step.covers = covers.move({ map: pageMap(sources, count, doc.numPages) }, doc.numPages);
  changed();
  pagesChangedAt = revision;
  toast(done, { label: 'Undo', run: undoPages });
}

/** pdf-lib gives up on damaged files that PDF.js can still read. Let PDF.js write the document anew, and try again. */
async function changeAnew(written, change, reason) {
  console.warn('Rebuilding the document first:', reason.message);
  const clean = await withCopy(written, (copy) => copy.extractPages([allPages()]));
  if (!clean) throw new Error('The pages could not be rebuilt. The file may be damaged.');
  return change(clean);
}

/** Go to the version of the pages on top of one pile, and put this one on the other. */
async function stepPages(from, to, busy, done) {
  if (!from.length || isReading()) return;
  // Marks go back one by one first. What is left can't: entries in a form, notes, or anything that was saved since.
  if (from === pageUndo && revision !== pagesChangedAt && hasWork(doc.annotationStorage)) {
    const answer = await ask({
      title: 'Undo the last page change?',
      text: 'What you filled in or marked after it goes away as well. Redo (Ctrl+Y) brings it back.',
      buttons: [{ label: 'Cancel', value: null }, { label: 'Undo', value: true, kind: 'primary' }],
    });
    if (!answer || gone) return;
  }
  changing++;
  try {
    await whileBusy(busy, () => holdingStill(async () => {
      if (!from.length) return;
      const now = { bytes: await currentBytes({ goOn: false }), page: pdfViewer.currentPageNumber, dirty };
      const step = from.pop();
      const rest = [...pageRedo];
      await open(step.bytes, { ...(await currentView()), page: step.page });
      now.covers = covers.move(step.covers, doc.numPages);
      if (step.dirty) changed();
      else {
        setDirty(false);
        safety.clear();
      }
      pagesChangedAt = revision;
      pageRedo.splice(0, Infinity, ...rest);
      to.push(now);
      toast(done);
    }));
  } finally {
    changing--;
  }
}
const undoPages = () => stepPages(pageUndo, pageRedo, 'Undoing…', 'Undone');
const redoPages = () => stepPages(pageRedo, pageUndo, 'Redoing…', 'Done again');

function removePages(pages) {
  if (!doc) return;
  if (pages.length >= doc.numPages) {
    toast('A PDF needs at least one page.');
    return;
  }
  rebuild([{ document: null, excludePages: pages }], {
    done: `Deleted ${plural(pages.length, 'page')}`,
    page: Math.min(pages[0] + 1, doc.numPages - pages.length),
  });
}

function turn(angle) {
  const pages = rail.selection;
  rebuild(null, { change: async (bytes) => turnPages(bytes, pages, angle, await protection()), done: `Turned ${plural(pages.length, 'page')}`, focus: pages });
}

async function pullOut(pages) {
  // While pages are changing, these numbers may soon belong to others.
  if (!doc || changing || !(await mayChangePages()) || changing) return;
  await whileBusy('Copying pages…', async () => {
    const data = await extract([{ document: null, includePages: pages }], await currentBytes());
    if (!data) throw new Error('These pages could not be copied.');
    const base = file.name.replace(/\.pdf$/i, '');
    host.openBytes(`${base}, page ${formatPages(pages.map((page) => page + 1))}.pdf`, data, password);
  });
}

async function choosePagesToPullOut() {
  const value = formatPages(rail.selection.map((page) => page + 1));
  const pages = await askPages({ title: 'Copy pages to a new PDF', text: 'This document stays as it is.', button: 'Copy pages', value });
  if (pages) pullOut(pages.map((page) => page - 1));
}

/** Put sources after the last selected page. */
async function insert(sources, count, done) {
  const names = Array.from((await doc.getFieldObjects())?.keys() ?? [], (name) => name.split('.')[0]);
  const added = await separateForms(sources, names);
  const after = rail.selection.at(-1);
  const focus = Array.from({ length: count }, (_, step) => after + 1 + step);
  // PDF.js writes pages from two sources without the password and the printed page numbers, so both are put back.
  const kept = await protection();
  const printed = labels;
  const locked = kept && ((bytes) => turnPages(bytes, [], 0, kept));
  const change = printed ? (bytes) => addPageLabels(bytes, printed, after, kept) : locked;
  // A damaged file gets the page without the numbers rather than not at all, but never without its password.
  const spare = printed && (locked || (async (bytes) => bytes));
  return rebuild([allPages(), ...added.map((source) => ({ ...source, insertAfter: after }))], { done, focus, change, spare });
}

async function insertFiles() {
  if (!doc) return;
  const files = await host.pickFiles({ title: 'Choose PDFs and images to add', button: 'Add', images: true });
  if (!files.length) return;
  const { sources, skipped } = await toSources(files, async (name, wrong) => {
    const input = el('input', { class: 'field', type: 'password', 'aria-label': 'Password' });
    const unlock = await ask({ title: `${name} is protected`, text: wrong ? 'That password is not right. Try again.' : 'Enter its password.', content: input, buttons: [{ label: 'Skip this file', value: false }, { label: 'Unlock', value: true, kind: 'primary' }] });
    return unlock ? input.value : null;
  });
  if (skipped.length) toast(`Could not read ${skipped.join(', ')}`);
  if (sources.length) await insert(sources, 1, `Added ${plural(sources.length, 'file')}`);
}

async function insertBlank() {
  if (!doc) return;
  const page = await doc.getPage(rail.selection.at(-1) + 1);
  const { width, height } = page.getViewport({ scale: 1 });
  await insert([{ document: await blankPdf(width, height) }], 1, 'Added a blank page');
}

async function addNotePage() {
  if (!doc || !(await mayChangePages())) return;
  const after = rail.selection.at(-1);
  const paper = await askPaper(labels?.[after] || after + 1, settings.paper);
  if (!paper) return;
  host.changeSettings({ paper });
  const page = await doc.getPage(rail.selection.at(-1) + 1);
  const { width, height } = page.getViewport({ scale: 1 });
  await insert([{ document: await notePdf(width, height, paper) }], 1, 'Added a note page');
}

/* ---------- quoting ---------- */

const COVERED = 'Part of that is covered. Click the box to look first.';
/** Does the selection run over a page whose words aren't there to be read? */
function selectsUndrawn() {
  const selection = document.getSelection();
  if (selection.isCollapsed || !selection.rangeCount) return false;
  const range = selection.getRangeAt(0);
  return [...pdfViewer.viewer.querySelectorAll('.page')].some((page) => range.intersectsNode(page) && !page.querySelector('.textLayer'));
}
function hidesSelection() {
  const selection = document.getSelection();
  return !selection.isCollapsed && selection.rangeCount > 0 && covers.hides(selection.getRangeAt(0));
}
// Copying would give away what a box covers. Leaving words out unnoticed would be worse than saying so.
window.addEventListener('copy', (event) => {
  if (!hidesSelection()) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  toast(COVERED);
}, { capture: true });

async function copyWithSource() {
  if (!doc) return;
  if (hidesSelection()) return toast(COVERED);
  // After Ctrl+A only the pages that are drawn would come along, as if that were all of it.
  if (selectsUndrawn()) return toast('That is too much to quote. Select fewer pages.');
  const text = quotation(container, file.name, labels);
  if (!text) return toast('Select some text first.');
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied with source');
  } catch {
    toast('Blad couldn’t copy that. Try again.');
  }
}

/* ---------- text in scans ---------- */

function hasScans() {
  const current = doc;
  scans ??= pagesWithoutText(current).then((numbers) => anyPicture(current, numbers)).catch(() => false);
  return scans;
}

/** Page numbers must stay the same while pages are being read. */
function isReading() {
  if (reading) toast('Blad is still reading the scans. Stop that first to change pages.');
  return Boolean(reading);
}

async function makeSearchable() {
  if (!doc || reading || changing || !(await mayChangePages())) return;
  const numbers = await quietly(() => pagesWithoutText(doc));
  if (!numbers.length) return toast('Every page already has text you can search.');
  const languages = await askLanguages(numbers.length, settings.scanLanguages);
  if (!languages || reading || changing) return;
  host.changeSettings({ scanLanguages: languages });

  const job = $('job');
  const [say, stop] = job.children;
  const abort = new AbortController();
  reading = { stop: () => abort.abort() };
  stop.onclick = reading.stop;
  say.textContent = 'Getting ready to read…';
  job.hidden = false;
  let pages;
  try {
    pages = await readPages(doc, numbers, { languages, signal: abort.signal, onProgress: (done, all) => (say.textContent = `Read ${done} of ${plural(all, 'page')}`) });
    // Adding the text reloads the document. Don't do that under someone's hands.
    while (!gone && (pointerHeld || isBusyWriting())) {
      if (!pointerHeld) say.textContent = 'Finished reading. Click beside the text you’re typing to add the words.';
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  } catch (error) {
    if (!gone) await failed('Can’t read these scans', error.message);
    return;
  } finally {
    reading = null;
    job.hidden = true;
  }
  if (gone) return;
  if (!pages.length) return toast(abort.signal.aborted ? 'Stopped. Nothing was changed.' : 'No readable text was found in these pages.');
  await rebuild(null, {
    change: async (bytes) => addHiddenText(bytes, pages, await protection()),
    done: `${plural(pages.length, 'page')} can now be searched`,
    page: pdfViewer.currentPageNumber,
  });
}

/** On the page or in a window, that is. The search box and the page number stay when the document is loaded again. */
const isBusyWriting = () => (isTyping(document.activeElement) && container.contains(document.activeElement)) || Boolean(document.querySelector('dialog[open]'));

/* ---------- printing ---------- */

function askPages({ title, text, button, value }) {
  const input = el('input', { class: 'field', type: 'text', 'aria-label': 'Pages', value, autocomplete: 'off' });
  const error = el('p', { class: 'error', role: 'alert' });
  return new Promise((resolve) => {
    const run = el('button', { type: 'button', class: 'button primary' }, button);
    const cancel = el('button', { type: 'button', class: 'button' }, 'Cancel');
    const dialog = el('dialog', { 'aria-labelledby': 'pages-title' }, el('h2', { id: 'pages-title' }, title), text ? el('p', {}, text) : null, input, error, el('div', { class: 'actions' }, cancel, run));
    const finish = (pages) => {
      dialog.close();
      dialog.remove();
      resolve(pages);
    };
    run.addEventListener('click', () => {
      try {
        finish(parsePages(input.value, doc.numPages));
      } catch (reason) {
        error.textContent = reason.message;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
      }
    });
    cancel.addEventListener('click', () => finish(null));
    dialog.addEventListener('cancel', () => finish(null));
    dialog.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter' && event.target === input) run.click();
    });
    document.body.append(dialog);
    dialog.showModal();
    input.select();
  });
}

async function print() {
  if (!doc) return;
  const total = doc.numPages;
  const pages = total === 1 ? [1] : await askPages({ title: 'Print', text: `Pages to print. This document has ${total}; you choose the printer next.`, button: 'Continue', value: `1-${total}` });
  if (!pages) return;
  const abort = new AbortController();
  await whileBusy('Preparing to print…', async (progress) => {
    const putBack = finishTyping({ container, ui: uiManager, finishMarks: finishMark });
    await scripting.dispatchWillPrint().catch(() => {});
    putBack();
    const drawn = await drawForPrint(doc, pages, { signal: abort.signal, onProgress: (done, all) => all > 3 && progress(`Preparing page ${done + 1} of ${all}…`) });
    try {
      const result = await host.print({ name: file.name, pages: drawn });
      if (!result.ok && result.reason && !/cancel/i.test(result.reason)) toast(`Printing failed: ${result.reason}`);
    } finally {
      release(drawn);
      scripting.dispatchDidPrint();
    }
  });
}

/* ---------- view ---------- */

const viewNow = () => ({ page: pdfViewer.currentPageNumber, scale: pdfViewer.currentScaleValue, spread: pdfViewer.spreadMode });
/** With what is needed to put the reader back in the same place after the document is replaced. */
async function currentView() {
  const { page, ...view } = viewNow();
  return { ...view, page, rotation: pdfViewer.pagesRotation, place: { page, rotate: await rotationOf(page), ...pageCorner(page) } };
}

function rememberView() {
  if (!file.path || !doc || document.body.classList.contains('presenting')) return;
  blad.rememberView(file.path, { page: pdfViewer.currentPageNumber, pages: doc.numPages, scale: pdfViewer.currentScaleValue });
}

function showPage() {
  const number = pdfViewer.currentPageNumber;
  const label = labels?.[number - 1];
  $('page').value = label || number;
  $('page-count').textContent = !doc ? '' : label ? `(${number} / ${doc.numPages})` : `/ ${doc.numPages}`;
  $('previous').disabled = pdfViewer.currentPageNumber <= 1;
  $('next').disabled = !doc || pdfViewer.currentPageNumber >= doc.numPages;
}

let rememberTimer;
eventBus.on('pagechanging', ({ pageNumber }) => {
  showPage();
  rail.setCurrent(pageNumber);
  clearTimeout(rememberTimer);
  rememberTimer = setTimeout(rememberView, 800);
});
eventBus.on('scalechanging', ({ scale, presetValue }) => {
  const select = $('zoom');
  const custom = $('zoom-custom');
  const known = [...select.options].some((option) => option !== custom && option.value === String(presetValue ?? scale));
  custom.hidden = known;
  if (!known) custom.textContent = `${Math.round(scale * 100)}%`;
  select.value = known ? String(presetValue ?? scale) : 'custom';
});
eventBus.on('editingstateschanged', ({ details }) => Object.assign(editState, details));
eventBus.on('namedaction', ({ action }) => ({ Print: print, Find: () => findBar.open(), SaveAs: saveAs, GoToPage: () => $('page').select() })[action]?.());
eventBus.on('print', print);
eventBus.on('download', saveAs);

/**
 * PDF.js zooms around the place it noted at the last scroll event. Right after a jump
 * that is still the old page, so let it look again first.
 */
function setScale(value) {
  pdfViewer.update();
  pdfViewer.currentScaleValue = value;
}

const FIT = ['page-width', 'page-fit', 'page-actual'];
$('zoom').addEventListener('change', ({ target }) => {
  if (target.value === 'custom') return;
  setScale(target.value);
  if (FIT.includes(target.value)) host.changeSettings({ defaultZoom: target.value });
  container.focus({ preventScroll: true });
});
const zoom = (steps) => {
  pdfViewer.update();
  pdfViewer.updateScale({ steps, drawingDelay: 300 });
};
$('zoom-in').addEventListener('click', () => zoom(1));
$('zoom-out').addEventListener('click', () => zoom(-1));
container.addEventListener(
  'wheel',
  (event) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    pdfViewer.updateScale({ scaleFactor: Math.exp(-event.deltaY / 400), drawingDelay: 300, origin: [event.clientX, event.clientY] });
  },
  { passive: false },
);
// Fit again when the window or the rail changes size. Not when the tool options open:
// that would redraw the page, and a text box someone just started typing in with it.
let room = '';
new ResizeObserver(() => {
  const next = `${container.clientWidth} ${container.offsetHeight + $('strip').offsetHeight}`;
  if (next === room) return;
  room = next;
  if (doc && FIT.includes(pdfViewer.currentScaleValue)) pdfViewer.currentScaleValue = pdfViewer.currentScaleValue;
}).observe(container);

$('previous').addEventListener('click', () => pdfViewer.previousPage());
$('next').addEventListener('click', () => pdfViewer.nextPage());
$('page').addEventListener('focus', ({ target }) => target.select());
$('page').addEventListener('change', ({ target }) => {
  const number = Number(target.value);
  const labelled = labels?.indexOf(target.value.trim()) ?? -1;
  if (labelled >= 0) pdfViewer.currentPageNumber = labelled + 1;
  else if (Number.isInteger(number) && number >= 1 && number <= doc.numPages) pdfViewer.currentPageNumber = number;
  showPage();
});
$('page').addEventListener('keydown', ({ key }) => key === 'Enter' && container.focus({ preventScroll: true }));

/* ---------- rail ---------- */

const isNarrow = () => innerWidth <= 700;
/** In half a window the rail is only over the page for a moment, so that isn't kept as a wish. */
const toggleRail = () => showRail($('rail').hidden, !(host.isSplit() && isNarrow()));
function showRail(on, remember = true) {
  $('rail').hidden = !on;
  $('toggle-rail').setAttribute('aria-pressed', String(on));
  if (remember) host.changeSettings({ rail: on });
}
function sizeRail(width) {
  const size = Math.round(Math.max(176, Math.min(420, width)));
  $('rail').style.width = `${size}px`;
  $('rail-edge').setAttribute('aria-valuenow', size);
  return size;
}
$('toggle-rail').addEventListener('click', toggleRail);
// Whoever goes on in the document has let go of the sheet that was clicked in the rail.
for (const type of ['wheel', 'pointerdown', 'keydown']) window.addEventListener(type, (event) => event.composedPath().includes($('rail')) || rail.letGo(), { capture: true, passive: true });
$('rail-edge').addEventListener('pointerdown', (event) => {
  event.preventDefault();
  const edge = event.currentTarget;
  edge.setPointerCapture(event.pointerId);
  const move = ({ clientX }) => sizeRail(clientX);
  edge.addEventListener('pointermove', move);
  edge.addEventListener('lostpointercapture', () => {
    edge.removeEventListener('pointermove', move);
    host.changeSettings({ railWidth: $('rail').offsetWidth });
  }, { once: true });
});
$('rail-edge').addEventListener('keydown', ({ key }) => {
  const step = { ArrowLeft: -16, ArrowRight: 16 }[key];
  if (step) host.changeSettings({ railWidth: sizeRail($('rail').offsetWidth + step) });
});
$('turn-left').addEventListener('click', () => turn(-90));
$('turn-right').addEventListener('click', () => turn(90));
$('pull-out').addEventListener('click', () => pullOut(rail.selection));
$('remove').addEventListener('click', () => removePages(rail.selection));

/* ---------- menus ---------- */

class Menu {
  constructor(items, button) {
    this.items = items;
    this.button = button;
    this.node = el('div', { class: 'menu', role: 'menu', popover: 'auto' });
    this.node.addEventListener('keydown', (event) => this.#onKey(event));
    document.body.append(this.node);
    button?.addEventListener('click', () => {
      const { left, right, bottom } = button.getBoundingClientRect();
      this.openAt(left, bottom + 4, right);
    });
  }

  openAt(x, y, right) {
    this.node.replaceChildren(
      ...this.items().filter(Boolean).map((item) => {
        if (item === '-') return el('hr');
        const { label, key, run, checked, disabled } = item;
        const role = checked === undefined ? 'menuitem' : 'menuitemcheckbox';
        const node = el('button', { type: 'button', role, disabled, tabindex: '-1', 'aria-checked': checked === undefined ? undefined : String(checked) }, el('span', {}, label), key ? el('kbd', {}, key) : null);
        node.addEventListener('click', () => {
          this.node.hidePopover();
          run();
        });
        return node;
      }),
    );
    // In a low window it scrolls, instead of lying over its own button.
    this.node.style.maxHeight = right === undefined ? '' : `${Math.max(innerHeight - y - 8, 160)}px`;
    this.node.showPopover();
    const { width, height } = this.node.getBoundingClientRect();
    if (right !== undefined && x + width > innerWidth - 8) x = right - width;
    this.node.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
    this.node.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
    this.node.querySelector('button:not(:disabled)')?.focus();
  }

  #onKey(event) {
    const buttons = [...this.node.querySelectorAll('button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement);
    const to = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: -1 }[event.key];
    event.stopPropagation();
    if (to === undefined) return;
    event.preventDefault();
    buttons.at(to % buttons.length)?.focus();
  }
}

/** A click outside the document doesn't close them by itself. */
function closeMenus() {
  for (const open of document.querySelectorAll('[popover=auto]:popover-open')) open.hidePopover();
}

const spread = (mode, label) => ({ label, checked: pdfViewer.spreadMode === mode, run: () => (pdfViewer.spreadMode = mode) });
const fit = (value, label, key) => ({ label, key, checked: pdfViewer.currentScaleValue === value, run: () => setScale(value) });

new Menu(
  () => [
    fit('page-width', 'Fit width', 'Ctrl+2'),
    fit('page-fit', 'Fit page', 'Ctrl+0'),
    fit('page-actual', 'Actual size', 'Ctrl+1'),
    '-',
    spread(SpreadMode.NONE, 'One page wide'),
    spread(SpreadMode.ODD, 'Two pages wide'),
    spread(SpreadMode.EVEN, 'Two pages wide, cover first'),
    '-',
    host.isSplit() ? { label: 'Side by side', key: 'F8', checked: true, run: host.sideBySide } : { label: 'Side by side…', key: 'F8', run: host.sideBySide },
    host.isSplit() && { label: 'Swap sides', run: host.swapSides },
    '-',
    { label: 'Turn view (doesn’t change the file)', run: () => (pdfViewer.pagesRotation += 90) },
    { label: 'Dark pages', checked: settings.darkPages, run: () => host.changeSettings({ darkPages: !settings.darkPages }) },
    { label: 'Full screen', key: 'F11', run: () => blad.setFullScreen(true) },
    '-',
    { label: 'Theme…', run: host.pickTheme },
  ],
  $('view-menu'),
);
new Menu(
  () => [
    { label: 'Save as…', key: 'Ctrl+Shift+S', run: saveAs },
    { label: 'Show in folder', disabled: !file.path, run: () => blad.showInFolder(file.path) },
    '-',
    { label: 'Copy pages to a new PDF…', run: choosePagesToPullOut },
    { label: 'Add PDFs or images…', run: insertFiles },
    { label: 'Add a blank page', run: insertBlank },
    { label: 'Add a note page…', run: addNotePage },
    { label: 'Make scans searchable…', disabled: Boolean(reading), run: makeSearchable },
    '-',
    { label: 'Copy with source', key: 'Ctrl+Shift+C', disabled: !selectedParts(container, 'marker').length, run: copyWithSource },
    { label: 'Study summary…', run: openSummary },
    { label: 'Test yourself', run: testYourself },
    { label: 'Cover the answers', key: 'C', checked: covers.editing, run: coverAnswers },
    covers.boxes.length && { label: 'Cover all again', disabled: !covers.anyOpen, run: () => covers.showAll(false) },
    '-',
    { label: 'Back to where a link was', key: 'Alt+←', disabled: !trail.length, run: goBack },
    { label: 'Document details', run: showDetails },
    { label: 'Keyboard shortcuts', key: 'F1', run: showKeys },
  ],
  $('more-menu'),
);
new Menu(() => [{ label: 'Add PDFs or images…', run: insertFiles }, { label: 'Add a blank page', run: insertBlank }, { label: 'Add a note page…', run: addNotePage }], $('put-in'));
const sheetMenu = new Menu(() => [
  { label: 'Turn left', run: () => turn(-90) },
  { label: 'Turn right', run: () => turn(90) },
  '-',
  { label: 'Copy to a new PDF', run: () => pullOut(rail.selection) },
  { label: 'Add PDFs or images after…', run: insertFiles },
  { label: 'Add a blank page after', run: insertBlank },
  { label: 'Add a note page after…', run: addNotePage },
  '-',
  { label: 'Delete', key: 'Del', disabled: rail.selection.length >= doc.numPages, run: () => removePages(rail.selection) },
]);

$('save').addEventListener('click', save);
$('print').addEventListener('click', print);
$('find').addEventListener('click', () => (findBar.isOpen ? findBar.close() : findBar.open()));

async function showDetails() {
  const { info, contentLength } = await doc.getMetadata();
  const page = await doc.getPage(pdfViewer.currentPageNumber);
  const { width, height } = page.getViewport({ scale: 1 });
  const mm = (points) => Math.round((points / 72) * 25.4);
  const date = (text) => pdfjs.PDFDateString.toDateObject(text)?.toLocaleString();
  const size = contentLength ?? (await doc.getData()).byteLength;
  const rows = {
    File: file.path ?? 'Not saved yet',
    Size: size > 1048576 ? `${(size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`,
    Pages: doc.numPages,
    'This page': `${mm(width)} × ${mm(height)} mm`,
    Title: info.Title,
    Author: info.Author,
    Subject: info.Subject,
    Keywords: info.Keywords,
    Created: date(info.CreationDate),
    Changed: date(info.ModDate),
    'Made with': [info.Creator, info.Producer].filter(Boolean).join(', '),
    'PDF version': info.PDFFormatVersion,
    Protected: info.EncryptFilterName ? 'Yes' : 'No',
  };
  const list = el('dl', { class: 'details' });
  for (const [name, value] of Object.entries(rows)) if (value) list.append(el('dt', {}, name), el('dd', {}, String(value)));
  ask({ title: 'Document details', content: list, buttons: [{ label: 'Close', value: null, kind: 'primary' }] });
}

function showKeys() {
  const keys = {
    'Open a PDF': 'Ctrl+O',
    'Next or previous document': 'Ctrl+Tab, Ctrl+Shift+Tab',
    'Close document': 'Ctrl+W',
    Save: 'Ctrl+S',
    Print: 'Ctrl+P',
    'Find, next, previous': 'Ctrl+F, F3, Shift+F3',
    'Search a folder': 'Ctrl+Shift+F',
    'Undo, redo': 'Ctrl+Z, Ctrl+Y',
    'Copy selected text with its source': 'Ctrl+Shift+C',
    'Zoom in or out': 'Ctrl++, Ctrl+−, Ctrl+wheel',
    'Fit page, actual size, fit width': 'Ctrl+0, Ctrl+1, Ctrl+2',
    'Select, text, stamp, sign': 'V, T, M, S',
    'Highlight, underline, strike out': 'H, U, K',
    'Draw, line, arrow, box': 'D, L, A, B',
    'Stop using a tool': 'Esc',
    'Test yourself: show, knew it, not yet': 'Space, →, ←',
    'Cover the answers': 'C',
    'While covering: remove or move a box': 'Del, arrows',
    'Page rail': 'F4',
    'Move the selected pages (in the rail)': 'Alt+↑, Alt+↓',
    'Full screen': 'F11',
    'Two documents side by side': 'F8',
    'Go to the other half': 'F6',
  };
  const list = el('dl', { class: 'details' });
  for (const [name, value] of Object.entries(keys)) list.append(el('dt', {}, name), el('dd', {}, value));
  ask({ title: 'Keyboard shortcuts', content: list, buttons: [{ label: 'Close', value: null, kind: 'primary' }] });
}

/* ---------- messages ---------- */

let toastTimer;
function toast(text, action) {
  const node = $('toast');
  node.replaceChildren(text);
  if (action) {
    const button = el('button', { type: 'button' }, action.label);
    button.addEventListener('click', () => {
      node.hidden = true;
      action.run();
    });
    node.append(button);
  }
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.hidden = true), action ? 8000 : 3500);
}

/** Slow jobs run one after the other. The notice only appears when one takes a moment. */
function whileBusy(text, job) {
  const turn = running.then(() => perform(text, job));
  running = turn.then(() => {}, () => {});
  return turn;
}

/** The same queue, for work the user needn't notice. */
function quietly(job) {
  const turn = running.then(job);
  running = turn.then(() => {}, () => {});
  return turn;
}

async function perform(text, job) {
  if (gone) return false;
  const state = $('state');
  const show = (message) => {
    text = message;
    if (!state.hidden) state.textContent = text;
  };
  const timer = setTimeout(() => {
    state.hidden = false;
    state.className = 'state small';
    state.textContent = text;
  }, 250);
  document.body.classList.add('busy');
  try {
    return await job(show);
  } catch (error) {
    if (gone) return false;
    console.error(error);
    await failed('That didn’t work', error.message);
    return false;
  } finally {
    clearTimeout(timer);
    state.hidden = true;
    document.body.classList.remove('busy');
  }
}

/* ---------- keyboard ---------- */

function goBack() {
  const page = trail.pop();
  if (!page) return;
  pdfViewer.currentPageNumber = page;
  // PDF.js focuses the page a link led to once its text is drawn, and the focus scrolls
  // there. If that comes after going back, return again, unless the reader moved on.
  const moved = (returning = new AbortController());
  const signal = AbortSignal.any([moved.signal, AbortSignal.timeout(3000)]);
  for (const type of ['pointerdown', 'wheel', 'keydown']) {
    window.addEventListener(type, () => moved.abort(), { capture: true, once: true, signal });
  }
  container.addEventListener('focusin', ({ target }) => {
    if (!target.classList.contains('textLayer')) return;
    moved.abort();
    pdfViewer.currentPageNumber = page;
  }, { signal });
}

function undo() {
  if (covers.editing) return covers.undo(); // Only the boxes.
  if (quiz.running) return; // The marks would go from under their covers.
  if (editState.hasSomethingToUndo) eventBus.dispatch('editingaction', { source: window, name: 'undo' });
  else undoPages();
}

function redo() {
  if (covers.editing) return covers.redo();
  if (quiz.running) return;
  if (editState.hasSomethingToRedo) eventBus.dispatch('editingaction', { source: window, name: 'redo' });
  else redoPages();
}

const withCtrl = {
  s: (event) => (event.shiftKey ? saveAs() : save()),
  p: print,
  f: () => findBar.open(String(getSelection()).trim().slice(0, 100)),
  g: (event) => findBar.next(event.shiftKey),
  '+': () => zoom(1),
  '=': () => zoom(1),
  '-': () => zoom(-1),
  0: () => setScale('page-fit'),
  1: () => setScale('page-actual'),
  2: () => setScale('page-width'),
  l: () => blad.setFullScreen(true),
};
const plain = { v: 'select', h: 'marker', u: 'underline', k: 'strike', d: 'pen', l: 'line', a: 'arrow', b: 'box', t: 'text', m: 'stamp', s: 'sign' };

function onKey(event) {
  if (event.isComposing) return;
  if (document.querySelector('dialog[open]')) {
    // A question doesn't stop you from going to another document, or from closing one that is still locked.
    const key = event.key.toLowerCase();
    if (key === 'f6' || (event.ctrlKey && !event.altKey && (['tab', 'pagedown', 'pageup'].includes(key) || (!doc && ['w', 'f4'].includes(key))))) host.shortcut(event);
    return;
  }
  if (container.inert && !event.ctrlKey && !event.altKey && event.key.length === 1) return;
  if (quiz.running && !event.ctrlKey && !event.altKey && !isTyping(event.target) && !document.querySelector(':popover-open')) {
    if (event.key === 'Escape' && host.shortcut(event)) return;
    if (quiz.key(event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
  }
  if (covers.editing && !event.ctrlKey && !event.altKey && !isTyping(event.target) && !document.querySelector(':popover-open')) {
    if (event.key === 'Escape' && host.shortcut(event)) return;
    if (covers.key(event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
  }
  if (presenting() && presentKey(event)) return;
  // While a file is still being read, or can't be, there is no page to present. The way back stays.
  if (!doc && host.isFullScreen() && ['Escape', 'F11'].includes(event.key)) blad.setFullScreen(false);
  if (host.shortcut(event)) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const typing = isTyping(event.target);
  let run;
  if (event.ctrlKey && !event.altKey) {
    run = withCtrl[key];
    // In a field or text box the selection is what is being typed. Ctrl+C stays the browser's own.
    if (key === 'c' && event.shiftKey && !typing) run = copyWithSource;
    // PDF.js handles its own undo while a tool is active; page changes are ours.
    if (key === 'z' && !event.shiftKey && !typing && (tools.current === 'select' || !editState.hasSomethingToUndo)) run = undo;
    if ((key === 'y' || (key === 'z' && event.shiftKey)) && !typing && (tools.current === 'select' || !editState.hasSomethingToRedo)) run = redo;
  } else if (event.altKey) {
    if (key === 'ArrowLeft') run = goBack;
  } else {
    run = {
      F1: showKeys,
      F3: () => findBar.next(event.shiftKey),
      F4: toggleRail,
      F11: () => blad.setFullScreen(!presenting()),
    }[key];
    if (!run && !typing && !event.shiftKey && !event.repeat && !pointerHeld && !quiz.running && plain[key] && !document.activeElement?.closest?.('[popover]')) run = () => tools.use(plain[key]);
    if (key === 'c' && !typing && !event.shiftKey && !event.repeat && !pointerHeld && !quiz.running && !presenting() && !document.activeElement?.closest?.('[popover]')) run = coverAnswers;
  }
  // With an image or a stamp in hand PDF.js would ask for a file of its own. Space is for scrolling.
  if (!run && ['image', 'stamp'].includes(tools.current) && !typing && container.contains(event.target) && (key === ' ' || (key === 'Enter' && !uiManager?.isEnterHandled))) event.stopPropagation();
  if (!run || !doc) return;
  event.preventDefault();
  event.stopPropagation();
  run(event);
}
window.addEventListener('keydown', onKey, { capture: true });
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented || isTyping(event.target)) return;
  if (tools.current !== 'select' && !editState.hasSelectedEditor) tools.use('select');
  else if (findBar.isOpen) findBar.close();
});

/* ---------- full screen: one page at a time, nothing else ---------- */

let before = null;
const presenting = () => document.body.classList.contains('presenting');

function present(on) {
  if (!doc || on === presenting()) return;
  document.body.classList.toggle('presenting', on);
  if (on) {
    covers.stop();
    before = { ...viewNow(), scroll: pdfViewer.scrollMode };
    tools.use('select');
    pdfViewer.spreadMode = SpreadMode.NONE;
    pdfViewer.scrollMode = ScrollMode.PAGE;
    pdfViewer.currentScaleValue = 'page-fit';
  } else if (before) {
    const page = pdfViewer.currentPageNumber;
    pdfViewer.scrollMode = before.scroll;
    pdfViewer.spreadMode = before.spread;
    pdfViewer.currentScaleValue = before.scale;
    pdfViewer.currentPageNumber = page;
    before = null;
  }
  container.focus({ preventScroll: true });
}

function presentKey(event) {
  // In a form these keys are for the field, and a link or a button is pressed with them.
  if (event.key !== 'Escape' && isTyping(event.target)) return false;
  if ([' ', 'Enter'].includes(event.key) && event.target.closest?.('a, button')) return false;
  const step = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, Enter: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Backspace: -1 }[event.key];
  if (step) pdfViewer[step > 0 ? 'nextPage' : 'previousPage']();
  else if (event.key === 'Home') pdfViewer.currentPageNumber = 1;
  else if (event.key === 'End') pdfViewer.currentPageNumber = doc.numPages;
  else if (event.key === 'Escape') blad.setFullScreen(false);
  else return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

/* ---------- dropping files ---------- */

window.addEventListener('dragover', (event) => {
  if (event.dataTransfer.types.includes('Files')) event.preventDefault();
}, { capture: true });
window.addEventListener('drop', (event) => {
  const files = [...event.dataTransfer.files];
  // Pictures dropped on the page are left to PDF.js, which places them there.
  if (!files.length || (files.some(({ type }) => type.startsWith('image/')) && !files.some(({ name }) => /\.pdf$/i.test(name)))) return;
  event.preventDefault();
  event.stopPropagation();
  host.openDropped(files);
}, { capture: true });

/* ---------- start ---------- */

function applySettings(next) {
  // Where the rail would lie over the page, only the button there opens it.
  if (next.rail !== settings.rail && !isNarrow()) showRail(next.rail, false);
  settings = next;
  wear(document.documentElement, settings);
  document.body.classList.toggle('dark-pages', settings.darkPages);
  sizeRail(settings.railWidth);
}

/**
 * The find bar doesn't match quite like the search of a folder. Then it would go on to another page, or say
 * that the words are nowhere. Stay on the page of the result instead.
 */
let keeping;
function keepOnPage(page, words) {
  eventBus.off('updatefindcontrolstate', keeping);
  keeping = ({ rawQuery, state }) => {
    if (rawQuery !== words || state === 3) return; // Still looking.
    eventBus.off('updatefindcontrolstate', keeping);
    if (findController.selected.pageIdx === page - 1) return;
    // PDF.js turns to its own match right after telling this.
    setTimeout(() => {
      if (gone) return;
      findBar.close();
      pdfViewer.currentPageNumber = page;
    });
  };
  eventBus.on('updatefindcontrolstate', keeping);
}

const api = {
  save,
  finishMark,
  idle: () => running,
  destroy() {
    rememberView();
    gone = true;
    reading?.stop();
    quiz.stop();
    summary.close();
    covers.clear();
    rail.destroy();
    pdfViewer.setDocument(null);
    task?.destroy();
  },
  rememberView,
  /** Go to a page that a search of a folder found, with the words marked there. */
  async showFound({ page, text, wholeWords }) {
    if (!(await loaded) || gone || !host.isActive()) return;
    container.focus({ preventScroll: true }); // Takes the keys from the home screen.
    const at = Math.min(page, doc.numPages);
    pdfViewer.currentPageNumber = at;
    findBar.search(text, wholeWords);
    // With unsaved changes the words may have moved, and the find bar is right to go after them.
    if (!dirty) keepOnPage(at, text);
  },
  /** The user is done with this document, saved or not. If it never opened, a copy from before a crash stays. */
  forget: () => doc && safety.stop(),
  onSettings: applySettings,
  onShow() {
    if (host.isAsking()) return; // The window has a question of its own.
    (document.querySelector('dialog[open]')?.querySelector('textarea, input, .primary') ?? container).focus({ preventScroll: true });
  },
  /** There is a question in this document that has to be answered first. */
  isAsking: () => Boolean(document.querySelector('dialog[open]')),
  closeMenus,
  /**
   * The keys go to the document beside this one. PDF.js takes that for a window that is put aside,
   * and a form would not work out its sums. So tell the field that the cursor went to the pages.
   */
  leaveField() {
    const field = document.activeElement;
    if (field?.matches('.annotationLayer :is(input, textarea)')) field.dispatchEvent(new FocusEvent('blur', { relatedTarget: container }));
  },
  onHide() {
    closeMenus();
    if (tools.current !== 'select') tools.use('select');
  },
  onFullScreen: present,
  /** A key pressed while the focus was on the window around the document. */
  onKey,
};
// For the automated tests.
window.viewer = { api, pdfViewer, eventBus, tools, rail, quiz, covers, changePages: (sources) => rebuild(sources, { done: 'Changed' }), get doc() { return doc; }, get dirty() { return dirty; }, currentBytes };

applySettings(settings);
// In a narrow window the rail lies over the page, so it only opens when asked for.
showRail(settings.rail && !isNarrow(), false);
// Beside another document there is often no room for it either. It comes back with the room.
let railAway = settings.rail && isNarrow() && host.isSplit();
matchMedia('(max-width: 700px)').addEventListener('change', ({ matches }) => {
  if (matches && host.isSplit() && !$('rail').hidden) {
    railAway = true;
    showRail(false, false);
  } else if (!matches && railAway) {
    railAway = false;
    showRail(settings.rail, false);
  }
});
// Until there is a document, there is nothing for the buttons to work on.
const controls = [document.querySelector('.toolbar'), $('rail')];
for (const part of controls) part.inert = true;
const { data } = file;
host.ready(api);
try {
  const outcome = await open(data, file.view ?? {});
  if (outcome === 'canceled') {
    if (!gone) host.close();
  } else {
    $('state').hidden = true;
    await covers.load(doc.numPages);
    for (const part of controls) part.inert = false;
    if (host.isActive()) api.onShow();
    setDirty(false);
    if (file.unsaved) changed();
    if (file.recovery) toast('Your unsaved changes are back. Save to keep them.');
    rememberView();
    // Opened while the window was in full screen already.
    if (host.isActive() && host.isFullScreen()) present(true);
    arrive(true);
  }
} catch (error) {
  arrive(false);
  console.error(error);
  document.body.classList.add('failed');
  $('state').replaceChildren(
    el('strong', {}, 'This PDF can’t be opened'),
    el('p', {}, error instanceof pdfjs.InvalidPDFException ? 'The file is damaged or incomplete. If you downloaded it, try downloading it again.' : error.message),
    el('button', { type: 'button', class: 'button', onclick: () => host.close() }, 'Close'),
  );
}
