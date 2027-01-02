'use strict';

/** The settings that the window may read and change. */
const OLDER = ['theme', 'movingBackground', 'darkPages', 'rail', 'railWidth', 'splitAt', 'defaultZoom', 'stamps', 'scanLanguages', 'colourNames', 'summaryOrder', 'autoUpdate', 'paper'];

const yesNo = (value) => typeof value === 'boolean';
const oneOf = (...values) => (value) => values.includes(value);
const between = (low, high) => (value) => typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;
const voices = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length <= 100 && Object.entries(value).every(([language, name]) => /^[a-z]{2,3}$/.test(language) && typeof name === 'string' && name.length <= 300);
/** Ctrl with Shift or Alt and a letter, or a function key: nothing that someone types. */
const shortcut = (value) => value === null || (typeof value === 'string' && /^(Ctrl\+(Shift\+|Alt\+|Alt\+Shift\+)[A-Z]|(Ctrl\+)?(Shift\+)?F([1-9]|1[0-2]))$/.test(value));

/** Name: what it is at first, and what it may be. */
const CHECKED = {
  startup: ['home', oneOf('home', 'continue', 'pinned', 'ask')],
  rememberClosed: [true, yesNo],
  closedLimit: [25, (value) => Number.isInteger(value) && value >= 1 && value <= 200],
  showPinned: [true, yesNo],
  pinnedOpen: [true, yesNo],
  pinnedLayout: ['grid', oneOf('grid', 'list')],
  pinnedSort: ['own', oneOf('own', 'name', 'opened')],
  pinnedPreviews: [true, yesNo],
  rememberCommands: [true, yesNo],
  studyTime: [true, yesNo],
  linkPreviews: [true, yesNo],
  speechVoices: [{}, voices],
  offerVoices: [true, yesNo],
  speechRate: [1, between(0.5, 3)],
  speechVolume: [1, between(0, 1)],
  speechMark: [true, yesNo],
  speechWords: [true, yesNo],
  speechColour: ['#ffd23f', (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)],
  speechStrength: [0.4, between(0.1, 0.8)],
  speechFollow: [true, yesNo],
  speechSkip: [true, yesNo],
  speechSources: [true, yesNo],
  speechResume: [true, yesNo],
  speechKey: ['Ctrl+Shift+U', shortcut],
};

const SETTING_DEFAULTS = Object.fromEntries(Object.entries(CHECKED).map(([key, [first]]) => [key, first]));
const PUBLIC_SETTINGS = [...OLDER, ...Object.keys(CHECKED)];

/** Only what is in `changes`, is known here and is right. */
function cleanSettings(changes) {
  return Object.fromEntries(Object.entries(CHECKED).filter(([key, [, right]]) => changes && Object.hasOwn(changes, key) && right(changes[key])).map(([key]) => [key, changes[key]]));
}

module.exports = { PUBLIC_SETTINGS, SETTING_DEFAULTS, cleanSettings };
