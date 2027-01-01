// A question by Daan goes up at the end.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { asked, isQuestion, target, waveAt } = createRequire(import.meta.url)('../src/main/voice-question.js');
const RATE = 24_000;
/** Something like a voice: pulses that ring, `pitch` of them in a second at each moment. */
function voice(seconds, pitch, loud = 0.3) {
  const samples = new Float32Array(seconds * RATE);
  for (let at = 0; at < samples.length; at += RATE / pitch(at / RATE)) {
    for (let i = 0; i < 400 && at + i < samples.length; i++) samples[Math.round(at) + i] += loud * Math.exp(-i / 60) * Math.sin(i / 5);
  }
  return samples;
}
const around = (samples, seconds) => RATE / waveAt(samples, Math.round(seconds * RATE), RATE);
const all = { begin: 0, end: 1.5 * RATE };

test('what a question is, and which ones have a question word', () => {
  for (const text of ['Klopt dat?', 'Hij vroeg: “Klopt dat?”', 'Echt?!?']) assert.ok(isQuestion(text), text);
  for (const text of ['Dat klopt.', 'Klopt dat? Ja.', '']) assert.ok(!isQuestion(text), text);
  const plain = target('Heb je het boek gelezen?');
  for (const text of ['Wat is dat?', 'En waarom dan?', 'Maar hoe werkt het?', '“Wie is daar?', 'Op welke dag?', 'Waarvoor is het?', 'In wat voor huis?']) assert.ok(target(text) < plain, text);
  for (const text of ['Water drinken?', 'Is dat wat je wilt?', 'Hoed op?', 'Komt hij?']) assert.equal(target(text), plain, text);
});

test('the end goes up, and the rest, the length and the loudness stay', () => {
  const flat = voice(2, (at) => (at < 1 ? 95 : 85));
  const fresh = asked(flat, 'Klopt dat echt?', all, RATE);
  assert.equal(fresh.length, flat.length);
  assert.deepEqual(fresh.subarray(0, RATE), flat.subarray(0, RATE));
  const end = around(fresh, 1.42);
  assert.ok(end > 115 && end < 145, `${end} Hz at the end`);
  const word = around(asked(flat, 'Wat is dat dan?', all, RATE), 1.42);
  assert.ok(word > 95 && word < end, `${word} Hz with a question word`);
  const loud = (samples) => Math.sqrt(samples.subarray(1.1 * RATE, 1.45 * RATE).reduce((sum, one) => sum + one * one, 0));
  assert.ok(Math.abs(loud(fresh) / loud(flat) - 1) < 0.35, `${loud(fresh) / loud(flat)}`);
  assert.ok(fresh.every((one) => Number.isFinite(one) && Math.abs(one) < 1));
});

test('what goes up by itself, is no question, or has no voice in it is left alone', () => {
  const flat = voice(2, () => 90);
  assert.equal(asked(flat, 'Dat klopt.', all, RATE), flat);
  const up = voice(2, (at) => (at < 1.1 ? 90 : 130));
  assert.equal(asked(up, 'Klopt dat?', all, RATE), up);
  const hiss = Float32Array.from({ length: 2 * RATE }, (_, i) => 0.1 * Math.sin(i * i * 0.7));
  for (const samples of [hiss, new Float32Array(2 * RATE), new Float32Array(100), new Float32Array(0)]) {
    const fresh = asked(samples, 'Klopt dat?', { begin: 0, end: samples.length }, RATE);
    assert.equal(fresh.length, samples.length);
    assert.ok(fresh.every(Number.isFinite));
  }
});

test('an end that fades away is made louder, evenly, and silence stays silence', () => {
  const samples = voice(2, () => 95);
  const fades = (at) => (at < 1 ? 1 : at < 1.5 ? 10 ** (-(at - 1) * 1.6) : 0);
  for (let i = 0; i < samples.length; i++) samples[i] *= fades(i / RATE);
  const fresh = asked(samples, 'Klopt dat echt?', all, RATE);
  const loud = (sound, from) => Math.sqrt(sound.subarray(from * RATE, (from + 0.05) * RATE).reduce((sum, one) => sum + one * one, 0) / (0.05 * RATE));
  const usual = loud(samples, 0.5);
  assert.ok(loud(samples, 1.4) < 0.3 * usual);
  let before = usual;
  for (let at = 1; at < 1.45; at += 0.05) {
    const now = loud(fresh, at);
    assert.ok(now > 0.45 * usual && now < 1.3 * usual, `${now / usual} at ${at}`);
    assert.ok(now / before > 0.6 && now / before < 1.6, `a jump at ${at}`);
    before = now;
  }
  assert.deepEqual(fresh.subarray(0, 0.8 * RATE), samples.subarray(0, 0.8 * RATE));
  assert.ok(fresh.subarray(1.6 * RATE).every((one) => Math.abs(one) < 1e-6));
  assert.equal(asked(samples, 'Dat klopt echt.', all, RATE), samples);
});
