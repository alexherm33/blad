// The settings that have no place of their own elsewhere, and everything Blad remembers.
import { el } from './dom.js';
import { icon } from './icons.js';
import { SPEEDS } from './speech.js';
import { naturalState, onNatural } from './natural.js';
import { languageName, languageOfVoice, localVoices, sampleFor, silenceAll, utter, utteranceOf, voiceFor, voiceName, voicesReady } from './voices.js';

const COLOURS = { Yellow: '#ffd23f', Green: '#7fd48b', Blue: '#7cc4ff', Pink: '#ff9ec4', Orange: '#ffab5e' };
/** What can be forgotten, each on its own. The documents themselves are never touched. */
const FORGET = [
  ['sessions', 'What was open the last time', 'Which documents were open, and how they lay on the screen.'],
  ['closed', 'Recently closed tabs', 'The list behind Ctrl+Shift+T.'],
  ['places', 'Where you were in documents', 'The pages and zoom of the documents in your lists. The lists stay.'],
  ['spoken', 'Where reading aloud stopped', 'The last sentence that was read of each document.'],
  ['thumbnails', 'Pictures of pinned documents', 'Small pictures of the first pages. They are made again when they are needed.'],
  ['commands', 'Which commands you use', 'What puts your own commands at the top of Ctrl+K.'],
  ['study', 'Study time', 'How long you studied, for every day and every document.'],
];

/** `change` changes settings, and `forgotten` tells the window what was cleared. */
export function settingsDialog({ blad, sync, settings, change, forgotten, opening, closed, quiet }) {
  let dialog = null;
  /** The voice that is being tried. */
  let sample = null;

  const row = (label, control, hint) => el('label', { class: 'set-row' }, el('span', {}, label, hint ? el('small', {}, hint) : null), control);
  const check = (key, label, hint) => {
    const input = el('input', { type: 'checkbox', checked: settings()[key], onchange: () => change({ [key]: input.checked }) });
    return el('label', { class: 'set-check' }, input, el('span', {}, label, hint ? el('small', {}, hint) : null));
  };
  const select = (key, label, options, hint) => {
    const node = el('select', { class: 'field', onchange: () => change({ [key]: node.value }) }, ...options.map(([value, text]) => el('option', { value }, text)));
    node.value = settings()[key];
    return row(label, node, hint);
  };

  function general() {
    const limit = el('input', { class: 'field', type: 'number', min: '1', max: '200', value: settings().closedLimit });
    limit.addEventListener('change', () => {
      const value = Math.round(Number(limit.value));
      if (value >= 1 && value <= 200) change({ closedLimit: value });
      limit.value = settings().closedLimit;
    });
    return [
      select('startup', 'When Blad starts', [['home', 'Open the home screen'], ['continue', 'Continue where I left off'], ['pinned', 'Open the pinned documents'], ['ask', 'Ask whether to restore']], 'A document you open from Explorer comes on top.'),
      check('rememberClosed', 'Remember closed tabs after Blad is closed', 'Off: only until you close Blad.'),
      row('Closed tabs to remember', limit),
      check('autoUpdate', 'Look for updates automatically'),
      check('linkPreviews', 'Show where a link leads when I point at it', 'For links to another place in the same document.'),
      check('rememberCommands', 'Put the commands I use most at the top of Ctrl+K'),
    ];
  }

  function home() {
    return [
      check('showPinned', 'Show pinned documents on the home screen'),
      select('pinnedLayout', 'Show them', [['grid', 'With pictures'], ['list', 'As a list']]),
      select('pinnedSort', 'In this order', [['own', 'My own order'], ['name', 'By name'], ['opened', 'Last opened first']]),
      check('pinnedPreviews', 'Make pictures of the first page', 'They are kept on this computer. A protected document never gets one.'),
    ];
  }

  function hear(voice) {
    quiet();
    silenceAll();
    const { speechRate: rate, speechVolume: volume } = settings();
    const utterance = utteranceOf(voice, { text: sampleFor(voice), rate, volume });
    sample = utterance;
    utterance.onend = utterance.onerror = () => sample === utterance && (sample = null);
    utter(utterance);
  }

  /** One line for each language: those that have a voice, and those that Blad can recognise in a text. */
  function voices() {
    const all = localVoices();
    const own = [...new Set(all.map(languageOfVoice).filter(Boolean))];
    const languages = [...own, ...['nl', 'en', 'fr', 'de'].filter((language) => !own.includes(language))];
    const lines = languages.map((language) => {
      const chosen = settings().speechVoices[language];
      const fitting = voiceFor(language);
      const node = el('select', { class: 'field' }, el('option', { value: '' }, fitting ? `Automatic: ${voiceName(fitting)}` : 'No voice for this language'), ...all.map((voice) => el('option', { value: voice.name }, voiceName(voice))));
      node.value = all.some(({ name }) => name === chosen) ? chosen : '';
      const play = el('button', { type: 'button', class: 'set-play', title: 'Hear it', 'aria-label': `Hear the voice for ${languageName(language)}` }, icon('play'));
      const now = () => all.find(({ name }) => name === node.value) ?? fitting;
      const show = () => (play.disabled = !now());
      node.addEventListener('change', () => {
        const { [language]: _old, ...rest } = settings().speechVoices;
        change({ speechVoices: node.value ? { ...rest, [language]: node.value } : rest });
        show();
      });
      play.addEventListener('click', () => hear(now()));
      show();
      return el('div', { class: 'set-row set-voice' }, el('span', { id: `voice-${language}` }, languageName(language)), node, play);
    });
    for (const line of lines) line.querySelector('select').setAttribute('aria-labelledby', line.querySelector('span').id);
    return lines;
  }

  /** The voices that Blad can fetch. The line changes along while they come in. */
  let changed = () => {};
  onNatural(() => dialog?.isConnected && changed());
  function natural(list) {
    const about = el('small', { role: 'status' });
    const button = el('button', { type: 'button', class: 'button' });
    let shown;
    changed = () => {
      const { status, progress, message, size } = naturalState();
      const megabytes = Math.round(size / 1e6);
      const [text, label, run] = {
        none: [`Daan for Dutch and Alba for English sound much more human than the voices of Windows. A download of ${megabytes} MB from GitHub, once. After that they work without the internet.`, 'Download', () => blad.voices.download()],
        loading: [`Downloading: ${Math.round(progress * 100)}%. You can go on with your work.`, 'Stop', () => blad.voices.stop()],
        failed: [message, 'Go on', () => blad.voices.download()],
        ready: [`Daan reads Dutch and Alba reads English. They are on this computer (${megabytes} MB). For other languages Blad uses the voices of Windows.`, 'Remove', () => (quiet(), silenceAll(), blad.voices.remove())],
      }[status];
      about.textContent = text;
      if (button.textContent !== label) button.textContent = label;
      button.onclick = run;
      if (shown && shown !== status) list.replaceChildren(...voices());
      shown = status;
    };
    changed();
    return el('div', { class: 'set-row set-natural' }, el('span', {}, 'Natural voices', about), button);
  }

  function reading() {
    const number = (key, label, options, show) => {
      const node = el('select', { class: 'field', onchange: () => change({ [key]: Number(node.value) }) }, ...[...new Set([...options, settings()[key]])].sort((a, b) => a - b).map((value) => el('option', { value: String(value) }, show(value))));
      node.value = String(settings()[key]);
      return row(label, node);
    };
    const range = (key, label, min, max, step) => {
      const node = el('input', { type: 'range', min, max, step, value: settings()[key], onchange: () => change({ [key]: Number(node.value) }) });
      return row(label, node);
    };
    const colours = el('div', { class: 'set-colours', role: 'group', 'aria-label': 'Colour of the mark' }, ...Object.entries(COLOURS).map(([name, value]) => el('button', { type: 'button', title: name, 'aria-label': name, 'aria-pressed': String(settings().speechColour === value), style: `--swatch:${value}`, onclick: () => pick(value) })));
    const own = el('input', { type: 'color', 'aria-label': 'Another colour', title: 'Another colour', value: settings().speechColour, onchange: () => pick(own.value) });
    colours.append(own);
    const pick = (value) => {
      change({ speechColour: value });
      own.value = value;
      for (const button of colours.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.style.getPropertyValue('--swatch') === value));
    };
    const key = el('button', { type: 'button', class: 'button' }, settings().speechKey ?? 'None');
    const said = el('small', { role: 'status' });
    key.addEventListener('click', () => {
      key.textContent = 'Press the keys…';
      said.textContent = 'Ctrl+Shift or Ctrl+Alt with a letter, or a function key. Esc keeps it, Delete takes it away.';
      const done = (value) => {
        window.removeEventListener('keydown', listen, true);
        key.removeEventListener('blur', stopped);
        key.textContent = value ?? settings().speechKey ?? 'None';
      };
      const stopped = () => done();
      const listen = (event) => {
        if (['Control', 'Shift', 'Alt', 'Meta', 'Tab'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') return done();
        if (event.key === 'Delete') return change({ speechKey: null }), (said.textContent = ''), done('None');
        const name = [event.ctrlKey && 'Ctrl', event.shiftKey && 'Shift', event.altKey && 'Alt', event.key.length === 1 ? event.key.toUpperCase() : event.key].filter(Boolean).join('+');
        if (TAKEN.has(name) || !/^(Ctrl\+(Shift|Alt)\+[A-Z]|F\d+)$/.test(name)) return (said.textContent = TAKEN.has(name) ? `${name} does something else in Blad.` : `${name} can’t be used. Take Ctrl+Shift or Ctrl+Alt with a letter, or a function key.`);
        change({ speechKey: name });
        said.textContent = '';
        done(name);
      };
      window.addEventListener('keydown', listen, true);
      key.addEventListener('blur', stopped);
    });
    const list = el('div', {}, ...voices());
    if (!localVoices().length) voicesReady().then(() => list.replaceChildren(...voices()));
    return [
      el('p', { class: 'set-note' }, 'Blad only reads with voices that are on this computer. Nothing you read leaves it. ', el('button', { type: 'button', class: 'link', onclick: () => blad.openSpeechSettings() }, 'Add voices in Windows')),
      natural(list),
      list,
      number('speechRate', 'Speed', SPEEDS, (value) => `${value}×`),
      range('speechVolume', 'Volume', '0', '1', '0.05'),
      check('speechMark', 'Mark the sentence that is read'),
      check('speechWords', 'Mark the word too', 'If the voice tells which word it is at.'),
      el('div', { class: 'set-row' }, el('span', {}, 'Colour'), colours),
      range('speechStrength', 'How strong the colour is', '0.1', '0.8', '0.05'),
      check('speechFollow', 'Keep what is read in view'),
      check('speechSkip', 'Skip headers, footers and page numbers'),
      check('speechSources', 'Skip references to sources', 'Such as [12], (Jansen, 2019) and the numbers of notes.'),
      check('speechResume', 'Remember where reading stopped'),
      el('div', { class: 'set-row' }, el('span', {}, 'Shortcut', said), key),
      el('div', {}, el('button', { type: 'button', class: 'link', onclick: () => (change({ ...DEFAULTS }), draw('reading')) }, 'Put these back as they were')),
    ];
  }

  const PROBLEMS = {
    gone: 'Blad can’t find this folder now. Is the drive connected, and does OneDrive or the other program run? Blad tries again by itself.',
    write: 'Blad can’t write in this folder. Is it read-only, or is the drive full? Blad tries again by itself.',
  };
  const ago = (time) => {
    const minutes = Math.round((Date.now() - time) / 60_000);
    if (minutes < 2) return 'just now';
    if (minutes < 60) return `${minutes} minutes ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 48) return hours === 1 ? 'an hour ago' : `${hours} hours ago`;
    return `${Math.round(hours / 24)} days ago`;
  };

  /** Only the line about the other computer. The buttons stay, as someone may be about to press one. */
  let tellSync = () => {};
  function syncing() {
    const { folder } = sync.state();
    const about = el('small', { role: 'status' });
    tellSync = () => {
      const { problem, others, seen } = sync.state();
      about.textContent = problem ? PROBLEMS[problem] : others ? `${others === 1 ? 'One other computer' : `${others} other computers`}. The last news came ${ago(seen)}.` : 'No other computer yet. Choose the same folder there too.';
    };
    const act = (how) => async ({ target }) => {
      target.disabled = true;
      const before = sync.state().folder;
      await how();
      target.disabled = false;
      if (!dialog.isConnected || (sync.state().folder === before && before === folder)) return;
      draw('sync');
      dialog.querySelector('.set-body .button').focus();
    };
    const pick = (label) => el('button', { type: 'button', class: 'button', onclick: act(sync.join) }, label);
    const along = [
      el('p', { class: 'set-note' }, 'Study time, the page you were on, pinned documents and the boxes of Cover the answers come along. For pages, pins and boxes your PDFs have to be in this folder. Highlights and notes are in the PDF itself: save it, and they come along too.'),
      el('p', { class: 'set-note' }, 'Blad writes all this, with the names of your PDFs, in “Blad sync” inside the folder. So it is also with the company that syncs it, such as Microsoft for OneDrive. Blad itself sends nothing, and your signatures and settings are never in there.'),
    ];
    if (!folder) {
      return [
        el('p', { class: 'set-note' }, 'Do you use Blad on two computers? Choose the folder with your PDFs that OneDrive, Dropbox or a similar program keeps the same on both. Then choose it on the other computer too.'),
        el('div', { class: 'set-row' }, el('span', {}, 'Sync is off'), pick('Choose a folder…')),
        ...along,
      ];
    }
    tellSync();
    return [
      el('div', { class: 'set-row' }, el('span', { class: 'set-path' }, folder, about), pick('Change…')),
      el('div', { class: 'set-row' }, el('span', {}, 'Stop syncing on this computer', el('small', {}, 'Takes what this computer wrote out of the folder, so its study time no longer counts on the other one. Everything here stays.')), el('button', { type: 'button', class: 'button', onclick: act(sync.leave) }, 'Turn off')),
      ...along,
    ];
  }

  function privacy() {
    const synced = Boolean(sync.state().folder);
    return [
      el('p', { class: 'set-note' }, synced ? 'This is on this computer, and part of it is in the folder you chose under Sync. Clearing study time or where you were does so on your other computers too. It never changes or deletes your PDFs.' : 'All of this stays on this computer. Clearing it never changes or deletes your PDFs.'),
      check('studyTime', 'Count how long I study', 'Off: nothing new is counted. What was counted stays until you clear it.'),
      ...FORGET.map(([what, label, about]) => {
        const button = el('button', { type: 'button', class: 'button', 'aria-label': `Clear: ${label}` }, 'Clear');
        const news = el('span', { class: 'sr', role: 'status' });
        button.addEventListener('click', async () => {
          await blad.forget(what);
          forgotten(what);
          button.textContent = 'Cleared';
          news.textContent = `${label}: cleared`;
          setTimeout(() => (button.textContent = 'Clear'), 2500);
        });
        return el('div', { class: 'set-row' }, el('span', {}, label, el('small', {}, about)), button, news);
      }),
    ];
  }

  const PARTS = { general: ['General', general], home: ['Home screen', home], reading: ['Reading aloud', reading], sync: ['Sync', syncing], privacy: ['Privacy', privacy] };

  function draw(part) {
    for (const button of dialog.querySelectorAll('[role=tab]')) {
      const on = button.dataset.part === part;
      button.setAttribute('aria-selected', String(on));
      button.tabIndex = on ? 0 : -1;
    }
    const body = dialog.querySelector('.set-body');
    body.setAttribute('aria-labelledby', `set-${part}`);
    body.replaceChildren(...PARTS[part][1]());
    body.scrollTop = 0;
  }

  function open(part = 'general') {
    if (document.querySelector('dialog[open]')) return;
    const names = Object.keys(PARTS);
    const tabs = el('div', { class: 'set-tabs', role: 'tablist', 'aria-label': 'Settings', 'aria-orientation': 'vertical' }, ...names.map((name) => el('button', { type: 'button', role: 'tab', id: `set-${name}`, 'aria-controls': 'set-body', dataset: { part: name }, onclick: () => draw(name) }, PARTS[name][0])));
    tabs.addEventListener('keydown', (event) => {
      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const next = tabs.children[([...tabs.children].indexOf(document.activeElement) + step + names.length) % names.length];
      next.focus();
      next.click();
    });
    const done = el('button', { type: 'button', class: 'button primary', onclick: () => shut() }, 'Done');
    dialog = el('dialog', { class: 'settings', 'aria-labelledby': 'settings-title' }, el('h2', { id: 'settings-title' }, 'Settings'), el('div', { class: 'set-frame' }, tabs, el('div', { id: 'set-body', class: 'set-body', role: 'tabpanel', tabindex: '0' })), el('div', { class: 'actions' }, done));
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    /** All at once: a closed window whose button still has the keys would swallow the next shortcut. */
    const shut = () => {
      if (!dialog.isConnected) return;
      dialog.close();
      dialog.remove();
      if (sample) silenceAll(); // Only a sample stops: a document that is being read goes on.
      sample = null;
      closed();
    };
    dialog.addEventListener('close', shut);
    document.body.append(dialog);
    draw(part);
    opening();
    dialog.showModal();
    tabs.querySelector('[aria-selected=true]').focus();
  }
  return Object.assign(open, { synced: () => tellSync() });
}

const DEFAULTS = { speechVoices: {}, speechRate: 1, speechVolume: 1, speechMark: true, speechWords: true, speechColour: '#ffd23f', speechStrength: 0.4, speechFollow: true, speechSkip: true, speechSources: true, speechResume: true, speechKey: 'Ctrl+Shift+U' };
/** Keys that Blad, or a text field, already does something with. */
const TAKEN = new Set(['Ctrl+Shift+S', 'Ctrl+Shift+C', 'Ctrl+Shift+F', 'Ctrl+Shift+T', 'Ctrl+Shift+Z', 'Ctrl+Shift+G', 'Ctrl+Shift+V', 'Ctrl+Shift+W', 'Ctrl+Shift+O', 'F1', 'F2', 'F3', 'F4', 'F6', 'F8', 'F11']);
