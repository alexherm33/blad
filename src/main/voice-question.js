'use strict';
// Daan says a question as if it were no question: his voice goes down at the end. Here the end goes up, as it does when someone
// asks something. The waves of the voice are laid closer together there, each as it was, so that it stays the same voice and
// every word keeps its place. He also fades away at the end, so that the part that goes up would hardly be heard: it is made louder.

/** Semitones above the middle of the voice where a question ends. One with a question word goes up less: that word tells already. */
const ASKED = 5.5;
const WITH_WORD = 3;
/** Never raised by more than this, or it sounds made. */
const MOST = 9;
/** Over this many seconds at the end. */
const RISE = 0.42;
/** The end is made this loud, against the rest, but never more than so many times louder than it was. */
const HEARD = 0.75;
const LOUDER = 4;
/** Over this many seconds at the end. */
const END = 0.6;
const LOWEST = 60;
const HIGHEST = 190;
/** How alike two waves must be to call it voice, and not breath or a hiss. */
const ALIKE = 0.45;
/** Softer than this part of how loud the voice is, isn't voice either. */
const SOFT = 0.1;

const QUESTION = /\?["'”’»)\]]*$/;
const WORD = /^["'“‘«(\[]*(?:(?:en|maar|dus|want|of|nou|nee|ja)[, ]+)*(?:(?:aan|bij|door|in|met|naar|om|op|over|sinds|tot|uit|van|voor|volgens) )?(?:wie|wiens|wat|waar\p{L}*|wanneer|hoe|hoeveel|hoelang|hoever|hoezo|welke?)(?!\p{L})/iu;

const isQuestion = (text) => QUESTION.test(text);
const target = (text) => (WORD.test(text) ? WITH_WORD : ASKED);

/** How long one wave lasts around a place, in samples. 0 where there is no voice. `usual` keeps it from taking two for one. */
function waveAt(samples, at, rate, { least = 0.004, usual = 0 } = {}) {
  const shortest = Math.round(usual ? usual / 1.7 : rate / HIGHEST);
  const longest = Math.round(usual ? usual * 1.7 : rate / LOWEST);
  const size = Math.round(rate * 0.03);
  const begin = Math.round(at - (size + longest) / 2);
  if (begin < 0 || begin + size + longest >= samples.length) return 0;
  let own = 0;
  for (let i = begin; i < begin + size; i += 2) own += samples[i] ** 2;
  if (Math.sqrt(own / (size / 2)) < least) return 0;
  const likeness = [];
  let most = 0;
  for (let wave = shortest; wave <= longest; wave++) {
    let sum = 0;
    let other = 0;
    for (let i = begin; i < begin + size; i += 2) {
      sum += samples[i] * samples[i + wave];
      other += samples[i + wave] ** 2;
    }
    likeness[wave] = sum / Math.sqrt(own * other + 1e-12);
    most = Math.max(most, likeness[wave]);
  }
  if (most < ALIKE) return 0;
  // Two waves are as much alike as one, so the shortest good one counts.
  for (let wave = shortest + 1; wave < longest; wave++) if (likeness[wave] > most * 0.92 && likeness[wave] >= likeness[wave - 1] && likeness[wave] >= likeness[wave + 1]) return wave;
  return likeness.indexOf(most);
}

const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];

/** Places in the sound one wave apart, from `from` to `to`: [[place, wave, voiced]]. */
function marks(samples, from, to, rate, about) {
  const { usual } = about;
  const found = [];
  let at = from;
  while (at < to) {
    const wave = waveAt(samples, at, rate, about);
    const step = wave || Math.round(usual);
    found.push([at, step, wave > 0]);
    if (!wave) {
      at += step;
      continue;
    }
    // Where the next wave is most like this one.
    let best = at + wave;
    let most = -Infinity;
    for (let next = Math.round(at + wave * 0.85); next <= at + wave * 1.15; next++) {
      let sum = 0;
      let power = 1e-9;
      for (let i = -(wave >> 1); i < wave >> 1; i++) {
        sum += (samples[at + i] ?? 0) * (samples[next + i] ?? 0);
        power += (samples[next + i] ?? 0) ** 2;
      }
      if (sum / Math.sqrt(power) > most) [most, best] = [sum / Math.sqrt(power), next];
    }
    at = best;
  }
  return found;
}

/** How loud each bit of 240 samples is. */
function loudness(samples, begin, end) {
  const loud = [];
  for (let at = Math.round(begin); at + 240 <= end; at += 240) loud.push(Math.sqrt(samples.subarray(at, at + 240).reduce((sum, one) => sum + one * one, 0) / 240));
  return loud;
}
const usualOf = (loud) => loud.toSorted((a, b) => a - b)[Math.floor(loud.length * 0.8)];

/** The same sound, as long as it was, with an end that goes up and is well heard. `begin` and `end` say where the voice is, in samples. */
function asked(samples, text, { begin, end }, rate) {
  if (!isQuestion(text)) return samples;
  const loud = loudness(samples, begin, end);
  if (!usualOf(loud)) return samples; // Nothing is said.
  return heard(raised(samples, text, { begin, end, loud }, rate), { begin, end, loud }, rate);
}

/**
 * Makes the end as loud as it should be. Goes by the loudest sound around a place, so that the silence in a "k" stays silence.
 * `loud` is how loud it was at first. Laid closer together, waves partly cancel out, and that is made up for too.
 */
function heard(samples, { begin, end, loud }, rate) {
  const usual = usualOf(loud);
  const now = loudness(samples, begin, end);
  const from = Math.max(0, loud.length - Math.round((END * rate) / 240));
  // What dies away after the last sound that is well heard goes along with it. Made as loud, it would be all breath.
  const last = loud.findLastIndex((one) => one > 0.11 * usual);
  const wanted = loud.map((_, index) => {
    if (index < from) return 1;
    const at = Math.min(index, last - 3);
    const around = Math.max(...now.slice(Math.max(0, at - 6), Math.max(1, at + 7)));
    return Math.max(1, Math.min(LOUDER, (HEARD * usual) / around));
  });
  // Evenly, without jumps.
  const gain = wanted.map((_, index) => {
    const near = wanted.slice(Math.max(0, index - 6), index + 7);
    return near.reduce((sum, one) => sum + one, 0) / near.length;
  });
  if (gain.every((one) => one < 1.05)) return samples;
  const result = samples.slice();
  const start = Math.round(begin);
  const fade = rate * 0.08;
  for (let i = start + Math.max(0, from - 7) * 240; i < samples.length; i++) {
    const place = (i - start) / 240 - 0.5;
    const index = Math.max(0, Math.min(gain.length - 1, Math.floor(place)));
    const next = gain[Math.min(gain.length - 1, index + 1)];
    let by = gain[index] + (next - gain[index]) * Math.max(0, Math.min(1, place - index));
    // After the voice it goes back to how it was.
    if (i > end) by = 1 + (by - 1) * Math.max(0, 1 - (i - end) / fade);
    result[i] = Math.max(-0.98, Math.min(0.98, samples[i] * by));
  }
  return result;
}

/** With an end that goes up. */
function raised(samples, text, { begin, end, loud }, rate) {
  const least = SOFT * usualOf(loud);
  const waves = [];
  for (let at = begin; at < end; at += rate * 0.01) {
    const wave = waveAt(samples, at, rate, { least });
    if (wave) waves.push([at, wave]);
  }
  if (waves.length < 5) return samples;
  const usual = middle(waves.map(([, wave]) => wave));
  const last = middle(waves.slice(-8).map(([, wave]) => wave));
  const up = Math.min(MOST, target(text) - 12 * Math.log2(usual / last));
  if (up < 1) return samples; // It goes up by itself.
  // The last part that is well heard is the top. The voice dies away after it, at the same height.
  const top = (waves.findLast(([at]) => loud[Math.floor((at - begin) / 240)] > 4 * least) ?? waves.at(-1))[0];
  const from = Math.max(Math.round(begin), Math.round(top - RISE * rate));
  const list = marks(samples, from, Math.round(end), rate, { least, usual });
  const stop = list.at(-1)[0];
  /** Slowly at first. */
  const higher = (at) => 2 ** ((up * Math.min(1, (at - from) / Math.max(1, top - from)) ** 1.3) / 12);
  const sum = new Float32Array(samples.length);
  const weight = new Float32Array(samples.length);
  let near = 0;
  for (let at = from; at <= stop; ) {
    while (near < list.length - 1 && Math.abs(list[near + 1][0] - at) <= Math.abs(list[near][0] - at)) near++;
    const [place, wave, voiced] = list[near];
    for (let i = -wave; i <= wave; i++) {
      const share = 0.5 + 0.5 * Math.cos((Math.PI * i) / wave);
      if (at + i < 0 || at + i >= samples.length) continue;
      // Breath isn't moved, as it would start to buzz.
      sum[at + i] += share * (samples[(voiced ? place : at) + i] ?? 0);
      weight[at + i] += share;
    }
    at += Math.max(1, Math.round(voiced ? wave / higher(at) : wave));
  }
  const result = samples.slice();
  const edge = Math.round(rate * 0.01);
  for (let i = from; i < stop; i++) {
    if (weight[i] < 0.05) continue;
    const part = Math.min(1, (i - from) / edge, (stop - i) / edge);
    // Closer together there are more of them on top of each other, and partly they cancel out.
    result[i] = (1 - part) * samples[i] + (part * sum[i]) / (weight[i] > 1 ? Math.sqrt(weight[i]) : weight[i]);
  }
  return result;
}

module.exports = { asked, isQuestion, target, waveAt };
