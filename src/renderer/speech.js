// Reading aloud, the part in the window: the voice and the player. There is one, however many documents are open.
// Which sentences there are, and marking them on the page, is up to the document: viewer/reading.js.
import { ask, el } from './dom.js';
import { icon } from './icons.js';
import { Menu } from './menu.js';
import { giveUp, naturalState, onNatural, prepare, speaks } from './natural.js';
import { pauseBetween } from './speech-pauses.mjs';
import { anyVoice, languageName, languageOfVoice, localVoices, silenceAll, synth, utter, utteranceOf, voiceFor, voiceName, voicesReady } from './voices.js';

export const SPEEDS = [0.5, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const SLEEP = [5, 10, 15, 30, 45, 60];
/** A voice that hasn't said anything after this long isn't going to. */
const SILENCE = 10_000;
/** The natural ones have to be loaded and to calculate first, and not every computer is fast. */
const PATIENCE = 60_000;

/**
 * `settings` gives the settings of now and `change` changes them. `goTo` shows a tab, `giveKeys` gives the keys
 * back to the document, and `isShown` says whether a tab is on screen.
 */
export function speechPlayer({ blad, root, settings, change, goTo, giveKeys, isShown }) {
  /** What is being read: { tab, reading, list, pages, at, sentence, offset, language, guess, chosen, speaker }. */
  let now = null;
  /** 'playing', 'paused', 'stopped' or 'waiting' for the text. */
  let state = 'stopped';
  /** Changes whenever something else is to be said. Whatever still comes in for an older one is ignored. */
  let token = 0;
  let silence;
  let sleep = null;
  let steps = Promise.resolve();
  /** Chromium lets go of an utterance that nobody holds, and then its events never come. */
  const spoken = new Set();
  let told = new Set();
  /** Documents for which the place of the last time was offered. Once is enough. */
  const hinted = new WeakSet();

  /* ---------- the player ---------- */

  const button = (name, label, run, key) => el('button', { type: 'button', class: 'player-button', title: key ? `${label} (${key})` : label, 'aria-label': label, onclick: run }, icon(name));
  const grip = button('grip', 'Move the player', () => {});
  grip.classList.add('player-grip');
  const title = el('button', { type: 'button', class: 'player-title', title: 'Go to this document', onclick: () => now && goTo(now.tab) });
  const place = el('span', { class: 'stamp player-place' });
  const small = button('down', 'Smaller', () => fold());
  const close = button('close', 'Stop and close', () => shut());
  const play = button('play', 'Read', () => toggle());
  play.classList.add('player-play');
  const stopper = button('stop', 'Stop', () => stop());
  const voices = el('select', { class: 'field', 'aria-label': 'Voice' });
  const speed = el('select', { class: 'field player-speed', 'aria-label': 'Speed' }, ...SPEEDS.map((value) => el('option', { value: String(value) }, `${value}×`)));
  const from = button('list', 'Read from…', () => {});
  const more = button('settings', 'Volume, sleep timer and more', () => unfold());
  const volume = el('input', { type: 'range', min: '0', max: '100', step: '5', 'aria-label': 'Volume' });
  const sleeper = el('select', { class: 'field', 'aria-label': 'Sleep timer' }, el('option', { value: '' }, 'Off'), el('option', { value: 'page' }, 'End of this page'), ...SLEEP.map((minutes) => el('option', { value: String(minutes) }, `${minutes} minutes`)));
  const check = (label, key) => {
    const input = el('input', { type: 'checkbox', onchange: () => change({ [key]: input.checked }) });
    return { key, input, node: el('label', { class: 'player-check' }, input, el('span', {}, label)) };
  };
  const checks = [check('Keep the text in view', 'speechFollow'), check('Mark what is read', 'speechMark'), check('Skip headers, footers and page numbers', 'speechSkip'), check('Skip references to sources', 'speechSources')];
  const options = el('div', { class: 'player-options', hidden: true }, el('label', {}, el('span', {}, 'Volume'), volume), el('label', {}, el('span', {}, 'Stop after'), sleeper), ...checks.map(({ node }) => node));
  const news = el('p', { class: 'player-news', role: 'status' });
  const line = el('div', { class: 'player-line', role: 'progressbar', 'aria-label': 'Read so far', 'aria-valuemin': '0', 'aria-valuemax': '100' }, el('i'));
  const steppers = el('div', { class: 'player-steps', role: 'group', 'aria-label': 'Reading' },
    button('previousParagraph', 'Previous paragraph', () => skip(-1, true)),
    button('previousSentence', 'Previous sentence', () => skip(-1)),
    play,
    button('nextSentence', 'Next sentence', () => skip(1)),
    button('nextParagraph', 'Next paragraph', () => skip(1, true)),
    stopper,
  );
  root.append(line, el('div', { class: 'player-head' }, grip, title, place, small, close), el('div', { class: 'player-row' }, steppers, voices, speed, from, more), options, news);
  root.addEventListener('keydown', (event) => event.key !== 'Escape' && !event.ctrlKey && !/^F\d+$/.test(event.key) && event.stopPropagation());

  /** `subject` is what it is about, for news that changes. */
  function tell(text, ...actions) {
    news.replaceChildren(...(text ? [text] : []));
    for (const action of text ? actions : []) news.append(' ', el('button', { type: 'button', class: 'link', onclick: () => (tell(), action.run()) }, action.label));
    news.dataset.subject = '';
  }

  /* ---------- natural voices ---------- */

  const megabytes = () => Math.round(naturalState().size / 1e6);
  const getVoices = () => ({ label: `Get natural voices (${megabytes()} MB)`, run: download });
  const windowsSettings = (label) => ({ label, run: () => blad.openSpeechSettings() });
  /** For the language that is read now, when that is known. */
  const canGet = (language) => ['none', 'failed'].includes(naturalState().status) && (!language || speaks(language));
  /** Whoever asks for them wants to hear them, so a voice that was chosen before no longer counts. */
  function download() {
    change({ speechVoices: Object.fromEntries(Object.entries(settings().speechVoices).filter(([language]) => !speaks(language))) });
    blad.voices.download();
  }
  function offer(language) {
    if (!canGet(language) || !settings().offerVoices || told.has('offer') || news.textContent) return;
    told.add('offer');
    tell('This is a voice of Windows. Natural voices sound much better, and work without the internet too.', getVoices(), { label: 'No, thanks', run: () => change({ offerVoices: false }) });
  }
  onNatural((state, old) => {
    if (!now) return;
    const about = news.dataset.subject === 'download';
    if (state.status === 'loading' && (about || old.status !== 'loading')) {
      tell(`Getting the natural voices: ${Math.round(state.progress * 100)}%.`, { label: 'Stop', run: () => blad.voices.stop() });
      news.dataset.subject = 'download';
    } else if (state.status === 'failed' && old.status === 'loading') tell(state.message, { label: 'Go on', run: download });
    else if (state.status === 'ready' && old.status === 'loading') {
      tell('The natural voices are ready.');
      again();
    } else if (about && state.status !== 'loading') tell();
    draw();
  });

  function draw() {
    root.hidden = !now;
    if (!now) return;
    const on = state === 'playing' || state === 'waiting';
    play.replaceChildren(icon(on ? 'pause' : 'play'));
    play.title = on ? 'Pause' : 'Read';
    play.setAttribute('aria-label', play.title);
    stopper.disabled = state === 'stopped';
    title.textContent = now.tab.file.name;
    const { page } = now.at ?? {};
    const all = now.pages ?? null;
    place.textContent = now.list ? 'Selection' : page ? `${page} / ${now.reading.pages}` : '';
    const inPage = now.count ? (now.at.sentence + (state === 'stopped' ? 0 : 0.5)) / now.count : 0;
    const part = !now.at ? 0 : now.list ? now.at.sentence / now.list.length : all ? (all.indexOf(page) + inPage) / all.length : (page - 1 + inPage) / now.reading.pages;
    const percent = Math.round(Math.min(1, Math.max(0, part)) * 100);
    line.firstChild.style.width = `${percent}%`;
    line.setAttribute('aria-valuenow', percent);
    const { speechRate, speechVolume } = settings();
    if (![...speed.options].some((option) => Number(option.value) === speechRate)) speed.append(el('option', { value: String(speechRate) }, `${speechRate}×`));
    speed.value = String(speechRate);
    if (document.activeElement !== volume) volume.value = Math.round(speechVolume * 100);
    for (const { key, input } of checks) input.checked = settings()[key];
    sleeper.value = sleep ? (sleep.page ? 'page' : String(sleep.minutes)) : '';
    drawVoices();
    keepInside();
    for (const listener of listeners) listener();
  }

  let listed = '';
  function drawVoices() {
    const all = localVoices();
    const key = all.map(({ name }) => name).join('|');
    if (key !== listed) {
      listed = key;
      const groups = new Map();
      const kind = (voice) => languageName(languageOfVoice(voice));
      for (const voice of all) groups.set(kind(voice), [...(groups.get(kind(voice)) ?? []), voice]);
      voices.replaceChildren(...[...groups].map(([label, some]) => el('optgroup', { label }, ...some.map((voice) => el('option', { value: voice.name }, voiceName(voice))))));
    }
    voices.disabled = !all.length;
    const voice = voiceNow();
    if (voice) voices.value = voice.name;
  }

  const listeners = new Set();
  /** Who reads a sentence. When its language is only a guess, the voice that someone chose for this document counts. */
  function voiceOf(sentence) {
    const own = (!sentence?.language || sentence.guess) && localVoices().find(({ name }) => name === now?.chosen);
    return own || (voiceFor(sentence?.language ?? now?.language, settings().speechVoices) ?? anyVoice());
  }
  const voiceNow = () => voiceOf(now?.sentence);

  /* ---------- where it is on the screen ---------- */

  /** The place someone put it, as the corner of the window. Null is at the bottom, in the middle. */
  let spot = null;
  function keepInside() {
    if (!spot) {
      root.style.left = root.style.top = '';
      return;
    }
    const { width, height } = root.getBoundingClientRect();
    root.style.left = `${Math.max(8, Math.min(spot.x, innerWidth - width - 8))}px`;
    root.style.top = `${Math.max(44, Math.min(spot.y, innerHeight - height - 8))}px`;
  }
  function moveTo(x, y) {
    spot = { x, y };
    root.classList.add('moved');
    keepInside();
    const box = root.getBoundingClientRect();
    spot = { x: box.left, y: box.top };
  }
  for (const handle of [grip, line]) {
    handle.addEventListener('pointerdown', (event) => {
      if (event.button) return;
      const box = root.getBoundingClientRect();
      const [dx, dy] = [event.clientX - box.left, event.clientY - box.top];
      handle.setPointerCapture(event.pointerId);
      document.body.classList.add('moving-player');
      const move = ({ clientX, clientY }) => moveTo(clientX - dx, clientY - dy);
      handle.addEventListener('pointermove', move);
      handle.addEventListener('lostpointercapture', () => {
        handle.removeEventListener('pointermove', move);
        document.body.classList.remove('moving-player');
      }, { once: true });
    });
  }
  grip.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[event.key];
    if (!step) return;
    event.preventDefault();
    const box = root.getBoundingClientRect();
    moveTo(box.left + step[0], box.top + step[1]);
  });
  window.addEventListener('resize', keepInside);

  function fold(on = !root.classList.contains('small')) {
    root.classList.toggle('small', on);
    small.replaceChildren(icon(on ? 'up' : 'down'));
    small.title = on ? 'Show everything' : 'Smaller';
    small.setAttribute('aria-label', small.title);
    if (on) unfold(false);
    keepInside();
  }
  function unfold(on = options.hidden) {
    options.hidden = !on;
    more.setAttribute('aria-expanded', String(on));
    keepInside();
  }
  unfold(false);

  /** The player in the measure of the frame of a document, so that it can keep its text clear of it. */
  function avoid() {
    if (!isShown(now.tab)) return null;
    const mine = root.getBoundingClientRect();
    const frame = now.tab.frame.getBoundingClientRect();
    return { left: mine.left - frame.left, right: mine.right - frame.left, top: mine.top - frame.top, bottom: mine.bottom - frame.top };
  }

  /* ---------- going through the text ---------- */

  // Getting a page may take a moment, and the player may be closed by then.
  const sentencesOf = (page) => (now ? (now.list ? Promise.resolve(now.list) : now.reading.page(page)) : Promise.resolve([]));
  /** Where it is, or where it was going when it still had to get that page: { at, offset }. */
  const target = () => now.going ?? now;

  /** The place one sentence on, or back. Pages without text are passed over. */
  async function beside(at, step) {
    if (!now) return null;
    const { list, pages, reading } = now;
    if (list) return list[at.sentence + step] ? { page: list[at.sentence + step].page, sentence: at.sentence + step } : null;
    const all = await reading.page(at.page);
    if (all[at.sentence + step]) return { page: at.page, sentence: at.sentence + step };
    const mine = token;
    let empty = 0;
    for (let page = at.page; ; ) {
      page = pages ? pages[pages.indexOf(page) + step] : page + step;
      if (!page || page < 1 || page > reading.pages) return null;
      const next = await reading.page(page);
      if (mine !== token) return null;
      if (next.length) {
        if (empty && step > 0) skipped(empty);
        return { page, sentence: step > 0 ? 0 : next.length - 1 };
      }
      empty++;
    }
  }

  async function skipped(count) {
    const { tab } = now;
    if (told.has('skipped') || !(await tab.api.hasScans()) || now?.tab !== tab) return;
    told.add('skipped');
    tell(`${count === 1 ? 'A page' : `${count} pages`} without text ${count === 1 ? 'was' : 'were'} skipped.`, { label: 'Make scans searchable', run: () => searchable(tab) });
  }

  /** At a sentence or a paragraph further on. While it is paused, only the place changes. */
  const skip = (step, paragraph = false) => {
    steps = steps.then(() => skipNow(step, paragraph)).catch((error) => console.error(error));
    return steps;
  };
  async function skipNow(step, paragraph) {
    if (!now?.at) return;
    const mine = now;
    const kind = async (at) => (at ? (await sentencesOf(at.page))[at.sentence]?.paragraph : null);
    const same = async (a, b) => a.page === b.page && (await kind(a)) === (await kind(b));
    const start = now.at;
    let to = await beside(start, step);
    if (paragraph && step > 0) while (to && (await same(start, to))) to = await beside(to, 1);
    if (paragraph && step < 0 && to) {
      // First to the start of this paragraph, and from there to the start of the one before.
      if (now.offset > 0 && !(await same(start, to))) to = start;
      for (let before = await beside(to, -1); before && (await same(to, before)); before = await beside(to, -1)) to = before;
    }
    if (now !== mine) return;
    if (!to) return step < 0 && begin(start);
    await begin(to);
  }

  /** Go to a place: read it, or only show it when nothing is being read. */
  async function begin(at) {
    if (state === 'playing' || state === 'waiting') return read(at);
    token++;
    await stand(at, 0);
    draw();
  }

  /** Be at a sentence, and show it on the page. Unless something else was chosen while it got the page. */
  async function stand(at, offset, word) {
    const [mine, one] = [token, now];
    const all = await sentencesOf(at.page);
    if (mine !== token || !now || now !== one) return;
    const fresh = now.at?.page !== at.page || now.at?.sentence !== at.sentence || !now.sentence;
    Object.assign(now, { at, offset, going: null, sentence: all[at.sentence], count: all.length });
    if (now.sentence) {
      now.language = now.sentence.language ?? now.language;
      now.guess = !now.sentence.language || Boolean(now.sentence.guess);
      now.reading.show({ page: now.list ? now.sentence.page : at.page, sentence: now.sentence, word, avoid: avoid(), fresh });
    }
  }

  /* ---------- the voice ---------- */

  function hush() {
    token++;
    clearTimeout(silence);
    spoken.clear();
    silenceAll();
  }

  async function read(at, offset = 0) {
    hush();
    const mine = token;
    state = 'waiting';
    now.going = { at, offset };
    draw();
    const all = await sentencesOf(at.page);
    if (mine !== token) return;
    if (!all[at.sentence]) {
      const next = await beside({ page: at.page, sentence: at.sentence - 1 }, 1);
      if (mine !== token) return;
      if (!next) return finish();
      at = next;
    }
    await stand(at, offset);
    if (mine !== token) return;
    now.speaker = voiceNow()?.name;
    say(at, now.sentence, offset, mine);
  }

  /** `before` is the sentence that it follows, when it is read on by itself. */
  function say(at, sentence, offset, mine, before = null) {
    const language = sentence.language ?? now.language;
    const voice = voiceOf(sentence);
    if (!voice) return noVoice();
    const { speechRate: rate, speechVolume: volume } = settings();
    const utterance = utteranceOf(voice, { text: sentence.text, from: offset, rate, volume, wait: pauseBetween(before, { ...sentence, page: at.page }) });
    spoken.add(utterance);
    const current = () => mine === token && now;
    /** Set when it is known that nothing comes after this. */
    let last = false;
    let ended = false;
    utterance.onstart = async () => {
      if (!current()) return;
      clearTimeout(silence);
      if (state !== 'playing') state = 'playing';
      now.speaker = voice.name;
      if (sleep?.until <= Date.now()) return rest(at, offset);
      foreign(language, voice);
      if (!voice.natural) offer(language);
      if (now.at.page !== at.page || now.at.sentence !== at.sentence) await stand(at, offset);
      if (!current()) return;
      if (!now.list && now.tab.file.path) blad.spoken.keep(now.tab.file.path, at);
      draw();
      // Get the next one ready, so that there is no silence in between.
      const next = await beside(at, 1);
      if (!current()) return;
      if (!next) {
        last = true;
        if (ended) finish();
      } else if (sleep?.page && next.page !== at.page) {
        now.until = { at: next };
        if (ended) rest(next, 0);
      } else {
        const following = (await sentencesOf(next.page))[next.sentence];
        if (!current()) return;
        say(next, following, 0, mine, { ...sentence, page: at.page });
        if (!voice.natural) return;
        // And the one after it too: a short sentence is over before the next is ready.
        const later = await beside(next, 1);
        const coming = later && (await sentencesOf(later.page))[later.sentence];
        if (!current() || !coming) return;
        const speaker = voiceOf(coming);
        if (speaker?.natural) prepare({ text: coming.text, voice: speaker }).catch(() => {});
      }
    };
    utterance.onboundary = ({ name, charIndex, charLength }) => {
      if (!current() || name !== 'word' || now.sentence !== sentence) return false;
      now.offset = offset + charIndex;
      const length = charLength || /^\S+/.exec(sentence.text.slice(now.offset))?.[0].length || 1;
      now.reading.show({ page: now.list ? sentence.page : at.page, sentence, word: [now.offset, now.offset + length], avoid: null, fresh: false });
    };
    utterance.onend = () => {
      spoken.delete(utterance);
      if (!current()) return;
      ended = true;
      if (last) finish();
      else if (now.until) {
        const { at: next } = now.until;
        now.until = null;
        rest(next, 0);
      }
    };
    utterance.onerror = ({ error }) => {
      spoken.delete(utterance);
      if (!current() || error === 'interrupted' || error === 'canceled') return;
      failed(voice);
    };
    clearTimeout(silence);
    silence = setTimeout(() => current() && state === 'waiting' && failed(voice), voice.natural ? PATIENCE : SILENCE);
    utter(utterance);
  }

  function failed(voice) {
    if (voice.natural) {
      const { at, offset } = now;
      told.add(now.language); // One message at a time.
      hush();
      giveUp();
      if (localVoices().length) read(at, offset);
      else pause();
      return tell('The natural voices don’t work now, so Blad uses those of Windows. After a restart it tries again.');
    }
    pause();
    tell('This voice doesn’t answer. Choose another one, or try again.', windowsSettings('Speech settings of Windows'));
  }

  /** The sleep timer is up. */
  function rest(at, offset) {
    sleep = null;
    if (now) now.until = null;
    hush();
    state = 'paused';
    stand(at, offset).then(draw);
    tell('The sleep timer stopped the reading.');
  }

  function foreign(language, voice) {
    if (!language || languageOfVoice(voice) === language || settings().speechVoices[language] || now.chosen === voice.name || told.has(language)) return;
    if (news.dataset.subject === 'download') return; // How far the voices are is more useful. The other can be said later.
    told.add(language);
    const other = languageName(languageOfVoice(voice));
    tell(`There is no ${languageName(language)} voice on this computer, so ${/^[AEIOU]/.test(other) ? 'an' : 'a'} ${other} one reads it.`, canGet(language) ? getVoices() : windowsSettings('Add a voice'));
  }

  function noVoice() {
    hush();
    state = 'stopped';
    draw();
    tell('Windows has no voice that works without the internet. Get the natural voices of Blad, or add one under Voices in the speech settings of Windows; then press Read again.', ...(canGet(now?.language) ? [getVoices()] : []), windowsSettings('Open the speech settings'));
  }

  /* ---------- what the buttons do ---------- */

  function pause() {
    if (!now || (state !== 'playing' && state !== 'waiting')) return;
    hush();
    state = 'paused';
    draw();
    if (now.going) stand(now.going.at, now.going.offset).then(draw);
  }

  async function resume() {
    if (!now) return;
    tell();
    if (!(await voicesReady()).length) return noVoice();
    if (now?.at) read(target().at, state === 'paused' ? target().offset : 0);
  }

  const toggle = () => (state === 'playing' || state === 'waiting' ? pause() : resume());

  /** Reading stops, and the page looks as it did. The place is kept. */
  function stop() {
    if (!now) return;
    hush();
    state = 'stopped';
    sleep = null;
    Object.assign(now, { offset: 0, sentence: null, until: null, going: null });
    now.reading.clear();
    draw();
  }

  function finish() {
    const { tab, list, at, pages } = now;
    if (!list && tab.file.path) blad.spoken.keep(tab.file.path, null);
    stop();
    now.at = list || pages ? { page: list ? list[0].page : pages[0], sentence: 0 } : at;
    draw();
    tell('That was the end.');
  }

  function shut() {
    if (!now) return;
    stop();
    now = null;
    told = new Set();
    tell();
    draw();
    giveKeys();
  }

  async function searchable(tab) {
    if (now?.tab === tab) shut();
    goTo(tab);
    await tab.api.makeSearchable();
  }

  /**
   * Start with a document. `from` is 'here' (a selection, or else what is in view), 'start', 'page', 'selection',
   * 'last' (where it stopped before), 'pages' (asks which), or a place { page, sentence }.
   */
  async function start(tab, from = 'here') {
    const reading = tab?.api?.reading;
    if (!reading?.pages) return;
    hush();
    const mine = token;
    if (now && now.tab !== tab) now.reading.clear();
    if (now?.tab !== tab) told = new Set();
    let pages = null, list = null, at;
    if (from === 'pages') {
      pages = await tab.api.askPages({ title: 'Read aloud', text: `Pages to read. This document has ${reading.pages}.`, button: 'Read', value: `${tab.api.viewState().page}-${reading.pages}` });
      if (mine !== token) return;
      if (!pages) return now && ((state = 'paused'), draw());
      at = { page: pages[0], sentence: 0 };
    } else if (from === 'selection') {
      list = await reading.selection();
      if (mine !== token) return;
      if (!list.length) return now && ((state = 'paused'), draw());
      at = { page: list[0].page, sentence: 0 };
    } else if (from === 'start') at = { page: 1, sentence: 0 };
    else if (from === 'page') at = { page: tab.api.viewState().page, sentence: 0 };
    else if (from === 'last') at = now?.tab === tab && now.last ? now.last : await blad.spoken.get(tab.file.path);
    else if (from === 'here') at = (await reading.selectedPlace()) ?? (await reading.firstInView());
    else at = from;
    if (mine !== token) return;
    at ??= { page: 1, sentence: 0 };
    at = { ...at, page: Math.min(at.page, reading.pages) };
    // Where it stopped the time before. Reading writes a new place down at once.
    const last = now?.tab === tab ? now.last : settings().speechResume && tab.file.path ? await blad.spoken.get(tab.file.path) : null;
    if (mine !== token) return;
    now = { tab, last, reading, list, pages, at, sentence: null, offset: 0, count: 0, language: now?.tab === tab ? now.language : undefined, chosen: now?.tab === tab ? now.chosen : undefined, guess: true, speaker: null, until: null };
    state = 'waiting';
    tell();
    draw();
    if (!(await voicesReady()).length) return mine === token && noVoice();
    if (mine !== token) return;
    if (!list && !(await reading.page(at.page)).length && (await tab.api.hasScans())) {
      if (mine !== token) return;
      const answer = await ask({
        title: 'There is no text on this page',
        text: 'It looks like a scan. Blad can read its words once it has recognised them. That happens on this computer.',
        buttons: [{ label: 'Cancel', value: null }, { label: 'Go on to the next text', value: 'next' }, { label: 'Make searchable…', value: 'ocr', kind: 'primary' }],
      });
      if (mine !== token) return;
      if (answer === 'ocr') return searchable(tab);
      if (!answer) return shut();
    }
    if (mine !== token) return;
    await read(at);
    if (mine + 1 !== token) return;
    if (last && from === 'here' && !hinted.has(tab) && Math.abs(last.page - at.page) + Math.abs(last.sentence - at.sentence) > 0 && !news.textContent) {
      hinted.add(tab);
      tell(`You stopped on page ${last.page} the last time.`, { label: 'Go on there', run: () => start(tab, last) });
    }
    if (!list && !now?.sentence && state === 'stopped') tell('There is no text to read in this document.');
  }

  /* ---------- the choices ---------- */

  const fromMenu = new Menu(() => {
    const { tab } = now;
    return [
      { label: 'From the beginning', run: () => start(tab, 'start') },
      { label: 'From this page', run: () => start(tab, 'page') },
      { label: 'From the selected sentence', disabled: !now.reading.hasSelection && 'Select some text first.', run: () => start(tab, 'here') },
      { label: 'Only the selected text', disabled: !now.reading.hasSelection && 'Select some text first.', run: () => start(tab, 'selection') },
      { label: 'Some pages…', run: () => (goTo(tab), start(tab, 'pages')) },
      { label: 'Where it stopped the last time', disabled: !now.last && 'Nothing is remembered for this document.', run: () => start(tab, 'last') },
    ];
  });
  from.setAttribute('aria-haspopup', 'menu');
  from.addEventListener('click', () => {
    const { left, right, top } = from.getBoundingClientRect();
    fromMenu.openAt(left, 0, right);
    fromMenu.node.style.maxHeight = '';
    const { height } = fromMenu.node.getBoundingClientRect();
    fromMenu.node.style.top = `${Math.max(8, top - height - 6)}px`;
  });

  /** The same sentence, from the word it was at, with another voice or speed. */
  const again = () => (state === 'playing' || state === 'waiting') && read(target().at, target().offset);
  const revoice = () => now.sentence && voiceNow()?.name !== now.speaker && again();
  voices.addEventListener('change', () => {
    const voice = localVoices().find(({ name }) => name === voices.value);
    if (!voice) return;
    const { language, guess } = now;
    tell();
    if (!language || (guess && language !== languageOfVoice(voice))) {
      // The language isn't sure, and someone hears that it is another one. That goes for this document only.
      now.chosen = voice.name;
      revoice();
      draw();
    } else {
      // For texts in this language from now on. Also when the voice speaks another one: someone chose that.
      now.chosen = undefined;
      change({ speechVoices: { ...settings().speechVoices, [language]: voice.name } });
    }
  });
  speed.addEventListener('change', () => {
    change({ speechRate: Number(speed.value) });
    again();
  });
  let louder;
  volume.addEventListener('input', () => {
    clearTimeout(louder);
    louder = setTimeout(() => {
      change({ speechVolume: Number(volume.value) / 100 });
      again();
    }, 250);
  });
  sleeper.addEventListener('change', () => {
    const { value } = sleeper;
    sleep = !value ? null : value === 'page' ? { page: true } : { minutes: Number(value), until: Date.now() + Number(value) * 60_000 };
    if (!sleep?.page && now) now.until = null;
    // The next sentence may be on its way already.
    if (sleep?.page) again();
  });
  window.addEventListener('pagehide', silenceAll);
  synth()?.addEventListener?.('voiceschanged', () => now && draw());
  // Something of an earlier window may still be waiting to be said.
  synth()?.cancel();

  return {
    start,
    toggle,
    pause,
    stop,
    shut,
    skip,
    get state() {
      return now ? state : null;
    },
    get tab() {
      return now?.tab ?? null;
    },
    onChange: (listener) => listeners.add(listener),
    /** Someone chose another speed or voice elsewhere. */
    set(changes) {
      change(changes);
      again();
    },
    chooseVoice() {
      fold(false);
      voices.focus();
      voices.showPicker?.();
    },
    /** The settings changed. What is read may be another list of sentences now. */
    async onSettings(changes) {
      if (!now) return;
      if (('speechSkip' in changes || 'speechSources' in changes) && !now.list && now.sentence) {
        const spotNow = now.sentence.from.find((one) => one?.length === 2);
        const { page } = now.at;
        const playing = state === 'playing';
        now.reading.reset();
        const mine = token;
        const at = spotNow && (await now.reading.sentenceAt(page, spotNow));
        if (at && now && mine === token) playing ? read(at) : begin(at);
      }
      // Another voice is heard at once, and not when what was ready has been said.
      if ('speechVoices' in changes) revoice();
      draw();
    },
    /** The document goes, or its pages were changed. */
    gone(tab) {
      if (now?.tab === tab) shut();
    },
    changed(tab) {
      if (now?.tab !== tab) return;
      const { page } = now.at;
      stop();
      now.at = { page: Math.min(page, now.reading.pages), sentence: 0 };
      now.list = now.pages = null;
      draw();
      tell('The pages of this document changed, so the reading stopped.');
    },
    redraw: draw,
  };
}
