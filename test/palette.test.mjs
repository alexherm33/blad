import assert from 'node:assert/strict';
import test from 'node:test';
import { plain, readQuery, score, search, slips } from '../src/renderer/palette-match.mjs';

const LIST = [
  { id: 'combine', label: 'Combine files into one PDF…', words: 'merge join' },
  { id: 'theme', label: 'Change the theme…', words: 'dark night light' },
  { id: 'dark', label: 'Dark pages', words: 'night mode invert' },
  { id: 'width', label: 'Fit width', words: 'zoom' },
  { id: 'next', label: 'Next page' },
  { id: 'note', label: 'Add a note page…', words: 'insert lined' },
  { id: 'sign', label: 'Sign', words: 'signature autograph' },
  { id: 'design', label: 'Designs', words: '' },
];
const first = (query, options) => search(LIST, query, options)[0]?.id;

test('capitals, accents and other signs don’t count', () => {
  assert.equal(plain('  Één Café—naïef! '), 'een cafe naief');
  assert.equal(first('DÁRK pages'), 'dark');
});

test('part of a word, several words, and other names', () => {
  assert.equal(first('comb'), 'combine');
  assert.equal(first('merge'), 'combine');
  assert.equal(first('page next'), 'next');
  assert.equal(first('sign'), 'sign');
  assert.equal(first('signature'), 'sign');
  assert.equal(first('zoom wid'), 'width');
});

test('small slips are forgiven, nonsense isn’t', () => {
  assert.equal(slips('hihglight', 'highlight', 2), 1);
  assert.equal(slips('abc', 'xyz', 1), 2);
  assert.equal(first('comibne'), 'combine');
  assert.equal(first('widht'), 'width');
  assert.equal(first('nxt'), 'next');
  assert.deepEqual(search(LIST, 'qqqq'), []);
  assert.deepEqual(search(LIST, 'dark zzzz'), []);
  assert.ok(score(LIST[4], 'next page') > score(LIST[5], 'next page'));
});

test('what is used often comes first, but not before a better match', () => {
  const used = { theme: { count: 30, last: Date.now() } };
  assert.equal(first('night', { used }), 'theme');
  assert.equal(first('dark pages', { used }), 'dark');
  assert.equal(search(LIST, '', { used })[0].id, 'theme');
});

test('what can’t be done now comes lower', () => {
  const list = [{ id: 'a', label: 'Read selected text', disabled: 'no' }, { id: 'b', label: 'Read aloud' }];
  assert.deepEqual(search(list, 'read').map(({ id }) => id), ['b', 'a']);
});

test('the first sign says where to look', () => {
  assert.deepEqual(readQuery('> save'), { kind: 'commands', query: 'save' });
  assert.deepEqual(readQuery('@rep'), { kind: 'open', query: 'rep' });
  assert.deepEqual(readQuery(':45'), { kind: 'page', query: '45' });
  assert.deepEqual(readQuery('#'), { kind: 'bookmarks', query: '' });
  assert.deepEqual(readQuery('*'), { kind: 'pinned', query: '' });
  assert.deepEqual(readQuery(' plain'), { kind: 'all', query: 'plain' });
});

test('a long list stays quick', () => {
  const many = Array.from({ length: 3000 }, (_, index) => ({ label: `Lesson ${index} of the course on history.pdf` }));
  const started = performance.now();
  assert.equal(search(many, 'histroy 2999').length, 1);
  assert.ok(performance.now() - started < 250, `${Math.round(performance.now() - started)} ms`);
});
