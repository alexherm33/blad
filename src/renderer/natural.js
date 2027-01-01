// The natural voices, in the window: asks the voice process for sound, and plays it. Works like the speech of the browser,
// with the same events, so that the player needn't know which of the two it has.
import { waveHead } from './wave.mjs';

/** Each speaks one language. */
const ALL = [
  ['Daan', 'nl'],
  ['Alba', 'en'],
].map(([name, lang]) => ({ name, lang, natural: true, title: `${name}, natural`, localService: true }));
const LANGUAGES = new Set(ALL.map(({ lang }) => lang));
/** Sentences that are kept, to go back to one or on after a pause without calculating it again. */
const KEPT = 8;

let blad = null;
let state = { status: 'none', progress: 0, message: '', size: 0 };
/** They didn't work here, so leave them until Blad starts again. */
let broken = false;
const listeners = new Set();

export const naturalState = () => state;
export const naturalVoices = () => (state.status === 'ready' && !broken ? ALL : []);
/** Whether there is a natural voice for a language, here or to be downloaded. */
export const speaks = (language) => LANGUAGES.has(language);
export const onNatural = (listener) => listeners.add(listener);
export function giveUp() {
  broken = true;
  for (const listener of listeners) listener(state, state);
}

/** `api` is window.blad. */
export async function startNatural(api) {
  blad = api;
  const take = (fresh) => {
    const old = state;
    state = fresh;
    if (fresh.status !== old.status) broken = false;
    for (const listener of listeners) listener(state, old);
  };
  api.onVoices(take);
  take(await api.voices.state());
}

/* ---------- getting the sound ---------- */

const sounds = new Map();
/** The ones that are still being made. */
const making = new Set();

export function prepare({ text, voice }) {
  const key = `${voice.lang} ${text}`;
  const known = sounds.get(key);
  if (known) {
    sounds.delete(key); // To the end: the oldest goes first.
    sounds.set(key, known);
    return known;
  }
  const sound = blad.voices.say({ text, language: voice.lang });
  sounds.set(key, sound);
  making.add(key);
  const done = (good) => {
    if (sounds.get(key) !== sound) return;
    making.delete(key);
    if (!good) sounds.delete(key);
  };
  sound.then((result) => done(Boolean(result)), () => done(false));
  for (const old of sounds.keys()) {
    if (sounds.size <= KEPT) break;
    sounds.delete(old);
    making.delete(old);
  }
  return sound;
}

/** With `wait` seconds of silence before it. In the sound itself, as a timer may be late when Blad is minimised. */
function wave({ samples, rate }, wait) {
  const still = new Int16Array(Math.round(wait * rate));
  return new Blob([waveHead(still.byteLength + samples.byteLength, rate), still, samples], { type: 'audio/wav' });
}

/* ---------- playing it ---------- */

const line = [];
let audio = null;
let ticking;

function silence() {
  clearInterval(ticking);
  if (!audio) return;
  const { src } = audio;
  audio.onplaying = audio.onended = audio.onerror = null;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  URL.revokeObjectURL(src);
  audio = null;
}

async function play(one) {
  const wrong = () => {
    if (line[0] !== one) return;
    line.length = 0;
    silence();
    one.onerror?.({ error: 'synthesis-failed' });
  };
  let sound;
  try {
    sound = await one.sound;
  } catch (error) {
    console.warn('The natural voices:', error.message);
    return wrong();
  }
  if (line[0] !== one || !sound) return;
  const { words } = sound;
  const wait = one.wait ?? 0;
  const player = new Audio(URL.createObjectURL(wave(sound, wait)));
  audio = player;
  player.volume = one.volume;
  player.playbackRate = player.defaultPlaybackRate = one.rate; // The pitch stays as it is.
  let at = words.findLastIndex(([place]) => place <= one.from);
  if (at > 0) player.currentTime = wait + words[at][1];
  else at = 0;
  let shown = -1;
  let begun = false;
  const start = () => {
    begun = true;
    one.onstart?.({});
  };
  const tick = () => {
    const time = player.currentTime - wait;
    // Until the silence is over, the sentence before this one stays marked.
    if (!begun) {
      if (time < 0) return;
      start();
      if (audio !== player) return;
    }
    while (words[at + 1] && words[at + 1][1] <= time) at++;
    if (at === shown || !words[at]) return;
    const [place, , length] = words[at];
    // The document may not be at this sentence yet. Then a moment later.
    if (one.onboundary?.({ name: 'word', charIndex: Math.max(0, place - one.from), charLength: length }) !== false) shown = at;
  };
  player.onplaying = () => {
    player.onplaying = null;
    tick();
    if (audio === player) ticking = setInterval(tick, 50);
  };
  player.onended = () => {
    if (!begun) start();
    if (audio !== player) return;
    silence();
    line.shift();
    one.onend?.({});
    if (line[0] && !audio) play(line[0]);
  };
  player.onerror = wrong;
  player.play().catch((error) => error.name !== 'AbortError' && audio === player && wrong());
}

/** `one` is { text, from, voice, rate, volume, wait } with the events of an utterance. */
export function speak(one) {
  one.sound = prepare(one);
  one.sound.catch(() => {}); // Told when it is its turn.
  line.push(one);
  if (line.length === 1) play(one);
}

export function cancel() {
  line.length = 0;
  silence();
  if (!making.size) return;
  for (const key of making) sounds.delete(key);
  making.clear();
  blad.voices.hush();
}
