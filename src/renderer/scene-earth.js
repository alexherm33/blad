// The theme Earth: a globe that slowly turns towards you, under a bright star. build/earth.mjs rolls the
// painting out: the land, the clouds, and how much the clouds hide. Here they are wrapped around the globe.

/** How far the globe turns in a second, as an angle. The clouds are a little faster than the ground. */
const TURN = Math.PI / 2 / 340;
const WIND = 1.23;
/** The angle after which the rolled-out painting and its mirror image repeat: twice the length in build/earth.mjs. */
const ROUND = 0.81;

export default {
  most: 3840 * 2160,
  pictures: {
    still: { file: 'earth' },
    ground: { file: 'earth-ground', repeat: 'both' },
    clouds: { file: 'earth-clouds', repeat: 'both' },
    cover: { file: 'earth-cover', repeat: 'both', grey: true },
  },
  values(seconds) {
    const turned = (seconds * TURN) / ROUND;
    return {
      turned: [turned % 1, (turned * WIND) % 1], // The ground and the clouds.
      time: seconds % 3600,
      begun: Math.min(1, seconds / 9),
    };
  },
  view: `#version 300 es
precision highp float;
uniform vec2 size, turned;
uniform float time, begun;
uniform sampler2D still, ground, clouds, cover;
out vec4 color;

// As in build/earth.mjs, in points of the painting, and as printed by it.
const vec2 POINTS = vec2(3840.0, 2160.0), MIDDLE = vec2(1897.8, 6534.7);
const float RADIUS = 5174.0, FROM = 0.2, ROUND = ${ROUND};
const vec3 NEAR = vec3(0.1919, 0.0000, 0.0009), WIDE = vec3(0.0966, 0.2848, 0.3035);
const vec2 STAR = vec2(1978.5, 480.0);

float random(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

vec3 heaven(vec2 p, float above) {
  vec3 light = texture(still, p / POINTS).rgb;
  // Every star has its own time to twinkle. The large one beats, and its rays with it.
  float own = random(floor(p / 24.0));
  light *= 1.0 + 0.5 * smoothstep(0.12, 0.5, light.g) * sin(time * (0.7 + 1.6 * own) + own * 40.0) * step(40.0, distance(p, STAR)) * smoothstep(60.0, 120.0, above);
  vec2 d = abs(p - STAR);
  float beat = 0.5 + 0.5 * sin(time * 0.9) + 0.2 * sin(time * 2.3);
  float rays = exp(-d.x / 40.0 - d.y / 1.6) + exp(-d.y / 34.0 - d.x / 1.6);
  return light + vec3(0.45, 0.68, 1.0) * (rays * 0.55 + exp(-dot(d, d) / 500.0) * 0.35) * beat;
}

void main() {
  // The painting fills the window, as a still picture does.
  vec2 p = (vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) - size * 0.5) / max(size.x / POINTS.x, size.y / POINTS.y) + POINTS * 0.5;
  vec2 q = vec2(p.x - MIDDLE.x, MIDDLE.y - p.y) / RADIUS;
  float deep = sqrt(1.0 - q.x * q.x), inward = (1.0 - length(q)) * RADIUS;
  // The angle from the edge, over the globe towards you.
  float angle = acos(min(q.y / deep, 1.0));
  vec2 at = vec2(p.x / POINTS.x, (angle - FROM) / ROUND);
  vec2 over = vec2(at.x, at.y - turned.y);
  at.y -= turned.x;
  float hide = texture(cover, over).r;
  vec3 globe = texture(ground, at).rgb * (1.0 - hide) + texture(clouds, over).rgb;
  float s = max(inward, 0.0);
  globe *= 1.0 - 0.34 * smoothstep(300.0, 900.0, s);
  globe += (NEAR * exp(-s / 24.0) + WIDE * exp(-s / 170.0)) * (1.0 - 0.85 * hide);

  vec3 light;
  if (inward < 30.0) light = heaven(p, -inward);
  if (inward > 8.0) {
    // The bright edge itself stays. What the painting has right below it makes room in the first seconds.
    float mine = smoothstep(8.0, 30.0, inward);
    mine *= mix(smoothstep(80.0, 130.0, inward), 1.0, smoothstep(0.0, 1.0, begun));
    light = mix(texture(still, p / POINTS).rgb, globe, mine);
  }
  // Keeps smooth areas from showing bands.
  color = vec4(light + (random(p) - 0.5) / 255.0, 1.0);
}`,
};
