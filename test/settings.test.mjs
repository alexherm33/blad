import assert from 'node:assert/strict';
import test from 'node:test';
import settings from '../src/main/settings.js';

const { PUBLIC_SETTINGS, SETTING_DEFAULTS, cleanSettings } = settings;
const yesNo = [[true, false], ['true', 0, 1, null]];
const many = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26)), 'x']));

/** Name: values that are right, values that are not. */
const VALUES = {
  startup: [['home', 'continue', 'pinned', 'ask'], ['Home', '', 1, null]],
  rememberClosed: yesNo,
  closedLimit: [[1, 25, 200], [0, 201, 1.5, -1, NaN, Infinity, '25']],
  showPinned: yesNo,
  pinnedOpen: yesNo,
  pinnedLayout: [['grid', 'list'], ['table', null]],
  pinnedSort: [['own', 'name', 'opened'], ['size', null]],
  pinnedPreviews: yesNo,
  rememberCommands: yesNo,
  studyTime: yesNo,
  linkPreviews: yesNo,
  speechVoices: [[{}, { en: 'Zira', nld: 'Frank' }, many(100)], [null, [], 'x', { EN: 'x' }, { english: 'x' }, { en: 1 }, { en: 'x'.repeat(301) }, many(101)]],
  speechRate: [[0.5, 1, 3], [0.49, 3.1, NaN, Infinity, '1']],
  speechVolume: [[0, 0.5, 1], [-0.1, 1.1, NaN, '1']],
  speechMark: yesNo,
  speechWords: yesNo,
  speechColour: [['#000000', '#AbCdEf'], ['#fff', 'ffd23f', '#gggggg', 'red', '#ffd23f;', null]],
  speechStrength: [[0.1, 0.8], [0.09, 0.81, NaN, '0.4']],
  speechFollow: yesNo,
  speechSkip: yesNo,
  speechSources: yesNo,
  speechResume: yesNo,
  offerVoices: yesNo,
  speechKey: [[null, 'Ctrl+Shift+U', 'Ctrl+Alt+A', 'Ctrl+Alt+Shift+Z', 'F1', 'F12', 'Shift+F5', 'Ctrl+F9', 'Ctrl+Shift+F10'], ['U', 'Ctrl+U', 'Shift+U', 'Alt+U', 'Ctrl+Shift+u', 'Ctrl+Shift+1', 'F0', 'F13', '', 5]],
};

test('every setting has a default that is right itself', () => {
  assert.deepEqual(Object.keys(SETTING_DEFAULTS).sort(), Object.keys(VALUES).sort());
  assert.deepEqual(cleanSettings(SETTING_DEFAULTS), SETTING_DEFAULTS);
  for (const key of [...Object.keys(VALUES), 'theme', 'autoUpdate', 'paper']) assert.ok(PUBLIC_SETTINGS.includes(key), key);
  assert.equal(new Set(PUBLIC_SETTINGS).size, PUBLIC_SETTINGS.length);
});

test('every setting takes good values and refuses wrong ones', () => {
  for (const [key, [good, bad]] of Object.entries(VALUES)) {
    for (const value of good) assert.deepEqual(cleanSettings({ [key]: value }), { [key]: value }, `${key} ${JSON.stringify(value)}`);
    for (const value of [...bad, undefined]) assert.deepEqual(cleanSettings({ [key]: value }), {}, `${key} ${String(value)}`);
  }
});

test('one wrong setting does not take the others with it', () => {
  assert.deepEqual(cleanSettings({ startup: 'ask', speechRate: 9, showPinned: false }), { startup: 'ask', showPinned: false });
});

test('what is not known here is not returned', () => {
  assert.deepEqual(cleanSettings({ theme: 'dark', unknown: 1, constructor: 2, toString: 3 }), {});
  assert.deepEqual(cleanSettings(JSON.parse('{"__proto__": {"startup": "ask"}}')), {});
  assert.deepEqual(cleanSettings(Object.create({ startup: 'ask' })), {});
  for (const changes of [null, undefined, 'x', 5]) assert.deepEqual(cleanSettings(changes), {});
});
