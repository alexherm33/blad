'use strict';
// The natural voices themselves: text in, sound out. Runs in a process of its own (speaker.js starts it), because the
// voices take a lot of memory and calculating. They are made by Pocket TTS of Kyutai (CC BY 4.0), which build/voices.py turns
// into files: a language model that makes the sound in frames of 80 ms, one after the other, until it says that it is done.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { asked } = require('./voice-question.js');
const { plainWords } = require('./voice-text.js');

/** The speaker of each language. The files of a language start with its two letters. */
const SPEAKERS = { nl: 'Daan', en: 'Alba' };
const RATE = 24_000;
/** Sound in a frame, in samples. */
const FRAME = 1920;
const DEPTH = 32;
/** The sound model takes this many small steps for a frame. */
const STRETCH = 16;
/** It starts with a click, so the first samples come in softly. */
const FADE = 120;
/** How freely it speaks. Lower is flatter. */
const WARMTH = 0.3;
/** Surer than this that the text is done. */
const DONE = -4;
/** Frames that are turned into sound at once. */
const BATCH = 12;
/** The voices were taught single sentences: more pieces of words than this go in parts. */
const MOST_PIECES = 50;
/** Silence after a part, in seconds. */
const BREATH = 0.3;
/** The least silence at a comma and the like, in seconds. Sometimes the voices hurry past one. */
const REST = { ',': 0.25, ';': 0.4, ':': 0.4 };
/** Softer than this part of how loud the voice is, is silence. */
const SOFT = 0.12;

/* ---------- text ---------- */

const SAME = { '–': ',', '—': ',', '‑': '-', '‘': "'", '’': "'", '´': "'", '`': "'" };
const LEFT_OUT = /["“”„«»()[\]]/;
const NOTHING = /[\s_|/\\#←→♥☆♡©®™•·*^~<>{}]|\p{Extended_Pictographic}|\p{Cc}|\p{Cf}/u;

/** A piece of text as the voices know it, with for every sign where it came from. */
function readable(text) {
  let signs = '';
  const from = [];
  let at = 0;
  for (const sign of text) {
    if (!LEFT_OUT.test(sign)) {
      const plain = SAME[sign] ?? (NOTHING.test(sign) ? ' ' : sign.normalize('NFC'));
      if (plain === ',' && signs.endsWith(' ')) {
        // " – " is a comma after the word, not before the next one.
        signs = signs.slice(0, -1);
        from.pop();
      }
      const doubled = (plain === ' ' && (!signs || signs.endsWith(' '))) || (/^[,;:]$/.test(plain) && /(^|[,;:!?…])$/.test(signs));
      if (!doubled) {
        signs += plain;
        for (let i = 0; i < plain.length; i++) from.push(at);
      }
    }
    at += sign.length;
  }
  while (/[ ,;:-]$/.test(signs)) signs = signs.slice(0, -1);
  return { signs, from: from.slice(0, signs.length) };
}

/** Cut a text at the end of a sentence, or else at a comma, or else between two words. `count` says how long a piece is. */
function parts(text, count, most = MOST_PIECES) {
  const found = [];
  const cut = (start, piece, [end, ...others]) => {
    if (count(piece) <= most || !end) return void found.push([start, piece]);
    const ends = [...piece.matchAll(end)].map((one) => one.index + one[0].length);
    if (ends.at(-1) !== piece.length) ends.push(piece.length);
    let from = 0;
    let last = 0;
    const add = (to) => {
      if (to > from) cut(start + from, piece.slice(from, to), others);
      from = to;
    };
    for (const to of ends) {
      if (last > from && count(piece.slice(from, to)) > most) add(last);
      last = to;
    }
    add(piece.length);
  };
  cut(0, text, [/[.!?…]["”’')\]]*\s+/gu, /[,;:–—]\s+/gu, /\s+/gu]);
  return found.filter(([, piece]) => /[\p{L}\p{N}]/u.test(piece));
}

/** Cuts a text into the pieces of words that a voice was taught, along the likeliest way. */
class Pieces {
  #known = new Map();
  #longest = 1;
  #unknown;
  #worst;

  constructor({ model }) {
    model.vocab.forEach(([piece, score], id) => {
      this.#known.set(piece, [id, score]);
      if (!/^<.*>$/.test(piece)) this.#longest = Math.max(this.#longest, piece.length);
    });
    this.#unknown = model.unk_id;
    this.#worst = Math.min(...model.vocab.map(([, score]) => score)) - 10;
  }

  ids(text) {
    const signs = `▁${text.replaceAll(' ', '▁')}`;
    const best = [{ score: 0 }];
    for (let end = 1; end <= signs.length; end++) {
      best[end] = { score: -Infinity };
      for (let start = Math.max(0, end - this.#longest); start < end; start++) {
        const known = this.#known.get(signs.slice(start, end));
        if (known && best[start].score + known[1] > best[end].score) best[end] = { score: best[start].score + known[1], start, id: known[0] };
      }
      // A sign that it doesn't know goes in as its bytes.
      const start = end - 1;
      if (best[start].score + this.#worst > best[end].score) best[end] = { score: best[start].score + this.#worst, start, id: null };
    }
    const ids = [];
    for (let end = signs.length; end > 0; end = best[end].start) {
      const { start, id } = best[end];
      if (id !== null) ids.unshift(id);
      else ids.unshift(...[...Buffer.from(signs.slice(start, end))].map((byte) => this.#known.get(`<0x${byte.toString(16).toUpperCase().padStart(2, '0')}>`)?.[0] ?? this.#unknown));
    }
    return ids;
  }
}

/* ---------- when each word is said ---------- */

/** Stretches of silence, in samples: [[begin, end]]. One at the start or the end counts however short it is. */
function silences(samples, least = 0.09 * RATE) {
  const step = 240;
  const loudness = [];
  for (let at = 0; at < samples.length; at += step) {
    let sum = 0;
    const end = Math.min(samples.length, at + step);
    for (let i = at; i < end; i++) sum += samples[i] ** 2;
    loudness.push(Math.sqrt(sum / (end - at)));
  }
  const usual = loudness.toSorted((a, b) => a - b)[Math.floor(loudness.length * 0.8)] ?? 0;
  // Sometimes there is a faint click before the first word, with nothing behind it. That is no word.
  const start = loudness.findIndex((one) => one > SOFT * usual);
  const click = loudness.slice(start, start + 14).findLastIndex((one) => one > SOFT * usual) + 1;
  const behind = loudness.slice(start + click, start + click + 8);
  if (start >= 0 && behind.length === 8 && behind.every((one) => one <= SOFT * usual) && Math.max(...loudness.slice(start, start + click)) < 0.5 * usual) loudness.fill(0, 0, start + click);
  const found = [];
  let begin = 0;
  loudness.forEach((one, index) => {
    const at = index * step;
    if (one > SOFT * usual) {
      if (at > begin && (at - begin >= least || begin === 0)) found.push([begin, at]);
      begin = at + step;
    }
  });
  if (begin < samples.length) found.push([begin, samples.length]);
  return found;
}

/** How long a word takes, against others: its syllables count, and its other letters a little. */
const weight = (word) => 1 + 2 * (word.match(/[aeiouyà-æè-ïò-öù-ýœ]+/giu)?.length ?? 1) + 0.45 * (word.match(/[^aeiouyà-æè-ïò-öù-ý\W\d]/giu)?.length ?? 0);

/**
 * The voices don't say when they get to a word. The words share the time by their length; where the text has a comma or a
 * full stop, a silence near it says exactly where the next word begins. Gives the begin of each word, and where it is quiet
 * again after the last one, in samples.
 */
function timing(words, samples) {
  const quiet = silences(samples);
  const first = quiet[0]?.[0] === 0 ? quiet.shift()[1] : 0;
  const last = quiet.at(-1)?.[1] === samples.length ? quiet.pop()[0] : samples.length;
  const begins = [];
  const share = (from, to, begin, end) => {
    const piece = words.slice(from, to).map(weight);
    const still = quiet.filter(([a, b]) => a >= begin && b <= end);
    const speech = end - begin - still.reduce((sum, [a, b]) => sum + b - a, 0);
    const all = piece.reduce((sum, one) => sum + one, 0);
    let said = 0;
    for (let i = 0; i < piece.length; i++) {
      let at = begin + (speech * said) / all;
      for (const [a, b] of still) if (at >= a - 0.02 * RATE) at += b - a;
      begins.push(Math.min(at, end));
      said += piece[i];
    }
  };
  let from = 0;
  let begin = first;
  words.forEach((word, index) => {
    if (index === words.length - 1 || !/[.!?…,;:]$/.test(word)) return;
    const left = words.slice(from).map(weight);
    const part = left.slice(0, index + 1 - from).reduce((sum, one) => sum + one, 0) / left.reduce((sum, one) => sum + one, 0);
    const guess = begin + (last - begin) * part;
    const near = quiet.filter(([a]) => a > begin).map((one) => [Math.abs((one[0] + one[1]) / 2 - guess) - (one[1] - one[0]), one]).sort((a, b) => a[0] - b[0])[0];
    if (!near || near[0] > 0.6 * RATE) return;
    share(from, index + 1, begin, near[1][0]);
    [from, begin] = [index + 1, near[1][1]];
  });
  share(from, words.length, begin, last);
  return { begins, end: last };
}

/**
 * Makes the silences at commas, colons and semicolons long enough. Only where the voice is silent already, so that no word is
 * cut. `begins` and `end` come from timing(), and the new ones come back with the sound.
 */
function rested(words, samples, { begins, end }) {
  const quiet = silences(samples);
  const more = [];
  words.forEach((word, index) => {
    const least = REST[word.at(-1)];
    const there = least && index < words.length - 1 && quiet.find(([, b]) => b === begins[index + 1]);
    const extra = there ? Math.round(least * RATE) - (there[1] - there[0]) : 0;
    if (extra > 0) more.push({ at: Math.round((there[0] + there[1]) / 2), extra });
  });
  if (!more.length) return { samples, begins, end };
  const result = new Float32Array(samples.length + more.reduce((sum, { extra }) => sum + extra, 0));
  let from = 0;
  let to = 0;
  for (const { at, extra } of [...more, { at: samples.length, extra: 0 }]) {
    result.set(samples.subarray(from, at), to);
    // Softly out and in again, as there may be a little noise.
    if (from) for (let i = 0; i < FADE; i++) result[to + i] *= i / FADE;
    to += at - from;
    if (extra) for (let i = 1; i <= FADE; i++) result[to - i] *= (i - 1) / FADE;
    to += extra;
    from = at;
  }
  const later = (place) => place + more.reduce((sum, { at, extra }) => (at <= place ? sum + extra : sum), 0);
  return { samples: result, begins: begins.map(later), end: later(end) };
}

/* ---------- sound ---------- */

class Voice {
  #ort;
  #file;
  #pieces;
  #talk;
  #sound;
  #speaker;

  constructor(ort, file) {
    this.#ort = ort;
    this.#file = file;
  }

  async load() {
    // Half of the computer stays free for the rest. More than four don't help: it is one small step after the other.
    const options = { intraOpNumThreads: Math.max(1, Math.min(4, Math.ceil(os.availableParallelism() / 2))), interOpNumThreads: 1, logSeverityLevel: 3 };
    const open = (name) => this.#ort.InferenceSession.create(this.#file(name), options);
    const [tokenizer, speaker, talk, sound] = await Promise.all([fs.readFile(this.#file('tokenizer.json'), 'utf8'), fs.readFile(this.#file('voice.safetensors')), open('talk.onnx'), open('sound.onnx')]);
    this.#pieces = new Pieces(JSON.parse(tokenizer));
    [this.#talk, this.#sound] = [talk, sound];
    // What the voice sounds like: a memory of having spoken, for each layer.
    const known = kept(speaker);
    const place = Number(known.get('transformer.layers.0.self_attn/offset').data[0]);
    const memory = [];
    for (let layer = 0; known.has(`transformer.layers.${layer}.self_attn/cache`); layer++) {
      const { data, shape } = known.get(`transformer.layers.${layer}.self_attn/cache`);
      if (shape[2] !== place) throw new Error('This voice is of another kind');
      memory.push(this.#floats(data, ...shape));
    }
    this.#speaker = { place, memory };
  }

  #floats(data, ...dims) {
    return new this.#ort.Tensor('float32', data, dims);
  }

  /** One step of a model that remembers the steps before. `self` is { place, memory }, and moves along by `steps`. */
  async #step(model, self, steps, inputs) {
    const memory = Object.fromEntries(self.memory.map((one, index) => [`old_${index}`, one]));
    const result = await model.run({ ...inputs, place: new this.#ort.Tensor('int64', BigInt64Array.of(BigInt(self.place)), [1]), ...memory });
    self.place += steps;
    self.memory = self.memory.map((_, index) => result[`new_${index}`]);
    return result;
  }

  /** Nothing remembered yet. A table that grows starts empty. */
  #silence() {
    const memory = this.#sound.inputMetadata.filter(({ name }) => name.startsWith('old_')).sort((a, b) => a.name.slice(4) - b.name.slice(4));
    return { place: 0, memory: memory.map(({ shape }) => shape.map((one) => (typeof one === 'number' && one > 0 ? one : 0))).map((dims) => this.#floats(new Float32Array(dims.reduce((all, one) => all * one, 1)), ...dims)) };
  }

  count(text) {
    return this.#pieces.ids(readable(text).signs).length;
  }

  /** The sound of one part and where in it each word begins, or null when `stopped` says that it isn't wanted any more. With `rises` a question goes up at the end. */
  async say(text, stopped, rises = false) {
    const { signs, from } = readable(text);
    const whole = signs[0].toUpperCase() + signs.slice(1) + (/[.!?…]$/.test(signs) ? '' : '.');
    const ids = this.#pieces.ids(whole);
    const pieces = (some) => new this.#ort.Tensor('int64', BigInt64Array.from(some, BigInt), [1, some.length]);
    const chance = () => this.#floats(Float32Array.from({ length: DEPTH }, () => Math.sqrt(-2 * WARMTH * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random())), 1, DEPTH);
    const talking = { ...this.#speaker };
    const hearing = this.#silence();
    // First the text, and then a frame at a time, each made out of the one before.
    await this.#step(this.#talk, talking, ids.length, { frames: this.#floats(new Float32Array(0), 1, 0, DEPTH), pieces: pieces(ids), noise: chance() });
    const after = (signs.split(' ').length <= 4 ? 3 : 1) + 2;
    const most = Math.ceil((ids.length / 3 + 2) * (RATE / FRAME));
    const sounds = [];
    let frames = [];
    let frame = new Float32Array(DEPTH).fill(NaN);
    let end = Infinity;
    const decode = async () => {
      if (!frames.length) return;
      const all = new Float32Array(frames.length * DEPTH);
      frames.forEach((one, index) => all.set(one, index * DEPTH));
      const { samples } = await this.#step(this.#sound, hearing, frames.length * STRETCH, { frames: this.#floats(all, 1, frames.length, DEPTH) });
      frames = [];
      sounds.push(samples.data);
    };
    for (let step = 0; step < most; step++) {
      if (stopped()) return null;
      const result = await this.#step(this.#talk, talking, 1, { frames: this.#floats(frame, 1, 1, DEPTH), pieces: pieces([]), noise: chance() });
      if (end === Infinity && result.done.data[0] > DONE) end = step + after;
      if (step >= end) break;
      frame = result.frame.data;
      frames.push(frame);
      if (frames.length === BATCH) await decode();
    }
    await decode();
    const sound = new Float32Array(sounds.reduce((all, one) => all + one.length, 0));
    let at = 0;
    for (const one of sounds) {
      sound.set(one, at);
      at += one.length;
    }
    for (let i = 0; i < FADE && i < sound.length; i++) sound[i] *= i / FADE;
    const words = [...signs.matchAll(/\S+/g)];
    const plain = words.map(([word]) => word);
    const { samples, begins, end: done } = rested(plain, sound, timing(plain, sound));
    // Only what is said, with a little around it.
    const first = Math.max(0, Math.round(begins[0] - 0.06 * RATE));
    const risen = rises ? asked(samples, signs, { begin: begins[0], end: done }, RATE) : samples;
    return { samples: risen.subarray(first, Math.min(samples.length, Math.round(done + 0.1 * RATE))), words: words.map((word, index) => ({ at: from[word.index], begin: begins[index] - first })) };
  }
}

/** The numbers in a file of the safetensors kind. */
function kept(file) {
  const size = Number(file.readBigUInt64LE(0));
  const list = JSON.parse(file.subarray(8, 8 + size).toString('utf8'));
  const known = new Map();
  for (const [name, { dtype, shape, data_offsets: [begin, end] }] of Object.entries(list)) {
    if (name === '__metadata__') continue;
    const bytes = new Uint8Array(file.subarray(8 + size + begin, 8 + size + end)).buffer; // A copy, so that it starts at a whole number.
    known.set(name, { shape, data: dtype === 'I64' ? new BigInt64Array(bytes) : new Float32Array(bytes) });
  }
  return known;
}

class Engine {
  #ort;
  #folder;
  #voices = new Map();

  constructor(folder, ort = require('onnxruntime-node')) {
    this.#folder = folder;
    this.#ort = ort;
  }

  /** A language is loaded when it is first spoken, and one at a time, to save memory. */
  async #voice(language) {
    if (!SPEAKERS[language]) throw new Error('No voice speaks this language');
    if (!this.#voices.has(language)) {
      this.#voices.clear();
      const voice = new Voice(this.#ort, (name) => path.join(this.#folder, `${language}-${name}`));
      const loading = voice.load().then(() => voice);
      this.#voices.set(language, loading);
      loading.catch(() => this.#voices.delete(language));
    }
    return this.#voices.get(language);
  }

  /**
   * The sound of a text as whole numbers, and when each word begins: { samples, rate, words: [[place, seconds, length]] }.
   * The length is only there for what is said in other words, such as an amount.
   */
  async say({ text, language }, stopped = () => false) {
    const voice = await this.#voice(language);
    const { text: spoken, place, length: covers } = plainWords(text, language);
    const sounds = [];
    const words = [];
    let length = 0;
    for (const [start, piece] of parts(spoken, (one) => voice.count(one))) {
      const part = await voice.say(piece, stopped, language === 'nl'); // Alba does it by herself.
      if (!part) return null;
      for (const { at, begin } of part.words) {
        const from = place(start + at);
        if (words.at(-1)?.[0] !== from) words.push([from, (length + begin) / RATE, covers(from)]);
      }
      sounds.push([length, part.samples]);
      length += part.samples.length + Math.round(BREATH * RATE);
    }
    const samples = new Int16Array(length);
    for (const [at, floats] of sounds) for (let i = 0; i < floats.length; i++) samples[at + i] = Math.max(-1, Math.min(1, floats[i])) * 32767;
    return { samples, rate: RATE, words };
  }
}

module.exports = { Engine, Pieces, SPEAKERS, readable, parts, rested, timing };
