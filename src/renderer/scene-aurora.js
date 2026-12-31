// The theme Northern lights: green light over a mountain and a fjord. The light waves in the sky and
// glows along in the water, the stars and the village twinkle, and the land stands still.
// build/photos.mjs cuts the painting.

export default {
  most: 3840 * 2160,
  pictures: {
    land: { file: 'aurora-land' },
    map: { file: 'aurora-map' },
    sky: { file: 'aurora-sky' },
    spots: { file: 'noise', repeat: 'both' },
  },
  values: (seconds) => ({ time: seconds + 60 }),
  view: `#version 300 es
precision highp float;
uniform vec2 size;
uniform float time;
uniform sampler2D land, map, sky, spots;
out vec4 color;

// As printed by build/photos.mjs: parts of the height of the picture.
const float SKY = 0.6000, SHORE = 0.6826;
/** The village on the shore, and how far below it its lights reach over the water. */
const vec4 VILLAGE = vec4(0.835, 0.640, 0.970, 0.800);

/** How green, and so how much of it is the light itself. */
float green(vec3 c) { return max(c.g - max(c.r, c.b), 0.0); }

/** Slow bends sway whole curtains, quicker ones run along them. */
vec2 bend(vec2 at) {
  vec2 slow = textureLod(spots, at * vec2(0.34, 0.26) + vec2(time * 0.0042, -time * 0.0029), 5.0).rg - 0.5;
  vec2 quick = textureLod(spots, at * vec2(0.95, 0.45) + vec2(-time * 0.0085, time * 0.0060), 4.0).gr - 0.5;
  vec2 from = at + slow * vec2(0.110, 0.070) + quick * vec2(0.022, 0.022);
  return vec2(0.5 + (from.x - 0.5) * 0.94, SKY - (SKY - from.y) * 0.94) / vec2(1.0, SKY);
}

/** Rays stand in the curtains and wander through them, and the light swells and fades. */
float glow(vec2 at) {
  float lean = at.x + (at.y - 0.4) * 0.10;
  float rays = texture(spots, vec2(lean * 0.85 + time * 0.0060, at.y * 0.035 + time * 0.0042)).b * 0.6
    + texture(spots, vec2(lean * 2.1 - time * 0.0090, at.y * 0.050 - time * 0.0050)).b * 0.4;
  float pulse = texture(spots, at * vec2(0.42, 0.2) + vec2(-time * 0.0100, time * 0.0070)).r;
  return 0.70 * (rays - 0.44) + 0.75 * (pulse - 0.45);
}

vec3 heaven(vec2 at) {
  vec3 light = texture(sky, bend(at)).rgb;
  // Only the light itself fades: the night behind it stays as blue as it is.
  return light + green(light) * vec3(0.30, 1.0, 0.45) * 1.5 * glow(at);
}

vec3 stars(vec2 at, float dark) {
  vec2 spot = at * vec2(2560.0, 1440.0) / 31.0;
  vec2 cell = floor(spot);
  float luck = fract(sin(dot(cell, vec2(41.31, 289.17))) * 43758.5453);
  if (luck < 0.80) return vec3(0.0);
  float far = length(spot - cell - 0.1 - 0.8 * fract(vec2(luck * 913.7, luck * 417.3))) * 31.0;
  float much = pow(fract(luck * 77.7), 4.0);
  float beat = 0.75 + 0.25 * sin(time * (0.7 + fract(luck * 31.0) * 2.0) + luck * 900.0);
  return mix(vec3(0.78, 0.88, 1.0), vec3(1.0, 0.93, 0.84), fract(luck * 13.0)) * exp(-far * far / (0.8 + 1.5 * much)) * (0.25 + 0.9 * much) * beat * dark;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  float fit = max(size.x / 2560.0, size.y / 1440.0);
  vec2 at = (p - size * 0.5) / (fit * vec2(2560.0, 1440.0)) + 0.5;
  vec2 what = texture(map, at).rg;

  vec3 light = vec3(0.0);
  if (what.r < 0.999) {
    // Small waves, longer and slower the closer they are.
    float down = max(at.y - SHORE, 0.0);
    vec2 spot = vec2((at.x - 0.5) / (down + 0.10), 0.16 / (down + 0.035));
    vec2 wave = texture(spots, spot * vec2(0.55, 1.0) + vec2(time * 0.0050, time * 0.0130)).rb + texture(spots, spot * vec2(1.4, 2.3) + vec2(-time * 0.0110, time * 0.0170)).br - 1.0;
    wave *= what.g * smoothstep(0.0, 0.05, down);
    vec2 seen = at + wave * vec2(0.0016, 0.0050) * (0.5 + 3.0 * down);
    light = texture(land, seen, -0.5).rgb;

    // The green in the water follows the light above it: where that has grown it grows, and it fades with it.
    float shine = green(light) * what.g;
    if (shine > 0.0) {
      vec2 mirror = vec2(seen.x, 2.0 * SHORE - 0.033 - seen.y) + wave * vec2(0.003, 0.012);
      float before = green(textureLod(sky, mirror / vec2(1.0, SKY), 4.0).rgb);
      float now = green(textureLod(sky, bend(mirror), 4.0).rgb) * (1.0 + 1.3 * glow(mirror));
      float grown = clamp((now + 0.07) / (before + 0.07), 0.25, 1.7);
      light += shine * (grown - 1.0) * vec3(0.20, 1.0, 0.42);
    }

    // A little of it lies on the snow.
    float snow = dot(light, vec3(0.3, 0.59, 0.11)) * (1.0 - what.g);
    float pulse = texture(spots, vec2(at.x * 0.2 - time * 0.0100, time * 0.0070)).r;
    light += vec3(-0.01, 0.05, 0.02) * snow * smoothstep(0.35, 0.75, pulse);

    // Every window of the village burns in its own way, and so does its light in the water.
    if (all(greaterThan(at, VILLAGE.xy)) && all(lessThan(at, VILLAGE.zw))) {
      float warm = smoothstep(0.12, 0.45, light.r - light.b);
      float each = floor(at.x * 210.0);
      float beat = sin(time * (0.9 + fract(each * 0.371)) + each * 2.4) * 0.6 + sin(time * 3.1 + each * 5.1) * 0.4;
      light *= 1.0 + warm * (0.16 * beat + 0.9 * dot(wave, vec2(0.5)));
    }
  }
  if (what.r > 0.001) {
    vec3 above = heaven(at);
    above += stars(at, 1.0 - smoothstep(0.03, 0.22, green(above)));
    light = mix(light, above, what.r);
  }
  light += (fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  color = vec4(light, 1.0);
}`,
};
