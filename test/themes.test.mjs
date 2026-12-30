import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const RENDERER = new URL('../src/renderer/', import.meta.url);
const read = (name) => fs.readFile(new URL(name, RENDERER), 'utf8');
const themes = JSON.parse(await read('themes.json')).filter(({ scheme }) => scheme);
const [tokens, sheet] = await Promise.all([read('tokens.css'), read('themes.css')]);

const values = (block) => Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));
const base = values(tokens.match(/:root, \[data-theme\] \{([\s\S]*?)\n\}/)[1]);
const seeThrough = values(sheet.match(/:is\([^)]*\) \{([\s\S]*?)\n\}/)[1]);

/** The names of one theme, with light-dark() settled. */
function tokensOf({ id, scheme, picture }) {
  const own = values(sheet.match(new RegExp(`\\n\\[data-theme="${id}"\\] \\{([\\s\\S]*?)\\}`))[1]);
  const all = { ...base, ...own, ...(picture ? seeThrough : {}) };
  for (const [name, value] of Object.entries(all)) {
    const pair = /^light-dark\((#\w+), (#\w+)\)$/.exec(value);
    if (pair) all[name] = pair[scheme === 'light' ? 1 : 2];
  }
  return all;
}

const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const over = (top, share, under) => top.map((part, i) => part * share + under[i] * (1 - share));
const light = (color) => {
  const [r, g, b] = color.map((part) => ((part /= 255) <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (one, other) => {
  const [high, low] = [light(one), light(other)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
};

/** The colours of a picture, averaged over spots about as large as a word. */
async function spots(id) {
  const picture = await loadImage(await fs.readFile(new URL(`scenes/${id}.webp`, RENDERER)));
  const canvas = createCanvas(80, 45);
  const ink = canvas.getContext('2d');
  ink.imageSmoothingQuality = 'high';
  ink.drawImage(picture, 0, 0, 80, 45);
  const { data } = ink.getImageData(0, 0, 80, 45);
  return Array.from({ length: 80 * 45 }, (_, i) => [...data.slice(i * 4, i * 4 + 3)]);
}

for (const theme of themes) {
  test(`${theme.name}: text is easy to read`, async () => {
    const all = tokensOf(theme);
    const color = (name) => rgb(all[`--${name}`]);
    const weak = [];
    const check = (what, value, least = 4.5) => value < least && weak.push(`${what}: ${value.toFixed(2)}, needs ${least}`);
    const pairs = [
      ['ink', 'bar'], ['ink', 'panel'], ['ink', 'raised'], ['ink', 'desk'], ['ink', 'hover'], ['ink', 'accent-wash'],
      ['ink-soft', 'bar'], ['ink-soft', 'panel'], ['ink-soft', 'raised'], ['ink-soft', 'strip'],
      ['accent', 'bar'], ['accent', 'panel'], ['accent', 'raised'], ['accent', 'accent-wash'], ['on-accent', 'accent'],
      ['pencil', 'bar'], ['pencil', 'raised'], ['bar', 'ink'],
    ];
    for (const [text, surface] of pairs) check(`${text} on ${surface}`, contrast(color(text), color(surface)));
    for (const surface of ['bar', 'panel']) check(`edges on ${surface}`, contrast(color('line-strong'), color(surface)), 3);
    assert.equal(color('strip').join(), rgb(theme.strip).join(), 'the title bar has the colour of themes.json');
    assert.equal(color('ink').join(), rgb(theme.ink).join());

    if (theme.picture) {
      const picture = await spots(theme.id);
      const share = (name) => {
        const [, surface, percent] = /var\(--([\w-]+)\) (\d+)%, transparent/.exec(all[`--${name}`]);
        return [rgb(all[`--${surface}`]), percent / 100];
      };
      const behind = (name) => picture.map((spot) => over(...share(name), spot));
      const surfaces = {
        'the title bar': [behind('titlebar-bg'), ['ink', 'ink-soft']],
        'a tab': [behind('titlebar-bg').map((spot) => over(...share('tab-bg'), spot)), ['ink', 'ink-soft']],
        'the toolbar': [behind('toolbar-bg'), ['ink', 'pencil']],
        'the side': [behind('side-bg'), ['ink', 'ink-soft']],
        'the recent files': [behind('ledger-bg'), ['ink', 'ink-soft', 'accent']],
        'the home column': [behind('counter-bg'), ['ink']],
        'a message': [behind('state-bg'), ['ink']],
        'a window': [behind('window-tint'), ['ink', 'ink-soft', 'accent', 'pencil']],
      };
      for (const [name, [backs, texts]] of Object.entries(surfaces)) {
        for (const text of texts) check(`${text} on ${name}`, Math.min(...backs.map((back) => contrast(color(text), back))), name === 'the title bar' && text === 'ink-soft' ? 3 : 4.5); // Only icons there.
      }
    }
    assert.deepEqual(weak, []);
  });
}
