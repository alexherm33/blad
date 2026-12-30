// The window to search a folder. It stays as it was left, so that the next result is one click away.
import { el } from './dom.js';
import { icon } from './icons.js';
import { searchFiles } from './folder-search.js';
import { longEnough, tidyWords } from './matching.mjs';

const SHOWN = 20;
const PAUSE = 400;
const NAMES = new Intl.Collator(undefined, { numeric: true });

const many = (number, one, more = `${one}s`) => `${number.toLocaleString('en')} ${number === 1 ? one : more}`;

/** `open({ path, page, text, wholeWords })` shows a result. `closed()` is called when the user just leaves. */
export function folderSearch({ blad, open, closed }) {
  let folder = null;
  let run = null;
  let timer;
  let last = null;
  let scrolled = 0;
  let picking = false;

  const where = el('span', { class: 'where-name' });
  const choose = el('button', { type: 'button', class: 'button', onclick: pick }, 'Choose folder…');
  const intro = el('p', {}, 'Choose the folder with your course PDFs, and Blad finds a word in all of them, also in the folders inside it.');
  const field = el('input', { class: 'field', type: 'search', placeholder: 'Find in these PDFs', 'aria-label': 'Find in these PDFs', autocomplete: 'off', spellcheck: 'false' });
  const whole = el('input', { type: 'checkbox' });
  const query = el('div', { class: 'folder-query' }, field, el('label', { class: 'check' }, whole, 'Whole words'));
  const progress = el('p', { class: 'folder-status' });
  const spoken = el('span', { class: 'sr', role: 'status' });
  const list = el('ol', { class: 'folder-results', 'aria-label': 'Results' });
  const rest = el('div', { class: 'folder-rest' });
  const scroller = el('div', { class: 'folder-scroll', tabindex: '-1' }, list, rest);
  const leave = el('button', { type: 'button', class: 'button', onclick: () => shut() }, 'Close');
  const dialog = el(
    'dialog',
    { class: 'folder-search', 'aria-labelledby': 'folder-title' },
    el('h2', { id: 'folder-title' }, 'Search a folder'),
    el('div', { class: 'folder-where' }, icon('folder'), where, choose),
    intro,
    query,
    progress,
    spoken,
    scroller,
    el('div', { class: 'actions' }, leave),
  );

  const say = (text) => {
    progress.textContent = text;
    spoken.textContent = text;
  };

  function show() {
    where.textContent = folder ? folder.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) : 'No folder chosen';
    where.title = folder ?? '';
    choose.title = folder ?? '';
    choose.classList.toggle('primary', !folder);
    intro.hidden = Boolean(folder);
    query.hidden = progress.hidden = scroller.hidden = !folder;
  }

  async function pick() {
    if (picking) return;
    picking = true;
    const picked = await blad.pickFolder().finally(() => (picking = false));
    if (!picked) return;
    folder = picked;
    clear();
    show();
    field.focus();
    if (longEnough(field.value)) search();
  }

  function stop() {
    clearTimeout(timer);
    run?.controller.abort();
  }

  function clear() {
    stop();
    run = last = null;
    scrolled = 0;
    list.replaceChildren();
    rest.replaceChildren();
    say('');
  }

  const sameWords = () => run && run.words === tidyWords(field.value) && run.wholeWords === whole.checked;

  function changed() {
    clearTimeout(timer);
    if (sameWords() && !run.controller.signal.aborted) return;
    stop();
    if (!longEnough(field.value)) return clear();
    timer = setTimeout(search, PAUSE);
  }

  /** A search from the start, with a fresh look at what is in the folder. */
  async function search() {
    clear();
    if (!folder || !longEnough(field.value)) return;
    const mine = (run = { words: tidyWords(field.value), wholeWords: whole.checked, controller: new AbortController(), done: 0, places: 0, hits: 0, problems: {}, listing: null });
    say('Searching…');
    const listing = await blad.listFolder();
    if (run !== mine || mine.controller.signal.aborted) return;
    mine.listing = listing;
    await carryOn();
  }

  /** Also goes on with a search that was stopped by closing the window. */
  async function carryOn() {
    const mine = run;
    const { listing } = mine;
    if (mine.controller.signal.aborted) mine.controller = new AbortController();
    const { signal } = mine.controller;
    if (!listing || listing.missing) {
      mine.finished = true; // Enter looks again: the drive may be back.
      return say('Blad can’t open this folder. Choose it again.');
    }
    const { files } = listing;
    const counting = () => `Searching… ${mine.done} of ${many(files.length, 'file')}`;
    if (mine.done < files.length) say(counting());
    await searchFiles(blad, files, mine.words, {
      wholeWords: mine.wholeWords,
      signal,
      from: mine.done,
      found(index, result) {
        mine.done = index + 1;
        const file = files[index];
        if (result.problem) (mine.problems[result.problem] ??= []).push(nameOf(file));
        else if (result.total) {
          mine.hits++;
          mine.places += result.total;
          list.append(entry(file, result, index));
        }
        progress.textContent = counting(); // Not read out: only the start and the end are.
      },
    });
    if (signal.aborted || run !== mine) return;
    mine.finished = true;
    if (!files.length) say('There are no PDFs in this folder.');
    else if (mine.places) say(`${many(mine.places, 'place')} in ${mine.hits.toLocaleString('en')} of ${many(files.length, 'file')}`);
    else say(`“${short(mine.words)}” isn’t in these PDFs.`);
    tellRest(listing, mine.problems);
  }

  /** Very long words would push the rest out of the window. */
  const short = (words) => ([...words].length > 60 ? `${[...words].slice(0, 60).join('')}…` : words);

  const nameOf = (file) => (file.folder ? `${file.folder}\\${file.name}` : file.name);

  /** What could not be searched, one quiet line for each reason. */
  function tellRest(listing, problems) {
    const online = [...listing.online, ...(problems.online ?? [])];
    const broken = ['damaged', 'unread', 'slow', 'large', 'refused'].flatMap((reason) => problems[reason] ?? []);
    const groups = [
      [problems.scan, (n) => `${many(n, 'scan')} without text`, 'Open one and choose More > Make scans searchable.'],
      [problems.password, (n) => `${many(n, 'file')} with a password`],
      [broken, (n) => `${many(n, 'file')} that couldn’t be read`],
      [problems.gone, (n) => `${many(n, 'file')} moved or deleted during the search`],
      [online, (n) => `${many(n, 'file')} only online`, 'Blad doesn’t download them to search them.'],
      [listing.unreadable, (n) => `${many(n, 'folder')} that couldn’t be opened`],
    ];
    rest.replaceChildren(
      ...groups.filter(([names]) => names?.length).map(([names, title, hint]) =>
        el(
          'details',
          {},
          el('summary', {}, `${title(names.length)}${hint ? `. ${hint}` : ''}`),
          el('ul', {}, ...names.sort(NAMES.compare).map((name) => el('li', {}, name))),
        ),
      ),
    );
    if (listing.capped) rest.append(el('p', {}, `Only the first ${listing.files.length.toLocaleString('en')} PDFs were searched.`));
  }

  function entry(file, { pages, total }, index) {
    const heading = el(
      'h3',
      { id: `found-${index}` },
      el('strong', {}, file.name),
      file.folder ? el('span', { class: 'found-folder' }, file.folder) : null,
      el('span', { class: 'found-count' }, many(total, 'place')),
    );
    const lines = el('ul', { 'aria-labelledby': heading.id });
    const { words, wholeWords } = run;
    const line = ({ page, label, count, before, match, after }) => {
      const button = el(
        'button',
        {
          type: 'button',
          class: 'found-line',
          tabindex: '-1',
          'aria-label': `${file.name}, page ${label}: ${before}${match}${after}${count > 1 ? `, ${count} times on this page` : ''}`,
          onclick: () => {
            rove(button);
            shut({ path: file.path, page, text: words, wholeWords });
          },
        },
        el('span', { class: 'found-page stamp' }, `p. ${label}`),
        el('span', { class: 'found-text' }, before, el('mark', {}, match), after),
        el('span', { class: 'found-times stamp' }, count > 1 ? `${count}×` : ''),
      );
      return el('li', {}, button);
    };
    lines.append(...pages.slice(0, SHOWN).map(line));
    if (pages.length > SHOWN) {
      const button = el('button', { type: 'button', class: 'link found-more', tabindex: '-1' }, `and ${many(pages.length - SHOWN, 'more page')}`);
      const item = el('li', {}, button);
      button.addEventListener('click', () => {
        const added = pages.slice(SHOWN).map(line);
        item.replaceWith(...added);
        const first = added[0].firstChild;
        rove(first);
        first.focus();
      });
      lines.append(item);
    }
    const section = el('li', { class: 'found-file' }, heading, lines);
    if (!list.firstChild) lines.querySelector('button').tabIndex = 0;
    return section;
  }

  /** One stop for Tab in the whole list: the line used last. */
  function rove(button) {
    for (const other of list.querySelectorAll('button[tabindex="0"]')) other.tabIndex = -1;
    button.tabIndex = 0;
    last = button;
  }

  function move(event) {
    const buttons = [...list.querySelectorAll('button')];
    const at = buttons.indexOf(event.target);
    if (event.target === field && event.key === 'ArrowDown') {
      const to = buttons.find((button) => button.tabIndex === 0) ?? buttons[0];
      if (to) to.focus();
    } else if (at >= 0 && event.key === 'ArrowUp' && at === 0) field.focus();
    else if (at >= 0) {
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
      if (to === undefined) return;
      buttons[to]?.focus();
    } else return;
    event.preventDefault();
  }

  list.addEventListener('focusin', ({ target }) => target.matches('button') && rove(target));
  field.addEventListener('input', changed);
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    // Not once more when the very same search is running.
    if (!sameWords() || run.finished) search();
  });
  whole.addEventListener('change', () => (longEnough(field.value) ? search() : clear()));
  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.isComposing) return;
    // A search field would empty itself first.
    if (event.key === 'Escape') {
      event.preventDefault();
      shut();
    } else if (!event.ctrlKey && !event.altKey && !event.shiftKey) move(event);
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    shut();
  });

  function shut(result) {
    if (!dialog.open) return;
    scrolled = scroller.scrollTop;
    stop();
    dialog.close();
    // The focus can stay inside until the next frame, and keys pressed there never reach the window.
    if (dialog.contains(document.activeElement)) document.activeElement.blur();
    if (result) open(result);
    else closed();
  }

  /** `words` come from the find bar of a document. */
  return async function openSearch(words) {
    if (dialog.open) return field.focus();
    if (!dialog.isConnected) {
      folder = (await blad.getSettings()).searchFolder ?? null;
      if (dialog.open) return;
      document.body.append(dialog);
    }
    show();
    dialog.showModal();
    scroller.scrollTop = scrolled;
    const typed = words === undefined ? '' : tidyWords(words);
    if (typed && (typed !== run?.words || whole.checked !== run.wholeWords)) {
      field.value = typed;
      field.focus();
      search();
    } else if (!folder) choose.focus();
    else if (last?.isConnected && sameWords()) last.focus({ preventScroll: true });
    else {
      field.focus();
      field.select();
    }
    // Closed before the pause after typing was over: the results are not yet those of these words.
    if (folder && longEnough(field.value) && !sameWords()) search();
    // A search that closing stopped goes on where it was.
    else if (run && !run.finished && run.controller.signal.aborted && sameWords()) {
      if (run.listing) carryOn();
      else search();
    }
  };
}
