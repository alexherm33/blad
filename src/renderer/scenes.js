// Backgrounds that really move. The graphics card draws them from pictures made in advance.
// Where that is not possible, or not wanted, the still picture of the same view in themes.css
// stays in sight.

const KINDS = {
  earth: () => import('./scene-earth.js'),
  mountains: () => import('./scene-mountains.js'),
  aurora: () => import('./scene-aurora.js'),
  blossom: () => import('./scene-blossom.js'),
  lake: () => import('./scene-lake.js'),
  town: () => import('./scene-town.js'),
  canal: () => import('./scene-canal.js'),
  bay: () => import('./scene-bay.js'),
  neon: () => import('./scene-neon.js'),
};
const FRAMES = 30;
/** On a very large screen the view is drawn a little coarser, to spare the graphics card. A view with more detail has its own `most`. */
const MOST = 2.6e6;
/** After this many frames that came too late the view is drawn coarser still, down to this many points. */
const LATE = 20;
const LEAST = 1e6;

const CORNERS = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1); }`;

/**
 * Draws one view on a canvas. A view is a shader with its `pictures` and with `values(seconds)`
 * that change while it moves. It may have a `sketch`: a first, smaller drawing that the view uses,
 * for soft light that would cost too much in full size.
 */
export class Scene {
  #gl;
  #kind;
  #view;
  #sketch = null;

  /** Throws when the graphics card is not up to it. */
  constructor(canvas, kind) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
    if (!gl) throw new Error('No graphics card to draw with.');
    this.#gl = gl;
    this.#kind = kind;
    if (kind.sketch) this.#sketch = { ...this.#program(kind.sketch.view), paper: gl.createFramebuffer(), texture: gl.createTexture(), width: 0, height: 0 };
    this.#view = this.#program(kind.view);
  }

  static async of(id, canvas) {
    const { default: kind } = await KINDS[id]();
    const scene = new Scene(canvas, kind);
    await scene.#load();
    return scene;
  }

  #program(view) {
    const gl = this.#gl;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, CORNERS], [gl.FRAGMENT_SHADER, view]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    const at = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) ?? 0;
    for (let i = 0; i < count; i++) {
      const { name } = gl.getActiveUniform(program, i);
      at[name] = gl.getUniformLocation(program, name);
    }
    return { program, at };
  }

  async #load() {
    const gl = this.#gl;
    const all = Object.entries(this.#kind.pictures);
    const pictures = await Promise.all(all.map(async ([, { file }]) => createImageBitmap(await (await fetch(`/scenes/${file}.webp`)).blob(), { colorSpaceConversion: 'none' })));
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
    // `repeat`: true for pictures that go on to the left and the right, 'both' for all sides.
    all.forEach(([name, { grey, repeat }], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, ...(grey ? [gl.R8, gl.RED] : [gl.RGB8, gl.RGB]), gl.UNSIGNED_BYTE, pictures[unit]);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat === 'both' ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      for (const part of [this.#view, this.#sketch]) {
        if (!part?.at[name]) continue;
        gl.useProgram(part.program);
        gl.uniform1i(part.at[name], unit);
      }
      pictures[unit].close();
    });
    if (!this.#sketch) return;
    gl.activeTexture(gl.TEXTURE0 + all.length);
    gl.bindTexture(gl.TEXTURE_2D, this.#sketch.texture);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.useProgram(this.#view.program);
    gl.uniform1i(this.#view.at.sketch, all.length);
  }

  /** The active texture unit stays that of the sketch, the last one. */
  #resizeSketch(width, height) {
    const gl = this.#gl;
    Object.assign(this.#sketch, { width, height });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#sketch.paper);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.#sketch.texture, 0);
  }

  #fill({ program, at }, values, width, height) {
    const gl = this.#gl;
    gl.useProgram(program);
    gl.viewport(0, 0, width, height);
    for (const [name, value] of Object.entries({ ...values, size: [width, height] })) {
      if (!at[name]) continue;
      if (Array.isArray(value)) gl[`uniform${value.length}f`](at[name], ...value);
      else gl.uniform1f(at[name], value);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  draw(seconds) {
    const gl = this.#gl;
    const { width, height } = gl.canvas;
    const values = this.#kind.values(seconds);
    if (this.#sketch) {
      const [across, down] = [width, height].map((side) => Math.max(1, Math.round(side * this.#kind.sketch.part)));
      if (across !== this.#sketch.width || down !== this.#sketch.height) this.#resizeSketch(across, down);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.#sketch.paper);
      this.#fill(this.#sketch, values, across, down);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    this.#fill(this.#view, values, width, height);
  }

  /** How many points a drawing may have. */
  get most() {
    return this.#kind.most ?? MOST;
  }

  /** Give the memory on the graphics card back. */
  end() {
    this.#gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** Does this theme have a view that moves by itself? */
export const movesByItself = (id) => id in KINDS;

let current = null;

/** Let the view of this theme move in the window. Without an `id`, or for other themes, nothing moves. */
export function moveScene(place, id) {
  if (!movesByItself(id)) id = null;
  if (current?.id === id) return;
  current?.stop();
  if (id) start(place, id);
}

function start(place, id) {
  const canvas = document.createElement('canvas');
  let [scene, frame, last, seconds, late, most] = [null, 0, 0, 0, 0, MOST];
  const fit = () => {
    const sharpness = Math.min(devicePixelRatio, 1.5, Math.sqrt(most / (innerWidth * innerHeight || 1)));
    canvas.width = Math.max(1, Math.round(innerWidth * sharpness));
    canvas.height = Math.max(1, Math.round(innerHeight * sharpness));
    scene?.draw(seconds);
  };
  const me = {
    id,
    stop() {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', fit);
      canvas.remove();
      scene?.end();
      if (current === me) current = null;
      me.stopped = true;
    },
  };
  current = me;
  const move = (now) => {
    frame = requestAnimationFrame(move);
    const passed = now - last;
    if (passed < 1000 / FRAMES - 4) return;
    last = now;
    if (!canvas.checkVisibility()) return; // Full screen has no background.
    seconds += Math.min(passed, 100) / 1000; // After a pause it goes on where it was.
    late = passed > 55 && passed < 500 ? late + 1 : Math.max(0, late - 1);
    if (late > LATE && canvas.width * canvas.height > LEAST) {
      late = 0;
      most = Math.max(LEAST, (canvas.width * canvas.height) / 2);
      fit();
    }
    scene.draw(seconds);
  };
  canvas.addEventListener('webglcontextlost', () => me.stopped || me.stop());
  fit();
  Scene.of(id, canvas).then(
    (ready) => {
      if (me.stopped) return ready.end();
      scene = ready;
      most = ready.most;
      fit();
      place.prepend(canvas);
      window.addEventListener('resize', fit);
      frame = requestAnimationFrame(move);
      return undefined;
    },
    (error) => {
      console.info(`The background stands still: ${error.message}`);
      if (!me.stopped) me.stop();
    },
  );
}
