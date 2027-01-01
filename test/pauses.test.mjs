// The pauses of the natural voices: inside a sentence, and between sentences.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { pauseBetween } from '../src/renderer/speech-pauses.mjs';

const { rested, timing } = createRequire(import.meta.url)('../src/main/voice-engine.js');
const RATE = 24_000;
/** Sound from and to these seconds. */
function said(length, ...parts) {
  const samples = new Float32Array(length * RATE);
  for (const [from, to] of parts) for (let i = Math.round(from * RATE); i < to * RATE; i++) samples[i] = 0.3 * Math.sin(i / 10);
  return samples;
}
const near = (value, wanted) => assert.ok(Math.abs(value - wanted) < 0.02, `${value} is not ${wanted}`);

test('a comma that is hurried past gets a pause, and the words after it move along', () => {
  const words = ['Een', 'huis,', 'een', 'tuin.'];
  const samples = said(2.5, [0.1, 1.1], [1.22, 2.2]);
  const old = timing(words, samples);
  const fresh = rested(words, samples, old);
  near(fresh.samples.length / RATE, 2.5 + 0.25 - 0.12);
  near(fresh.begins[0], old.begins[0]);
  near(fresh.begins[2] / RATE, 1.1 + 0.25);
  near(fresh.end / RATE, 2.2 + 0.13);
  // Every word is still whole: only silence was added.
  const loud = (all) => all.filter((one) => Math.abs(one) > 0.05);
  assert.deepEqual(loud(fresh.samples), loud(samples));
  assert.deepEqual([...fresh.samples.subarray(1.15 * RATE, 1.3 * RATE)].filter(Boolean), []);
});

test('a colon gets more, and a long pause, a sentence without one and words that run on are left alone', () => {
  const samples = said(2.5, [0.1, 1.1], [1.22, 2.2]);
  const colon = ['Dit', 'zijn:', 'een', 'tuin.'];
  near(rested(colon, samples, timing(colon, samples)).samples.length / RATE, 2.5 + 0.4 - 0.12);
  const same = (words, sound) => assert.equal(rested(words, sound, timing(words, sound)).samples, sound);
  same(['Een', 'huis,', 'een', 'tuin.'], said(2.8, [0.1, 1.1], [1.6, 2.6]));
  same(['Een', 'huis', 'een', 'tuin.'], samples);
  same(['Een', 'huis,', 'een', 'tuin.'], said(2.5, [0.1, 2.2]));
  same(['Ja,'], samples);
});

test('several in one sentence', () => {
  const words = ['licht,', 'water,', 'lucht.'];
  const samples = said(2, [0.1, 0.6], [0.7, 1.2], [1.3, 1.8]);
  const { begins, samples: fresh } = rested(words, samples, timing(words, samples));
  near(fresh.length / RATE, 2 + 2 * 0.15);
  near(begins[1] / RATE, 0.85);
  near(begins[2] / RATE, 1.6);
});

test('a pause is longer after a paragraph than after a sentence, and short in a table', () => {
  const at = (page, paragraph, row) => ({ page, paragraph, row });
  const sentence = pauseBetween(at(1, 0), at(1, 0));
  const paragraph = pauseBetween(at(1, 0), at(1, 1));
  const page = pauseBetween(at(1, 3), at(2, 0));
  const row = pauseBetween(at(1, 3, true), at(1, 4, true));
  assert.equal(pauseBetween(null, at(1, 0)), 0);
  assert.ok(row < sentence && sentence < page && page < paragraph);
  assert.equal(pauseBetween(at(1, 3, true), at(1, 4)), paragraph, 'after the table');
});
