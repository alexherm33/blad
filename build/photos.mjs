// Cuts the photo of the theme Mountains and the paintings of Northern lights and Golden Gate into layers, so that clouds,
// light and water can move while the land stands still. The README next to each says who made it.
//   node build/photos.mjs mountains aurora bay
//   node build/photos.mjs noise                             the spots that waves and mist are made of
//   node build/photos.mjs still-mountains still-aurora      a photo of the moving view, for where it can't move
// "…-land" is the photo itself, "…-sky" and "mountains-fog" are what moves behind and in front of
// it, also where the land hid it, and "…-map" says which part of the photo is what.
import fs from 'node:fs/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const OUT = new URL('../src/renderer/scenes/', import.meta.url);
/** The size of the layers, which develop() sets: a larger picture gives larger ones. */
let [WIDTH, HEIGHT] = [2560, 1440];
const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Lines are read from the whole photo by eye, in parts of its width and height, and made exact below. */
const PHOTOS = {
  mountains: {
    file: 'photos/mountains.webp',
    width: 3840,
    top: 0,
    /** Below this line there is nothing but cloud. */
    shore: [[0, 0.7], [0.05, 0.69], [0.15, 0.672], [0.25, 0.668], [0.3, 0.68], [0.38, 0.702], [0.42, 0.722], [0.5, 0.736], [0.55, 0.727], [0.6, 0.717], [0.66, 0.702], [1, 0.702]],
    ridge: [[0, 0.367], [0.01, 0.365], [0.02, 0.353], [0.03, 0.342], [0.04, 0.338], [0.06, 0.335], [0.07, 0.331], [0.08, 0.323], [0.09, 0.311], [0.1, 0.3], [0.106, 0.298], [0.112, 0.302], [0.118, 0.308], [0.124, 0.304], [0.135, 0.301], [0.145, 0.296], [0.16, 0.296], [0.17, 0.291], [0.18, 0.294], [0.19, 0.296],
      [0.2, 0.299], [0.21, 0.311], [0.22, 0.324], [0.23, 0.338], [0.24, 0.346], [0.25, 0.351], [0.262, 0.353], [0.27, 0.36], [0.28, 0.366], [0.3, 0.372], [0.32, 0.38], [0.34, 0.387], [0.36, 0.394], [0.369, 0.396], [0.38, 0.389], [0.39, 0.377], [0.4, 0.372], [0.412, 0.371], [0.418, 0.364], [0.423, 0.361], [0.43, 0.365],
      [0.44, 0.381], [0.45, 0.399], [0.452, 0.4], [0.46, 0.393], [0.47, 0.371], [0.478, 0.363], [0.485, 0.365], [0.49, 0.371], [0.5, 0.38], [0.51, 0.385], [0.515, 0.393], [0.518, 0.403], [0.525, 0.415], [0.535, 0.423], [0.541, 0.427], [0.545, 0.401], [0.555, 0.389], [0.56, 0.381], [0.565, 0.361], [0.574, 0.349], [0.58, 0.355],
      [0.59, 0.356], [0.6, 0.351], [0.61, 0.349], [0.617, 0.345], [0.62, 0.333], [0.627, 0.329], [0.633, 0.337], [0.638, 0.336], [0.645, 0.325], [0.655, 0.319], [0.662, 0.314], [0.67, 0.319], [0.675, 0.328], [0.685, 0.329], [0.69, 0.336], [0.7, 0.34], [0.715, 0.339], [0.722, 0.333], [0.73, 0.326], [0.737, 0.319], [0.743, 0.319],
      [0.752, 0.308], [0.76, 0.311], [0.77, 0.307], [0.782, 0.303], [0.8, 0.304], [0.815, 0.309], [0.83, 0.316], [0.84, 0.317], [0.85, 0.313], [0.86, 0.307], [0.875, 0.298], [0.885, 0.293], [0.895, 0.293], [0.905, 0.296], [0.915, 0.304], [0.925, 0.313], [0.93, 0.321], [0.937, 0.332], [0.943, 0.339], [0.95, 0.365], [0.96, 0.374], [0.97, 0.389], [0.98, 0.405], [0.985, 0.409], [1, 0.413]],
  },
  bay: { file: 'paintings/bay.webp', width: 3840, top: 0 },
  aurora: {
    file: 'paintings/aurora.webp',
    width: 3840,
    top: 0,
    shore: 0.6826,
    ridge: [[0, 0.352], [0.015, 0.362], [0.04, 0.372], [0.06, 0.395], [0.085, 0.41], [0.1, 0.402], [0.12, 0.403], [0.15, 0.385], [0.18, 0.385], [0.2, 0.373], [0.215, 0.374], [0.24, 0.35], [0.25, 0.338], [0.275, 0.322], [0.285, 0.3], [0.295, 0.285], [0.305, 0.262], [0.312, 0.241], [0.32, 0.255], [0.33, 0.275],
      [0.345, 0.29], [0.36, 0.325], [0.375, 0.34], [0.39, 0.35], [0.405, 0.351], [0.42, 0.375], [0.44, 0.415], [0.455, 0.43], [0.47, 0.438], [0.5, 0.452], [0.51, 0.47], [0.52, 0.495], [0.535, 0.513], [0.557, 0.502], [0.575, 0.503], [0.59, 0.52], [0.6, 0.527], [0.605, 0.54], [0.62, 0.557], [0.63, 0.556], [0.64, 0.562],
      [0.66, 0.55], [0.678, 0.53], [0.7, 0.54], [0.715, 0.533], [0.722, 0.537], [0.738, 0.525], [0.75, 0.533], [0.765, 0.557], [0.782, 0.552], [0.8, 0.57], [0.82, 0.573], [0.86, 0.574], [0.872, 0.56], [0.883, 0.55], [0.9, 0.56], [0.92, 0.564], [0.935, 0.557], [0.945, 0.557], [0.958, 0.548], [0.975, 0.556], [1, 0.566]],
    /** What lies still in the water: the rocks with snow, and a floe. */
    still: [
      [[-0.1, 0.752], [0.01, 0.759], [0.04, 0.755], [0.06, 0.766], [0.09, 0.779], [0.11, 0.791], [0.13, 0.818], [0.15, 0.819], [0.167, 0.832], [0.187, 0.852], [0.195, 0.88], [0.192, 0.907], [0.17, 0.913], [0.196, 0.922], [0.207, 0.935], [0.203, 0.944], [0.235, 0.948], [0.245, 0.935], [0.26, 0.932], [0.29, 0.942], [0.312, 0.957], [0.328, 0.985], [0.333, 1.1], [-0.1, 1.1]],
      [[0.19, 0.884], [0.2, 0.868], [0.25, 0.865], [0.281, 0.877], [0.281, 0.889], [0.25, 0.902], [0.2, 0.896]],
    ],
  },
};

/** The photo in the shape of a window, as numbers from 0 to 1. */
async function develop(name) {
  const image = await loadImage(await fs.readFile(new URL(PHOTOS[name].file, import.meta.url)));
  [WIDTH, HEIGHT] = [PHOTOS[name].width, (PHOTOS[name].width * 9) / 16];
  const share = (image.width * HEIGHT) / WIDTH / image.height;
  const canvas = createCanvas(WIDTH, HEIGHT), ink = canvas.getContext('2d');
  ink.imageSmoothingQuality = 'high';
  ink.drawImage(image, 0, PHOTOS[name].top * image.height, image.width, share * image.height, 0, 0, WIDTH, HEIGHT);
  const bytes = ink.getImageData(0, 0, WIDTH, HEIGHT).data;
  const photo = new Float32Array(WIDTH * HEIGHT * 3);
  for (let i = 0; i < WIDTH * HEIGHT; i++) for (let part = 0; part < 3; part++) photo[i * 3 + part] = bytes[i * 4 + part] / 255;
  return { photo, down: (y) => ((y - PHOTOS[name].top) / share) * HEIGHT };
}

const along = (points, x) => {
  const next = Math.max(1, points.findIndex(([at]) => at >= x));
  const [[ax, ay], [bx, by]] = [points[next - 1], points[next]];
  return mix(ay, by, clamp((x - ax) / (bx - ax)));
};

/** The exact line between sky and land: close to the rough one, where the colour first changes
 * by more than `soft`, as it does at the edge of a cloud. */
function findRidge(photo, rough, reach, soft) {
  const side = reach * 2 + 1;
  const cost = new Float32Array(WIDTH * side), from = new Int8Array(WIDTH * side);
  const colour = (x, y, part) => photo[(clamp(y, 0, HEIGHT - 1) * WIDTH + x) * 3 + part];
  for (let x = 0; x < WIDTH; x++) {
    const middle = Math.round(rough(x));
    let higher = 0;
    const past = [];
    for (let k = 0; k < side; k++) {
      const y = middle + k - reach;
      let change = 0;
      for (let part = 0; part < 3; part++) {
        let [above, below] = [0, 0];
        for (let d = 1; d <= 4; d++) { above += colour(x, y - d, part); below += colour(x, y + d - 1, part); }
        change += Math.abs(above - below) / 4;
      }
      let best = Infinity;
      if (x === 0) best = 0;
      else {
        const shift = middle - Math.round(rough(x - 1));
        for (let step = -6; step <= 6; step++) {
          const k0 = k + shift + step;
          if (k0 < 0 || k0 >= side) continue;
          const total = cost[(x - 1) * side + k0] + Math.abs(step) * 0.035;
          if (total < best) { best = total; from[x * side + k] = step; }
        }
      }
      // Rocks and snow have edges too. An edge higher up means that this is not the sky's.
      past.push(change);
      if (k >= 5) higher = Math.max(higher, past[k - 5]);
      cost[x * side + k] = best - Math.min(change, 0.35) + 2.2 * Math.max(0, Math.min(higher, 0.35) - soft) + Math.abs(k - reach) * 0.0012;
    }
  }
  const ridge = new Float32Array(WIDTH);
  let k = 0;
  for (let i = 1; i < side; i++) if (cost[(WIDTH - 1) * side + i] < cost[(WIDTH - 1) * side + k]) k = i;
  for (let x = WIDTH - 1; x >= 0; x--) {
    const middle = Math.round(rough(x));
    ridge[x] = middle + k - reach;
    if (x > 0) k = clamp(k + middle - Math.round(rough(x - 1)) + from[x * side + k], 0, side - 1);
  }
  return ridge;
}

/** Fill the holes of a layer with what is around them, softer the further from the edge. */
function fill(layer, holes, width, height) {
  if (width < 4 || height < 4) {
    const sum = [0, 0, 0, 0];
    for (let i = 0; i < width * height; i++) { for (let p = 0; p < 3; p++) sum[p] += layer[i * 3 + p] * holes[i]; sum[3] += holes[i]; }
    const all = new Float32Array(width * height * 3);
    for (let i = 0; i < width * height; i++) for (let p = 0; p < 3; p++) all[i * 3 + p] = sum[p] / (sum[3] || 1);
    return all;
  }
  const w = Math.ceil(width / 2), h = Math.ceil(height / 2);
  const small = new Float32Array(w * h * 3), known = new Float32Array(w * h);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x, j = (y >> 1) * w + (x >> 1);
      known[j] += holes[i];
      for (let p = 0; p < 3; p++) small[j * 3 + p] += layer[i * 3 + p] * holes[i];
    }
  }
  for (let j = 0; j < w * h; j++) { for (let p = 0; p < 3; p++) small[j * 3 + p] /= known[j] || 1; known[j] = Math.min(1, known[j]); }
  const under = fill(small, known, w, h);
  const all = new Float32Array(layer.length);
  for (let y = 0; y < height; y++) {
    const gy = clamp(y / 2 - 0.25, 0, h - 1.001), yi = gy | 0, v = gy - yi;
    for (let x = 0; x < width; x++) {
      const gx = clamp(x / 2 - 0.25, 0, w - 1.001), xi = gx | 0, u = gx - xi, j = yi * w + xi, i = y * width + x;
      for (let p = 0; p < 3; p++) {
        const soft = mix(mix(under[j * 3 + p], under[(j + 1) * 3 + p], u), mix(under[(j + w) * 3 + p], under[(j + w + 1) * 3 + p], u), v);
        all[i * 3 + p] = mix(soft, layer[i * 3 + p], holes[i]);
      }
    }
  }
  return all;
}

function blur(values, width, height, radius, parts = 1) {
  let from = values;
  for (let round = 0; round < 2; round++) {
    for (const [step, count, lines, next] of [[1, width, height, width], [width, height, width, 1]]) {
      const to = new Float32Array(from.length);
      for (let line = 0; line < lines; line++) {
        for (let part = 0; part < parts; part++) {
          const at = (i) => (line * next + clamp(i, 0, count - 1) * step) * parts + part;
          let sum = 0;
          for (let i = -radius; i <= radius; i++) sum += from[at(i)];
          for (let i = 0; i < count; i++) { to[at(i)] = sum / (radius * 2 + 1); sum += from[at(i + radius + 1)] - from[at(i - radius)]; }
        }
      }
      from = to;
    }
  }
  return from;
}

async function print(name, layer, width, height, quality, toWidth = width, toHeight = height) {
  const canvas = createCanvas(width, height), ink = canvas.getContext('2d');
  const picture = ink.createImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    for (let p = 0; p < 3; p++) picture.data[i * 4 + p] = Math.round(clamp(layer[i * 3 + p]) * 255);
    picture.data[i * 4 + 3] = 255;
  }
  ink.putImageData(picture, 0, 0);
  const paper = createCanvas(toWidth, toHeight), pen = paper.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(canvas, 0, 0, toWidth, toHeight);
  const file = await paper.encode('webp', quality);
  if (!name.startsWith('check-')) await fs.writeFile(new URL(`${name}.webp`, OUT), file);
  console.log(name, `${toWidth}x${toHeight}`, `${Math.round(file.length / 1024)} KB`);
  if (process.env.LOOK) await fs.writeFile(`${process.env.LOOK}/${name}.png`, await paper.encode('png'));
}

/** Let the left and the right side of a layer run into each other, so that it can go round. */
function goRound(layer, width, height, overlap) {
  const period = width - overlap;
  const round = new Float32Array(period * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < period; x++) {
      const t = x < overlap ? smooth(0, 1, x / overlap) : 1;
      for (let p = 0; p < 3; p++) {
        const here = layer[(y * width + x) * 3 + p];
        round[(y * period + x) * 3 + p] = t === 1 ? here : mix(layer[(y * width + x + period) * 3 + p], here, t);
      }
    }
  }
  return [round, period];
}

/** The clouds are soft in the photo. More light and shade in them, large and small, gives them shape. */
function shape(photo) {
  const [large, small] = [blur(photo, WIDTH, HEIGHT, 225, 3), blur(photo, WIDTH, HEIGHT, 27, 3)];
  return photo.map((value, i) => clamp(large[i] + (small[i] - large[i]) * 1.5 + (value - small[i]) * 2.4));
}

async function cutMountains() {
  const { photo, down } = await develop('mountains');
  const ridge = findRidge(photo, (x) => down(along(PHOTOS.mountains.ridge, x / WIDTH)), 26, 0.07);
  const sky = new Float32Array(WIDTH * HEIGHT), fog = new Float32Array(WIDTH * HEIGHT);
  const shore = (x) => down(along(PHOTOS.mountains.shore, x / WIDTH));
  const map = new Float32Array(WIDTH * HEIGHT * 3);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = y * WIDTH + x;
      sky[i] = y < ridge[x] - 9 ? 1 : 0;
      fog[i] = y > shore(x) + 70 ? 1 : 0;
      map[i * 3] = clamp(ridge[x] - y + 0.5);
    }
  }
  const [softMap] = [blur(map, WIDTH, HEIGHT, 1, 3)];
  if (process.env.LOOK) {
    const check = photo.slice();
    for (let x = 0; x < WIDTH; x++) for (let d = 0; d < 2; d++) check.set([1, 0, 0], ((ridge[x] + d) * WIDTH + x) * 3);
    await print('check-mountains', check, WIDTH, HEIGHT, 90);
  }
  await print('mountains-land', photo, WIDTH, HEIGHT, 92);
  await print('mountains-map', softMap, WIDTH, HEIGHT, 100);
  const top = Math.ceil(down(0.47)), low = Math.floor(down(0.64));
  const [skyRound, period] = goRound(fill(photo, sky, WIDTH, HEIGHT).subarray(0, WIDTH * top * 3), WIDTH, top, 780);
  await print('mountains-sky', skyRound, period, top, 95);
  const under = shape(fill(photo, fog, WIDTH, HEIGHT)).subarray(WIDTH * low * 3);
  const [fogRound] = goRound(under, WIDTH, HEIGHT - low, 780);
  await print('mountains-fog', fogRound, period, HEIGHT - low, 96);
  console.log('as parts of the height: sky down to', (top / HEIGHT).toFixed(4), ', fog from', (low / HEIGHT).toFixed(4), ', round after', (period / WIDTH).toFixed(4));
}

/** Take a piece out of the painting: its colours without what shone through at the edge, and how much it covers. */
function lift(photo, sheet, [left, top, width, height], corner, cover, under) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (top + y) * WIDTH + left + x, a = cover(left + x, top + y);
      for (let p = 0; p < 3; p++) {
        const at = (row) => ((corner[1] + row + y) * 384 + corner[0] + x) * 3 + p;
        sheet[at(0)] = a > 0.02 ? clamp((photo[i * 3 + p] - under(left + x, top + y, p) * (1 - a)) / a) : 0.1;
        sheet[at(136)] = a;
      }
    }
  }
}

/** The clouds, the gull and the boat of Golden Gate. The places are read from the painting by eye, in its points. */
async function cutBay() {
  const { photo, down } = await develop('bay');
  const sheet = new Float32Array(384 * 272 * 3);
  const colour = (x, y, p) => photo[(y * WIDTH + x) * 3 + p];

  // The sky behind the gull is even, so it follows from what is to its left and right.
  const gull = [1776, 180, 320, 136];
  const right = (y) => (y < 240 ? 2084 : 2012);
  const mean = (x, y, p) => { let sum = 0; for (let j = -4; j <= 4; j++) for (let i = -2; i <= 2; i++) sum += colour(x + i, y + j, p); return sum / 45; };
  const rows = Array.from({ length: gull[3] }, (_, j) => [0, 1, 2].map((p) => [mean(1772, gull[1] + j, p), mean(right(gull[1] + j) + 4, gull[1] + j, p)]));
  const even = (x, y, p) => mix(...rows[y - gull[1]][p], clamp((x - 1772) / (right(y) + 4 - 1772)));
  const apart = (x, y) => (x > right(y) ? 0 : smooth(0.07, 0.30, Math.hypot(...[0, 1, 2].map((p) => colour(x, y, p) - even(x, y, p)))));
  lift(photo, sheet, gull, [0, 0], apart, even);
  for (let y = gull[1]; y < gull[1] + gull[3]; y++) for (let x = gull[0]; x <= right(y); x++) for (let p = 0; p < 3; p++) photo[(y * WIDTH + x) * 3 + p] = even(x, y, p) + (((x * 7 + y * 13) % 5) - 2) / 1500;

  // The boat has a clear outline. The water to its right goes where it was, with its reflection.
  const place = [1736, 1196, 64, 104], ACROSS = 0.025 * 3840 / 1500, DOWN = 0.065 * 2160 / 2194;
  const ink = createCanvas(place[2] * 4, place[3] * 4).getContext('2d');
  ink.fillStyle = '#fff';
  ink.scale(4, 4);
  for (const [x, y] of [[622, 212], [595, 280], [588, 385], [440, 850], [255, 1375], [180, 1395], [172, 1440], [205, 1510], [268, 1566], [992, 1566], [1052, 1425], [1030, 1388], [972, 1362], [860, 1010], [668, 500], [645, 390], [642, 212]]) ink.lineTo(1728 + x * ACROSS - place[0], 1188 + y * DOWN - place[1]);
  ink.fill();
  const drawn = ink.getImageData(0, 0, place[2] * 4, place[3] * 4).data;
  const inside = (x, y) => { let sum = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) sum += drawn[(((y - place[1]) * 4 + j) * place[2] * 4 + (x - place[0]) * 4 + i) * 4 + 3]; return sum / 4080; };
  lift(photo, sheet, place, [320, 0], inside, (x, y, p) => colour(x + 90, y, p));
  for (let y = 1190; y < 1334; y++) {
    for (let x = 1722; x < 1810; x++) {
      const t = Math.min(smooth(0, 8, x - 1722), smooth(0, 8, 1809 - x), smooth(0, 6, y - 1190), smooth(0, 6, 1333 - y));
      for (let p = 0; p < 3; p++) photo[(y * WIDTH + x) * 3 + p] = mix(colour(x, y, p), colour(x + 90, y, p), t);
    }
  }
  await print('bay-cut', sheet, 384, 272, 100);
  await print('bay-land', photo, WIDTH, HEIGHT, 92);

  // Sky is what has its colours. Among the houses only what hangs together with the open sky counts.
  const top = Math.ceil(down(0.42)), HOUSES = 0.6 * WIDTH;
  const light = Uint8Array.from({ length: WIDTH * top }, (_, i) => photo[i * 3 + 2] > 0.57 && photo[i * 3 + 2] > photo[i * 3] - 0.3);
  /** Everything that hangs together with one point, as a list of points. */
  const together = (from, belongs, seen) => {
    const todo = [from], found = [];
    while (todo.length) {
      const i = todo.pop();
      if (seen[i] || !belongs(i)) continue;
      seen[i] = 1;
      found.push(i);
      const x = i % WIDTH;
      if (x > 0) todo.push(i - 1);
      if (x < WIDTH - 1) todo.push(i + 1);
      if (i >= WIDTH) todo.push(i - WIDTH);
      if (i + WIDTH < WIDTH * top) todo.push(i + WIDTH);
    }
    return found;
  };
  const OPEN = Math.round(60 * WIDTH + 0.6 * WIDTH);
  const sky = new Float32Array(WIDTH * HEIGHT);
  together(OPEN, (i) => light[i], sky);
  for (let i = 0; i < WIDTH * top; i++) if (i % WIDTH < HOUSES && light[i]) sky[i] = 1;
  // Specks of cloud in another colour, clear of the tree and above the bridge, are sky too.
  const seen = new Uint8Array(WIDTH * top);
  for (let y = 0; y < 0.33 * HEIGHT; y++) {
    for (let x = Math.round(0.28 * WIDTH); x < HOUSES; x++) {
      if (sky[y * WIDTH + x] || seen[y * WIDTH + x]) continue;
      const speck = together(y * WIDTH + x, (i) => !sky[i], seen);
      if (speck.length < 700) for (const i of speck) sky[i] = 1;
    }
  }
  // Towards the horizon, with the bridge and the hills, the painted sky stays.
  const clear = new Float32Array(WIDTH * HEIGHT * 3);
  for (let i = 0; i < WIDTH * top; i++) clear[i * 3] = sky[i] * smooth(0.408, 0.352, i / WIDTH / HEIGHT);
  const soft = blur(clear, WIDTH, HEIGHT, 1, 3);
  await print('bay-clear', soft, WIDTH, HEIGHT, 100);
  // Behind the tree and the houses the open sky runs out into the blue that it has at that height.
  // The bits of sky between the leaves don't count: they are too small, and yellow from the leaves.
  const spread = blur(sky.subarray(0, WIDTH * top), WIDTH, top, 7), sure = new Float32Array(WIDTH * HEIGHT);
  together(OPEN, (i) => spread[i] > 0.999, sure);
  const blue = new Float32Array(top * 3);
  for (let y = 0; y < top; y++) {
    const row = [];
    for (let x = 0; x < WIDTH; x++) if (sure[y * WIDTH + x]) row.push((y * WIDTH + x) * 3);
    // The last rows have no open sky of their own.
    if (row.length < 200) { blue.copyWithin(y * 3, y * 3 - 3, y * 3); continue; }
    row.sort((a, b) => photo[a] - photo[b]);
    const clearest = row.slice(0, Math.ceil(row.length * 0.15));
    for (let p = 0; p < 3; p++) blue[y * 3 + p] = clearest.reduce((sum, i) => sum + photo[i + p], 0) / clearest.length;
  }
  const height = blur(blue, 1, top, 110, 3), near = blur(sure.subarray(0, WIDTH * top), WIDTH, top, 60);
  const full = fill(photo, sure, WIDTH, HEIGHT).subarray(0, WIDTH * top * 3);
  for (let i = 0; i < WIDTH * top; i++) {
    const t = smooth(0.25, 0.9, near[i]), y = Math.floor(i / WIDTH);
    for (let p = 0; p < 3; p++) full[i * 3 + p] = mix(height[y * 3 + p], full[i * 3 + p], t);
  }
  const [round, period] = goRound(full, WIDTH, top, 780);
  await print('bay-sky', round, period, top, 94);
  console.log('as parts of the height and width: sky down to', (top / HEIGHT).toFixed(4), ', round after', (period / WIDTH).toFixed(4));
}

async function cutAurora() {
  const { photo, down } = await develop('aurora');
  const ridge = findRidge(photo, (x) => down(along(PHOTOS.aurora.ridge, x / WIDTH)), 26, 0.1);
  const shore = down(PHOTOS.aurora.shore);
  // The lowest line around every spot, so that nothing of the land gets into the sky.
  const low = ridge.map((_, x) => Math.min(...ridge.subarray(Math.max(0, x - 7), x + 8)));
  const bright = new Float32Array(WIDTH * HEIGHT), sky = new Float32Array(WIDTH * HEIGHT);
  for (let i = 0; i < WIDTH * HEIGHT; i++) bright[i] = 0.3 * photo[i * 3] + 0.59 * photo[i * 3 + 1] + 0.11 * photo[i * 3 + 2];
  // Nothing moves close to the rocks, so that a wave never drags them along.
  const paper = createCanvas(WIDTH, HEIGHT), pen = paper.getContext('2d');
  pen.fillStyle = '#fff';
  for (const shape of PHOTOS.aurora.still) { pen.beginPath(); for (const [x, y] of shape) pen.lineTo(x * WIDTH, down(y)); pen.fill(); }
  const drawn = pen.getImageData(0, 0, WIDTH, HEIGHT).data;
  const wide = blur(Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => drawn[i * 4 + 3] / 255), WIDTH, HEIGHT, 14);
  const map = new Float32Array(WIDTH * HEIGHT * 3);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = y * WIDTH + x;
      sky[i] = y < low[x] - 9 ? 1 : 0;
      map[i * 3] = clamp(ridge[x] - y + 0.5);
      map[i * 3 + 1] = clamp(y - shore) * (1 - smooth(0.02, 0.3, wide[i]));
    }
  }
  if (process.env.LOOK) {
    const check = photo.slice();
    for (let x = 0; x < WIDTH; x++) { for (let d = 0; d < 2; d++) check.set([1, 0, 0], ((ridge[x] + d) * WIDTH + x) * 3); check.set([1, 0, 1], (Math.round(shore) * WIDTH + x) * 3); }
    await print('check-aurora', check, WIDTH, HEIGHT, 90);
  }
  await print('aurora-land', photo, WIDTH, HEIGHT, 92);
  await print('aurora-map', blur(map, WIDTH, HEIGHT, 1, 3), WIDTH, HEIGHT, 100);
  // The stars go: they must not dance along with the light. The view draws its own.
  const calm = photo.slice(), around = blur(photo, WIDTH, HEIGHT, 10, 3);
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const off = bright[i] - (0.3 * around[i * 3] + 0.59 * around[i * 3 + 1] + 0.11 * around[i * 3 + 2]);
    const t = smooth(0.015, 0.035, off);
    for (let p = 0; p < 3; p++) calm[i * 3 + p] = mix(calm[i * 3 + p], around[i * 3 + p], t);
  }
  const end = Math.ceil(down(0.6));
  const plate = blur(fill(calm, sky, WIDTH, HEIGHT), WIDTH, HEIGHT, 3, 3).subarray(0, WIDTH * end * 3);
  await print('aurora-sky', plate, WIDTH, end, 96, 1920, Math.round((end * 1920) / WIDTH));
  console.log('as parts of the height: sky down to', (end / HEIGHT).toFixed(4), ', shore', (shore / HEIGHT).toFixed(4));
}

/** Soft spots that fit on themselves on all sides: three kinds, in red, green and blue. */
async function paintNoise() {
  const side = 512;
  let state = 99;
  const random = () => ((state = (state * 48271) % 2147483647) / 2147483647);
  const layer = (first, octaves, keep) => {
    const sum = new Float32Array(side * side);
    for (let octave = 0, cells = first, weight = 1; octave < octaves; octave++, cells *= 2, weight *= keep) {
      const turns = Float32Array.from({ length: cells * cells }, () => random() * Math.PI * 2);
      const corner = (cx, cy, x, y) => {
        const turn = turns[(cy % cells) * cells + (cx % cells)];
        return Math.cos(turn) * x + Math.sin(turn) * y;
      };
      for (let row = 0; row < side; row++) {
        for (let col = 0; col < side; col++) {
          const x = (col / side) * cells, y = (row / side) * cells;
          const [xi, yi] = [Math.floor(x), Math.floor(y)], xf = x - xi, yf = y - yi;
          const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
          const top = corner(xi, yi, xf, yf) * (1 - u) + corner(xi + 1, yi, xf - 1, yf) * u;
          const low = corner(xi, yi + 1, xf, yf - 1) * (1 - u) + corner(xi + 1, yi + 1, xf - 1, yf - 1) * u;
          sum[row * side + col] += (top * (1 - v) + low * v) * weight;
        }
      }
    }
    const sorted = Float32Array.from(sum).sort();
    const [low, high] = [sorted[Math.floor(sum.length * 0.005)], sorted[Math.floor(sum.length * 0.995)]];
    return sum.map((value) => clamp((value - low) / (high - low)));
  };
  const parts = [layer(4, 6, 0.5), layer(3, 3, 0.5), layer(16, 4, 0.6)];
  const canvas = createCanvas(side, side);
  const ink = canvas.getContext('2d');
  const picture = ink.createImageData(side, side);
  for (let i = 0; i < side * side; i++) picture.data.set([...parts.map((part) => Math.round(part[i] * 255)), 255], i * 4);
  ink.putImageData(picture, 0, 0);
  const file = await canvas.encode('webp', 100);
  await fs.writeFile(new URL('noise.webp', OUT), file);
  console.log('noise', `${Math.round(file.length / 1024)} KB`);
}

/** Photograph the moving view itself, so the still picture and the first moving one are the same. */
async function photograph(name) {
  const { launch } = await import('../test/e2e/app.mjs');
  const app = await launch();
  try {
    const width = PHOTOS[name].width, height = (width * 9) / 16;
    const data = await app.page.evaluate(async ([id, across, down]) => {
      const { Scene } = await import('/scenes.js');
      const canvas = Object.assign(document.createElement('canvas'), { width: across, height: down });
      const scene = await Scene.of(id, canvas);
      scene.draw(0);
      return canvas.toDataURL('image/png').split(',')[1];
    }, [name, width, height]);
    const picture = await loadImage(Buffer.from(data, 'base64'));
    for (const [file, across, down] of [[name, width, height], [`${name}-small`, 480, 270]]) {
      const canvas = createCanvas(across, down);
      canvas.getContext('2d').drawImage(picture, 0, 0, across, down);
      await fs.writeFile(new URL(`${file}.webp`, OUT), await canvas.encode('webp', 84));
      if (process.env.LOOK) await fs.writeFile(`${process.env.LOOK}/${file}.png`, await canvas.encode('png'));
    }
  } finally {
    await app.stop();
  }
}

const WORK = { mountains: cutMountains, aurora: cutAurora, bay: cutBay, noise: paintNoise };
for (const name of process.argv.slice(2)) {
  if (name.startsWith('still-')) await photograph(name.slice(6));
  else await WORK[name]();
}
