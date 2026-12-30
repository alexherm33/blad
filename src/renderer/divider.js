// The bar between two documents that are shown side by side.
const BAR = 8;
/** Neither half gets narrower than this. */
const NARROWEST = 360;
const STEP = 0.02;

export const fraction = (value) => (typeof value === 'number' && value > 0 && value < 1 ? value : 0.5);

/** `save` gets the new place once it is chosen, `done` runs after a drag. */
export function watchDivider({ bar, frames, at, save, done }) {
  let place = fraction(at);
  let drag = null;

  /** The smallest and largest share of the left half in a window this wide. */
  const limits = () => {
    const least = Math.min(0.5, NARROWEST / Math.max(1, frames.clientWidth - BAR));
    return [least, 1 - least];
  };
  const within = (value) => {
    const [least, most] = limits();
    return Math.min(most, Math.max(least, value));
  };
  /** CSS keeps the halves wide enough by itself. This is what screen readers are told. */
  function tell() {
    if (bar.hidden) return;
    const [least, most] = limits();
    for (const [name, value] of Object.entries({ valuemin: least, valuemax: most, valuenow: within(place) })) bar.setAttribute(`aria-${name}`, Math.round(value * 100));
  }
  function put(value) {
    place = value;
    frames.style.setProperty('--split', place);
    tell();
  }
  function choose(value) {
    put(within(value));
    save(place);
  }
  function end() {
    if (!drag) return;
    const { moved, frame } = drag;
    drag = null;
    cancelAnimationFrame(frame);
    frames.classList.remove('dragging');
    if (!moved) return;
    put(moved);
    save(place);
    done();
  }

  bar.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault(); // Or the drag would select text.
    bar.focus({ preventScroll: true });
    bar.setPointerCapture(event.pointerId);
    drag = { from: event.clientX, offset: event.clientX - bar.getBoundingClientRect().left };
    frames.classList.add('dragging'); // The documents would swallow the moves.
  });
  bar.addEventListener('pointermove', ({ clientX }) => {
    if (!drag || (!drag.moved && clientX === drag.from)) return;
    drag.moved = within((clientX - drag.offset - frames.getBoundingClientRect().left) / (frames.clientWidth - BAR));
    // The documents fit their pages again for every width, so once a picture is often enough.
    drag.frame ||= requestAnimationFrame(() => {
      drag.frame = 0;
      put(drag.moved);
    });
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) bar.addEventListener(type, end);
  window.addEventListener('blur', end);
  bar.addEventListener('dblclick', () => choose(0.5));
  bar.addEventListener('keydown', (event) => {
    const [least, most] = limits();
    const value = { ArrowLeft: within(place) - STEP, ArrowRight: within(place) + STEP, Home: least, End: most }[event.key];
    if (value === undefined || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    choose(value);
  });
  new ResizeObserver(tell).observe(frames);
  put(place);
  return { tell };
}
