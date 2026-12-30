import assert from 'node:assert/strict';
import test from 'node:test';
import bounds from '../src/main/bounds.js';

const { usableBounds } = bounds;
const screen = { x: 0, y: 0, width: 1920, height: 1040 };
const left = { x: -1920, y: 0, width: 1920, height: 1040 };
const size = { width: 1000, height: 700 };

test('the window returns to where it was', () => {
  assert.deepEqual(usableBounds({ x: 100, y: 50, ...size }, [screen]), { x: 100, y: 50, ...size });
  assert.deepEqual(usableBounds({ x: -1500, y: 50, ...size }, [screen, left]), { x: -1500, y: 50, ...size });
  assert.deepEqual(usableBounds({ x: -8, y: -8, ...size }, [screen]), { x: -8, y: -8, ...size }, 'the frame may stick out a little');
});

test('a place on a screen that is gone is forgotten, the size is not', () => {
  assert.deepEqual(usableBounds({ x: -1500, y: 50, ...size }, [screen]), size);
  assert.deepEqual(usableBounds({ x: 100, y: 1030, ...size }, [screen]), size, 'only the top edge can be grabbed');
  assert.deepEqual(usableBounds({ x: 1900, y: 50, ...size }, [screen]), size);
});

test('nonsense is ignored', () => {
  for (const value of [null, undefined, {}, { x: 1, y: 1 }, { x: 0, y: 0, width: 'wide', height: 3 }, { width: -5, height: 10 }]) assert.deepEqual(usableBounds(value, [screen]), {});
  assert.deepEqual(usableBounds({ x: null, y: 'a', ...size }, [screen]), size);
});
