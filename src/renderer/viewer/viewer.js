import { ask, el, isTyping } from '../dom.js';
import { fillIcons, icon } from '../icons.js';
import { Menu, closeMenus } from '../menu.js';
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
import { watchLinks } from './link-preview.js';
import { unfinishedDrawings, watchShapes } from './shapes.js';
import { SafetyCopy, withUnfinished } from './safety.js';
import { finishTyping } from './typing.js';
import { Quiz } from './quiz.js';
import { Covers } from './covers.js';
import { BlackOut, findRest, makeCopy, restList } from './black-out.js';
import { Reading } from './reading.js';
import { pageMap } from '../box-math.mjs';
import { nameGives } from '../redact-text.mjs';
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
/** The other way: where someone was before going back. */
const ahead = [];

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
  ahead.length = 0;
  return goToDestination(dest);
};

const findBar = new FindBar({ root: $('findbar'), eventBus, onClose: () => container.focus({ preventScroll: true }), findScans: hasScans, onScans: makeSearchable, onFolder: (words) => host.searchFolder(words) });
/** True once the document is there, false when it never came. */
let arrive;
let loaded = new Promise((resolve) => (arrive = resolve));
/** The file could not be read, so the tab waits for it. */
let asleep = false;
const tools = new Tools({
  buttons: [...document.querySelectorAll('button[data-tool]')],
  strip: $('strip'),
  eventBus,
  pdfViewer,
  blad,
  stamps: { list: () => settings.stamps ?? [], keep: (stamps) => host.changeSettings({ stamps }) },
  onError: toast,
  onBar: (bar) => addCopyButton(bar, copyWithSource),
  onUse: () => boxing()?.stop(), // Choosing a tool ends making boxes.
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

/* ---------- reading aloud ---------- */

const reader = new Reading({ container, pdfViewer, eventBus, settings: () => settings });

/** From a menu on the page itself: only over text. */
let spotted = null;
const textMenu = new Menu(() => [
  { label: 'Copy', key: 'Ctrl+C', disabled: !reader.hasSelection && 'Select some text first.', run: () => document.execCommand('copy') },
  item('copy-source'),
  '-',
  { label: 'Read selected text', disabled: !reader.hasSelection && 'Select some text first.', run: () => host.readAloud('selection') },
  { label: 'Read from here', disabled: !spotted && 'There is no text here.', run: () => host.readAloud(spotted) },
]);
container.addEventListener('contextmenu', async (event) => {
  if (!event.target.closest('.textLayer') || isTyping(event.target) || presenting() || quiz.running || boxing()) return;
  event.preventDefault();
  const { target, clientX, clientY } = event;
  spotted = await reader.placeUnder({ target, clientX, clientY });
  textMenu.openAt(clientX, clientY);
});

/* ---------- studying ---------- */

const quiz = new Quiz({ bar: $('quiz'), container, pdfViewer, eventBus, titleOf: (colour) => settings.colourNames?.[colour] || colour });
// Boxes that aren't kept for the file yet go along in the safety copy.
const covers = new Covers({ bar: $('covering'), container, pdfViewer, eventBus, blad, file, toast, onUnkept: () => safety.touch(), onDraw: (boxes) => rail.setBoxes(boxes) });
const blackOut = new BlackOut({
  bar: $('blacking'),
  container,
  pdfViewer,
  eventBus,
  blad,
  file,
  toast,
  onSave: () => saveBlackedOut(),
  onStop() {
    covers.draw(); // What lies under those was free for a while.
    // Nobody should think that the document itself is safe to send now.
    if (blackOut.boxes.length && !gone) toast('Nothing is blacked out yet. Your boxes are still there when you come back.');
  },
});
/** The one of the two that is making boxes. */
const boxing = () => [covers, blackOut].find(({ editing }) => editing);
const linkPreview = watchLinks({
  container,
  pdfViewer,
  eventBus,
  getDoc: () => doc,
  mayShow: () => settings.linkPreviews !== false && Boolean(doc) && !changing && !boxing() && !quiz.running && !presenting() && ['select', 'highlight'].includes(tools.current) && !document.querySelector('dialog[open], :popover-open'),
  hiddenOn: (page) => covers.boxes.filter((box) => box.page === page && !box.open),
  labelOf: (page) => labels?.[page - 1] || page,
});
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
  boxing()?.stop();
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
  blackOut.stop();
  if (tools.current !== 'select') await tools.use('select');
  covers.start();
}

/* ---------- blacking out ---------- */

async function startBlackOut() {
  if (!doc || presenting()) return;
  if (blackOut.editing) return blackOut.stop();
  if (!(await mayChangePages())) return;
  quiz.stop();
  covers.stop();
  if (tools.current !== 'select') await tools.use('select');
  blackOut.start();
}

/** Saving while the boxes are on screen can only mean the copy. The document itself would have everything in it. */
const orBlackOut = (run) => (...options) => (blackOut.editing && blackOut.boxes.length ? saveBlackedOut() : run(...options));

async function saveBlackedOut() {
  if (!doc || changing || isReading() || !blackOut.boxes.length) return;
  // Boxes that are changed meanwhile are for the next copy.
  const { boxes } = blackOut.forCopy();
  const pages = [...new Set(boxes.map(({ page }) => page + 1))];
  let copying = null;
  try {
    const made = await withJob('Looking at the pages…', async ({ signal, say }) => {
      const bytes = await currentBytes();
      copying = openPdf(bytes.slice(), { password });
      const whole = await copying.promise;
      const rest = await findRest(whole, boxes, { signal, onProgress: (page, all) => say(`Looking at page ${page} of ${all}…`) });
      await inFront();
      signal.throwIfAborted();
      const answer = await ask({
        title: 'Save a blacked-out copy?',
        text: `${pages.length === 1 ? 'Page' : 'Pages'} ${formatPages(pages)} ${pages.length === 1 ? 'becomes a picture' : 'become pictures'}, so that nothing is left under the boxes. Text on ${pages.length === 1 ? 'that page' : 'those pages'} can’t be selected any more. Bookmarks, attachments and details such as the author stay out of the copy. This document doesn’t change.`,
        content: restList(rest),
        buttons: rest.found.length
          ? [{ label: 'Save anyway…', value: true }, { label: 'Go back', value: null, kind: 'primary' }]
          : [{ label: 'Cancel', value: null }, { label: 'Save…', value: true, kind: 'primary' }],
      });
      if (!answer) return null;
      const data = await makeCopy(whole, bytes, {
        boxes,
        password,
        protection: await protection(),
        signal,
        onProgress: (page, all) => say(`Blacking out page ${page} of ${all}…`),
        askAll: () =>
          ask({
            title: 'Make every page a picture?',
            text: 'This PDF is made in a way that Blad can’t be sure nothing private stays behind in the other pages. As pictures they are certain to be clean, but you can’t select their text any more.',
            buttons: [{ label: 'Cancel', value: null }, { label: 'Make pictures', value: true, kind: 'primary' }],
          }),
      });
      return data && { data, terms: rest.terms };
    });
    if (!made || gone) return;
    await inFront();
    const base = file.name.replace(/\.pdf$/i, '');
    const result = await blad.saveAs({ name: nameGives(base, made.terms) ? 'Blacked-out copy.pdf' : `${base}, blacked out.pdf`, dir: folderOf(file.path), data: made.data, source: file.path, taken: host.otherPaths({ unsaved: true }) });
    if (result.canceled) return;
    if (!result.ok) return void (await failed('Can’t save this copy', result.message));
    blackOut.finish();
    toast(`Saved ${result.name}`, { label: 'Open', run: () => host.openWritten(result.path) });
  } catch (error) {
    if (gone) return;
    if (error.name === 'AbortError') return toast('Stopped. Nothing was saved.');
    await failed('Can’t black this out', `${error.message} No copy was saved.`);
  } finally {
    await copying?.destroy();
  }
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
  ahead.length = 0;
  notes.destroy();
  quiz.stop();
  summary.close();
  covers.clear();
  blackOut.clear();
  linkPreview.hide();
  watchChanges(doc.annotationStorage);

  const ready = new Promise((resolve) => eventBus.on('pagesinit', resolve, { once: true }));
  linkService.setDocument(doc);
  pdfViewer.setDocument(doc);
  tools.reset();
  await ready;
  reader.setDocument(doc);
  host.pagesChanged();
  labels = await printedNumbers(opened);
  pdfViewer.currentScaleValue = view.scale || settings.defaultZoom;
  if (view.scroll) pdfViewer.scrollMode = view.scroll;
  if (view.spread) pdfViewer.spreadMode = view.spread;
  if (view.rotation) pdfViewer.pagesRotation = view.rotation;
  if (view.page > 1) pdfViewer.currentPageNumber = Math.min(view.page, doc.numPages);
  if (view.place && view.place.page === view.page && (await rotationOf(view.page)) === view.place.rotate) returnTo(view.place);
  else if (view.y !== undefined) lieAt({ ...view, page: Math.min(view.page ?? 1, doc.numPages) });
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

/**
 * Put a page back where it lay: `x` and `y` are the corner of the window, in parts of the page.
 * PDF.js only knows the size of the first page until it has seen them all, so look again after that.
 */
function lieAt({ page, x = 0, y }) {
  const put = () => {
    if (!pdfViewer.getPageView(page - 1)) return;
    const room = container.getBoundingClientRect();
    const sheet = pdfViewer.getPageView(page - 1).div.getBoundingClientRect();
    container.scrollBy({ left: sheet.left - room.left + x * sheet.width, top: sheet.top - room.top + y * sheet.height, behavior: 'instant' });
  };
  put();
  const moved = new AbortController();
  for (const type of ['pointerdown', 'wheel', 'keydown']) window.addEventListener(type, () => moved.abort(), { capture: true, once: true, signal: moved.signal });
  const opened = doc;
  pdfViewer.pagesPromise.then(() => {
    if (!moved.signal.aborted && doc === opened && !gone && !presenting()) put();
    moved.abort();
  });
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
    // And a page that is drawn for the first time writes down how its tick boxes are. Someone who ticks one does so
    // in an event of that box. Drawing goes on by itself, or after a message of the worker.
    const drawn = typeof value?.value === 'boolean' && Object.keys(value).length === 1 && !(window.event?.target instanceof Element);
    adopting = (Boolean(value?.annotationElementId) || drawn) && !storage.has(key);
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
  const moved = { map: pageMap(sources, count, doc.numPages) };
  step.covers = covers.move(moved, doc.numPages);
  step.blackOut = blackOut.move(moved, doc.numPages);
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
      now.blackOut = blackOut.move(step.blackOut, doc.numPages);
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
  if (reading) toast(reading.wait);
  return Boolean(reading);
}

/** Something that takes a while, with a Stop. The pages stay as they are meanwhile. */
async function withJob(text, run) {
  const job = $('job');
  const [say, stop] = job.children;
  const abort = new AbortController();
  reading = { stop: () => abort.abort(), wait: 'Blad is still making a copy. Stop that first.' };
  stop.onclick = reading.stop;
  say.textContent = text;
  job.hidden = false;
  try {
    return await run({ signal: abort.signal, say: (words) => (say.textContent = words) });
  } finally {
    reading = null;
    job.hidden = true;
  }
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
  reading = { stop: () => abort.abort(), wait: 'Blad is still reading the scans. Stop that first to change pages.' };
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
  if (blackOut.editing && blackOut.boxes.length) return toast('This would print what is under the boxes. Save the blacked-out copy first, and print that one.');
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

/** Everything about how the document is shown, to show it the same way another day. Null when it isn't open. */
function viewState() {
  if (!doc) return null;
  const page = pdfViewer.currentPageNumber;
  // On the whole screen: as it was before that.
  const { scale, spread, scroll } = presenting() && before ? before : { ...viewNow(), scroll: pdfViewer.scrollMode };
  const view = { page, pages: doc.numPages, scale: Number(scale) || scale, spread, scroll, rotation: pdfViewer.pagesRotation, rail: { open: !$('rail').hidden, panel: rail.panel } };
  if (presenting()) return view;
  const room = container.getBoundingClientRect();
  const sheet = pdfViewer.getPageView(page - 1)?.div.getBoundingClientRect(); // None while the document is being replaced.
  return sheet?.width ? { ...view, x: (room.left - sheet.left) / sheet.width, y: (room.top - sheet.top) / sheet.height } : view;
}

function rememberView() {
  if (!file.path || !doc || document.body.classList.contains('presenting')) return;
  blad.rememberView(file.path, { page: pdfViewer.currentPageNumber, pages: doc.numPages, scale: pdfViewer.currentScaleValue, view: viewState() });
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
for (const change of ['updateviewarea', 'rotationchanging', 'spreadmodechanged', 'scrollmodechanged']) eventBus.on(change, () => host.viewed());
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
  host.viewed();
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

const busyWith = () => (quiz.running ? 'Stop the test first.' : presenting() ? 'Leave full screen first.' : false);
const onScreen = () => presenting() && 'Leave full screen first.';
const spread = (mode, label, words) => ({ label, group: 'View', icon: 'view', words, on: () => pdfViewer.spreadMode === mode, off: onScreen, run: () => (pdfViewer.spreadMode = mode) });
const fit = (value, label, key, words) => ({ label, key, group: 'View', icon: 'view', words, on: () => pdfViewer.currentScaleValue === value, run: () => setScale(value) });
const tool = (name, label, key, words, image = name) => ({ label, key, group: 'Mark up', icon: image, words, on: () => tools.kind === name, off: busyWith, run: () => tools.kind !== name && tools.use(name) });
const panel = (name, label, words) => ({ label, group: 'Go to', icon: 'rail', words, off: busyWith, run: () => (showRail(true, !(host.isSplit() && isNarrow())), rail.show(name)) });

/**
 * Everything that can be done with a document, once. The menus and the command window (Ctrl+K) are made from it.
 * `words` are other names for it, `on` says whether it is ticked, and `off` why it can't be done now.
 */
const COMMANDS = {
  save: { label: 'Save', key: 'Ctrl+S', group: 'File', icon: 'save', words: 'keep write store', off: () => !dirty && !(blackOut.editing && blackOut.boxes.length) && 'There is nothing to save.', run: orBlackOut(save) },
  'save-as': { label: 'Save as…', key: 'Ctrl+Shift+S', group: 'File', icon: 'save', words: 'copy export rename', run: orBlackOut(saveAs) },
  print: { label: 'Print…', key: 'Ctrl+P', group: 'File', icon: 'print', words: 'paper printer', run: print },
  'show-in-folder': { label: 'Show in folder', group: 'File', icon: 'folder', words: 'open file location explorer path where', off: () => !file.path && 'This document isn’t saved yet.', run: () => blad.showInFolder(file.path) },
  details: { label: 'Document details', group: 'File', icon: 'file', words: 'properties info metadata size author title', run: showDetails },

  'next-page': { label: 'Next page', group: 'Go to', icon: 'down', off: () => pdfViewer.currentPageNumber >= doc.numPages && 'This is the last page.', run: () => pdfViewer.nextPage() },
  'previous-page': { label: 'Previous page', group: 'Go to', icon: 'up', off: () => pdfViewer.currentPageNumber <= 1 && 'This is the first page.', run: () => pdfViewer.previousPage() },
  'first-page': { label: 'First page', group: 'Go to', icon: 'up', words: 'start beginning top', run: () => (pdfViewer.currentPageNumber = 1) },
  'last-page': { label: 'Last page', group: 'Go to', icon: 'down', words: 'end bottom', run: () => (pdfViewer.currentPageNumber = doc.numPages) },
  back: { label: 'Back to where a link was', key: 'Alt+←', group: 'Go to', icon: 'up', words: 'return history', off: () => !trail.length && 'No link was followed yet.', run: goBack },
  forward: { label: 'Forward again', key: 'Alt+→', group: 'Go to', icon: 'down', words: 'history link', off: () => !ahead.length && 'You haven’t gone back.', run: goForward },
  find: { label: 'Find in this document', key: 'Ctrl+F', group: 'Go to', icon: 'find', words: 'search look word text', off: onScreen, run: () => findBar.open(String(getSelection()).trim().slice(0, 100)) },
  'show-pages': panel('pages', 'Show the pages', 'thumbnails previews reorder pages order move'),
  'show-bookmarks': panel('outline', 'Show the bookmarks', 'outline contents chapters'),
  'show-notes': panel('notes', 'Show the notes', 'comments highlights annotations'),

  'zoom-in': { label: 'Zoom in', key: 'Ctrl++', group: 'View', icon: 'plus', words: 'bigger larger enlarge', run: () => zoom(1) },
  'zoom-out': { label: 'Zoom out', key: 'Ctrl+−', group: 'View', icon: 'minus', words: 'smaller', run: () => zoom(-1) },
  'fit-width': fit('page-width', 'Fit width', 'Ctrl+2', 'zoom'),
  'fit-page': fit('page-fit', 'Fit page', 'Ctrl+0', 'zoom whole'),
  'actual-size': fit('page-actual', 'Actual size', 'Ctrl+1', 'zoom 100%'),
  'one-page': spread(SpreadMode.NONE, 'One page wide', 'single layout'),
  'two-pages': spread(SpreadMode.ODD, 'Two pages wide', 'double spread book layout two-page'),
  'two-pages-cover': spread(SpreadMode.EVEN, 'Two pages wide, cover first', 'double spread book layout two-page'),
  'turn-view': { label: 'Turn view (doesn’t change the file)', group: 'View', icon: 'rotateRight', words: 'rotate', run: () => (pdfViewer.pagesRotation += 90) },
  'dark-pages': { label: 'Dark pages', group: 'View', icon: 'view', words: 'night dark mode invert black eyes', first: true, on: () => settings.darkPages, run: () => host.changeSettings({ darkPages: !settings.darkPages }) },
  'full-screen': { label: 'Full screen', key: 'F11', group: 'View', icon: 'view', words: 'present presentation slideshow', on: () => presenting(), run: () => blad.setFullScreen(!presenting()) },
  rail: { label: 'Page rail', key: 'F4', group: 'View', icon: 'rail', words: 'sidebar side panel toggle', on: () => !$('rail').hidden, off: onScreen, run: toggleRail },

  select: tool('select', 'Select text', 'V', 'cursor stop tool'),
  highlight: tool('marker', 'Highlight', 'H', 'marker yellow colour annotate', 'highlight'),
  underline: tool('underline', 'Underline', 'U', 'line annotate', 'highlight'),
  strike: tool('strike', 'Strike out', 'K', 'strikethrough strike through cross out annotate', 'highlight'),
  draw: tool('pen', 'Draw', 'D', 'pen pencil ink freehand annotate', 'draw'),
  line: tool('line', 'Draw a line', 'L', 'annotate shape', 'draw'),
  arrow: tool('arrow', 'Draw an arrow', 'A', 'annotate shape pointer', 'draw'),
  box: tool('box', 'Draw a box', 'B', 'annotate shape rectangle square', 'draw'),
  text: tool('text', 'Type on the page', 'T', 'add text write fill annotate'),
  image: tool('image', 'Put an image on the page', undefined, 'picture photo insert annotate'),
  stamp: tool('stamp', 'Stamp', 'M', 'approved draft annotate'),
  sign: tool('sign', 'Sign', 'S', 'signature autograph initials'),
  undo: { label: 'Undo', key: 'Ctrl+Z', group: 'Mark up', icon: 'rotateLeft', words: 'revert mistake', off: () => busyWith() || (!editState.hasSomethingToUndo && !pageUndo.length && !boxing() && 'There is nothing to undo.'), run: undo },
  redo: { label: 'Redo', key: 'Ctrl+Y', group: 'Mark up', icon: 'rotateRight', words: 'again', off: () => busyWith() || (!editState.hasSomethingToRedo && !pageRedo.length && !boxing() && 'There is nothing to redo.'), run: redo },

  'turn-left': { label: 'Turn the selected pages left', group: 'Pages', icon: 'rotateLeft', words: 'rotate page', off: onScreen, run: () => turn(-90) },
  'turn-right': { label: 'Turn the selected pages right', group: 'Pages', icon: 'rotateRight', words: 'rotate page', off: onScreen, run: () => turn(90) },
  'delete-pages': { label: 'Delete the selected pages', key: 'Del', group: 'Pages', icon: 'trash', words: 'remove page', off: () => onScreen() || (rail.selection.length >= doc.numPages && 'A document needs at least one page.'), run: () => removePages(rail.selection) },
  'copy-pages': { label: 'Copy pages to a new PDF…', group: 'Pages', icon: 'extract', words: 'extract split pull out', off: onScreen, run: choosePagesToPullOut },
  'add-files': { label: 'Add PDFs or images…', group: 'Pages', icon: 'plus', words: 'insert merge combine pages', off: onScreen, run: insertFiles },
  'blank-page': { label: 'Add a blank page', group: 'Pages', icon: 'plus', words: 'insert empty new', off: onScreen, run: insertBlank },
  'note-page': { label: 'Add a note page…', group: 'Pages', icon: 'plus', words: 'insert lined squared paper', off: onScreen, run: addNotePage },
  'black-out': { label: 'Black out private details…', group: 'Pages', icon: 'blackOut', words: 'redact redaction censor anonymise anonymize hide remove privacy sensitive black bar', on: () => blackOut.editing, off: onScreen, run: startBlackOut },
  searchable: { label: 'Make scans searchable…', group: 'Pages', icon: 'find', words: 'ocr recognise recognize text scan', off: () => onScreen() || (reading ? 'Blad is reading them now.' : false), run: makeSearchable },

  'copy-source': { label: 'Copy with source', key: 'Ctrl+Shift+C', group: 'Study', icon: 'copy', words: 'cite quote reference citation', off: () => !selectedParts(container, 'marker').length && 'Select some text first.', run: copyWithSource },
  summary: { label: 'Study summary…', group: 'Study', icon: 'summary', words: 'learn notes highlights overview', off: onScreen, run: openSummary },
  test: { label: 'Test yourself', group: 'Study', icon: 'cover', words: 'quiz learn practise practice flashcards exam', off: onScreen, run: testYourself },
  cover: { label: 'Cover the answers', key: 'C', group: 'Study', icon: 'cover', words: 'hide solutions box', on: () => covers.editing, off: onScreen, run: coverAnswers },
  'cover-all': { label: 'Cover all again', group: 'Study', icon: 'cover', words: 'hide answers', off: () => !covers.anyOpen && 'Every answer is covered.', run: () => covers.showAll(false) },

  read: { label: 'Read aloud', key: () => settings.speechKey, group: 'Read aloud', icon: 'speaker', words: 'speak speech text to speech tts voice listen narrate from here', first: true, off: onScreen, run: () => host.readAloud('here') },
  'read-selection': { label: 'Read selected text', group: 'Read aloud', icon: 'speaker', words: 'speak speech voice listen', off: () => !reader.hasSelection && 'Select some text first.', run: () => host.readAloud('selection') },
  'read-start': { label: 'Read aloud from the beginning', group: 'Read aloud', icon: 'speaker', words: 'speak speech voice listen start', run: () => host.readAloud('start') },
  'read-page': { label: 'Read aloud from this page', group: 'Read aloud', icon: 'speaker', words: 'speak speech voice listen current', run: () => host.readAloud('page') },
  'read-pages': { label: 'Read some pages aloud…', group: 'Read aloud', icon: 'speaker', words: 'speak speech voice listen range', off: onScreen, run: () => host.readAloud('pages') },

  'read-file': { label: 'Save as a sound file…', group: 'Read aloud', icon: 'speaker', words: 'audio mp3 m4a record recording export listen phone podcast audiobook voice', off: onScreen, run: () => host.saveSound() },

  keys: { label: 'Keyboard shortcuts', key: 'F1', group: 'Blad', icon: 'keyboard', words: 'help hotkeys', run: showKeys },
};
/** Some of them belong in the menu under a shorter name. */
const item = (id, changes) => {
  const { label, key, run, on, off } = COMMANDS[id];
  return { label, key: typeof key === 'function' ? key() : key, run, checked: on?.(), disabled: off?.() || false, ...changes };
};

new Menu(
  () => [
    ...['fit-width', 'fit-page', 'actual-size'].map((id) => item(id)),
    '-',
    ...['one-page', 'two-pages', 'two-pages-cover'].map((id) => item(id)),
    '-',
    host.isSplit() ? { label: 'Side by side', key: 'F8', checked: true, run: host.sideBySide } : { label: 'Side by side…', key: 'F8', run: host.sideBySide },
    host.isSplit() && { label: 'Swap sides', run: host.swapSides },
    '-',
    item('turn-view'),
    item('dark-pages'),
    item('full-screen', { checked: undefined }),
    '-',
    { label: 'Theme…', run: host.pickTheme },
  ],
  $('view-menu'),
);
new Menu(
  () => [
    item('save-as'),
    item('show-in-folder'),
    { label: 'Pinned to the home screen', checked: host.isPinned(), disabled: !file.path && 'This document isn’t saved yet.', run: host.togglePin },
    { label: 'Recently closed…', run: host.showClosed },
    '-',
    ...['copy-pages', 'add-files', 'blank-page', 'note-page', 'searchable', 'black-out'].map((id) => item(id)),
    '-',
    ...['read', 'read-file', 'copy-source', 'summary', 'test', 'cover'].map((id) => item(id)),
    covers.boxes.length && item('cover-all'),
    '-',
    item('back'),
    item('details'),
    '-',
    { label: 'Commands…', key: 'Ctrl+K', run: host.showCommands },
    { label: 'Settings…', key: 'Ctrl+,', run: host.showSettings },
    item('keys'),
  ],
  $('more-menu'),
);
new Menu(() => ['add-files', 'blank-page', 'note-page'].map((id) => item(id)), $('put-in'));
const sheetMenu = new Menu(() => [
  item('turn-left', { label: 'Turn left' }),
  item('turn-right', { label: 'Turn right' }),
  '-',
  { label: 'Copy to a new PDF', run: () => pullOut(rail.selection) },
  item('add-files', { label: 'Add PDFs or images after…' }),
  item('blank-page', { label: 'Add a blank page after' }),
  item('note-page', { label: 'Add a note page after…' }),
  '-',
  item('delete-pages', { label: 'Delete' }),
]);

$('save').addEventListener('click', orBlackOut(save));
$('print').addEventListener('click', print);
$('read-aloud').addEventListener('click', () => host.toggleReading());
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
    'All commands': 'Ctrl+K',
    'Open a PDF': 'Ctrl+O',
    'Next or previous document': 'Ctrl+Tab, Ctrl+Shift+Tab',
    'Close document': 'Ctrl+W',
    'Reopen a closed document': 'Ctrl+Shift+T',
    Save: 'Ctrl+S',
    Print: 'Ctrl+P',
    'Find, next, previous': 'Ctrl+F, F3, Shift+F3',
    'Search a folder': 'Ctrl+Shift+F',
    'Undo, redo': 'Ctrl+Z, Ctrl+Y',
    'Copy selected text with its source': 'Ctrl+Shift+C',
    'Read aloud, pause, go on': settings.speechKey,
    'Zoom in or out': 'Ctrl++, Ctrl+−, Ctrl+wheel',
    'Fit page, actual size, fit width': 'Ctrl+0, Ctrl+1, Ctrl+2',
    'Select, text, stamp, sign': 'V, T, M, S',
    'Highlight, underline, strike out': 'H, U, K',
    'Draw, line, arrow, box': 'D, L, A, B',
    'Stop using a tool': 'Esc',
    'Test yourself: show, knew it, not yet': 'Space, →, ←',
    'Cover the answers': 'C',
    'While making boxes: remove or move one': 'Del, arrows',
    'Page rail': 'F4',
    'Back to where a link was, forward again': 'Alt+←, Alt+→',
    'Move the selected pages (in the rail)': 'Alt+↑, Alt+↓',
    'Full screen': 'F11',
    'Two documents side by side': 'F8',
    'Go to the other half': 'F6',
    Settings: 'Ctrl+,',
  };
  const list = el('dl', { class: 'details' });
  for (const [name, value] of Object.entries(keys)) if (value) list.append(el('dt', {}, name), el('dd', {}, value));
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
  if (!trail.length) return;
  ahead.push(pdfViewer.currentPageNumber);
  goAgain(trail.pop());
}

function goForward() {
  if (!ahead.length) return;
  trail.push(pdfViewer.currentPageNumber);
  goAgain(ahead.pop());
}

function goAgain(page) {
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
  if (boxing()) return boxing().undo(); // Only the boxes.
  if (quiz.running) return; // The marks would go from under their covers.
  if (editState.hasSomethingToUndo) eventBus.dispatch('editingaction', { source: window, name: 'undo' });
  else undoPages();
}

function redo() {
  if (boxing()) return boxing().redo();
  if (quiz.running) return;
  if (editState.hasSomethingToRedo) eventBus.dispatch('editingaction', { source: window, name: 'redo' });
  else redoPages();
}

/** The one shortcut that can be changed: 'Ctrl+Shift+U' or 'F9'. */
function isSpeechKey({ key, ctrlKey, shiftKey, altKey }) {
  if (!settings.speechKey) return false;
  const parts = settings.speechKey.split('+');
  return parts.at(-1).toLowerCase() === key.toLowerCase() && parts.includes('Ctrl') === ctrlKey && parts.includes('Shift') === shiftKey && parts.includes('Alt') === altKey;
}

const withCtrl = {
  s: (event) => orBlackOut(event.shiftKey ? saveAs : save)(),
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
    // A question doesn't stop you from going to another document, or from closing one that is still locked, or bringing one back.
    const key = event.key.toLowerCase();
    if (key === 'f6' || (event.ctrlKey && !event.altKey && (['tab', 'pagedown', 'pageup'].includes(key) || (!doc && (['w', 'f4'].includes(key) || (key === 't' && event.shiftKey)))))) host.shortcut(event);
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
  if (boxing() && !event.ctrlKey && !event.altKey && !isTyping(event.target) && !document.querySelector(':popover-open')) {
    if (event.key === 'Escape' && host.shortcut(event)) return;
    if (boxing().key(event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
  }
  if (presenting() && presentKey(event)) return;
  // While a file is still being read, or can't be, there is no page to present. The way back stays.
  if (!doc && host.isFullScreen() && ['Escape', 'F11'].includes(event.key)) blad.setFullScreen(false);
  if (host.shortcut(event)) return;
  if (doc && !isTyping(event.target) && isSpeechKey(event)) {
    event.preventDefault();
    host.toggleReading();
    return;
  }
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
    if (key === 'ArrowRight') run = goForward;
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
function presenting() {
  return document.body.classList.contains('presenting');
}

function present(on) {
  if (!doc || on === presenting()) return;
  document.body.classList.toggle('presenting', on);
  if (on) {
    boxing()?.stop();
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
  const mark = ['speechMark', 'speechWords'].some((key) => next[key] !== settings[key]);
  if (next.speechSkip !== settings.speechSkip || next.speechSources !== settings.speechSources) queueMicrotask(() => reader.reset());
  // Where the rail would lie over the page, only the button there opens it.
  if (next.rail !== settings.rail && !isNarrow()) showRail(next.rail, false);
  settings = next;
  wear(document.documentElement, settings);
  document.body.classList.toggle('dark-pages', settings.darkPages);
  document.documentElement.style.setProperty('--speech', settings.speechColour);
  document.documentElement.style.setProperty('--speech-strength', settings.speechStrength);
  if (mark) reader.redraw();
  if (!$('read-aloud').title.includes('(')) $('read-aloud').title = `Read aloud${settings.speechKey ? ` (${settings.speechKey})` : ''}`;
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
    blackOut.clear();
    linkPreview.hide();
    rail.destroy();
    pdfViewer.setDocument(null);
    task?.destroy();
    reader.clear();
  },
  rememberView,
  /** Someone went on in this document on another computer. Never turn the page by itself: they may be reading here. */
  async readElsewhere(page) {
    if (!(await loaded) || gone || !host.isActive() || presenting() || quiz.running || page > doc.numPages || page === pdfViewer.currentPageNumber) return;
    toast(`You were on page ${labels?.[page - 1] || page} on your other computer`, { label: 'Go there', run: () => (pdfViewer.currentPageNumber = page) });
  },
  async coversElsewhere() {
    if ((await loaded) && !gone && !quiz.running) await covers.reload();
  },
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
  viewState,
  /** What can be done with this document now, for the window with all commands. */
  commands: () =>
    doc
      ? Object.entries(COMMANDS).map(([id, { label, key, group, icon: image, words, on, off, run, first }]) => ({ id: `doc.${id}`, label, weight: first ? 0.1 : 0, key: typeof key === 'function' ? key() : key, group, icon: image, words, checked: on?.(), disabled: off?.() || false, run }))
      : [],
  /** The bookmarks as one list: [{ label, about, run }]. */
  async bookmarks() {
    const list = [];
    const add = (items, above) => {
      for (const one of items ?? []) {
        if (one.url || one.dest) list.push({ label: one.title, about: above.join(' › '), icon: 'bookmark', group: 'Bookmark', run: () => (clearPage(), one.url ? window.open(one.url) : linkService.goToDestination(one.dest)) });
        add(one.items, [...above, one.title]);
      }
    };
    add(await doc?.getOutline(), []);
    return list;
  },
  /** A page by its number, or by what is printed on it. Null when there is no such page. */
  findPage(text) {
    if (!doc) return null;
    const labelled = labels?.indexOf(text) ?? -1;
    const number = labelled >= 0 ? labelled + 1 : Number(text);
    return Number.isInteger(number) && number >= 1 && number <= doc.numPages ? { number, pages: doc.numPages, go: () => (pdfViewer.currentPageNumber = number) } : { pages: doc.numPages };
  },
  /** What the player does with this document: 'playing', 'paused', 'stopped', or null. */
  onReading(state) {
    const button = $('read-aloud');
    button.setAttribute('aria-pressed', String(Boolean(state) && state !== 'stopped'));
    button.title = `${state === 'playing' ? 'Pause reading' : 'Read aloud'}${settings.speechKey ? ` (${settings.speechKey})` : ''}`;
  },
  reading: reader,
  hasScans: async () => Boolean(doc) && hasScans(),
  makeSearchable,
  askPages,
  /** It wasn't available before. Perhaps it is now. */
  again: () => asleep && start(),
  onSettings: applySettings,
  onShow() {
    if (host.isAsking()) return; // The window has a question of its own.
    (document.querySelector('dialog[open]')?.querySelector('textarea, input, .primary') || (asleep && $('state').querySelector('.primary')) || container).focus({ preventScroll: true });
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
window.viewer = { api, pdfViewer, eventBus, tools, rail, quiz, covers, blackOut, changePages: (sources) => rebuild(sources, { done: 'Changed' }), get doc() { return doc; }, get dirty() { return dirty; }, currentBytes };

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
host.ready(api);
await start();

async function start() {
  const state = $('state');
  document.body.classList.remove('failed');
  state.hidden = false;
  state.replaceChildren('Opening…');
  if (asleep) loaded = new Promise((resolve) => (arrive = resolve));
  asleep = false;
  try {
    const got = await host.load();
    if (gone) return;
    if (!got.ok) return unavailable(got);
    const outcome = await open(got.data, file.view ?? {});
    if (outcome === 'canceled') {
      if (gone) return;
      // Someone who opened it changed their mind. One that was open the last time stays, still locked.
      if (!file.lazy) return host.close();
      return unavailable({ title: `${file.name} is protected`, message: 'It opens with its password. Blad never keeps passwords.', again: 'Enter the password' });
    }
    state.hidden = true;
    if (file.view?.rail) {
      if (!isNarrow()) showRail(file.view.rail.open, false);
      rail.show(file.view.rail.panel);
    }
    await covers.load(doc.numPages);
    blackOut.resume();
    for (const part of controls) part.inert = false;
    if (host.isActive()) api.onShow();
    setDirty(false);
    if (file.unsaved) changed();
    if (file.recovery) toast('Your unsaved changes are back. Save to keep them.');
    rememberView();
    // Opened while the window was in full screen already.
    if (host.isActive() && host.isFullScreen()) present(true);
    arrive(true);
    host.opened();
  } catch (error) {
    arrive(false);
    host.opened();
    console.error(error);
    document.body.classList.add('failed');
    state.replaceChildren(
      el('strong', {}, 'This PDF can’t be opened'),
      el('p', {}, error instanceof pdfjs.InvalidPDFException ? 'The file is damaged or incomplete. If you downloaded it, try downloading it again.' : error.message),
      el('button', { type: 'button', class: 'button', onclick: () => host.close() }, 'Close'),
    );
  }
}

/** The file isn't there, or is locked. The tab keeps its place, and the document comes when it can. */
function unavailable({ title = `${file.name} isn’t available`, message, missing, again = 'Try again' }) {
  arrive(false);
  host.opened({ waiting: true });
  asleep = true;
  document.body.classList.add('failed');
  const button = (label, run, kind = '') => el('button', { type: 'button', class: `button ${kind}`, onclick: run }, label);
  const first = button(again, start, missing ? '' : 'primary');
  const locate = async () => {
    const outcome = await host.locate();
    if (outcome === 'moved') start();
  };
  $('state').replaceChildren(
    el('strong', {}, title),
    el('p', {}, message),
    el('p', { class: 'where' }, file.path),
    el('div', { class: 'state-actions' }, missing ? button('Show where it is…', locate, 'primary') : null, first, button('Close this tab', () => host.close())),
  );
  if (host.isActive() && !host.isAsking()) $('state').querySelector('.primary').focus({ preventScroll: true });
}
