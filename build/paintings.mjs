// Makes the themes Cherry blossom, Summer lake and Old town ready to move: the painting itself, small
// enough to come with the app, and two maps that say how much every spot of it may move.
//   node build/paintings.mjs blossom lake town
// "…-flow" holds the sky (red), the water (green) and the waterfalls (blue), "…-air" what the wind
// moves (red), where mist hangs (green) and where the shadow of leaves plays (blue). Shapes are read
// from the painting by eye, in parts of its width and height. With `like`, only what has the colour of
// the sky or of plants counts inside them, for ivy on a timber wall. Everything fades towards its edge,
// so that rocks and roofs stay in place.
import fs from 'node:fs/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const OUT = new URL('../src/renderer/scenes/', import.meta.url);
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
  town: {
    sky: { edge: 0.008, soft: 0.06, framed: true, like: 'sky', in: [[[0.14, 0.2], [0.24, 0.18], [0.3, 0.13], [0.43, 0.11], [0.46, -0.1], [0.78, -0.1], [0.7, 0.3], [0.5, 0.45], [0.2, 0.52], [0.14, 0.4]]] },
    water: {
      edge: 0.002,
      soft: 0.012,
      in: [[[0.252, 0.654], [0.3, 0.656], [0.345, 0.664], [0.378, 0.676], [0.393, 0.69], [0.403, 0.722], [0.43, 0.744], [0.426, 0.775], [0.413, 0.8], [0.405, 0.78], [0.372, 0.788], [0.368, 0.85], [0.376, 0.868], [0.364, 0.915], [0.35, 0.952], [0.342, 0.962], [0.336, 0.946], [0.318, 0.934], [0.295, 0.936], [0.281, 0.955], [0.278, 1.1], [-0.1, 1.1], [-0.1, 0.832], [0.045, 0.828], [0.06, 0.812], [0.09, 0.81], [0.1, 0.799], [0.118, 0.795], [0.135, 0.785], [0.15, 0.768], [0.18, 0.751], [0.2, 0.742], [0.222, 0.726], [0.242, 0.718], [0.265, 0.708], [0.275, 0.7], [0.262, 0.686], [0.252, 0.672]]],
    },
    wind: [
      {
        soft: 0.03,
        in: [[[-0.1, -0.1], [0.5, -0.1], [0.475, 0.07], [0.42, 0.12], [0.36, 0.14], [0.29, 0.18], [0.21, 0.22], [0.17, 0.23], [0.05, 0.27], [-0.1, 0.27]]],
        out: [[[0.1, 0.135], [0.15, 0.26], [0.045, 0.26], [0.03, 0.29], [0.03, 0.24], [0.075, 0.215]], [[-0.1, -0.1], [0.07, -0.1], [0.06, 0.03], [0.02, 0.1], [-0.1, 0.17]]],
      },
      {
        soft: 0.009,
        share: 0.6,
        like: 'plants',
        in: [
          // Ivy and flowers on the houses.
          [[0.815, 0.22], [1.1, 0.22], [1.1, 0.53], [0.96, 0.53], [0.9, 0.44], [0.86, 0.64], [0.815, 0.5]], [[0.7, 0.33], [0.8, 0.33], [0.8, 0.43], [0.7, 0.43]], [[0.605, 0.28], [0.71, 0.28], [0.71, 0.36], [0.605, 0.36]], [[0.61, 0.44], [0.665, 0.44], [0.665, 0.48], [0.61, 0.48]], [[0.495, 0.435], [0.56, 0.435], [0.56, 0.485], [0.495, 0.485]], [[0.595, 0.49], [0.637, 0.49], [0.637, 0.65], [0.595, 0.65]], [[0.71, 0.46], [0.737, 0.46], [0.737, 0.63], [0.71, 0.63]], [[0.77, 0.61], [0.84, 0.61], [0.84, 0.71], [0.77, 0.71]],
          // Pots along the street.
          [[0.49, 0.53], [0.6, 0.6], [0.7, 0.6], [0.74, 0.64], [0.74, 0.7], [0.6, 0.67], [0.49, 0.62]], [[0.78, 0.7], [0.87, 0.7], [0.87, 0.8], [0.78, 0.81]], [[0.905, 0.69], [1.1, 0.69], [1.1, 0.89], [0.905, 0.87]],
          // The bridge, the tower and the hill.
          [[0.08, 0.35], [0.185, 0.35], [0.185, 0.54], [0.08, 0.54]], [[-0.1, 0.5], [0.105, 0.5], [0.105, 0.59], [-0.1, 0.62]], [[0.15, 0.525], [0.185, 0.525], [0.185, 0.57], [0.15, 0.57]], [[0.205, 0.52], [0.25, 0.52], [0.25, 0.56], [0.205, 0.56]], [[0.38, 0.52], [0.425, 0.52], [0.425, 0.56], [0.38, 0.56]], [[0.46, 0.55], [0.49, 0.55], [0.49, 0.585], [0.46, 0.585]], [[0.155, 0.585], [0.21, 0.585], [0.21, 0.74], [0.18, 0.74]], [[0.415, 0.6], [0.44, 0.6], [0.44, 0.74], [0.415, 0.74]], [[0.22, 0.64], [0.255, 0.64], [0.255, 0.7], [0.22, 0.7]], [[0.2, 0.33], [0.51, 0.33], [0.49, 0.54], [0.2, 0.54]], [[-0.1, 0.7], [0.03, 0.72], [0.03, 0.78], [-0.1, 0.78]],
        ],
      },
      // Hydrangeas and daisies have colours of their own.
      { soft: 0.009, share: 0.5, in: [[0.835, 0.752, 0.028, 0.034], [0.978, 0.735, 0.02, 0.035], [0.94, 0.825, 0.028, 0.034], [0.667, 0.67, 0.012, 0.012]] },
    ],
    shade: { soft: 0.06, in: [[[0.53, 0.66], [0.6, 0.66], [0.7, 0.75], [0.8, 0.88], [0.86, 1.1], [0.47, 1.1], [0.5, 0.9], [0.54, 0.78]]] },
  },
};

/** What counts with `like`. The sky is blue or as white as a cloud, plants are green or have bright red flowers. */
const COLOURS = {
  sky: (r, g, b) => b > 125 && b > r - 4 && b > g - 6 && r + g + b > 375,
  plants: (r, g, b) => (g > 45 && g > b * 1.3 && g > r * 0.93) || (r > 130 && r > g * 2 && r > b * 1.6),
};

/**
 * How much a spot may move: nothing up to `edge` from the outline, everything from `soft` further in.
 * What moves less far than it is from the outline can never drag along what is outside. With `framed`
 * the sides of the painting are an outline too.
 */
function strength({ edge = 0, soft, framed = false, like, share = 1, in: shapes, out = [] }, image) {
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
  const inside = Uint8Array.from({ length: ACROSS * DOWN }, (_, i) => data[i * 4] > 127 && data[i * 4 + 3] > 127);
  if (like) {
    const colours = createCanvas(ACROSS, DOWN), pen = colours.getContext('2d');
    pen.drawImage(image, 0, 0, ACROSS, DOWN);
    const { data: seen } = pen.getImageData(0, 0, ACROSS, DOWN);
    // Averaged over a few spots: a dark gap between two leaves belongs to the plant.
    const counted = blur(Float32Array.from(inside, (_, i) => Number(COLOURS[like](...seen.subarray(i * 4, i * 4 + 3)))), like === 'plants' ? 2 : 1);
    for (let i = 0; i < inside.length; i++) inside[i] &&= counted[i] > 0.45;
  }
  // The distance to the outline, found by passing it on from spot to spot, there and back.
  const far = new Float32Array(ACROSS * DOWN);
  for (let i = 0; i < far.length; i++) far[i] = inside[i] ? 1e6 : 0;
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
  const values = far.map((d) => { const t = clamp((d / ACROSS - edge) / soft); return share * t * t * (3 - 2 * t); });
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
  const { sky, water, falls, wind, mist, shade } = PAINTINGS[name];
  const image = await loadImage(await fs.readFile(new URL(`paintings/${name}.webp`, import.meta.url)));
  const large = createCanvas(image.width, image.height);
  large.getContext('2d').drawImage(image, 0, 0);
  await write(name, large, 92);
  const small = createCanvas(480, 270);
  small.getContext('2d').imageSmoothingQuality = 'high';
  small.getContext('2d').drawImage(image, 0, 0, 480, 270);
  await write(`${name}-small`, small, 84);
  for (const [map, parts] of [['flow', [sky, water, falls]], ['air', [wind, mist, shade]]]) {
    // A part can be made of several, of which the strongest counts. One that isn't there never moves.
    const layers = parts.map((part) => [part ?? []].flat().map((one) => strength(one, image)).reduce((all, one) => all.map((value, i) => Math.max(value, one[i])), new Float32Array(ACROSS * DOWN)));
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
