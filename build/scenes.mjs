// Paints the pictures behind the themes. Run it again only to change them:
//   node build/scenes.mjs nebula [aurora sea sunrise stars]
import fs from 'node:fs/promises';
import { createCanvas, ImageData } from '@napi-rs/canvas';

const OUT = new URL('../src/renderer/scenes/', import.meta.url);
const [WIDTH, HEIGHT] = [2560, 1440];

/* ---------- noise ---------- */

function noise(seed) {
  let state = seed;
  const random = () => ((state = (state * 48271) % 2147483647) / 2147483647);
  const order = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const table = new Uint8Array(512).map((_, i) => order[i & 255]);
  const [gx, gy] = [Math.cos, Math.sin].map((of) => Float32Array.from({ length: 256 }, (_, i) => of((i / 256) * Math.PI * 2)));
  const at = (x, y) => {
    const [xi, yi] = [Math.floor(x), Math.floor(y)];
    const [xf, yf] = [x - xi, y - yi];
    const [u, v] = [xf * xf * xf * (xf * (xf * 6 - 15) + 10), yf * yf * yf * (yf * (yf * 6 - 15) + 10)];
    const [X, Y] = [xi & 255, yi & 255];
    const a = table[table[X] + Y], b = table[table[X + 1] + Y], c = table[table[X] + Y + 1], d = table[table[X + 1] + Y + 1];
    const top = gx[a] * xf + gy[a] * yf, right = gx[b] * (xf - 1) + gy[b] * yf;
    const low = gx[c] * xf + gy[c] * (yf - 1), far = gx[d] * (xf - 1) + gy[d] * (yf - 1);
    const one = top + u * (right - top);
    return (one + v * (low + u * (far - low) - one)) * 1.5;
  };
  /** Clouds: about -1 to 1. */
  const clouds = (x, y, octaves) => {
    let [sum, size, weight] = [0, 1, 0.5];
    for (let i = 0; i < octaves; i++, size *= 2.03, weight *= 0.52) sum += weight * at(x * size + i * 19.7, y * size - i * 7.3);
    return sum;
  };
  /** Sharp ridges, like the lit edges of dust: 0 to 1. */
  const ridges = (x, y, octaves) => {
    let [sum, size, weight, carry] = [0, 1, 0.5, 1];
    for (let i = 0; i < octaves; i++, size *= 2.07, weight *= 0.5) {
      const edge = (1 - Math.abs(at(x * size + i * 11.1, y * size + i * 5.9))) ** 3;
      sum += edge * weight * carry;
      carry = Math.min(1, edge * 1.6);
    }
    return sum;
  };
  return { random, at, clouds, ridges };
}

const clamp = (value) => Math.max(0, Math.min(1, value));
const smooth = (from, to, value) => {
  const t = clamp((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const mix = (one, other, t) => [0, 1, 2].map((i) => one[i] + (other[i] - one[i]) * t);
const glow = (one, light, t) => [0, 1, 2].map((i) => 1 - (1 - one[i]) * (1 - light[i] * t)); // Like two lights on one wall.
const ramp = (stops) => {
  const colors = stops.map(([at, hex]) => [at, rgb(hex)]);
  return (value) => {
    const next = colors.findIndex(([at]) => at >= value);
    if (next === 0) return colors[0][1];
    if (next < 0) return colors.at(-1)[1];
    const [[from, one], [to, other]] = [colors[next - 1], colors[next]];
    return mix(one, other, (value - from) / (to - from));
  };
};

function paint(pixel) {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  let grain = 7;
  for (let y = 0, at = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++, at += 4) {
      const color = pixel(x / HEIGHT, y / HEIGHT);
      grain = (grain * 16807) % 2147483647;
      const speck = (grain % 5) - 2; // Keeps smooth areas from showing bands.
      for (let i = 0; i < 3; i++) data[at + i] = color[i] * 255 + speck;
      data[at + 3] = 255;
    }
  }
  canvas.getContext('2d').putImageData(new ImageData(data, WIDTH, HEIGHT), 0, 0);
  return canvas;
}

function star(ink, x, y, size, alpha, tint = '255,255,255') {
  if (size > 1.5) {
    const halo = ink.createRadialGradient(x, y, 0, x, y, size * 4.5);
    halo.addColorStop(0, `rgba(${tint},${alpha * 0.45})`);
    halo.addColorStop(1, `rgba(${tint},0)`);
    ink.fillStyle = halo;
    ink.fillRect(x - size * 5, y - size * 5, size * 10, size * 10);
  }
  ink.fillStyle = `rgba(${tint},${alpha})`;
  ink.beginPath();
  ink.arc(x, y, size, 0, Math.PI * 2);
  ink.fill();
}
const TINTS = ['255,255,255', '255,255,255', '236,220,255', '205,218,255', '255,232,214'];

/* ---------- the pictures ---------- */

const scenes = {
  /** Purple and blue clouds of gas, lit from inside, with dark dust in front. */
  nebula() {
    const n = noise(20261);
    const gas = ramp([[0, '#0d0622'], [0.22, '#1f0f47'], [0.42, '#41237f'], [0.6, '#6b3fb4'], [0.78, '#a274dd'], [0.92, '#d3aef4'], [1, '#f1dcff']]);
    const [blue, deep, pink, dark] = ['#2f55b8', '#122a6e', '#d977c4', '#0b0420'].map(rgb);
    const canvas = paint((x, y) => {
      const [u, v] = [x * 1.55, y * 1.55];
      const wx = n.clouds(u + 3.1, v + 8.2, 6), wy = n.clouds(u - 5.7, v + 1.9, 6);
      const [p, q] = [u + wx * 0.8, v + wy * 0.8];
      const body = n.clouds(p * 0.9 + 1.3, q * 0.9 - 2.2, 8);
      const lit = n.ridges(p * 1.1 + 4.4, q * 1.1 + 0.7, 8);
      const grit = n.clouds(p * 5.5 - 3, q * 5.5 + 9, 5);
      // The bright heart lies on a slant, from the lower left to the upper right.
      const along = (x - 1.08) * 0.86 - (y - 0.5) * 0.52, across = (x - 1.08) * 0.52 + (y - 0.5) * 0.86;
      const heart = Math.exp(-((along / 0.78) ** 2) - (((across + wx * 0.26) / 0.3) ** 2));
      const raw = 0.22 + body * 0.56 + lit * 0.3 * (0.5 + heart) + heart * 0.36 + grit * 0.13 * (0.4 + heart);
      const light = raw < 0.7 ? Math.max(0, raw) : 0.7 + 0.27 * (1 - Math.exp((0.7 - raw) / 0.27)); // Never burnt out.
      let color = gas(light);
      color = mix(color, glow(deep, blue, clamp(light * 1.45)), smooth(-0.02, 0.44, n.clouds(u * 0.7 - 9, v * 0.7 + 4, 5) + 0.14 - heart * 0.45) * 0.7);
      // A warmer light where the bright gas ends, and here and there further out.
      const edge = heart * smooth(0.02, 0.2, across + wx * 0.26) * smooth(0.42, 0.18, across + wx * 0.26);
      color = glow(color, pink, clamp(smooth(0.1, 0.55, n.clouds(p * 0.8 + 20, q * 0.8 + 11, 6)) * (0.24 + heart * 0.3) + edge * lit * 0.55));
      // Dust between us and the light, thickest at the lower right.
      const dust = smooth(0.04, 0.4, n.clouds(p * 1.15 - 14, q * 1.15 + 6, 8) + (across - 0.24) * 0.6 - 0.05 + grit * 0.1);
      return mix(color, dark, dust * 0.76);
    });
    const ink = canvas.getContext('2d');
    // Stars gather in clouds too: a fine dust of them, and a few that stand out.
    for (let i = 0; i < 90000; i++) {
      const [x, y] = [n.random() * WIDTH, n.random() * HEIGHT];
      const crowd = smooth(-0.3, 0.5, n.clouds((x / HEIGHT) * 2.6 + 30, (y / HEIGHT) * 2.6, 5));
      if (n.random() > 0.05 + crowd ** 2 * 0.8) continue;
      const big = n.random() ** 26;
      star(ink, x, y, 0.45 + n.random() * 0.45 + big * 2, 0.22 + n.random() * 0.6, TINTS[Math.floor(n.random() * TINTS.length)]);
    }
    return canvas;
  },

  /** Curtains of green light over a cold night. */
  aurora() {
    const n = noise(7741);
    const sky = ramp([[0, '#050d1c'], [0.55, '#0b2234'], [1, '#12374a']]);
    const [green, teal, violet] = ['#3fe6a0', '#1f9fb0', '#8a5be0'].map(rgb);
    const canvas = paint((x, y) => {
      let color = sky(clamp(y * 0.9 + n.clouds(x * 1.2, y * 1.6, 4) * 0.16));
      for (const [index, [height, strength]] of [[0.5, 0.62], [0.74, 0.85], [0.95, 0.5]].entries()) {
        const sway = n.clouds(x * 0.85 + index * 13, index * 5.2, 4) * 0.52 + n.clouds(x * 3.1 + index * 7, y * 0.3 + index, 3) * 0.05;
        const above = height + sway - y; // From the lower hem of the curtain upward.
        const folds = 0.35 + 0.95 * clamp(0.5 + n.clouds(x * 6.5 + sway * 5 + index * 31, y * 0.35 + index * 3, 5) * 1.25);
        const hem = smooth(-0.025, 0.03, above);
        const light = hem * Math.exp(-Math.max(0, above) / (0.2 + folds * 0.13)) * folds * strength * (0.45 + 0.55 * smooth(-0.3, 0.35, n.clouds(x * 0.9 - index * 9, 3.3, 3)));
        const upper = smooth(0.05, 0.44, above);
        color = glow(color, mix(mix(green, teal, smooth(0, 0.22, above) * 0.55), violet, upper * 0.85), clamp(light * 0.92));
      }
      return color;
    });
    const ink = canvas.getContext('2d');
    for (let i = 0; i < 3600; i++) {
      const big = n.random() ** 20;
      star(ink, n.random() * WIDTH, n.random() * HEIGHT, 0.45 + n.random() * 0.5 + big * 1.5, 0.15 + n.random() * 0.5, TINTS[Math.floor(n.random() * TINTS.length)]);
    }
    return canvas;
  },

  /** Under water, with daylight falling in. */
  sea() {
    const n = noise(3307);
    const water = ramp([[0, '#02101f'], [0.3, '#052742'], [0.6, '#0b4c74'], [0.85, '#1b80a8'], [1, '#5cc3d8']]);
    return paint((x, y) => {
      const wave = n.clouds(x * 1.3, y * 1.3, 5);
      const angle = Math.atan2(x - 1.15 + wave * 0.03, y + 0.55);
      const depth = Math.hypot(x - 1.15, y + 0.55);
      const rays = clamp(0.5 + n.clouds(angle * 9, 2.2, 4) * 1.25 + n.clouds(angle * 26, depth * 0.35, 3) * 0.3);
      const fade = Math.exp(-(((x - 1.1) / 1.0) ** 2)) * Math.exp(-y * 1.15);
      // The net of light just under the surface.
      const net = n.ridges(x * 3.2 + wave, y * 8.5 + wave * 1.4, 4) * Math.exp(-y * 6.5);
      return water(clamp(0.66 - y * 0.56 + wave * 0.14 + (rays - 0.42) * fade * 0.5 + net * 0.34 - Math.abs(x - 1.0) * 0.1));
    });
  },

  /** Clouds at first light. The one picture for a light window. */
  sunrise() {
    const n = noise(918);
    const sky = ramp([[0, '#b9b8e0'], [0.3, '#dcbfdc'], [0.58, '#f6cdc8'], [0.82, '#fde0c2'], [1, '#fff0d2']]);
    const [shade, lit] = ['#b596c4', '#fff6ec'].map(rgb);
    return paint((x, y) => {
      const wx = n.clouds(x * 1.1 + 5, y * 2.4 + 2, 5);
      const cloud = n.clouds(x * 1.0 + wx * 0.45, y * 2.9 + wx * 0.7 + 7, 8);
      const cover = smooth(-0.05, 0.42, cloud + (y - 0.45) * 0.34);
      const above = n.clouds(x * 1.0 + wx * 0.45 + 0.02, y * 2.9 + wx * 0.7 + 7 - 0.12, 7);
      const shine = clamp(0.55 + (cloud - above) * 2.1);
      return mix(sky(clamp(y * 1.02 + wx * 0.12)), mix(shade, lit, shine), cover * 0.72);
    });
  },
};

/** Loose stars that twinkle in front of a picture. Repeats without a seam. */
function stars(seed, count, largest) {
  const n = noise(seed);
  const size = 1200;
  const canvas = createCanvas(size, size);
  const ink = canvas.getContext('2d');
  for (let i = 0; i < count; i++) {
    const [x, y] = [12 + n.random() * (size - 24), 12 + n.random() * (size - 24)];
    star(ink, x, y, 0.7 + n.random() ** 4 * largest, 0.55 + n.random() * 0.45, TINTS[Math.floor(n.random() * TINTS.length)]);
  }
  return canvas;
}

await fs.mkdir(OUT, { recursive: true });
for (const name of process.argv.slice(2)) {
  const started = performance.now();
  if (name === 'stars') {
    await fs.writeFile(new URL('stars-near.webp', OUT), await stars(41, 70, 2.1).encode('webp', 90));
    await fs.writeFile(new URL('stars-far.webp', OUT), await stars(97, 210, 0.9).encode('webp', 90));
    continue;
  }
  const canvas = scenes[name]();
  const file = await canvas.encode('webp', 84);
  await fs.writeFile(new URL(`${name}.webp`, OUT), file);
  const small = createCanvas(480, 270);
  small.getContext('2d').drawImage(canvas, 0, 0, 480, 270);
  await fs.writeFile(new URL(`${name}-small.webp`, OUT), await small.encode('webp', 84));
  if (process.env.LOOK) {
    const look = createCanvas(1280, 720);
    look.getContext('2d').drawImage(canvas, 0, 0, 1280, 720);
    await fs.writeFile(`${process.env.LOOK}/scene-${name}.png`, await look.encode('png'));
  }
  console.log(name, `${Math.round(file.length / 1024)} KB in ${Math.round((performance.now() - started) / 1000)} s`);
}
