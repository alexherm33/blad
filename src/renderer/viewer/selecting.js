// Selecting text with the mouse, and showing what is selected.
//
// To the browser a page is a heap of loose words. Over the white between them a selection
// stands still, jumps a whole line, or runs on to the end of the page. So the place in the
// text that belongs to the mouse is worked out here, from where the words are on the paper.

/** A hand that moves this little while it clicks does not want to select anything. */
const SLIP = 3;
/** Text within this many degrees runs in the same direction, as on a crooked scan. */
const SAME_WAY = 3;
const SVG = 'http://www.w3.org/2000/svg';

/** In the layer with the text, but not part of the text. */
export const EXTRAS = '.selected-text, .endOfContent, .editToolbar';

const between = (value, low, high) => Math.max(low, Math.min(high, value));
const outside = (value, low, high) => Math.max(low - value, 0, value - high);
const apart = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);
const shared = (p, q) => Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
export const turned = (x, y, angle) => {
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  return [x * cos + y * sin, y * cos - x * sin];
};

/** Where the words of one page are, in pixels from its corner. */
export class PageText {
  #directions = new Map();
  #range = document.createRange();

  constructor(layer) {
    this.layer = layer;
    this.box = layer.getBoundingClientRect();
    this.pieces = [];
    const main = Number(layer.dataset.mainRotation) || 0;
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.data.trim()) continue;
      let span = node.parentElement;
      while (span.classList.contains('highlight')) span = span.parentElement; // Search results.
      if (!span.matches('span:not([role=img])') || span.closest(EXTRAS)) continue;
      const piece = { node, order: this.pieces.length, angle: main + (parseFloat(span.style.getPropertyValue('--rotate')) || 0), size: 0, backwards: span.dir === 'rtl' };
      if (Math.abs(Math.cos((piece.angle * Math.PI) / 90)) < 0.2) piece.size = parseFloat(getComputedStyle(span).fontSize);
      Object.assign(piece, this.#measure(piece, 0, node.length));
      if (piece.length > 0.5 && piece.height > 0.5) this.pieces.push(piece);
    }
    this.stale = false;
    new MutationObserver((changes) => {
      this.stale ||= changes.some(({ target, addedNodes, removedNodes }) => !target.closest?.(EXTRAS) && [...addedNodes, ...removedNodes].some((node) => !node.matches?.(EXTRAS)));
    }).observe(layer, { childList: true, subtree: true });
  }

  /** The middle, length and height of a part of a piece. The browser only gives the upright box around it. */
  #measure({ node, angle, size }, from, to) {
    this.#range.setStart(node, from);
    this.#range.setEnd(node, to);
    const { left, top, width, height } = this.#range.getBoundingClientRect();
    const [cos, sin] = [Math.abs(Math.cos((angle * Math.PI) / 180)), Math.abs(Math.sin((angle * Math.PI) / 180))];
    const tall = size || (height * cos - width * sin) / (cos * cos - sin * sin);
    const long = cos > sin ? (width - tall * sin) / cos : (height - tall * cos) / sin;
    const corner = this.layer.getBoundingClientRect();
    return { x: left + width / 2 - corner.left, y: top + height / 2 - corner.top, length: Math.max(0, long), height: tall };
  }

  /** Every sign of a piece with the place of its middle. An accent belongs to the letter before it. */
  signs(piece) {
    const { data } = piece.node;
    const signs = [];
    for (const { index, 0: sign } of data.matchAll(/\S\p{M}*/gu)) {
      const to = index + sign.length;
      signs.push({ from: index, to, sign, ...this.#measure(piece, index, to) });
    }
    return signs;
  }

  /** A piece, or part of it, as seen when its lines run level. */
  #level(piece, angle) {
    const [along, middle] = turned(piece.x, piece.y, angle);
    return { ...piece, middle, start: along - piece.length / 2, end: along + piece.length / 2, top: middle - piece.height / 2, bottom: middle + piece.height / 2 };
  }

  /** All pieces that run in one direction, each with the stretch of its row that belongs to it. */
  #running(angle) {
    if (this.#directions.has(angle)) return this.#directions.get(angle);
    const pieces = this.pieces.filter((piece) => apart(piece.angle, angle) < SAME_WAY).map((piece) => ({ ...this.#level(piece, angle), from: -Infinity, to: Infinity }));
    const tallest = pieces.reduce((most, { height }) => Math.max(most, height), 0);
    const down = [...pieces].sort((p, q) => p.middle - q.middle);
    for (let i = 0; i < down.length; i++) {
      for (let j = i + 1; j < down.length && down[j].middle - down[i].middle < tallest; j++) {
        const [left, right] = down[i].start <= down[j].start ? [down[i], down[j]] : [down[j], down[i]];
        const [low, gap] = [Math.min(left.height, right.height), right.start - left.end];
        if (shared(left, right) < low * 0.2 || gap < low * -0.5) continue;
        // White between two pieces is shared. In wide white, most of it belongs to the line on its left.
        const edge = right.start - Math.min(gap / 2, right.height * 1.5);
        left.to = Math.min(left.to, edge);
        right.from = Math.max(right.from, edge);
      }
    }
    this.#directions.set(angle, pieces);
    return pieces;
  }

  /** Beside a column that ends earlier than the one next to it, stay in that column. */
  #sameColumn(pieces, best, along, across) {
    const wide = best.height * 2.5;
    const side = along > best.end + wide ? 1 : along < best.start - wide ? -1 : 0;
    if (!side) return best;
    const above = pieces.filter((piece) => (piece.order - best.order) * side > 0 && (side > 0 ? piece.start > best.end : piece.end < best.start) && piece.middle < across && piece.from <= along && piece.to >= along);
    if (above.length < 3) return best;
    const last = above.reduce((low, piece) => (piece.middle > low.middle ? piece : low));
    // Columns are read one after the other, so somewhere the text goes back up.
    const goesUp = side > 0 || pieces.some((piece) => piece.order > last.order && piece.order < best.order && piece.middle < last.middle - last.height);
    return goesUp ? last : best;
  }

  /** The place in the text closest to a point in the window. */
  closest(x, y, angle) {
    const corner = this.layer.getBoundingClientRect();
    let angles = angle === undefined || !this.#running(angle).length ? [] : [angle];
    if (!angles.length) for (const piece of this.pieces) if (!angles.some((other) => apart(other, piece.angle) < SAME_WAY)) angles.push(piece.angle);
    let found = null;
    for (const way of angles) {
      const [along, across] = turned(x - corner.left, y - corner.top, way);
      const pieces = this.#running(way);
      let [best, least] = [null, Infinity];
      for (const piece of pieces) {
        const cost = outside(across, piece.top, piece.bottom) + 3 * outside(along, piece.from, piece.to) + 0.01 * outside(along, piece.start, piece.end);
        if (cost < least) [best, least] = [piece, cost];
      }
      best = this.#sameColumn(pieces, best, along, across);
      const distance = Math.hypot(outside(along, best.start, best.end), outside(across, best.top, best.bottom));
      if (!found || distance < found.distance) found = { piece: best, distance, along, angle: way };
    }
    if (!found) return null;
    const { piece, distance, along } = found;
    return { layer: this.layer, piece, angle: found.angle, node: piece.node, offset: this.#offset(piece, along), near: distance < piece.height };
  }

  #offset(piece, along) {
    const { data } = piece.node;
    const wanted = piece.backwards ? piece.end - along : along - piece.start;
    const reach = (offset) => (offset ? this.#measure(piece, 0, offset).length : 0);
    let [low, high] = [0, data.length];
    if (wanted <= 0) high = 0;
    else if (wanted >= piece.length) low = high;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((reach(middle) + reach(middle + 1)) / 2 < wanted) low = middle + 1;
      else high = middle;
    }
    while (low < data.length && /[\uDC00-\uDFFF]|\p{M}/u.test(data[low])) low++; // Never half a sign.
    return low;
  }

  /** What is selected on this page, as one band for every line. */
  bands(range) {
    const { pieces } = this;
    const seek = (after) => {
      let [low, high] = [0, pieces.length];
      while (low < high) {
        const middle = (low + high) >> 1;
        if (after(pieces[middle].node)) high = middle;
        else low = middle + 1;
      }
      return low;
    };
    const first = seek((node) => range.comparePoint(node, node.length) >= 0);
    const last = seek((node) => range.comparePoint(node, 0) > 0) - 1;
    const bands = [];
    for (let i = first; i <= last; i++) {
      const { node } = pieces[i];
      const from = node === range.startContainer ? range.startOffset : 0;
      const to = node === range.endContainer ? range.endOffset : node.length;
      if (from >= to) continue;
      const whole = from === 0 && to === node.length;
      const part = whole ? pieces[i] : { ...pieces[i], ...this.#measure(pieces[i], from, to), height: pieces[i].height };
      const band = bands.at(-1);
      if (band && apart(band.angle, part.angle) < 1.5) {
        const next = this.#level(part, band.angle);
        const row = shared(band, next) > Math.min(band.height, next.height) / 2;
        if (row && !this.#skipped(band, next, first, last)) {
          for (const edge of ['start', 'top']) band[edge] = Math.min(band[edge], next[edge]);
          for (const edge of ['end', 'bottom']) band[edge] = Math.max(band[edge], next[edge]);
          continue;
        }
      }
      bands.push(this.#level(part, part.angle));
    }
    // Lines that follow each other touch, without white in between.
    for (let i = 1; i < bands.length; i++) {
      const [upper, lower] = [bands[i - 1], bands[i]];
      const gap = lower.top - upper.bottom;
      const low = Math.min(upper.height, lower.height);
      if (apart(upper.angle, lower.angle) >= 1.5 || lower.middle < upper.middle || Math.abs(gap) > low * 0.6) continue;
      if (Math.min(upper.end, lower.end) <= Math.max(upper.start, lower.start)) continue;
      upper.bottom += gap / 2;
      lower.top -= gap / 2;
    }
    return bands;
  }

  /** Is there text in the white between two parts of a row that is not selected itself? */
  #skipped(band, next, first, last) {
    const [from, to] = next.start > band.end ? [band.end, next.start] : [next.end, band.start];
    if (to - from < next.height * 2.5) return false;
    return this.pieces.some((piece, i) => {
      if ((i >= first && i <= last) || apart(piece.angle, band.angle) >= SAME_WAY) return false;
      const other = this.#level(piece, band.angle);
      return other.start >= from && other.end <= to && shared(band, other) > other.height / 2;
    });
  }

  /** The bands as the outline of an SVG path. The layer is one wide and one high. With `room`, they stick out that part of their height above and below, and a quarter of it at the ends. */
  outline(range, room = 0) {
    const main = Number(this.layer.dataset.mainRotation) || 0;
    const { width, height } = this.box;
    const corner = (along, across, angle) => {
      const [x, y] = turned(along, across, -angle);
      const [u, v] = [x / width, y / height];
      return (main === 90 ? [v, 1 - u] : main === 180 ? [1 - u, 1 - v] : main === 270 ? [1 - v, u] : [u, v]).map((part) => part.toFixed(5)).join(' ');
    };
    return this.bands(range).map(({ start, end, top, bottom, angle }) => {
      const extra = (bottom - top) * room;
      const [from, to, upper, lower] = [start - extra / 4, end + extra / 4, top - extra, bottom + extra];
      return `M${corner(from, upper, angle)}L${corner(to, upper, angle)}L${corner(to, lower, angle)}L${corner(from, lower, angle)}Z`;
    }).join('');
  }
}

/** The word around a place in the text, as two offsets. */
function wordAt({ data }, offset) {
  const inWord = (sign) => sign !== undefined && /[\p{L}\p{N}\p{M}_'’-]/u.test(sign);
  let [from, to] = [offset, offset];
  while (inWord(data[from - 1])) from--;
  while (inWord(data[to])) to++;
  return [from, to];
}

/** Let the selection follow the mouse. `ready` tells if the tool in hand selects text. */
export function watchSelecting({ container, eventBus, ready }) {
  const known = new WeakMap();
  const selection = document.getSelection();
  let drag = null;
  let frame = 0;

  const textOf = (layer) => {
    const { width, height } = layer.getBoundingClientRect();
    let text = known.get(layer);
    if (!text || text.stale || text.box.width !== width || text.box.height !== height) known.set(layer, (text = new PageText(layer)));
    return text;
  };

  const closest = (x, y, angle) => {
    const layers = [...container.querySelectorAll('.page .textLayer:not([hidden])')].map((layer) => {
      const { left, right, top, bottom } = layer.getBoundingClientRect();
      return { layer, distance: Math.hypot(outside(x, left, right), outside(y, top, bottom)) };
    });
    for (const { layer } of layers.sort((a, b) => a.distance - b.distance)) {
      const place = textOf(layer).closest(x, y, angle);
      if (place) return place;
    }
    return null;
  };

  const draw = () => {
    const range = selection.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null;
    for (const layer of container.querySelectorAll('.page .textLayer')) {
      const outline = range?.intersectsNode(layer) ? textOf(layer).outline(range) : '';
      let picture = layer.querySelector(':scope > .selected-text');
      if (!outline) {
        picture?.remove();
        continue;
      }
      if (!picture) {
        picture = document.createElementNS(SVG, 'svg');
        for (const [name, value] of Object.entries({ class: 'selected-text', viewBox: '0 0 1 1', preserveAspectRatio: 'none', 'aria-hidden': 'true' })) picture.setAttribute(name, value);
        picture.append(document.createElementNS(SVG, 'path'));
        layer.append(picture);
      }
      if (picture.firstChild.getAttribute('d') !== outline) picture.firstChild.setAttribute('d', outline);
    }
  };

  const select = (from, to) => {
    if (selection.anchorNode === from.node && selection.anchorOffset === from.offset && selection.focusNode === to.node && selection.focusOffset === to.offset) return;
    selection.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
  };

  /** From a double click, whole words are added on either side. */
  const selectWords = (place) => {
    const { word } = drag;
    const side = word.comparePoint(place.node, place.offset);
    const [from, to] = wordAt(place.node, place.offset);
    const [first, last] = [{ node: word.startContainer, offset: word.startOffset }, { node: word.endContainer, offset: word.endOffset }];
    if (side < 0) select(last, { node: place.node, offset: from });
    else select(first, side > 0 ? { node: place.node, offset: to } : last);
  };

  /** The browser has moved the selection already. Put it right before that is painted. */
  const follow = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!drag) return;
    if (drag.words && !drag.word) {
      if (selection.isCollapsed) return;
      drag.word = selection.getRangeAt(0).cloneRange();
    }
    const { start } = drag;
    if (!(start?.node ?? drag.word.startContainer).isConnected) {
      drag = null;
      return;
    }
    const { left, top } = container.getBoundingClientRect();
    const place = closest(between(drag.x, left, left + container.clientWidth - 1), between(drag.y, top, top + container.clientHeight - 1), start?.angle);
    if (!place) return;
    if (drag.words) {
      if (drag.moved) selectWords(place);
    } else {
      // From the white far from any text, wait until the mouse reaches a word or another line.
      const row = place.layer === start.layer && start.piece && Math.abs(place.piece.middle - start.piece.middle) < start.piece.height / 2;
      drag.live ||= drag.moved && (start.near || place.near || !row);
      select(start, drag.live ? place : start);
    }
    draw();
  };
  const soon = () => (frame ||= requestAnimationFrame(follow));

  container.addEventListener('mousedown', (event) => {
    drag = null;
    const { target, clientX: x, clientY: y, detail } = event;
    if (event.button !== 0 || event.defaultPrevented || !ready()) return;
    // The buttons for the selected text lie among the text. They still need the selection.
    if (target.closest('.editToolbar')) return;
    const layer = target.closest('.textLayer');
    const { left, top } = container.getBoundingClientRect();
    const desk = !target.closest('.page') && target.closest('.pdfViewer, #container') && x < left + container.clientWidth && y < top + container.clientHeight;
    if (!layer && !desk) return;
    if (detail > 1) {
      const onText = target.closest('.textLayer span:not(.markedContent)');
      if (!onText) {
        selection.removeAllRanges();
        event.preventDefault();
      } else if (detail === 2) drag = { words: true, x, y, fromX: x, fromY: y };
      return;
    }
    const { anchorNode, anchorOffset } = selection;
    if (event.shiftKey && anchorNode?.parentElement?.closest('.textLayer')) {
      drag = { start: { node: anchorNode, offset: anchorOffset }, live: true, x, y, fromX: x, fromY: y };
      soon();
      return;
    }
    // Without this, a press on selected text would drag that text along instead.
    selection.removeAllRanges();
    const start = closest(x, y);
    if (start) drag = { start, x, y, fromX: x, fromY: y };
  }, { capture: true });

  window.addEventListener('mousemove', (event) => {
    if (!drag) return;
    if (!(event.buttons & 1)) {
      drag = null;
      return;
    }
    Object.assign(drag, { x: event.clientX, y: event.clientY });
    drag.moved ||= Math.hypot(drag.x - drag.fromX, drag.y - drag.fromY) > SLIP;
    soon();
  }, { capture: true });
  // Before PDF.js, which makes a highlight of the selection at this moment.
  window.addEventListener('pointerup', (event) => {
    if (!drag || event.button !== 0) return;
    Object.assign(drag, { x: event.clientX, y: event.clientY });
    follow();
    drag = null;
  }, { capture: true });
  window.addEventListener('blur', () => (drag = null));
  container.addEventListener('scroll', () => drag && soon());
  // The browser goes on moving the selection during a drag, also when the mouse rests.
  document.addEventListener('selectionchange', () => (drag ? follow() : draw()));
  eventBus.on('textlayerrendered', draw);
}
