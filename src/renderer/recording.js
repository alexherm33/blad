// Save as a sound file: a natural voice reads some pages into a file, to listen to somewhere else.
// It goes on in the background, whatever document is on screen, and everything happens on this computer.
import { ask, el } from './dom.js';
import { m4a } from './m4a.mjs';
import { naturalState, naturalVoices, speaks } from './natural.js';
import { parsePages, plural } from './page-math.mjs';
import { waveHead } from './wave.mjs';

const RATE = 48_000; // The encoder of Windows wants this much, though the voices have half.
const SOUND = { codec: 'mp4a.40.2', sampleRate: RATE, numberOfChannels: 1, bitrate: 96_000 };
/** Between paragraphs and pages a little longer than between sentences. */
const PARAGRAPH = 0.35;
const PAGE = 0.7;
const TRIES = 3;
/** This many in a row, and it isn't about the sentence. */
const HOPELESS = 4;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** `speech` is the player, which goes first: it can't wait. */
export function soundRecorder({ blad, root, speech, showVoices }) {
  /** What is being made: { name, done, all, abort, started, waited }. */
  let job = null;
  const text = el('p', { role: 'status' });
  const line = el('div', { class: 'recording-line', role: 'progressbar', 'aria-label': 'How much is done', 'aria-valuemin': '0', 'aria-valuemax': '100' }, el('i'));
  const buttons = el('div', { class: 'recording-buttons' });
  root.append(line, text, buttons);

  const button = (label, run) => el('button', { type: 'button', class: 'link', onclick: run }, label);
  const shut = () => (root.hidden = true);
  function tell(words, ...actions) {
    line.hidden = true;
    text.textContent = words;
    buttons.replaceChildren(...actions, button('Close', shut));
    root.hidden = false;
  }
  function draw(waiting = false) {
    const part = job.all ? job.done / job.all : 0;
    const percent = Math.floor(part * 100);
    line.hidden = false;
    line.firstChild.style.width = `${part * 100}%`;
    line.setAttribute('aria-valuenow', percent);
    const busy = (performance.now() - job.started - job.waited) / 1000;
    const left = part > 0.02 && busy > 8 ? Math.ceil((busy / part - busy) / 60) : 0;
    const words = waiting ? 'Waits until reading aloud is done' : `${percent}%${left ? `, about ${plural(left, 'minute')} left` : ''}`;
    text.textContent = `Making ${job.name}: ${words}`;
  }

  /** Which pages and which voice. Null when it isn't wanted after all. */
  function choose(tab) {
    const total = tab.api.reading.pages;
    const pages = el('input', { class: 'field', type: 'text', 'aria-label': 'Pages', value: `${tab.api.viewState().page}-${total}`, autocomplete: 'off' });
    const voice = el('select', { class: 'field', 'aria-label': 'Voice' }, el('option', { value: '' }, 'In the language of the text'), ...naturalVoices().map(({ name, lang }) => el('option', { value: lang }, name)));
    const error = el('p', { class: 'error', role: 'alert' });
    const content = el('div', { class: 'recording-ask' }, el('label', {}, el('span', {}, 'Pages'), pages), error, el('label', {}, el('span', {}, 'Voice'), voice));
    return new Promise((resolve) => {
      const run = el('button', { type: 'button', class: 'button primary' }, 'Choose a place…');
      const cancel = el('button', { type: 'button', class: 'button' }, 'Cancel');
      const dialog = el(
        'dialog',
        { 'aria-labelledby': 'recording-title' },
        el('h2', { id: 'recording-title' }, 'Save as a sound file'),
        el('p', {}, `Blad reads these pages into a file that you can play on your phone. This document has ${plural(total, 'page')}. Making it takes a while, and you can go on working meanwhile.`),
        content,
        el('div', { class: 'actions' }, cancel, run),
      );
      const finish = (answer) => {
        dialog.close();
        dialog.remove();
        resolve(answer);
      };
      run.addEventListener('click', () => {
        try {
          finish({ pages: parsePages(pages.value, total), language: voice.value });
        } catch (reason) {
          error.textContent = reason.message;
          pages.setAttribute('aria-invalid', 'true');
          pages.focus();
        }
      });
      cancel.addEventListener('click', () => finish(null));
      dialog.addEventListener('cancel', () => finish(null));
      dialog.addEventListener('keydown', (event) => {
        event.stopPropagation();
        if (event.key === 'Enter' && event.target === pages) run.click();
      });
      document.body.append(dialog);
      dialog.showModal();
      pages.select();
    });
  }

  async function start(tab) {
    const reading = tab?.api?.reading;
    if (!reading?.pages) return;
    if (job) return void (await ask({ title: 'Blad is already making a sound file', text: `${job.name} comes first. When it is done, or when you stop it, you can make another one.`, buttons: [{ label: 'OK', value: null, kind: 'primary' }] }));
    if (!naturalVoices().length) {
      const loading = naturalState().status === 'loading';
      const answer = await ask({
        title: loading ? 'The voices are still on their way' : 'This needs the natural voices',
        text: loading ? 'Blad is downloading the natural voices. When they are here, you can make a sound file.' : 'Daan and Alba read the text into the file. They have to be downloaded once, and after that they work without the internet.',
        buttons: loading ? [{ label: 'OK', value: null, kind: 'primary' }] : [{ label: 'Cancel', value: null }, { label: 'Show the voices…', value: true, kind: 'primary' }],
      });
      return answer && showVoices();
    }
    const wanted = await choose(tab);
    if (!wanted || job) return;
    const small = typeof AudioEncoder === 'function' && (await AudioEncoder.isConfigSupported(SOUND).then(({ supported }) => supported, () => false));
    const base = tab.file.name.replace(/\.pdf$/i, '');
    const some = wanted.pages.length < reading.pages ? `, page ${wanted.pages.length === 1 ? wanted.pages[0] : `${wanted.pages[0]}-${wanted.pages.at(-1)}`}` : '';
    const place = await blad.chooseSound({ name: `${base}${some}.${small ? 'm4a' : 'wav'}`, dir: tab.file.path?.replace(/[\\/][^\\/]*$/, '') });
    if (!place || job) return;
    job = { name: place.name, done: 0, all: 0, abort: new AbortController(), started: performance.now(), waited: 0 };
    const { signal } = job.abort;
    buttons.replaceChildren(button('Stop', () => job?.abort.abort()));
    root.hidden = false;
    draw();
    try {
      const sentences = await collect(reading, wanted, signal);
      if (!sentences.length) return tell('There is no text to read on these pages. In a scan, choose More > Make scans searchable first.');
      const { data, missed } = await make(sentences, { small, title: base, signal });
      signal.throwIfAborted();
      const written = await blad.writeSound({ path: place.path, data });
      if (!written.ok) return tell(written.message);
      tell(`Saved ${place.name}.${missed ? ` ${plural(missed, 'sentence')} could not be read and ${missed === 1 ? 'was' : 'were'} left out.` : ''}`, button('Show in folder', () => blad.showInFolder(place.path)));
    } catch (error) {
      if (signal.aborted) return shut();
      console.warn('The sound file:', error.message);
      tell(`${place.name} could not be made. ${error.told ?? 'The voices stopped working.'} Nothing was saved.`);
    } finally {
      job = null;
    }
  }

  /** All the text first. After that the document may be closed. */
  async function collect(reading, { pages, language }, signal) {
    const sentences = [];
    for (const page of pages) {
      signal.throwIfAborted();
      for (const sentence of await reading.page(page)) sentences.push({ page, text: sentence.text, paragraph: sentence.paragraph, language: sentence.language });
    }
    // Text in a language that no natural voice has is read by the one that reads the most of the rest.
    const count = new Map();
    for (const { language: own, text: words } of sentences) if (speaks(own)) count.set(own, (count.get(own) ?? 0) + words.length);
    const usual = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? naturalVoices().find(({ lang }) => navigator.language.startsWith(lang))?.lang ?? naturalVoices()[0].lang;
    for (const sentence of sentences) sentence.language = language || (speaks(sentence.language) ? sentence.language : usual);
    return sentences.filter(({ text: words }) => /[\p{L}\p{N}]/u.test(words));
  }

  async function make(sentences, { small, title, signal }) {
    const sink = small ? compressed(title) : plain();
    job.all = sentences.reduce((sum, { text: words }) => sum + words.length, 0);
    job.started = performance.now();
    let missed = 0;
    let row = 0;
    let before = null;
    try {
      for (const sentence of sentences) {
        const sound = await say(sentence, signal);
        if (sound) {
          row = 0;
          if (before) await sink.silence(before.page !== sentence.page ? PAGE : before.paragraph !== sentence.paragraph ? PARAGRAPH : 0);
          await sink.add(sound);
          before = sentence;
        } else if ((missed++, ++row >= HOPELESS)) throw new Error('Too many sentences failed');
        job.done += sentence.text.length;
        draw();
      }
      return { data: await sink.finish(), missed };
    } finally {
      sink.close();
    }
  }

  /** The sound of a sentence, or null when it doesn't work. Stopping the player can take ours along, so it is asked again. */
  async function say({ text: words, language }, signal) {
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const from = performance.now();
      while (['playing', 'waiting'].includes(speech.state)) {
        signal.throwIfAborted();
        draw(true);
        await pause(400);
      }
      job.waited += performance.now() - from;
      signal.throwIfAborted();
      if (!naturalVoices().length) throw Object.assign(new Error('No voices'), { told: 'The natural voices are gone.' });
      const sound = await blad.voices.say({ text: words, language }).catch((error) => void console.warn('A sentence of the sound file:', error.message));
      signal.throwIfAborted();
      if (sound?.samples?.length) return sound;
      if (sound === null) attempt -= 0.5; // Most likely the player. That isn't the fault of the sentence.
    }
    return null;
  }

  return {
    start,
    get busy() {
      return Boolean(job);
    },
    /** Before Blad closes. False when it should stay open. */
    async settle() {
      if (!job) return true;
      const answer = await ask({
        title: 'Blad is still making a sound file',
        text: `${job.name} isn’t finished. If you close Blad now, there will be no file.`,
        buttons: [{ label: 'Close anyway', value: 'stop', kind: 'danger' }, { label: 'Keep going', value: null, kind: 'primary' }],
      });
      if (answer) job?.abort.abort();
      return Boolean(answer) || !job;
    },
  };
}

/* ---------- writing sound ---------- */

/** Small, for everything that plays music. */
function compressed(title) {
  const frames = [];
  let config = null;
  let failure = null;
  let written = 0;
  const encoder = new AudioEncoder({
    output(chunk, about) {
      const frame = new Uint8Array(chunk.byteLength);
      chunk.copyTo(frame);
      frames.push(frame);
      const { description } = about?.decoderConfig ?? {};
      if (description) config ??= new Uint8Array(ArrayBuffer.isView(description) ? description.buffer.slice(description.byteOffset, description.byteOffset + description.byteLength) : description.slice(0));
    },
    error: (error) => (failure = error),
  });
  encoder.configure(SOUND);
  async function put(data) {
    if (failure) throw failure;
    if (!data.length) return;
    const sound = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: data.length, numberOfChannels: 1, timestamp: Math.round((written / RATE) * 1e6), data });
    written += data.length;
    encoder.encode(sound);
    sound.close();
    while (encoder.encodeQueueSize > 8 && !failure) await pause(5);
  }
  return {
    add: async (sound) => put(await resampled(sound)),
    silence: (seconds) => put(new Float32Array(Math.round(seconds * RATE))),
    async finish() {
      await put(new Float32Array(RATE / 2)); // The last piece is only written when it is full.
      await encoder.flush();
      if (failure) throw failure;
      if (!config || !frames.length) throw new Error('The encoder gave no sound');
      return new Uint8Array(await new Blob(m4a(frames, { rate: RATE, config, bitrate: SOUND.bitrate, title })).arrayBuffer());
    },
    close: () => encoder.state !== 'closed' && encoder.close(),
  };
}

async function resampled({ samples, rate }) {
  const context = new OfflineAudioContext(1, Math.max(1, Math.round((samples.length * RATE) / rate)), RATE);
  const buffer = context.createBuffer(1, samples.length, rate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
  return (await context.startRendering()).getChannelData(0);
}

/** Without that encoder, which some editions of Windows don't have: the samples as they are. Large, but it plays. */
function plain() {
  const parts = [];
  let rate = 24_000;
  let size = 0;
  const put = (samples) => {
    parts.push(samples);
    size += samples.byteLength;
  };
  return {
    async add(sound) {
      rate = sound.rate;
      put(sound.samples);
    },
    silence: async (seconds) => put(new Int16Array(Math.round(seconds * rate))),
    async finish() {
      return new Uint8Array(await new Blob([waveHead(size, rate), ...parts]).arrayBuffer());
    },
    close() {},
  };
}
