// The theme Mountains: snowy peaks and a glacier between two layers of cloud. The mountains stand
// still while the clouds drift past behind and below them. build/photos.mjs cuts the picture.

export default {
  most: 3840 * 2160,
  pictures: {
    land: { file: 'mountains-land' },
    map: { file: 'mountains-map' },
    sky: { file: 'mountains-sky', repeat: true },
    fog: { file: 'mountains-fog', repeat: true },
    spots: { file: 'noise', repeat: 'both' },
  },
  values: (seconds) => ({ time: seconds + 40 }),
  view: `#version 300 es
precision highp float;
uniform vec2 size;
uniform float time;
uniform sampler2D land, map, sky, fog, spots;
out vec4 color;

// As printed by build/photos.mjs: parts of the height and width of the picture.
const float SKY = 0.4704, FOG = 0.6398, ROUND = 0.7969;

/** The wind takes the clouds along and slowly changes their shape. */
vec3 heaven(vec2 at) {
  vec2 stir = textureLod(spots, at * vec2(1.1, 0.8) + vec2(time * 0.0018, time * 0.0011), 2.5).rg - 0.5;
  at += stir * vec2(0.016, 0.012);
  return texture(sky, vec2((at.x - time * 0.0016) / (ROUND * 1.32), 1.0 - (SKY - at.y) / (SKY * 1.32))).rgb;
}

vec3 sea(vec2 at, float large, float speed, float shift) {
  vec2 stir = textureLod(spots, vec2(at.x * 1.2 - time * speed * 0.5, at.y * 2.0 + time * 0.0016) + shift, 3.5).rg - 0.5;
  at += stir * vec2(0.026, 0.030);
  return texture(fog, vec2((at.x - time * speed) / (ROUND * large) + shift, (at.y - FOG) / ((1.0 - FOG) * large))).rgb;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  float fit = max(size.x / 2560.0, size.y / 1440.0);
  vec2 at = (p - size * 0.5) / (fit * vec2(2560.0, 1440.0)) + 0.5;

  vec3 ground = texture(land, at, -0.5).rgb;
  // Shadows of the clouds slide over the slopes.
  float shade = texture(spots, vec2(at.x * 0.55 - time * 0.0032, at.y * 1.1 + at.x * 0.3)).r;
  ground *= mix(vec3(1.05, 1.04, 1.02), vec3(0.81, 0.88, 0.94), smoothstep(0.42, 0.78, shade));
  vec3 light = mix(ground, heaven(at), texture(map, at).r);

  // The sea of clouds, with an edge that rises and falls against the slopes.
  float far = texture(spots, vec2(at.x * 0.9 - time * 0.0042, time * 0.0021)).r;
  float near = texture(spots, vec2(at.x * 2.6 - time * 0.0075, at.y * 3.4 + time * 0.0030)).r;
  // It lies lower in the middle, where the rocks come down furthest.
  float valley = smoothstep(0.28, 0.46, at.x) * (1.0 - smoothstep(0.55, 0.70, at.x));
  float edge = 0.712 + 0.034 * valley - 0.034 * far - 0.046 * (near - 0.35);
  float cover = smoothstep(edge - 0.020, edge + 0.034, at.y);
  // Loose shreds of mist float in front of the rocks.
  float shred = texture(spots, vec2(at.x * 1.5 - time * 0.0050, at.y * 5.2 + time * 0.0012)).r * 0.65 + near * 0.35;
  cover = max(cover, smoothstep(0.56, 0.86, shred) * smoothstep(0.545, 0.690, at.y) * 0.66);
  light = mix(light, sea(vec2(at.x, max(at.y, FOG + 0.045) + 0.040), 1.32, 0.0034, 0.0), cover);

  // Banks of cloud closer by go faster.
  float bank = texture(spots, vec2(at.x * 0.8 - time * 0.0058, at.y * 1.5 + 0.35)).r;
  float front = smoothstep(0.80, 1.02, at.y + (bank - 0.5) * 0.30);
  light = mix(light, sea(at + vec2(0.0, 0.02), 1.55, 0.0072, 0.43), front * 0.9);

  light += (fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  color = vec4(light, 1.0);
}`,
};
