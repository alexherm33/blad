// The theme Northern lights: a photo of green light over a fjord on the Lofoten islands. The light
// waves in the sky and in the water, while the land stands still. build/photos.mjs cuts the photo.

export default {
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
const float SKY = 0.6993, SHORE = 0.6784;

/** Greener light and a deeper blue night than in the photo. */
vec3 grade(vec3 c) {
  float yellow = max(c.g - c.b, 0.0) * smoothstep(-0.08, 0.26, c.g - c.r);
  c.r -= 0.46 * yellow;
  c.b += 0.20 * yellow;
  float bright = dot(c, vec3(0.3, 0.59, 0.11));
  return max(c, 0.0) * mix(vec3(0.62, 0.92, 1.42), vec3(0.94, 0.99, 1.04), smoothstep(0.02, 0.45, bright));
}

/** How green, and so how much of it is the light itself. */
float green(vec3 c) { return max(c.g - max(c.r, c.b), 0.0); }

vec3 heaven(vec2 at) {
  // Slow bends sway whole curtains, quicker ones run along them.
  vec2 slow = textureLod(spots, at * vec2(0.34, 0.26) + vec2(time * 0.0042, -time * 0.0029), 5.0).rg - 0.5;
  vec2 quick = textureLod(spots, at * vec2(0.95, 0.45) + vec2(-time * 0.0085, time * 0.0060), 4.0).gr - 0.5;
  vec2 from = at + slow * vec2(0.140, 0.090) + quick * vec2(0.024, 0.026);
  from = vec2(0.5 + (from.x - 0.5) * 0.93, SKY - (SKY - from.y) * 0.93);
  vec3 light = grade(texture(sky, from / vec2(1.0, SKY)).rgb);
  float much = green(light);
  // Rays stand in the curtains and wander through them.
  float lean = at.x + slow.x * 0.10 + (at.y - 0.4) * 0.22 * (at.x - 0.45);
  float rays = texture(spots, vec2(lean * 0.85 + time * 0.0060, at.y * 0.035 + time * 0.0042)).b * 0.6
    + texture(spots, vec2(lean * 2.1 - time * 0.0090, at.y * 0.050 - time * 0.0050)).b * 0.4;
  float pulse = texture(spots, at * vec2(0.42, 0.2) + vec2(-time * 0.0100, time * 0.0070)).r;
  return light * (1.0 + smoothstep(0.03, 0.40, much) * (0.95 * (rays - 0.44) + 0.85 * (pulse - 0.45)));
}

vec3 stars(vec2 at, float dark) {
  vec2 spot = at * vec2(2560.0, 1440.0) / 31.0;
  vec2 cell = floor(spot);
  float luck = fract(sin(dot(cell, vec2(41.31, 289.17))) * 43758.5453);
  if (luck < 0.66) return vec3(0.0);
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
    vec2 seen = at + wave * vec2(0.0016, 0.0062) * (0.5 + 3.0 * down);
    light = grade(texture(land, seen).rgb);
    // The moving light is in the water as well, where no mountain stands in front of it.
    vec2 mirror = vec2(seen.x, 2.0 * SHORE - seen.y) + wave * vec2(0.004, 0.020);
    float open = textureLod(map, mirror, 3.0).r * what.g * smoothstep(0.02, 0.12, down);
    if (open > 0.0) {
      vec3 above = heaven(mirror);
      light += above * smoothstep(0.02, 0.30, green(above)) * open * 0.42;
    }
    // And a little of it lies on the snow.
    float all = green(grade(textureLod(sky, vec2(mix(at.x, 0.5, 0.4), 0.45), 7.0).rgb));
    float pulse = texture(spots, vec2(at.x * 0.2 - time * 0.0100, time * 0.0070)).r;
    float snow = dot(light, vec3(0.3, 0.59, 0.11)) * (1.0 - what.g);
    light += vec3(0.04, 0.62, 0.30) * snow * all * (0.5 + 1.1 * pulse);
  }
  if (what.r > 0.001) {
    vec3 above = heaven(at);
    float bright = max(above.r, max(above.g, above.b));
    above += stars(at, 1.0 - smoothstep(0.16, 0.42, bright));
    light = mix(light, above, what.r);
  }
  light *= 1.0 - 0.30 * smoothstep(0.4, 1.0, length((at - 0.5) * vec2(1.0, 0.9)) * 1.4);
  light += (fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  color = vec4(light, 1.0);
}`,
};
