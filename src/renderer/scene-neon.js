// The theme Neon harbour: a tram and a tea house above a harbour full of neon, on a rainy night. Rain falls
// and makes rings on the street, signs flicker, boats rock, and a train and flying cars pass by. Those are taken
// from the painting itself, where the sky and the bridge next to them fill the spot they leave.
// The map "neon-rain" from build/paintings.mjs says where it rains, where the street is wet, and where the boats and the free sky are.
import { painting } from './scene-painting.js';

export default painting({
  id: 'neon',
  lanterns: [[0.87, 0.14, 0.06], [0.768, 0.386, 0.03], [0.779, 0.475, 0.018], [0.569, 0.614, 0.022], [0.629, 0.614, 0.022], [0.93, 0.765, 0.045], [0.364, 0.682, 0.022], [0.404, 0.653, 0.016], [0.447, 0.632, 0.012]],
  petals: 0,
  breeze: 2.2,
  mist: [0.3, 0.37, 0.52],
  glint: [0.3, 0.34, 0.42],
  start: 14,
  pictures: { wet: { file: 'neon-rain' } },
  code: `
/** The sky without what flies there: what is above and below it, mirrored, so that it fits at both edges. */
vec3 sky(vec2 q, vec2 from, vec2 room) {
  vec3 above = texture(land, vec2(q.x, 2.0 * (from.y - room.y) - q.y), -0.5).rgb;
  vec3 below = texture(land, vec2(q.x, 2.0 * (from.y + room.y) - q.y), -0.5).rgb;
  return mix(above, below, clamp((q.y - from.y) / room.y * 0.5 + 0.5, 0.0, 1.0));
}

/** Something that flies: painted at \`from\`, with half its width and height in \`room\`. It sets off again and again. */
void flyer(inout vec3 light, vec2 at, float open, vec2 from, vec2 room, vec2 way, float every, float crossing, float late) {
  vec2 d = (at - from) / room;
  float there = 1.0 - smoothstep(0.88, 1.0, max(abs(d.x), abs(d.y)));
  if (there > 0.0) light = mix(light, sky(at, from, room), there);
  float part = mod(time + late, every) / crossing;
  if (part > 1.0 || open <= 0.0) return;
  vec2 place = vec2(mix(way.x, way.y, part), from.y + 0.0016 * sin(time * 0.8 + late));
  d = (at - place) / room;
  float cover = 1.0 - smoothstep(0.80, 1.0, max(abs(d.x), abs(d.y)));
  // Only what stands out from the sky comes along. Far away it is lost in the rain.
  if (cover > 0.0) light += (texture(land, from + d * room, -0.5).rgb - sky(from + d * room, from, room)) * cover * open * smoothstep(1.0, 0.85, part);
}

/** The bridge goes up a little to the right. */
float deck(float x) { return 0.4893 - 0.0625 * (x - 0.40); }

void train(inout vec3 light, vec2 at) {
  const float LEFT = 0.4345, RIGHT = 0.5035;
  float high = deck(at.x) - at.y;
  float row = smoothstep(-0.0040, -0.0028, high) * smoothstep(0.0150, 0.0130, high);
  if (row <= 0.0 || at.x < 0.345 || at.x > 0.56) return;
  float there = row * smoothstep(LEFT - 0.0015, LEFT, at.x) * smoothstep(RIGHT + 0.0015, RIGHT, at.x);
  if (there > 0.0) {
    float x = LEFT - (at.x - LEFT) * 0.62;
    light = mix(light, texture(land, vec2(x, deck(x) - high), -0.5).rgb, there);
  }
  // It comes from behind the towers and goes behind the tram.
  float part = mod(time + 2.0, 34.0) / 15.0;
  if (part > 1.0) return;
  float x = at.x - mix(-0.165, 0.125, part);
  float cover = row * smoothstep(LEFT - 0.0015, LEFT, x) * smoothstep(RIGHT + 0.0015, RIGHT, x) * smoothstep(0.366, 0.374, at.x) * smoothstep(0.5475, 0.5465, at.x);
  if (cover > 0.0) light = mix(light, texture(land, vec2(x, deck(x) - high), -0.5).rgb, cover);
}

/** One layer of rain: thin streaks, each in a column of its own, with its own speed and length. */
float rain(vec2 p, float columns, float speed, float length, float width) {
  p.x += p.y * 0.018;
  float x = p.x * columns, column = floor(x);
  vec3 chance = random(vec2(column, columns));
  float y = p.y / (length * 7.0) - time * speed * (0.8 + 0.4 * chance.x) / (length * 7.0) + chance.y * 31.0;
  vec3 more = random(vec2(column, mod(floor(y), 289.0) + 11.0));
  float along = fract(y) * 7.0 - more.x * 5.0;
  float streak = smoothstep(0.0, 0.9, along) * smoothstep(1.1, 0.95, along);
  return streak * smoothstep(width, 0.0, abs(fract(x) - 0.3 - 0.4 * more.y)) * (0.4 + 0.6 * more.z);
}

/** A drop on the street makes a ring that grows and fades. */
float ring(vec2 at, float cells, float seed) {
  vec2 p = at * vec2(1.7778, 3.6) * cells;
  vec2 cell = floor(p);
  float turn = time * 0.75 + random(cell + seed).x * 9.0;
  vec3 chance = random(cell + seed + floor(turn) * 3.7);
  if (chance.z > 0.55) return 0.0;
  float age = fract(turn), far = length(fract(p) - 0.5 - (chance.xy - 0.5) * 0.35), edge = age * 0.30;
  return (smoothstep(0.022, 0.0, abs(far - edge)) + 0.5 * smoothstep(0.018, 0.0, abs(far - edge * 0.55))) * (1.0 - age) * (1.0 - age);
}

/** A neon sign glows a little stronger and weaker, and now and then it falters. */
void glow(inout vec3 light, vec2 at, vec2 place, vec2 room, float n) {
  vec2 d = (at - place) / room;
  float near = exp(-dot(d, d) * 1.4);
  if (near < 0.01) return;
  float beat = floor(time * 11.0);
  float falters = step(0.90, random(vec2(floor(time * 0.45), n)).x) * step(0.5, random(vec2(beat, n + 5.0)).y);
  light *= 1.0 + near * (0.10 * sin(time * 1.7 + n * 2.3) + 0.05 * sin(time * 6.1 + n) - 0.42 * falters);
}
`,
  behind: `
  vec3 wet = max(texture(wet, at).rgb - 0.03, 0.0) / 0.97;
  if (at.x < 0.25) {
    // The boats, each in its own time. The smaller one is further away.
    float small = step(0.16, at.x), rock = time * 0.9 + small * 2.0;
    float across = at.x - mix(0.083, 0.211, small);
    vec2 sway = vec2(0.0007 * sin(rock * 0.63) * (0.58 - at.y) * 9.0, 0.0013 * sin(rock) + 0.022 * across * sin(rock * 0.71 + 1.0));
    if (wet.b > 0.0) light = texture(land, at + shift + sway * wet.b * mix(1.0, 0.6, small), -0.5).rgb;
  } else {
    flyer(light, at, wet.b, vec2(0.3215, 0.1550), vec2(0.0230, 0.0190), vec2(0.23, 0.66), 47.0, 40.0, 9.0);
    flyer(light, at, wet.b, vec2(0.3705, 0.1920), vec2(0.0340, 0.0210), vec2(0.23, 0.66), 41.0, 27.0, 0.0);
    flyer(light, at, wet.b, vec2(0.3935, 0.4315), vec2(0.0190, 0.0125), vec2(0.35, 0.57), 53.0, 34.0, 4.0);
    train(light, at);
  }
`,
  front: `
  glow(light, at, vec2(0.947, 0.305), vec2(0.050, 0.075), 1.0);
  glow(light, at, vec2(0.812, 0.350), vec2(0.040, 0.085), 2.0);
  glow(light, at, vec2(0.058, 0.110), vec2(0.012, 0.100), 3.0);
  glow(light, at, vec2(0.140, 0.280), vec2(0.050, 0.030), 4.0);
  glow(light, at, vec2(0.198, 0.270), vec2(0.022, 0.110), 5.0);
  glow(light, at, vec2(0.240, 0.060), vec2(0.022, 0.050), 6.0);
  glow(light, at, vec2(0.113, 0.220), vec2(0.022, 0.025), 7.0);

  // Colours on the street and the water glitter.
  light *= 1.0 + part.g * 0.9 * (spark - 0.25) * smoothstep(0.15, 0.5, bright);
  if (wet.g > 0.0) light += wet.g * (ring(at, 9.0, 3.0) + 0.7 * ring(at + 0.37, 14.0, 23.0)) * (0.10 + light * 0.55);
  if (wet.r > 0.0) {
    vec2 q = at * vec2(1.7778, 1.0);
    float fall = 0.50 * rain(q, 210.0, 0.85, 0.045, 0.16) + 0.65 * rain(q + 0.31, 120.0, 1.25, 0.085, 0.13) + 0.60 * rain(q + 0.77, 52.0, 1.9, 0.16, 0.07);
    light += wet.r * fall * (vec3(0.13, 0.17, 0.25) + light * 0.30);
  }
`,
});
