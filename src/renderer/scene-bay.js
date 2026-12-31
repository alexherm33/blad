// The theme Golden Gate: a cable car on a hill above the bay. Clouds drift past behind the tree, the bridge
// and the houses, a gull flies by and a sailing boat goes up and down the bay. build/photos.mjs cuts the
// clouds, the gull and the boat out of the painting, and build/paintings.mjs makes the maps of the rest.
import { painting } from './scene-painting.js';

export default painting({
  id: 'bay',
  land: 'bay-land',
  lanterns: [[0.1405, 0.757, 0.022]],
  petals: 0.045,
  tints: [[0.45, 0.58, 0.08], [0.93, 0.90, 0.22]],
  breeze: 2.4,
  glint: [0.55, 0.55, 0.5],
  start: 12,
  pictures: { heaven: { file: 'bay-sky', repeat: true }, clear: { file: 'bay-clear' }, cut: { file: 'bay-cut' } },
  code: `
// As printed by build/photos.mjs: parts of the height and width of the painting.
const float SKY = 0.4204, ROUND = 0.7969;
const vec2 POINTS = vec2(3840.0, 2160.0), SHEET = vec2(384.0, 272.0);

/** What was cut out: its colours, and lower on the same sheet how much it covers. */
vec4 piece(vec2 corner, vec2 room, vec2 q) {
  if (any(lessThan(q, vec2(1.0))) || any(greaterThan(q, room - 1.0))) return vec4(0.0);
  return vec4(textureLod(cut, (corner + q) / SHEET, 0.0).rgb, smoothstep(0.06, 0.94, textureLod(cut, (corner + q + vec2(0.0, 136.0)) / SHEET, 0.0).r));
}

/** Every flight has its own height and size, and goes the other way than the one before. */
void gull(inout vec3 light, vec2 at, float open) {
  const float EVERY = 40.0, CROSSING = 31.0;
  float flight = floor(time / EVERY), part = (time - flight * EVERY) / CROSSING;
  if (part > 1.0 || open <= 0.0) return;
  vec3 chance = random(vec2(flight, 7.0));
  float way = mod(flight, 2.0) < 0.5 ? 1.0 : -1.0;
  float turn = part * 7.5 + chance.z * 6.28;
  vec2 place = vec2(mix(0.88, 0.12, way > 0.0 ? part : 1.0 - part), mix(0.11, 0.19, chance.x) + 0.022 * sin(turn));
  // A few beats, then it glides as it was painted.
  float strong = smoothstep(-0.30, 0.40, sin(time * 0.75) + 0.2);
  place.y -= 0.0022 * strong * sin(time * 8.0 - 1.2);
  vec2 d = (at - place) * POINTS / mix(0.80, 1.10, chance.y);
  if (abs(d.x) > 190.0 || abs(d.y) > 190.0) return;
  d.x *= way;
  float lean = 0.10 * cos(turn);
  d = mat2(cos(lean), -sin(lean), sin(lean), cos(lean)) * d;
  // The wings bend from the shoulder, and their tips come a moment later.
  float along = d.x < 0.0 ? max(-d.x - 12.0, 0.0) / 120.0 : max(d.x - 14.0, 0.0) / 138.0;
  float beat = 0.5 + 0.5 * sin(time * 8.0 - 0.8 * along);
  d.y -= strong * pow(along, 1.35) * (d.x < 0.0 ? mix(34.0, -66.0, beat) : mix(96.0, -14.0, beat));
  vec4 bird = piece(vec2(0.0), vec2(320.0, 136.0), d + vec2(144.0, 90.0));
  light = mix(light, bird.rgb, bird.a * open);
}

void boat(inout vec3 light, vec2 at) {
  float way = time * 0.037 - 0.45;
  vec2 d = (at - vec2(0.460 + 0.112 * sin(way), 0.5953 + 0.0005 * sin(time * 1.1))) * POINTS;
  if (abs(d.x) > 60.0 || abs(d.y) > 110.0) return;
  // At the end of its way it goes about.
  float side = clamp(cos(way) * 6.0, -1.0, 1.0);
  d.x /= (side < 0.0 ? -1.0 : 1.0) * max(abs(side), 0.25);
  float rock = 0.045 * sin(time * 0.9);
  vec2 q = mat2(cos(rock), -sin(rock), sin(rock), cos(rock)) * d + vec2(32.0, 90.0);
  vec4 hull = piece(vec2(320.0, 0.0), vec2(64.0, 104.0), q);
  if (d.y > 0.0) {
    float wave = texture(spots, vec2(at.x * 6.0, at.y * 60.0 - time * 0.12)).r - 0.5;
    vec4 below = piece(vec2(320.0, 0.0), vec2(64.0, 104.0), vec2(q.x + wave * 26.0, 90.0 - d.y * 1.9));
    light = mix(light, below.rgb, below.a * 0.42 * smoothstep(48.0, 4.0, d.y) * smoothstep(-0.16, 0.10, wave));
  }
  light = mix(light, hull.rgb, hull.a);
}
`,
  behind: `
  float open = texture(clear, at + shift).r;
  open = max(open - 0.02, 0.0) / 0.98;
  light = mix(light, texture(heaven, vec2((at.x - (time - 12.0) * 0.0021) / ROUND, at.y / SKY)).rgb, open);
`,
  front: `
  gull(light, at, texture(clear, at + shift).r);
  boat(light, at);
`,
});
