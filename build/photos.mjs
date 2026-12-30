// Cuts the photos of the themes Mountains and Northern lights into layers, so that clouds, light
// and water can move while the land stands still. See build/photos/README.md for who made them.
//   node build/photos.mjs mountains aurora
//   node build/photos.mjs noise                             the spots that waves and mist are made of
//   node build/photos.mjs still-mountains still-aurora      a photo of the moving view, for where it can't move
// "…-land" is the photo itself, "…-sky" and "mountains-fog" are what moves behind and in front of
// it, also where the land hid it, and "…-map" says which part of the photo is what.
import fs from 'node:fs/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const OUT = new URL('../src/renderer/scenes/', import.meta.url);
const [WIDTH, HEIGHT] = [2560, 1440];
const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Lines are read from the whole photo by eye, in parts of its width and height, and made exact below. */
const PHOTOS = {
  mountains: {
    top: 0.045,
    /** Below this line there is nothing but cloud. */
    shore: [[0, 0.676], [0.12, 0.658], [0.27, 0.66], [0.39, 0.682], [0.45, 0.695], [0.51, 0.698], [0.555, 0.682], [0.66, 0.668], [0.86, 0.66], [1, 0.662]],
    ridge: [[0, 0.375], [0.02, 0.372], [0.05, 0.35], [0.09, 0.335], [0.105, 0.318], [0.125, 0.325], [0.15, 0.315], [0.17, 0.311], [0.195, 0.313], [0.21, 0.325], [0.23, 0.35], [0.26, 0.363], [0.3, 0.38], [0.34, 0.392], [0.37, 0.398],
      [0.39, 0.387], [0.41, 0.377], [0.425, 0.37], [0.44, 0.385], [0.45, 0.402], [0.46, 0.393], [0.48, 0.372], [0.495, 0.378], [0.51, 0.388], [0.52, 0.405], [0.54, 0.43], [0.545, 0.41], [0.565, 0.37], [0.57, 0.36], [0.6, 0.36], [0.625, 0.345], [0.64, 0.35],
      [0.665, 0.33], [0.69, 0.345], [0.71, 0.35], [0.74, 0.335], [0.755, 0.325], [0.78, 0.322], [0.8, 0.32], [0.82, 0.325], [0.845, 0.335], [0.87, 0.32], [0.895, 0.312], [0.92, 0.32], [0.945, 0.355], [0.965, 0.385], [0.98, 0.405], [1, 0.412]],
  },
  aurora: {
    top: 0.05,
    ridge: [[0, 0.512], [0.03, 0.527], [0.05, 0.53], [0.075, 0.538], [0.1, 0.55], [0.12, 0.537], [0.14, 0.55], [0.15, 0.555], [0.17, 0.55], [0.2, 0.54], [0.207, 0.548], [0.225, 0.52], [0.25, 0.488], [0.27, 0.493], [0.3, 0.497], [0.32, 0.492], [0.34, 0.478],
      [0.352, 0.487], [0.37, 0.47], [0.39, 0.44], [0.405, 0.42], [0.42, 0.417], [0.435, 0.422], [0.45, 0.45], [0.47, 0.468], [0.485, 0.473], [0.5, 0.468], [0.52, 0.47], [0.54, 0.487], [0.56, 0.498], [0.58, 0.497], [0.61, 0.495], [0.64, 0.513], [0.66, 0.516],
      [0.69, 0.506], [0.72, 0.497], [0.742, 0.487], [0.76, 0.5], [0.785, 0.522], [0.8, 0.525], [0.82, 0.528], [0.86, 0.53], [0.885, 0.525], [0.92, 0.528], [0.95, 0.53], [0.97, 0.538], [1, 0.542]],
  },
};

/** The photo in the shape of a window, as numbers from 0 to 1. */
async function develop(name) {
  const image = await loadImage(await fs.readFile(new URL(`photos/${name}.jpg`, import.meta.url)));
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
  const [large, small] = [blur(photo, WIDTH, HEIGHT, 150, 3), blur(photo, WIDTH, HEIGHT, 18, 3)];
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
      sky[i] = y < ridge[x] - 6 ? 1 : 0;
      fog[i] = y > shore(x) + 14 ? 1 : 0;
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
  const top = Math.ceil(down(0.47)), low = Math.floor(down(0.62));
  const [skyRound, period] = goRound(fill(photo, sky, WIDTH, HEIGHT).subarray(0, WIDTH * top * 3), WIDTH, top, 520);
  await print('mountains-sky', skyRound, period, top, 95, 2048, Math.round((top * 2048) / period));
  const under = shape(fill(photo, fog, WIDTH, HEIGHT)).subarray(WIDTH * low * 3);
  const [fogRound] = goRound(under, WIDTH, HEIGHT - low, 520);
  await print('mountains-fog', fogRound, period, HEIGHT - low, 96, 2048, Math.round(((HEIGHT - low) * 2048) / period));
  console.log('as parts of the height: sky down to', (top / HEIGHT).toFixed(4), ', fog from', (low / HEIGHT).toFixed(4), ', round after', (period / WIDTH).toFixed(4));
}

async function cutAurora() {
  const { photo, down } = await develop('aurora');
  const ridge = findRidge(photo, (x) => down(along(PHOTOS.aurora.ridge, x / WIDTH)), 14, 0.2);
  const shore = down(0.6225);
  // The lowest line around every spot, so that nothing of the land gets into the sky.
  const low = ridge.map((_, x) => Math.min(...ridge.subarray(Math.max(0, x - 7), x + 8)));
  const bright = new Float32Array(WIDTH * HEIGHT), sky = new Float32Array(WIDTH * HEIGHT);
  for (let i = 0; i < WIDTH * HEIGHT; i++) bright[i] = 0.3 * photo[i * 3] + 0.59 * photo[i * 3 + 1] + 0.11 * photo[i * 3 + 2];
  // Ice on the water lies still; it is the only thing that is light and has no colour down there.
  const ice = new Float32Array(WIDTH * HEIGHT);
  for (let y = Math.round(down(0.745)); y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) { const i = y * WIDTH + x; ice[i] = bright[i] > 0.36 && photo[i * 3] > photo[i * 3 + 1] * 0.8 ? 1 : 0; }
  const wide = blur(ice, WIDTH, HEIGHT, 5);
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
  const calm = photo.slice(), around = blur(photo, WIDTH, HEIGHT, 7, 3);
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const off = bright[i] - (0.3 * around[i * 3] + 0.59 * around[i * 3 + 1] + 0.11 * around[i * 3 + 2]);
    const t = smooth(0.02, 0.05, off);
    for (let p = 0; p < 3; p++) calm[i * 3 + p] = mix(calm[i * 3 + p], around[i * 3 + p], t);
  }
  const end = Math.ceil(down(0.64));
  const plate = blur(fill(calm, sky, WIDTH, HEIGHT), WIDTH, HEIGHT, 2, 3).subarray(0, WIDTH * end * 3);
  await print('aurora-sky', plate, WIDTH, end, 96, 1600, Math.round((end * 1600) / WIDTH));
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
    const data = await app.page.evaluate(async (id) => {
      const { Scene } = await import('/scenes.js');
      const canvas = Object.assign(document.createElement('canvas'), { width: 2560, height: 1440 });
      const scene = await Scene.of(id, canvas);
      scene.draw(0);
      return canvas.toDataURL('image/png').split(',')[1];
    }, name);
    const picture = await loadImage(Buffer.from(data, 'base64'));
    for (const [file, width, height] of [[name, 2560, 1440], [`${name}-small`, 480, 270]]) {
      const canvas = createCanvas(width, height);
      canvas.getContext('2d').drawImage(picture, 0, 0, width, height);
      await fs.writeFile(new URL(`${file}.webp`, OUT), await canvas.encode('webp', 84));
      if (process.env.LOOK) await fs.writeFile(`${process.env.LOOK}/${file}.png`, await canvas.encode('png'));
    }
  } finally {
    await app.stop();
  }
}

const WORK = { mountains: cutMountains, aurora: cutAurora, noise: paintNoise };
for (const name of process.argv.slice(2)) {
  if (name.startsWith('still-')) await photograph(name.slice(6));
  else await WORK[name]();
}
