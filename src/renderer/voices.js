// The voices that Windows has on this computer. A voice that sends the text to a server is never used.

/** The window's own, looked up each time so that the tests can put something else there. */
export const synth = () => window.speechSynthesis;

export const localVoices = () => (synth()?.getVoices() ?? []).filter((voice) => voice.localService);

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
export const voiceName = (voice) => `${voice.name.replace(/^Microsoft\s+/, '').replace(/\s+-\s+.*$/, '').replace(/\s+Desktop$/, '')}, ${languageName(voice.lang.replace('_', '-'))}`;

/** The voice someone chose for a language, or else the one that fits best. Null when there is none for it. */
export function voiceFor(language, chosen = {}) {
  const all = localVoices();
  const wanted = all.find((voice) => voice.name === chosen[language]);
  if (wanted) return wanted;
  const fitting = all.filter((voice) => languageOfVoice(voice) === language);
  const near = navigator.languages.map((tag) => tag.toLowerCase());
  return fitting.find((voice) => near.includes(voice.lang.toLowerCase().replace('_', '-'))) ?? fitting.find((voice) => voice.default) ?? fitting[0] ?? null;
}

export const anyVoice = () => localVoices().find((voice) => voice.default) ?? localVoices()[0] ?? null;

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
