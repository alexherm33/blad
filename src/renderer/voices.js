// The voices there are: the natural ones, once they are downloaded, and those that Windows has on this computer.
// A voice that sends the text to a server is never used.
import { cancel, naturalVoices, speak } from './natural.js';

/** The window's own, looked up each time so that the tests can put something else there. */
export const synth = () => window.speechSynthesis;

const windowsVoices = () => (synth()?.getVoices() ?? []).filter((voice) => voice.localService);
export const localVoices = () => [...naturalVoices(), ...windowsVoices()];

/** Something to be said by a voice, with the events of an utterance. `from` is where in the text to begin. */
export function utteranceOf(voice, { text, from = 0, rate, volume, wait = 0 }) {
  if (voice.natural) return { text, from, voice, rate, volume, wait };
  return Object.assign(new window.SpeechSynthesisUtterance(text.slice(from).replace(/[⁻⁰¹⁴⁵⁶⁷⁸⁹₀-₉^]/gu, (sign) => (sign === '⁻' ? '-' : sign === '^' ? ' ' : sign.normalize('NFKC')))), { voice, lang: voice.lang, rate, volume });
}
export const utter = (utterance) => (utterance.voice?.natural ? speak(utterance) : synth().speak(utterance));
export function silenceAll() {
  cancel();
  synth()?.cancel();
}

/** Windows gives them a moment after the start. */
export function voicesReady(patience = 3000) {
  if (localVoices().length || !synth()) return Promise.resolve(localVoices());
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      synth().removeEventListener('voiceschanged', look);
      resolve(localVoices());
    };
    const look = () => localVoices().length && done();
    const timer = setTimeout(done, patience);
    synth().addEventListener('voiceschanged', look);
  });
}

/** 'nl' for 'nl-BE' and 'nl_BE'. */
export const languageOfVoice = (voice) => voice.lang.split(/[-_]/)[0].toLowerCase();

const names = new Intl.DisplayNames(['en'], { type: 'language' });
export function languageName(code) {
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}
/** 'Bart, Dutch (Belgium)' */
export const voiceName = (voice) => voice.title ?? `${voice.name.replace(/^Microsoft\s+/, '').replace(/\s+-\s+.*$/, '').replace(/\s+Desktop$/, '')}, ${languageName(voice.lang.replace('_', '-'))}`;

/** The voice someone chose for a language, or else the one that fits best. Null when there is none for it. */
export function voiceFor(language, chosen = {}) {
  const all = localVoices();
  const wanted = all.find((voice) => voice.name === chosen[language]);
  if (wanted) return wanted;
  const fitting = all.filter((voice) => languageOfVoice(voice) === language);
  if (fitting[0]?.natural) return fitting[0];
  const near = navigator.languages.map((tag) => tag.toLowerCase());
  return fitting.find((voice) => near.includes(voice.lang.toLowerCase().replace('_', '-'))) ?? fitting.find((voice) => voice.default) ?? fitting[0] ?? null;
}

/** For a language that no voice speaks: a natural one, if possible in the language of Windows, or else the one of Windows. */
export const anyVoice = () => naturalVoices().find(({ lang }) => navigator.languages.some((tag) => tag.startsWith(lang))) ?? naturalVoices()[0] ?? localVoices().find((voice) => voice.default) ?? localVoices()[0] ?? null;

/** Something to say, so that a voice can be heard before it is chosen. */
const SAMPLES = {
  nl: 'Zo klink ik als ik een document voorlees.',
  en: 'This is how I sound when I read a document aloud.',
  fr: 'Voici ma voix quand je lis un document.',
  de: 'So klinge ich, wenn ich ein Dokument vorlese.',
  es: 'Así sueno cuando leo un documento.',
  it: 'Ecco la mia voce quando leggo un documento.',
  pt: 'É assim que soa a minha voz quando leio um documento.',
};
export const sampleFor = (voice) => SAMPLES[languageOfVoice(voice)] ?? voiceName(voice);
