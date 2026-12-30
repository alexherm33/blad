// Makes the themes Cherry blossom and Summer lake ready to move: the painting itself, sharp in the
// size of a large window, and two maps that say how much every spot of it may move.
//   node build/paintings.mjs blossom lake
// "…-flow" holds the sky (red), the water (green) and the waterfalls (blue), "…-air" what the wind
// moves (red) and where mist hangs (green). Shapes are read from the painting by eye, in parts of
// its width and height. Everything fades towards its edge, so that rocks and roofs stay in place.
import fs from 'node:fs/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const OUT = new URL('../src/renderer/scenes/', import.meta.url);
const [WIDTH, HEIGHT] = [2560, 1440];
const [ACROSS, DOWN] = [1280, 720];
const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));

/** Points make an outline, four numbers an ellipse: its middle, half its width and half its height. */
const PAINTINGS = {
  blossom: {
    sky: {
      edge: 0.008,
      soft: 0.085,
      framed: true,
      in: [[[0.48, -0.1], [1.1, -0.1], [1.1, 0.1], [0.965, 0.105], [0.935, 0.15], [0.925, 0.22], [0.905, 0.27], [0.87, 0.285], [0.855, 0.34], [0.845, 0.4], [0.8, 0.4], [0.78, 0.45], [0.76, 0.47], [0.705, 0.5], [0.66, 0.475], [0.62, 0.465], [0.575, 0.435], [0.53, 0.44], [0.515, 0.4], [0.505, 0.36], [0.476, 0.31], [0.455, 0.35], [0.42, 0.36], [0.41, 0.29], [0.385, 0.27], [0.36, 0.32], [0.31, 0.35], [0.25, 0.34], [0.23, 0.3], [0.26, 0.28], [0.305, 0.29], [0.335, 0.215], [0.36, 0.17], [0.43, 0.13], [0.48, 0.05]]],
      out: [[0.713, 0.422, 0.034, 0.062]],
    },
    water: {
      edge: 0.002,
      soft: 0.012,
      in: [[[0.685, 0.552], [0.735, 0.552], [0.75, 0.562], [0.71, 0.598], [0.7, 0.603], [0.76, 0.61], [0.78, 0.618], [0.775, 0.645], [0.765, 0.66], [0.73, 0.67], [0.725, 0.715], [0.69, 0.73], [0.7, 0.738], [0.8, 0.748], [0.83, 0.755], [0.835, 0.765], [0.815, 0.79], [0.8, 0.815], [0.765, 0.835], [0.78, 0.842], [0.86, 0.848], [0.93, 0.847], [0.95, 0.86], [0.935, 0.9], [0.905, 0.925], [0.93, 0.935], [1.1, 0.955], [1.1, 1.1], [0.705, 1.1], [0.705, 0.985], [0.66, 0.955], [0.62, 0.9], [0.58, 0.935], [0.54, 0.94], [0.5, 0.89], [0.47, 0.9], [0.462, 0.87], [0.468, 0.822], [0.5, 0.815], [0.62, 0.808], [0.65, 0.8], [0.6, 0.785], [0.575, 0.755], [0.555, 0.73], [0.6, 0.725], [0.67, 0.715], [0.66, 0.692], [0.685, 0.685], [0.65, 0.665], [0.72, 0.662], [0.73, 0.655], [0.7, 0.64], [0.66, 0.615], [0.625, 0.595], [0.625, 0.578], [0.71, 0.574]]],
    },
    falls: {
      soft: 0.005,
      in: [
        [[0.434, 0.473], [0.448, 0.473], [0.459, 0.63], [0.441, 0.635]],
        [[0.553, 0.572], [0.563, 0.575], [0.576, 0.68], [0.562, 0.685], [0.557, 0.62]],
        [[0.91, 0.634], [0.938, 0.634], [0.934, 0.68], [0.929, 0.8], [0.891, 0.8], [0.896, 0.7]],
        [[0.46, 0.895], [0.477, 0.901], [0.487, 0.94], [0.493, 1.1], [0.464, 1.1], [0.462, 0.94]],
      ],
    },
    wind: {
      soft: 0.03,
      in: [
        [[-0.1, -0.1], [0.5, -0.1], [0.49, 0.1], [0.43, 0.15], [0.36, 0.19], [0.345, 0.23], [0.31, 0.3], [0.25, 0.29], [0.14, 0.26], [0.02, 0.24], [0.06, 0.12], [-0.1, 0.1]],
        [0.375, 0.6, 0.085, 0.1], [0.09, 0.9, 0.11, 0.12], [0.05, 0.6, 0.07, 0.08], [0.985, 0.43, 0.05, 0.09], [0.62, 0.95, 0.07, 0.07], [0.27, 0.54, 0.06, 0.08], [0.43, 0.78, 0.05, 0.09], [0.985, 0.87, 0.04, 0.07],
      ],
      out: [[[0.16, 0.56], [0.21, 0.56], [0.38, 0.64], [0.38, 0.76], [0.16, 0.66]], [[0.12, 0.8], [0.25, 0.85], [0.25, 1.1], [0.18, 1.1], [0.15, 0.93]]],
    },
    mist: { soft: 0.045, in: [[0.27, 0.42, 0.06, 0.06], [0.39, 0.415, 0.05, 0.05], [0.35, 0.52, 0.05, 0.05], [0.47, 0.67, 0.07, 0.07], [0.6, 0.7, 0.08, 0.05], [0.81, 0.725, 0.06, 0.05], [0.94, 0.8, 0.09, 0.07], [0.88, 0.41, 0.09, 0.05], [0.98, 0.33, 0.06, 0.06], [0.64, 0.51, 0.12, 0.05]] },
  },
  lake: {
    sky: {
      edge: 0.008,
      soft: 0.085,
      framed: true,
      in: [[[0.56, -0.1], [1.1, -0.1], [1.1, 0.07], [0.965, 0.04], [0.91, 0.07], [0.9, 0.14], [0.885, 0.19], [0.845, 0.18], [0.8, 0.19], [0.77, 0.145], [0.74, 0.16], [0.715, 0.22], [0.7, 0.28], [0.68, 0.31], [0.67, 0.34], [0.62, 0.35], [0.59, 0.38], [0.555, 0.36], [0.53, 0.3], [0.505, 0.31], [0.48, 0.36], [0.43, 0.345], [0.39, 0.37], [0.36, 0.34], [0.345, 0.28], [0.32, 0.265], [0.29, 0.29], [0.27, 0.3], [0.22, 0.3], [0.19, 0.26], [0.27, 0.26], [0.35, 0.23], [0.375, 0.16], [0.49, 0.18], [0.51, 0.1]]],
    },
    water: {
      edge: 0.002,
      soft: 0.012,
      in: [[[0.522, 0.665], [0.58, 0.66], [0.585, 0.69], [0.6, 0.703], [0.69, 0.707], [0.69, 0.728], [0.76, 0.738], [0.83, 0.748], [0.92, 0.758], [1.1, 0.768], [1.1, 1.1], [0.45, 1.1], [0.445, 0.93], [0.42, 0.9], [0.35, 0.885], [0.35, 0.87], [0.3, 0.84], [0.35, 0.83], [0.36, 0.818], [0.42, 0.823], [0.44, 0.795], [0.49, 0.793], [0.55, 0.785], [0.545, 0.75], [0.522, 0.74]]],
      out: [[0.36, 0.848, 0.026, 0.016], [0.4, 0.85, 0.028, 0.016], [0.476, 0.872, 0.038, 0.024], [0.488, 0.96, 0.028, 0.017], [0.535, 0.952, 0.026, 0.017], [0.565, 0.97, 0.024, 0.014], [0.593, 0.957, 0.026, 0.017], [0.507, 0.985, 0.034, 0.022], [0.735, 0.79, 0.036, 0.013], [0.935, 0.768, 0.042, 0.013], [0.98, 0.872, 0.034, 0.024]],
    },
    falls: {
      soft: 0.005,
      in: [
        [[0.134, 0.35], [0.157, 0.35], [0.165, 0.42], [0.168, 0.55], [0.136, 0.55], [0.135, 0.42]],
        [[0.271, 0.472], [0.291, 0.472], [0.303, 0.55], [0.309, 0.66], [0.275, 0.66], [0.274, 0.55]],
      ],
    },
    wind: {
      soft: 0.03,
      in: [
        [[-0.1, -0.1], [0.6, -0.1], [0.57, 0.06], [0.52, 0.19], [0.42, 0.18], [0.36, 0.25], [0.26, 0.28], [0.08, 0.25], [0.12, 0.14], [0.05, 0.05], [-0.1, 0.05]],
        [0.09, 0.5, 0.09, 0.1], [0.985, 0.37, 0.05, 0.12], [0.72, 0.47, 0.07, 0.11], [0.775, 0.53, 0.05, 0.07], [0.41, 0.57, 0.04, 0.05], [0.07, 0.8, 0.09, 0.14], [0.33, 0.91, 0.05, 0.08], [0.41, 0.95, 0.06, 0.07], [0.96, 0.6, 0.06, 0.08], [0.83, 0.28, 0.04, 0.08],
      ],
      out: [[[0.098, 0.66], [0.28, 0.66], [0.28, 0.82], [0.13, 0.85], [0.098, 0.85]]],
    },
    mist: { soft: 0.045, in: [[0.2, 0.53, 0.07, 0.05], [0.29, 0.63, 0.06, 0.05], [0.25, 0.39, 0.07, 0.04], [0.38, 0.43, 0.06, 0.05], [0.62, 0.44, 0.09, 0.05], [0.36, 0.6, 0.05, 0.05], [0.77, 0.36, 0.05, 0.05], [0.55, 0.5, 0.1, 0.05]] },
  },
};

/** Larger without getting blurred: every point is weighed from 6 by 6 others (Lanczos), then made a little crisper. */
function enlarge(from, width, height) {
  const kernel = (x) => (x === 0 ? 1 : Math.abs(x) >= 3 ? 0 : (3 * Math.sin(Math.PI * x) * Math.sin((Math.PI * x) / 3)) / (Math.PI * x) ** 2);
  const stretch = (data, count, lines, to, at) => {
    const all = new Float32Array(to * lines * 3);
    for (let i = 0; i < to; i++) {
      const middle = ((i + 0.5) * count) / to - 0.5, first = Math.floor(middle) - 2;
      const weights = Array.from({ length: 6 }, (_, k) => kernel(middle - first - k));
      const sum = weights.reduce((a, b) => a + b);
      for (let line = 0; line < lines; line++) for (let p = 0; p < 3; p++) {
        let value = 0;
        for (let k = 0; k < 6; k++) value += data[at(clamp(first + k, 0, count - 1), line) + p] * weights[k];
        all[(line * to + i) * 3 + p] = value / sum;
      }
    }
    return all;
  };
  // Both times the lines become columns, so the picture ends upright again.
  const wide = stretch(from.data, from.width, from.height, width, (i, line) => (line * from.width + i) * 4);
  const tall = stretch(wide, from.height, width, height, (i, line) => (i * width + line) * 3);
  const all = new Uint8ClampedArray(width * height * 4);
  const value = (x, y, p) => tall[(clamp(x, 0, width - 1) * height + clamp(y, 0, height - 1)) * 3 + p];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    for (let p = 0; p < 3; p++) {
      const here = value(x, y, p);
      all[i + p] = here + 0.45 * (here - (value(x - 1, y, p) + value(x + 1, y, p) + value(x, y - 1, p) + value(x, y + 1, p)) / 4);
    }
    all[i + 3] = 255;
  }
  return all;
}

/**
 * How much a spot may move: nothing up to `edge` from the outline, everything from `soft` further in.
 * What moves less far than it is from the outline can never drag along what is outside. With `framed`
 * the sides of the painting are an outline too.
 */
function strength({ edge = 0, soft, framed = false, in: shapes, out = [] }) {
  const canvas = createCanvas(ACROSS, DOWN), ink = canvas.getContext('2d');
  for (const [all, colour] of [[shapes, '#fff'], [out, '#000']]) {
    ink.fillStyle = colour;
    for (const shape of all) {
      ink.beginPath();
      if (Array.isArray(shape[0])) for (const [x, y] of shape) ink.lineTo(x * ACROSS, y * DOWN);
      else ink.ellipse(shape[0] * ACROSS, shape[1] * DOWN, shape[2] * ACROSS, shape[3] * DOWN, 0, 0, 7);
      ink.fill();
    }
  }
  const { data } = ink.getImageData(0, 0, ACROSS, DOWN);
  // The distance to the outline, found by passing it on from spot to spot, there and back.
  const far = new Float32Array(ACROSS * DOWN);
  for (let i = 0; i < far.length; i++) far[i] = data[i * 4] > 127 && data[i * 4 + 3] > 127 ? 1e6 : 0;
  const beyond = framed ? 0 : 1e6;
  const pass = (x, y, way) => {
    const i = y * ACROSS + x;
    for (const [dx, dy, step] of [[-1, 0, 1], [0, -1, 1], [-1, -1, Math.SQRT2], [1, -1, Math.SQRT2]]) {
      const [a, b] = [x + dx * way, y + dy * way];
      const other = a < 0 || b < 0 || a >= ACROSS || b >= DOWN ? beyond : far[b * ACROSS + a];
      far[i] = Math.min(far[i], other + step);
    }
  };
  for (let y = 0; y < DOWN; y++) for (let x = 0; x < ACROSS; x++) pass(x, y, 1);
  for (let y = DOWN - 1; y >= 0; y--) for (let x = ACROSS - 1; x >= 0; x--) pass(x, y, -1);
  const values = far.map((d) => { const t = clamp((d / ACROSS - edge) / soft); return t * t * (3 - 2 * t); });
  return blur(values, Math.round((soft * ACROSS) / 12));
}

/** Without creases where two outlines are equally far. */
function blur(values, reach) {
  if (reach < 1) return values;
  for (const [step, line, count, lines] of [[1, ACROSS, ACROSS, DOWN], [ACROSS, 1, DOWN, ACROSS]]) {
    const next = new Float32Array(values.length);
    for (let l = 0; l < lines; l++) {
      const at = (i) => values[l * line + clamp(i, 0, count - 1) * step];
      let sum = 0;
      for (let i = -reach; i <= reach; i++) sum += at(i);
      for (let i = 0; i < count; i++) {
        next[l * line + i * step] = sum / (reach * 2 + 1);
        sum += at(i + reach + 1) - at(i - reach);
      }
    }
    values = next;
  }
  return values;
}

async function write(name, canvas, quality) {
  const file = await canvas.encode('webp', quality);
  await fs.writeFile(new URL(`${name}.webp`, OUT), file);
  console.log(name, `${canvas.width}x${canvas.height}`, `${Math.round(file.length / 1024)} KB`);
}

for (const name of process.argv.slice(2)) {
  const { sky, water, falls, wind, mist } = PAINTINGS[name];
  const image = await loadImage(await fs.readFile(new URL(`paintings/${name}.png`, import.meta.url)));
  const source = createCanvas(image.width, image.height);
  source.getContext('2d').drawImage(image, 0, 0);
  const large = createCanvas(WIDTH, HEIGHT), pen = large.getContext('2d');
  const picture = pen.createImageData(WIDTH, HEIGHT);
  picture.data.set(enlarge(source.getContext('2d').getImageData(0, 0, image.width, image.height), WIDTH, HEIGHT));
  pen.putImageData(picture, 0, 0);
  await write(name, large, 92);
  const small = createCanvas(480, 270);
  small.getContext('2d').drawImage(image, 0, 0, 480, 270);
  await write(`${name}-small`, small, 84);
  for (const [map, parts] of [['flow', [sky, water, falls]], ['air', [wind, mist]]]) {
    const layers = parts.map(strength);
    const canvas = createCanvas(ACROSS, DOWN), ink = canvas.getContext('2d');
    const sheet = ink.createImageData(ACROSS, DOWN);
    for (let i = 0; i < ACROSS * DOWN; i++) {
      layers.forEach((layer, p) => (sheet.data[i * 4 + p] = Math.round(layer[i] * 255)));
      sheet.data[i * 4 + 3] = 255;
    }
    ink.putImageData(sheet, 0, 0);
    await write(`${name}-${map}`, canvas, 95);
  }
}
