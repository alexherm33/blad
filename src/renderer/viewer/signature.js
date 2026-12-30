import { el } from '../dom.js';
import { pdfjs } from './pdf.js';

const { SignatureExtractor } = pdfjs;
const FONTS = [
  { label: 'Slanted', family: '"Segoe Script"' },
  { label: 'Loose', family: '"Ink Free"' },
  { label: 'Classic', family: '"Lucida Handwriting", "Monotype Corsiva", "Gabriola"' },
];
const FRAME = { pageWidth: 1000, pageHeight: 1000, rotation: 0, innerMargin: 0 };
const PAD = { width: 560, height: 200 };

/** How large a signature starts out on the page, in points: at most 40 high and 170 wide. */
export function startHeight({ curves }) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const points of curves) {
    for (let i = 0; i < points.length; i += 2) {
      left = Math.min(left, points[i]);
      right = Math.max(right, points[i]);
      top = Math.min(top, points[i + 1]);
      bottom = Math.max(bottom, points[i + 1]);
    }
  }
  const ratio = (right - left) / Math.max(1, bottom - top);
  return Math.max(12, Math.min(40, 170 / Math.max(ratio, 0.1)));
}

export function outlineOf({ curves, thickness, width, height, areContours }) {
  const side = Math.max(width, height);
  return SignatureExtractor.processDrawnLines({
    lines: { curves: curves.map((points) => ({ points })), thickness, width, height },
    ...FRAME,
    pageWidth: side,
    pageHeight: side,
    mustSmooth: false,
    areContours,
  })?.outline;
}

export function preview(signature) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const outline = signature && outlineOf(signature);
  if (!outline) return svg;
  svg.setAttribute('viewBox', outline.viewBox);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('class', signature.areContours ? 'inked filled' : 'inked');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', outline.toSVGPath());
  if (!signature.areContours) path.setAttribute('stroke-width', outline.thickness);
  svg.append(path);
  return svg;
}

const pack = (extracted) =>
  extracted && {
    curves: extracted.newCurves.map((points) => Array.from(points, (value) => Math.round(value * 100) / 100)),
    areContours: extracted.areContours,
    thickness: extracted.thickness,
    width: extracted.width,
    height: extracted.height,
  };

/** Dialog to draw, type or load a signature. Resolves with { signature, keep } or null. */
export function makeSignature() {
  return new Promise((resolve) => {
    let mode = 'draw';
    let font = FONTS[0].family;
    let picture = null;
    const strokes = [];

    /* draw */
    const pad = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    pad.setAttribute('viewBox', `0 0 ${PAD.width} ${PAD.height}`);
    pad.setAttribute('class', 'pad');
    pad.setAttribute('role', 'img');
    pad.setAttribute('aria-label', 'Drawing area. Use the Type tab if you can’t draw here.');
    let line = null;
    const point = (event) => {
      const box = pad.getBoundingClientRect();
      return [((event.clientX - box.left) / box.width) * PAD.width, ((event.clientY - box.top) / box.height) * PAD.height];
    };
    const trace = () => {
      const { points, node } = line;
      let d = `M${points[0]} ${points[1]}`;
      for (let i = 2; i < points.length; i += 2) d += `L${points[i]} ${points[i + 1]}`;
      node.setAttribute('d', points.length === 2 ? `${d}h.1` : d);
    };
    pad.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      pad.setPointerCapture(event.pointerId);
      const node = document.createElementNS(pad.namespaceURI, 'path');
      pad.append(node);
      line = { points: point(event), node };
      strokes.push(line);
      trace();
      update();
    });
    pad.addEventListener('pointermove', (event) => {
      if (!line) return;
      for (const step of event.getCoalescedEvents?.() ?? [event]) {
        const [x, y] = point(step);
        const [lastX, lastY] = line.points.slice(-2);
        if (Math.hypot(x - lastX, y - lastY) >= 2) line.points.push(x, y);
      }
      trace();
    });
    const lift = () => {
      line = null;
      update();
    };
    pad.addEventListener('pointerup', lift);
    pad.addEventListener('pointercancel', lift);
    const clear = el('button', { type: 'button', class: 'link' }, 'Start over');
    clear.addEventListener('click', () => {
      strokes.length = 0;
      pad.replaceChildren();
      update();
    });

    /* type */
    const typed = el('input', { class: 'field typed', type: 'text', maxlength: 60, 'aria-label': 'Your name', placeholder: 'Your name' });
    const fonts = el('div', { class: 'fonts', role: 'radiogroup', 'aria-label': 'Handwriting' });
    for (const { label, family } of FONTS) {
      const radio = el('input', { type: 'radio', name: 'hand', value: label });
      radio.checked = family === font;
      radio.addEventListener('change', () => {
        font = family;
        typed.style.fontFamily = family;
      });
      fonts.append(el('label', {}, radio, label));
    }
    typed.style.fontFamily = font;
    typed.addEventListener('input', () => update());

    /* picture */
    const chooser = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/bmp', hidden: true });
    const choose = el('button', { type: 'button', class: 'button' }, 'Choose a picture');
    const shown = el('div', { class: 'shown' });
    choose.addEventListener('click', () => chooser.click());
    chooser.addEventListener('change', async () => {
      const [file] = chooser.files;
      if (!file) return;
      error.textContent = '';
      try {
        const bitmap = await createImageBitmap(file);
        picture = pack(SignatureExtractor.process(bitmap, 1000, 1000, 0, 0));
        bitmap.close();
      } catch (reason) {
        console.warn(reason);
        picture = null;
      }
      if (!picture) error.textContent = 'No signature found in this picture. Use dark ink on white paper.';
      shown.replaceChildren(preview(picture));
      update();
    });

    const panels = {
      draw: el('div', {}, pad, clear),
      type: el('div', { hidden: true }, typed, fonts),
      picture: el('div', { hidden: true }, el('p', {}, 'Photograph or scan your signature in dark ink on white paper.'), shown, choose, chooser),
    };
    const switcher = el('div', { class: 'segments', role: 'tablist', 'aria-label': 'How to sign' });
    for (const [name, label] of [['draw', 'Draw'], ['type', 'Type'], ['picture', 'Picture']]) {
      const button = el('button', { type: 'button', role: 'tab', 'aria-selected': String(name === mode) }, label);
      button.addEventListener('click', () => {
        mode = name;
        for (const other of switcher.children) other.setAttribute('aria-selected', String(other === button));
        for (const [key, panel] of Object.entries(panels)) panel.hidden = key !== name;
        if (name === 'type') typed.focus();
        error.textContent = '';
        update();
      });
      switcher.append(button);
    }

    const keep = el('input', { type: 'checkbox' });
    keep.checked = true;
    const error = el('p', { class: 'error', role: 'alert' });
    const add = el('button', { type: 'button', class: 'button primary', disabled: true }, 'Add to page');
    const cancel = el('button', { type: 'button', class: 'button' }, 'Cancel');
    const dialog = el(
      'dialog',
      { class: 'signature-dialog', 'aria-labelledby': 'signature-title' },
      el('h2', { id: 'signature-title' }, 'New signature'),
      switcher,
      ...Object.values(panels),
      error,
      el('label', { class: 'check' }, keep, 'Keep it for next time (encrypted, on this computer only)'),
      el('div', { class: 'actions' }, cancel, add),
    );

    const update = () => {
      add.disabled = { draw: !strokes.length, type: !typed.value.trim(), picture: !picture }[mode];
    };
    const build = () => {
      if (mode === 'picture') return picture;
      if (mode === 'type') {
        return pack(SignatureExtractor.extractContoursFromText(typed.value.trim(), { fontFamily: font, fontStyle: 'normal', fontWeight: '400' }, 1000, 1000, 0, 0));
      }
      const curves = strokes.map(({ points }) => ({ points }));
      return pack(SignatureExtractor.processDrawnLines({ lines: { curves, thickness: 3, ...PAD }, ...FRAME, mustSmooth: false, areContours: false }));
    };
    const finish = (value) => {
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    add.addEventListener('click', () => {
      const signature = build();
      if (!signature?.curves.length) {
        error.textContent = 'That didn’t give a usable signature. Try once more.';
        return;
      }
      finish({ signature: { id: crypto.randomUUID(), ...signature }, keep: keep.checked });
    });
    cancel.addEventListener('click', () => finish(null));
    dialog.addEventListener('cancel', () => finish(null));
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    document.body.append(dialog);
    dialog.showModal();
  });
}
