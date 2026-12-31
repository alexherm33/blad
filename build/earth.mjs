// Wraps the painting of the theme Earth around a globe, so that it can turn.
//   node build/earth.mjs            (reads build/paintings/earth.webp)
// The painting itself is the still view, with the sky and the edge of the globe. What lies on the globe is
// rolled out: "earth-ground" is land and sea without clouds, "earth-clouds" the clouds alone and "earth-cover"
// how much they hide. Rolled out, the painting is followed by its mirror image and then by itself again.
// Haze and dusk stay in place while the globe turns, so they are taken out here, and scene-earth.js puts
// them back. The numbers that both need are printed.
import fs from 'node:fs/promises';
import { createCanvas, ImageData, loadImage } from '@napi-rs/canvas';

const OUT = new URL('../src/renderer/scenes/', import.meta.url);
const [WIDTH, HEIGHT] = [3840, 2160];
/** The edge of the globe in the painting is part of this circle. */
const [X, Y, RADIUS] = [1897.8, 6534.7, 5174];
/** The part of the globe that is rolled out, as an angle from the edge: from here, over this length, in so many rows. */
const [FROM, LENGTH, ROWS] = [0.2, 0.405, 1080];

const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (from, to, v) => { const t = clamp((v - from) / (to - from)); return t * t * (3 - 2 * t); };

function blur(values, width, height, radius) {
  let from = values;
  for (let round = 0; round < 2; round++) {
    for (const [step, count, lines, next] of [[1, width, height, width], [width, height, width, 1]]) {
      const to = new Float32Array(from.length);
      for (let line = 0; line < lines; line++) {
        const at = (i) => line * next + clamp(i, 0, count - 1) * step;
        let sum = 0;
        for (let i = -radius; i <= radius; i++) sum += from[at(i)];
        for (let i = 0; i < count; i++) { to[at(i)] = sum / (radius * 2 + 1); sum += from[at(i + radius + 1)] - from[at(i - radius)]; }
      }
      from = to;
    }
  }
  return from;
}

/** Fills what is not known (0) with what lies around it, from near to ever further away. */
function fill(layer, known, width, height) {
  if (width < 4 || height < 4) {
    const sum = [0, 0, 0, 0];
    for (let i = 0; i < width * height; i++) { for (let p = 0; p < 3; p++) sum[p] += layer[i * 3 + p] * known[i]; sum[3] += known[i]; }
    return Float32Array.from({ length: width * height * 3 }, (_, i) => sum[i % 3] / (sum[3] || 1));
  }
  const w = Math.ceil(width / 2), h = Math.ceil(height / 2);
  const small = new Float32Array(w * h * 3), sure = new Float32Array(w * h);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x, j = (y >> 1) * w + (x >> 1);
      sure[j] += known[i];
      for (let p = 0; p < 3; p++) small[j * 3 + p] += layer[i * 3 + p] * known[i];
    }
  }
  for (let j = 0; j < w * h; j++) { for (let p = 0; p < 3; p++) small[j * 3 + p] /= sure[j] || 1; sure[j] = Math.min(1, sure[j]); }
  const under = fill(small, sure, w, h), all = new Float32Array(layer.length);
  for (let y = 0; y < height; y++) {
    const gy = clamp(y / 2 - 0.25, 0, h - 1.001), yi = gy | 0, v = gy - yi;
    for (let x = 0; x < width; x++) {
      const gx = clamp(x / 2 - 0.25, 0, w - 1.001), xi = gx | 0, u = gx - xi, j = yi * w + xi, i = y * width + x;
      for (let p = 0; p < 3; p++) {
        const soft = mix(mix(under[j * 3 + p], under[(j + 1) * 3 + p], u), mix(under[(j + w) * 3 + p], under[(j + w + 1) * 3 + p], u), v);
        all[i * 3 + p] = mix(soft, layer[i * 3 + p], known[i]);
      }
    }
  }
  return all;
}

async function print(name, width, height, pixel, quality) {
  const canvas = createCanvas(width, height), data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    for (let p = 0; p < 3; p++) data[i * 4 + p] = pixel(i, p) * 255;
    data[i * 4 + 3] = 255;
  }
  canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
  await save(name, canvas, quality);
}

async function save(name, canvas, quality) {
  const file = await canvas.encode('webp', quality);
  await fs.writeFile(new URL(`${name}.webp`, OUT), file);
  if (process.env.LOOK) await fs.writeFile(`${process.env.LOOK}/${name}.png`, await canvas.encode('png'));
  console.log(name, `${canvas.width}x${canvas.height}`, Math.round(file.length / 1024), 'KB');
}

const picture = await loadImage(await fs.readFile(new URL('paintings/earth.webp', import.meta.url)));
for (const [name, width, height, quality] of [['earth', WIDTH, HEIGHT, 92], ['earth-small', 480, 270, 84]]) {
  const canvas = createCanvas(width, height);
  canvas.getContext('2d').drawImage(picture, 0, 0, width, height);
  await save(name, canvas, quality);
}

// Only the part with the globe is needed.
const TOP = 1340, DOWN = HEIGHT - TOP;
const paper = createCanvas(WIDTH, DOWN).getContext('2d');
paper.drawImage(picture, 0, -TOP);
const paint = Float32Array.from(paper.getImageData(0, 0, WIDTH, DOWN).data.filter((_, i) => i % 4 < 3), (v) => v / 255);
const inward = (x, y) => RADIUS - Math.hypot(x + 0.5 - X, y + TOP + 0.5 - Y);

// The haze is what the darkest water has more towards the edge than further in: a thin bright band and a wide soft one.
const NEAR = 24, WIDE = 170;
const rows = [];
for (let s = 24; s < 700; s += 12) {
  const found = [];
  for (let x = 0; x < WIDTH; x += 3) {
    const y = Math.round(Y - TOP - Math.sqrt((RADIUS - s) ** 2 - (x - X) ** 2));
    if (y >= 0 && y < DOWN) found.push((y * WIDTH + x) * 3);
  }
  if (found.length < 300) continue;
  rows.push([s, [0, 1, 2].map((p) => found.map((i) => paint[i + p]).sort((a, b) => a - b)[Math.floor(found.length * 0.2)])]);
}
const dusk = (s) => 1 - 0.34 * smooth(300, 900, s);
const haze = [0, 1, 2].map((p) => {
  // Least squares for: near * e^(-s/NEAR) + wide * e^(-s/WIDE) + water * dusk.
  const [m, v] = [[0, 1, 2].map(() => [0, 0, 0]), [0, 0, 0]];
  for (const [s, light] of rows) {
    const parts = [Math.exp(-s / NEAR), Math.exp(-s / WIDE), dusk(s)];
    parts.forEach((a, i) => { v[i] += a * light[p]; parts.forEach((b, j) => { m[i][j] += a * b; }); });
  }
  const det = (a) => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  return [0, 1].map((k) => Math.max(0, det(m.map((row, i) => row.map((a, j) => (j === k ? v[i] : a)))) / det(m)));
});
console.log('haze, near and wide:', haze.map((h) => h.map((v) => v.toFixed(4)).join(' ')).join(' | '));
/** The painting without haze and dusk. Clouds rise above most of the haze: `high` says where they are. */
const without = (high) => {
  const all = new Float32Array(paint.length);
  for (let y = 0, i = 0; y < DOWN; y++) {
    for (let x = 0; x < WIDTH; x++, i++) {
      const s = Math.max(0, inward(x, y)), left = high ? 1 - HIGH * high[i] : 1, near = Math.exp(-s / NEAR) * left, wide = Math.exp(-s / WIDE) * left;
      for (let p = 0; p < 3; p++) all[i * 3 + p] = clamp((paint[i * 3 + p] - haze[p][0] * near - haze[p][1] * wide) / dusk(s));
    }
  }
  return all;
};
const HIGH = 0.85;
const flat = without();
const each = (value) => Float32Array.from({ length: WIDTH * DOWN }, (_, i) => value(flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2], i));

// Water has almost no red, so red shows the clouds. Land has it too: it lies on the right, is dark green, and has sand around it.
const woods = blur(each((r, g, b, i) => (i % WIDTH > 1700 && r > 0.07 && r > b * 0.62 && g > b * 1.02 && r < 0.34 && g < 0.4 ? 1 : 0)), WIDTH, DOWN, 3).map((v) => smooth(0.3, 0.7, v));
const beside = blur(woods, WIDTH, DOWN, 12);
// Small islands and sandbanks, read from the painting by eye: x and y of two corners. All that is not water there is land.
const ISLES = [[1830, 1385, 2260, 1545], [2190, 1530, 2560, 1596], [2430, 1470, 2650, 1520], [2690, 1530, 2990, 1632], [2420, 1640, 2990, 1770], [2160, 1835, 2260, 1890], [2480, 1770, 2600, 1810], [3370, 1720, 3590, 1815], [3450, 1870, 3710, 1975], [2850, 1680, 2960, 1720]];
const isle = blur(each((r, g, b, i) => {
  const x = i % WIDTH, y = Math.floor(i / WIDTH) + TOP;
  return ISLES.some(([x0, y0, x1, y1]) => x > x0 && x < x1 && y > y0 && y < y1) ? 1 : 0;
}), WIDTH, DOWN, 8);
const land = blur(each((r, g, b, i) => Math.max(woods[i], beside[i] > 0.02 && r > b * 0.9 ? 1 : 0)), WIDTH, DOWN, 2).map((v, i) => Math.max(smooth(0.1, 0.45, v), isle[i] * smooth(0.45, 0.7, flat[i * 3] / (flat[i * 3 + 2] || 1))));
const cover = each((r, g, b, i) => {
  const shoal = smooth(0.90, 1.02, g / (b || 1)) * smooth(0.2, 0.4, g);
  return smooth(mix(0.05, 0.42, shoal), mix(0.5, 0.85, shoal), r) * (1 - land[i]) * (1 - smooth(0.0, 0.12, beside[i])) * (1 - isle[i]);
});
const clean = without(cover);
const hidden = blur(cover, WIDTH, DOWN, 5), on = (i) => inward(i % WIDTH, Math.floor(i / WIDTH)) > 20;
// Under the clouds goes on the water around them. Only shallow water has some red.
const shore = blur(land, WIDTH, DOWN, 4);
const water = fill(flat, cover.map((v, i) => (on(i) ? (1 - smooth(0.02, 0.10, Math.max(v, hidden[i]))) * (1 - smooth(0, 0.1, shore[i])) : 0)), WIDTH, DOWN);
const ground = new Float32Array(paint.length);
for (let i = 0; i < cover.length; i++) {
  const [r, g, b] = water.subarray(i * 3, i * 3 + 3), stays = Math.max(land[i], smooth(0, 0.3, shore[i]) * (1 - smooth(0, 0.1, cover[i])));
  [Math.min(r, b * (0.04 + 0.6 * smooth(0.6, 1, g / b))), g, b].forEach((v, p) => { ground[i * 3 + p] = mix(v, flat[i * 3 + p], stays); });
}
// What the clouds must be to give the painting again, already multiplied by how much they cover.
const clouds = new Float32Array(paint.length);
for (let i = 0; i < cover.length; i++) for (let p = 0; p < 3; p++) clouds[i * 3 + p] = clamp(clean[i * 3 + p] - ground[i * 3 + p] * (1 - cover[i]), 0, cover[i]);

/** A layer at a column of the painting and an angle from the edge. */
const sample = (layer, parts, x, angle, p) => {
  const across = (x + 0.5 - X) / RADIUS, deep = Math.sqrt(1 - across * across);
  const y = clamp(Y - TOP - 0.5 - RADIUS * deep * Math.cos(angle), 0, DOWN - 1.001), j = y | 0;
  return mix(layer[(j * WIDTH + x) * parts + p], layer[((j + 1) * WIDTH + x) * parts + p], y - j);
};
/** Where the painting ends, as an angle from the edge. */
const end = Float32Array.from({ length: WIDTH }, (_, x) => Math.acos((Y - HEIGHT + 2) / RADIUS / Math.sqrt(1 - ((x + 0.5 - X) / RADIUS) ** 2)));
function rollOut(layer, parts) {
  const all = new Float32Array(WIDTH * ROWS * 2 * parts);
  // Below the painting goes on what lies higher up on the other side.
  const further = (x, angle, p) => {
    const t = smooth(end[x] - 0.04, end[x], angle);
    return (t < 1 ? sample(layer, parts, x, angle, p) * (1 - t) : 0) + (t > 0 ? sample(layer, parts, WIDTH - 1 - x, angle - 0.23, p) * t : 0);
  };
  for (let y = 0; y < ROWS; y++) {
    const angle = FROM + ((y + 0.5) / ROWS) * LENGTH, t = smooth(FROM + LENGTH - 0.05, FROM + LENGTH, angle);
    for (let x = 0; x < WIDTH; x++) {
      for (let p = 0; p < parts; p++) {
        // It runs into its own mirror image, and that runs into the painting.
        const v = mix(further(x, angle, p), t > 0 ? sample(layer, parts, WIDTH - 1 - x, angle - LENGTH, p) : 0, t);
        all[(y * WIDTH + x) * parts + p] = v;
        all[((y + ROWS) * WIDTH + WIDTH - 1 - x) * parts + p] = v;
      }
    }
  }
  return all;
}
const rolled = rollOut(ground, 3), over = rollOut(cover, 1), white = rollOut(clouds, 3);
await print('earth-ground', WIDTH, ROWS * 2, (i, p) => rolled[i * 3 + p], 88);
await print('earth-clouds', WIDTH, ROWS * 2, (i, p) => white[i * 3 + p], 88);
await print('earth-cover', WIDTH, ROWS * 2, (i) => over[i], 88);
