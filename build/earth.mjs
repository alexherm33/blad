// Paints the globe for the theme Earth: the ground, the clouds and the sky behind it.
//   node build/earth.mjs ground clouds sky      (each can also be painted alone)
//   node build/earth.mjs still                  (a photograph of the finished scene; needs the other three)
import fs from 'node:fs/promises';
import { createCanvas, ImageData, loadImage } from '@napi-rs/canvas';

const OUT = new URL('../src/renderer/scenes/', import.meta.url);
// A quarter of the way around the globe, which repeats, by the width that is ever in view.
const [WIDTH, HEIGHT] = [3072, 1536];
const AROUND = Math.PI / 2;
const ACROSS = AROUND / 2;

const clamp = (value) => Math.max(0, Math.min(1, value));
const smooth = (from, to, value) => {
  const t = clamp((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const mix = (one, other, t) => [one[0] + (other[0] - one[0]) * t, one[1] + (other[1] - one[1]) * t, one[2] + (other[2] - one[2]) * t];

/** Noise that comes back to where it began after `period` steps to the right. */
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
  const at = (x, y, period, shift) => {
    const [xi, yi] = [Math.floor(x), Math.floor(y)];
    const [xf, yf] = [x - xi, y - yi];
    const [u, v] = [xf * xf * xf * (xf * (xf * 6 - 15) + 10), yf * yf * yf * (yf * (yf * 6 - 15) + 10)];
    const left = (((xi % period) + period) % period) & 255, right = ((((xi + 1) % period) + period) % period) & 255;
    const Y = (yi + shift) & 255;
    const a = table[table[left] + Y], b = table[table[right] + Y], c = table[table[left] + Y + 1], d = table[table[right] + Y + 1];
    const top = gx[a] * xf + gy[a] * yf, upper = top + u * (gx[b] * (xf - 1) + gy[b] * yf - top);
    const low = gx[c] * xf + gy[c] * (yf - 1), lower = low + u * (gx[d] * (xf - 1) + gy[d] * (yf - 1) - low);
    return (upper + v * (lower - upper)) * 1.5;
  };
  /** `x` runs from 0 to 1 around, `y` in the same measure. `scale` is a whole number. */
  const clouds = (x, y, scale, octaves, shift = 0, keep = 0.52) => {
    let [sum, size, weight] = [0, scale, 0.5];
    for (let i = 0; i < octaves; i++, size *= 2, weight *= keep) sum += weight * at(x * size, y * size, size, shift + i * 37);
    return sum;
  };
  const ridges = (x, y, scale, octaves, shift = 0) => {
    let [sum, size, weight, carry] = [0, scale, 0.5, 1];
    for (let i = 0; i < octaves; i++, size *= 2, weight *= 0.5) {
      const edge = (1 - Math.abs(at(x * size, y * size, size, shift + i * 41))) ** 3;
      sum += edge * weight * carry;
      carry = Math.min(1, edge * 1.6);
    }
    return sum;
  };
  return { random, clouds, ridges };
}

function paint(width, height, pixel) {
  const canvas = createCanvas(width, height);
  const data = new Uint8ClampedArray(width * height * 4);
  let grain = 7;
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at += 4) {
      const color = pixel(x / width, y / width);
      grain = (grain * 16807) % 2147483647;
      const speck = (grain % 3) - 1;
      for (let i = 0; i < 3; i++) data[at + i] = color[i] * 255 + speck;
      data[at + 3] = 255;
    }
  }
  canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
  return canvas;
}

const pictures = {
  /** Deep sea, bright shallows around the islands, and land. */
  ground() {
    const n = noise(5519);
    const [abyss, deep, blue, shelf, shoal, foam] = ['#010820', '#03153f', '#073066', '#0d6275', '#3aa79d', '#c4d2b8'].map(rgb);
    const [sand, green, brown, rock] = ['#8f8063', '#2f4230', '#54483a', '#7a7064'].map(rgb);
    return paint(WIDTH, HEIGHT, (x, y) => {
      const wx = n.clouds(x, y, 5, 5, 3), wy = n.clouds(x, y, 5, 5, 90);
      const [u, v] = [x + wx * 0.07, y + wy * 0.07];
      const coast = n.clouds(u, v, 24, 6, 60);
      // Above 0 is land. Wide shallows on one side of it, as around the Bahamas.
      const height = n.clouds(u, v, 3, 8, 11, 0.55) * 1.3 + coast * 0.22 - 0.27;
      const bank = height + n.clouds(u + 0.012, v - 0.01, 5, 7, 140, 0.58) * 0.34 + 0.05;
      const swell = n.clouds(x, y, 9, 6, 200);
      let color = mix(mix(abyss, deep, smooth(-0.5, 0.1, swell + 0.1)), blue, smooth(-0.34, -0.06, bank + swell * 0.14) * 0.6);
      color = mix(color, shelf, smooth(-0.13, -0.045, bank) * 0.9);
      const streaks = n.ridges(u, v, 14, 5, 77);
      color = mix(color, shoal, smooth(-0.075, 0.0, bank + (streaks - 0.5) * 0.07) * 0.85);
      if (height > -0.02) {
        const relief = n.ridges(u, v, 26, 7, 31) * 0.7 + (0.5 + n.clouds(x, y, 90, 4, 48, 0.7)) * 0.3;
        const dry = smooth(-0.25, 0.3, n.clouds(x, y, 6, 5, 170) + relief * 0.15);
        let land = mix(mix(green, brown, dry), rock, smooth(0.45, 0.8, relief) * 0.55);
        const shade = 0.62 + relief * 0.62;
        land = land.map((part) => part * shade);
        land = mix(sand, land, smooth(0.0, 0.03, height));
        color = mix(mix(color, foam, smooth(-0.02, 0, height) * 0.45), land, smooth(-0.004, 0.006, height));
      }
      return color;
    });
  },

  /** How thick the clouds are, from black to white. */
  clouds() {
    const n = noise(8087);
    return paint(WIDTH, HEIGHT, (x, y) => {
      const wx = n.clouds(x, y, 4, 6, 3), wy = n.clouds(x, y, 4, 6, 90);
      const [u, v] = [x + wx * 0.12, y + wy * 0.12];
      const weather = n.clouds(x, y, 3, 4, 20) + wx * 0.25; // Where it is cloudy at all.
      const veil = smooth(0.02, 0.62, n.clouds(u, v * 1.7, 5, 9, 140, 0.64) + weather * 0.75);
      const ropes = n.ridges(u, v * 1.4, 7, 7, 55) * smooth(0.0, 0.42, weather + 0.02);
      // Fields of small puffs, and long rows of them over open sea.
      const [s, t] = [x + wx * 0.03, y + wy * 0.03];
      const field = smooth(-0.1, 0.3, n.clouds(s, t, 10, 5, 222) + weather * 0.3);
      const puffs = smooth(0.1, 0.34, n.clouds(s, t, 128, 4, 9, 0.7) + n.clouds(s, t, 40, 3, 71) * 0.5) * field;
      const value = clamp(veil * (0.72 + 0.5 * smooth(-0.2, 0.3, n.clouds(s, t, 60, 5, 190, 0.7))) + smooth(0.5, 1, ropes) * 0.35 * veil + puffs * 0.72);
      return [value, value, value];
    });
  },

  /** A field of stars in blue haze, brightest around the middle. */
  sky() {
    const n = noise(1303);
    const [width, height] = [2560, 1440];
    const [black, navy, steel, pale] = ['#01030a', '#061a33', '#1c4a72', '#6fa9cf'].map(rgb);
    const canvas = paint(width, height, (x, y) => {
      const wx = n.clouds(x, y, 5, 6, 3), wy = n.clouds(x, y, 5, 6, 90);
      const [u, v] = [x + wx * 0.12, y + wy * 0.12];
      const away = Math.hypot((x - 0.516) / 0.46, (y - 0.15) / 0.27);
      const heart = Math.exp(-(away ** 2) * 1.5);
      const gas = clamp(0.42 + n.clouds(u, v, 4, 8, 30) * 0.95 + n.clouds(u, v, 18, 5, 60) * 0.24);
      const wisps = n.ridges(u, v, 6, 7, 120) * smooth(0.1, 0.6, n.clouds(x, y, 4, 4, 170) + 0.32);
      let color = mix(black, navy, clamp(gas * 0.55 + heart * 0.75));
      color = mix(color, steel, clamp(heart * gas * 1.15 + wisps * 0.13 * (0.3 + heart)));
      const corner = smooth(1.05, 0.45, Math.hypot((x - 0.516) / 0.62, (y - 0.17) / 0.42) * 0.8);
      color = mix(black, color, 0.3 + 0.7 * corner);
      return mix(color, pale, clamp(Math.exp(-((Math.hypot(x - 0.516, y - 0.129) / 0.055) ** 2)) * 0.34 + heart * wisps * 0.13));
    });
    const ink = canvas.getContext('2d');
    const tints = ['255,255,255', '222,238,255', '190,220,255', '170,208,255'];
    for (let i = 0; i < 26000; i++) {
      const [x, y] = [n.random() * width, n.random() * height];
      const crowd = Math.exp(-(Math.hypot((x / width - 0.516) / 0.42, (y / width - 0.15) / 0.24) ** 2));
      if (n.random() > 0.16 + crowd * 0.75) continue;
      const big = n.random() ** 70;
      const [size, light] = [0.45 + n.random() * 0.5 + big * 2.6, 0.18 + n.random() ** 1.6 * 0.75];
      const tint = tints[Math.floor(n.random() * tints.length)];
      if (size > 1.4) {
        const halo = ink.createRadialGradient(x, y, 0, x, y, size * 5);
        halo.addColorStop(0, `rgba(130,190,255,${light * 0.5})`);
        halo.addColorStop(1, 'rgba(130,190,255,0)');
        ink.fillStyle = halo;
        ink.fillRect(x - size * 5, y - size * 5, size * 10, size * 10);
      }
      ink.fillStyle = `rgba(${tint},${light})`;
      ink.beginPath();
      ink.arc(x, y, size, 0, Math.PI * 2);
      ink.fill();
    }
    return canvas;
  },
};

for (const name of process.argv.slice(2)) {
  const started = performance.now();
  if (name === 'still') {
    const { launch } = await import('../test/e2e/app.mjs');
    const app = await launch();
    try {
      const data = await app.page.evaluate(async () => {
        const { Scene } = await import('/scenes.js');
        const canvas = Object.assign(document.createElement('canvas'), { width: 2560, height: 1440 });
        const globe = await Scene.of('earth', canvas);
        globe.draw(0);
        return canvas.toDataURL('image/png').split(',')[1];
      });
      const picture = await loadImage(Buffer.from(data, 'base64'));
      for (const [file, width, height] of [['earth', 2560, 1440], ['earth-small', 480, 270]]) {
        const canvas = createCanvas(width, height);
        canvas.getContext('2d').drawImage(picture, 0, 0, width, height);
        await fs.writeFile(new URL(`${file}.webp`, OUT), await canvas.encode('webp', 84));
        if (process.env.LOOK) await fs.writeFile(`${process.env.LOOK}/${file}.png`, await canvas.encode('png'));
      }
    } finally {
      await app.stop();
    }
    continue;
  }
  const canvas = pictures[name]();
  const file = await canvas.encode('webp', name === 'sky' ? 84 : 82);
  await fs.writeFile(new URL(`earth-${name}.webp`, OUT), file);
  if (process.env.LOOK) {
    const look = createCanvas(1280, Math.round((1280 * canvas.height) / canvas.width));
    look.getContext('2d').drawImage(canvas, 0, 0, look.width, look.height);
    await fs.writeFile(`${process.env.LOOK}/earth-${name}.png`, await look.encode('png'));
  }
  console.log(name, `${Math.round(file.length / 1024)} KB in ${Math.round((performance.now() - started) / 1000)} s`);
}
