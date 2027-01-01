// The themes Cherry blossom, Summer lake, Old town, Evening canal, Golden Gate and Neon harbour: a painting of which only some parts move. Clouds
// drift, water ripples and falls, mist passes, branches sway, lanterns flicker and petals come down.
// build/paintings.mjs makes the pictures and the maps that say what may move, and how much.

const number = (value) => value.toFixed(4);

/**
 * `lanterns` are spots of light: x, y and size. `petals` is the part of the sky that has one, `tints` are
 * their colours from the stem to the tip. `breeze` says how hard the wind blows. `boats` lie in the water
 * and rock: x, y and half their width and height. A theme can bring its own `pictures` and `code`, to draw something
 * `behind` the painting, where that is cut out, or in `front` of it. `land` is the painting without what moves by itself.
 * The paintings are 3840 by 2160 points, and a window is drawn with as much detail as that.
 */
export const painting = ({ id, lanterns, petals, tints = [[0.95, 0.47, 0.67], [1, 0.86, 0.91]], breeze = 1, mist = [1, 1, 1], glint, boats = [], start, land = id, pictures = {}, code = '', behind = '', front = '' }) => ({
  most: 3840 * 2160,
  pictures: {
    land: { file: land },
    flow: { file: `${id}-flow` },
    air: { file: `${id}-air` },
    spots: { file: 'noise', repeat: 'both' },
    ...pictures,
  },
  values: (seconds) => ({ time: seconds + start }),
  view: `#version 300 es
precision highp float;
uniform vec2 size;
uniform float time;
uniform sampler2D ${['land', 'flow', 'air', 'spots', ...Object.keys(pictures)].join(', ')};
out vec4 color;

const vec3 LANTERNS[${lanterns.length}] = vec3[](${lanterns.map((lantern) => `vec3(${lantern.map(number)})`)});

vec3 random(vec2 cell) {
  vec3 p = fract(vec3(cell.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yzz) * p.zyx);
}

${code}
/** What falls is shown twice, each time fading out before it starts again higher up. */
vec3 falling(vec2 at, vec2 shift) {
  float turn = time * 0.55 + texture(spots, at * vec2(3.0, 1.0)).r;
  float one = fract(turn), two = fract(turn + 0.5);
  vec3 a = texture(land, at + shift - vec2(0.0, 0.034 * (one - 0.5))).rgb;
  vec3 b = texture(land, at + shift - vec2(0.0, 0.034 * (two - 0.5))).rgb;
  return mix(a, b, abs(one * 2.0 - 1.0));
}

/** One layer of petals: every cell of a sheet that sinks has at most one, which turns and swings. */
void drop(inout vec3 light, vec2 p, float cells, float speed, float blur, float seed) {
  p = p * cells - vec2(time * speed * 0.62, time * speed);
  vec2 cell = floor(p);
  vec3 chance = random(mod(cell, 289.0) + seed);
  if (chance.x > ${number(petals)}) return;
  vec3 more = random(mod(cell, 289.0) + seed + 71.0);
  float swing = time * (0.7 + more.x) + more.y * 6.28;
  vec2 d = fract(p) - 0.5 - (chance.yz - 0.5) * 0.5 - vec2(sin(swing) * 0.10, cos(swing * 0.8) * 0.03);
  float turn = sin(swing * 0.9) * 1.1 + more.z * 6.28;
  d = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * d;
  d.y /= 0.34 + 0.30 * abs(cos(swing * 0.7 + more.z * 3.0));
  float large = 0.030 + 0.014 * more.x;
  // Narrow at the stem, with a small notch at the other end.
  float edge = length(d) - large * (0.80 + 0.30 * d.x / large) + 0.35 * large * smoothstep(0.55 * large, large, d.x) * smoothstep(0.35 * large, 0.0, abs(d.y));
  float cover = smoothstep(blur, -blur, edge);
  vec3 pink = mix(${tints.map((tint) => `vec3(${tint.map(number)})`).join(', ')}, clamp(0.5 + d.x / large * 0.5, 0.0, 1.0));
  light = mix(light, pink, cover * 0.92);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  float fit = max(size.x / 2560.0, size.y / 1440.0);
  vec2 at = (p - size * 0.5) / (fit * vec2(2560.0, 1440.0)) + 0.5;
  // The maps are pictures too, and those are never quite black.
  vec3 part = max(texture(flow, at).rgb - 0.03, 0.0) / 0.97;
  vec3 wind = max(texture(air, at).rgb - 0.03, 0.0) / 0.97;

  // The clouds go a long way to one side and back, so slowly that the turn isn't seen, and change shape.
  vec2 stir = textureLod(spots, at * vec2(1.3, 1.0) + vec2(time * 0.0040, time * 0.0023), 2.5).rg - 0.5;
  vec2 shift = part.r * (vec2(0.017 * sin(time * 0.075), 0.0) + stir * vec2(0.018, 0.012));

  // Gusts pass from the left to the right through leaves and blossom.
  float gust = 0.55 + 0.45 * sin(time * 0.37 - at.x * 5.0);
  shift += wind.r * gust * vec2(sin(time * 1.25 - at.x * 21.0 + at.y * 13.0), 0.7 * sin(time * 1.6 + at.x * 27.0)) * vec2(0.0013, 0.0016) * ${number(breeze)};

  // Ripples, larger close by.
  float near = smoothstep(0.52, 1.0, at.y);
  float ripple = texture(spots, vec2(at.x * 2.2 + time * 0.010, at.y * 13.0 / (0.6 + near) - time * 0.034)).r - 0.5;
  float cross = texture(spots, vec2(at.x * 3.1 - time * 0.014, at.y * 19.0 / (0.6 + near) + time * 0.022)).g - 0.5;
  shift += part.g * (0.35 + 0.65 * near) * vec2((ripple + cross) * 0.0085, ripple * 0.0050);

${boats.map(([x, y, w, h], i) => `
  // A boat goes up and down on the water and leans over a little, and the water around it goes along.
  {
    vec2 d = (at - vec2(${number(x)}, ${number(y)})) / vec2(${number(w)}, ${number(h)});
    float held = 1.0 - smoothstep(0.45, 1.0, length(d));
    float rock = time * 0.95 + ${number(i * 2.1)};
    shift = mix(shift, vec2(0.0004 * sin(rock * 0.6), 0.0011 * sin(rock) + 0.0010 * d.x * sin(rock * 0.73 + 1.0)), held);
  }
`).join('')}
  vec3 light = texture(land, at + shift, -0.5).rgb;
${behind}  float bright = dot(light, vec3(0.3, 0.59, 0.11));
  float spark = texture(spots, vec2(at.x * 9.0 + time * 0.021, at.y * 46.0 - time * 0.05)).r * texture(spots, vec2(at.x * 7.0 - time * 0.017, at.y * 38.0 + time * 0.04)).g;
  light += part.g * smoothstep(0.30, 0.52, spark) * smoothstep(0.30, 0.85, bright) * vec3(${glint.map(number)});

  if (part.b > 0.0) {
    vec3 water = falling(at, shift);
    float streak = texture(spots, vec2(at.x * 24.0, at.y * 2.6 - time * 0.62)).r;
    water *= 0.93 + 0.26 * smoothstep(0.35, 0.75, streak);
    light = mix(light, water, part.b);
  }

  // Thin mist over the valleys and at the foot of the waterfalls.
  float veil = texture(spots, vec2(at.x * 1.6 - time * 0.0075, at.y * 3.6 + time * 0.0021)).r * 0.62 + texture(spots, vec2(at.x * 3.7 - time * 0.0125, at.y * 6.0)).g * 0.38;
  light = mix(light, vec3(${mist.map(number)}), wind.g * smoothstep(0.40, 0.78, veil) * 0.50);

  // Under a tree the light comes and goes with the leaves.
  float shade = texture(spots, at * vec2(3.4, 5.2) + vec2(sin(time * 0.62) * 0.012 + time * 0.006, sin(time * 0.47) * 0.010)).r - 0.5;
  light *= 1.0 + wind.b * gust * shade * 0.55;

  for (int i = 0; i < LANTERNS.length(); i++) {
    vec2 d = (at - LANTERNS[i].xy) * vec2(1.7778, 1.0) / LANTERNS[i].z;
    float n = float(i);
    float flicker = 0.5 + 0.28 * sin(time * 2.1 + n * 2.4) + 0.22 * sin(time * 5.3 + n * 4.1);
    light += exp(-dot(d, d)) * flicker * vec3(0.30, 0.15, 0.03) * (0.35 + bright);
  }

${front}
  vec2 sheet = at * vec2(1.7778, 1.0);
  float soft = 1.2 / (fit * 1440.0);
  drop(light, sheet, 7.0, 0.20, soft * 7.0, 3.0);
  drop(light, sheet, 4.6, 0.24, soft * 4.6, 19.0);
  drop(light, sheet, 3.4, 0.27, soft * 3.4 + 0.002, 43.0);

  light += (fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  color = vec4(light, 1.0);
}`,
});
