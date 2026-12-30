// The theme Earth: a globe that slowly turns towards you, under a bright star.
// Its pictures are made by build/earth.mjs.

/** Seconds for a quarter of the globe to pass. Then its pictures repeat. */
const QUARTER = 340;
/** The clouds are a little faster than the ground. */
const WIND = 1500;

export default {
  pictures: { sky: { file: 'earth-sky' }, ground: { file: 'earth-ground', repeat: true }, clouds: { file: 'earth-clouds', repeat: true, grey: true } },
  values(seconds) {
    const turned = seconds / QUARTER;
    return {
      turned: [turned % 1, (turned + seconds / WIND) % 1], // The ground and the clouds.
      beat: 1 + 0.14 * Math.sin(seconds * 0.9) + 0.06 * Math.sin(seconds * 2.3),
    };
  },
  view: `#version 300 es
precision highp float;
uniform vec2 size;
uniform vec2 turned;
uniform float beat;
uniform sampler2D sky, ground, clouds;
out vec4 color;

const vec2 STAR = vec2(0.516, 0.2293);

vec3 heaven(vec2 p) {
  float fit = max(size.x / 2560.0, size.y / 1440.0);
  vec3 light = texture(sky, (p - size * STAR) / (fit * vec2(2560.0, 1440.0)) + STAR).rgb;
  vec2 d = abs(p - size * STAR) / size.y;
  float far = length(d);
  float shine = exp(-far * far / 0.00003) * 1.4 + 0.0016 / (far + 0.004) * exp(-far * 7.0);
  float rays = exp(-d.x / 0.026 - d.y / 0.0013) + exp(-d.y / 0.022 - d.x / 0.0013);
  return light + vec3(0.78, 0.91, 1.0) * (shine + rays * 0.75) * beat;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  float radius = 1.32 * max(size.x, size.y * 1.2);
  vec2 q = vec2(p.x - size.x * 0.5, size.y * 0.63 + radius - p.y) / radius;
  float r = length(q);
  float side = abs(q.x) / 0.38;

  // Thin air catches the light just above the edge.
  float above = max(r - 1.0, 0.0);
  vec3 outside = heaven(p) * smoothstep(0.0, 0.03, above + 0.012);
  outside += (vec3(0.42, 0.68, 1.0) * exp(-above / 0.0045) * 0.75 + vec3(0.34, 0.42, 0.52) * exp(-above / 0.03) * 0.42) * (1.0 - 0.6 * side * side);

  vec3 inside = vec3(0.0);
  float edge = 0.75 / radius;
  if (r < 1.0 + edge) {
    float z = sqrt(max(1.0 - r * r, 0.0));
    vec2 at = vec2(atan(q.y, z) / 1.5707963, 0.5 + asin(q.x) / 0.78539816);
    vec3 land = texture(ground, at + vec2(turned.x, 0.0)).rgb;
    vec2 over = at + vec2(turned.y, 0.0);
    float cloud = texture(clouds, over).r;
    float shade = texture(clouds, over + vec2(0.0045, -0.002)).r;
    inside = land * 1.2 * (1.0 - 0.5 * shade);
    inside = mix(inside, vec3(0.9, 0.95, 1.0) * (0.78 + 0.3 * cloud), smoothstep(0.02, 0.9, cloud) * 0.94);
    // Day near the edge, dusk at the bottom and the sides.
    inside *= mix(0.16, 1.15, smoothstep(0.74, 0.975, q.y)) * (1.0 - 0.55 * smoothstep(0.35, 1.05, side));
    float haze = pow(1.0 - z, 3.2);
    inside = mix(inside, vec3(0.36, 0.62, 0.95), haze * 0.62 * (1.0 - 0.5 * side * side));
    inside += vec3(0.72, 0.86, 1.0) * exp(-max(1.0 - r, 0.0) / 0.0022) * 0.8 * (1.0 - 0.7 * side * side);
  }
  vec3 light = mix(inside, outside, smoothstep(1.0 - edge, 1.0 + edge, r));
  // Keeps smooth areas from showing bands.
  light += (fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  color = vec4(light, 1.0);
}`,
};
