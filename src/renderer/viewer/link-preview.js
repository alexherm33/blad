// Point at a link that leads to another place in the document, and a small window shows that place.
import { el } from '../dom.js';
import { turnBox } from '../box-math.mjs';
import { pdfjs } from './pdf.js';

/** Long enough to cross a page full of links without a flicker. */
const DELAY = 350;
const WIDTH = 560;
const HEIGHT = 250;
const GAP = 10;
/** How much of the window is above the place. What a link to a figure leads to is often the line under it. */
const ABOVE = 0.22;
const PLACES = { XYZ: [2, 3], FitH: [null, 2], FitBH: [null, 2], FitV: [2, null], FitBV: [2, null], FitR: [2, 5] };

/**
 * `mayShow` says whether something else needs the page now, `hiddenOn` gives the boxes that cover something
 * on a page, and `labelOf` its printed number.
 */
export function watchLinks({ container, pdfViewer, eventBus, getDoc, mayShow, hiddenOn, labelOf }) {
  const label = el('p', { class: 'link-preview-page' });
  const paper = el('div', { class: 'link-preview-paper' });
  const node = el('div', { class: 'link-preview', id: 'link-preview', role: 'tooltip', hidden: true }, paper, label);
  document.body.append(node);
  let link = null;
  let timer;
  let drawing = null;
  /** Changes whenever another link, or none, is wanted. */
  let token = 0;

  function hide() {
    token++;
    clearTimeout(timer);
    drawing?.cancel();
    drawing = null;
    link?.removeAttribute('aria-describedby');
    link = null;
    if (node.hidden) return;
    node.hidden = true;
    paper.replaceChildren();
  }

  function want(target) {
    if (target === link) return;
    hide();
    if (!target || !mayShow()) return;
    link = target;
    const mine = token;
    timer = setTimeout(() => show(target, mine).catch((error) => error.name !== 'RenderingCancelledException' && console.warn('No preview of this link:', error.message)), DELAY);
  }

  async function show(target, mine) {
    const doc = getDoc();
    const place = doc && (await placeOf(doc, target));
    if (!place || mine !== token) return;
    const page = await doc.getPage(place.page);
    if (mine !== token || !mayShow()) return;
    const rotation = (page.rotate + pdfViewer.pagesRotation) % 360;
    const plain = page.getViewport({ scale: 1, rotation });
    const width = Math.min(WIDTH, innerWidth - 24);
    const scale = width / plain.width;
    const height = Math.min(HEIGHT, Math.round(plain.height * scale));
    const [, y] = place.y === null && place.x === null ? [0, 0] : plain.convertToViewportPoint(place.x ?? page.view[0], place.y ?? page.view[3]);
    if (isInView(place.page, y / plain.height)) return;
    const top = Math.round(Math.max(0, Math.min(y * scale - height * ABOVE, plain.height * scale - height)));

    const sharp = devicePixelRatio || 1;
    const canvas = el('canvas', { 'aria-hidden': 'true' });
    canvas.width = Math.round(width * sharp);
    canvas.height = Math.round(height * sharp);
    drawing = page.render({ canvas, viewport: page.getViewport({ scale: scale * sharp, rotation, offsetY: -top * sharp }), annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE });
    await drawing.promise;
    if (mine !== token || !target.isConnected) return;
    drawing = null;

    // What someone covered stays covered here too.
    const boxes = hiddenOn(place.page - 1).map((box) => {
      const { x, y: down, w, h } = turnBox(box, rotation);
      const whole = plain.height * scale;
      return el('i', { class: 'link-preview-box', style: `left: ${x * 100}%; width: ${w * 100}%; top: ${down * whole - top}px; height: ${h * whole}px` });
    });
    paper.replaceChildren(canvas, ...boxes);
    Object.assign(paper.style, { width: `${width}px`, height: `${height}px` });
    label.textContent = `Page ${labelOf(place.page)}`;
    node.hidden = false;
    target.setAttribute('aria-describedby', node.id);
    lay(target);
  }

  /** Below the link, or above it when there is more room, and never over it. */
  function lay(target) {
    const at = target.getBoundingClientRect();
    const room = container.getBoundingClientRect();
    const { width, height } = node.getBoundingClientRect();
    const [above, below] = [at.top - room.top, innerHeight - at.bottom];
    const top = below >= height + GAP || below >= above ? at.bottom + GAP : at.top - GAP - height;
    node.style.left = `${Math.max(8, Math.min(at.left, innerWidth - width - 8))}px`;
    node.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8))}px`;
  }

  /** There is no need for a picture of what is on screen already. */
  function isInView(number, part) {
    const area = pdfViewer.getPageView(number - 1)?.div.getBoundingClientRect();
    const room = container.getBoundingClientRect();
    if (!area?.height) return false;
    const y = area.top + part * area.height;
    return y >= room.top && y <= room.bottom - 60;
  }

  const linkIn = (target) => target.closest?.('.annotationLayer [data-internal-link] a, .annotationLayer a[data-internal-link]');
  container.addEventListener('pointerover', (event) => event.pointerType !== 'touch' && !event.buttons && want(linkIn(event.target) ?? null));
  container.addEventListener('pointerleave', () => hide());
  container.addEventListener('focusin', ({ target }) => target.matches(':focus-visible') && linkIn(target) && want(linkIn(target)));
  container.addEventListener('focusout', hide);
  container.addEventListener('scroll', hide, { passive: true });
  container.addEventListener('pointerdown', hide, { capture: true });
  // Any key: Escape, one that scrolls, or Enter that follows the link. Tab brings the next one.
  window.addEventListener('keydown', hide, { capture: true });
  window.addEventListener('blur', hide);
  window.addEventListener('resize', hide);
  for (const type of ['scalechanging', 'rotationchanging', 'pagesinit', 'annotationeditormodechanged']) eventBus.on(type, hide);
  return { hide };
}

/** Where a link leads: { page, x, y }, with null for “wherever”. PDF.js keeps it in the address of the link. */
async function placeOf(doc, link) {
  const address = link.getAttribute('href') ?? '';
  const at = address.indexOf('#');
  if (at < 0 || at === address.length - 1) return null;
  let target = unescape(address.slice(at + 1));
  if (target.startsWith('[')) {
    try {
      target = JSON.parse(target);
    } catch {} // A name that begins like a list.
  }
  if (typeof target === 'string') target = await doc.getDestination(target);
  if (!Array.isArray(target)) return null;
  const [where, kind] = target;
  const page = Number.isInteger(where) ? where + 1 : where && typeof where === 'object' ? (await doc.getPageIndex(where)) + 1 : 0;
  if (page < 1 || page > doc.numPages) return null;
  const [x, y] = (PLACES[kind?.name] ?? [null, null]).map((index) => (index !== null && Number.isFinite(target[index]) ? target[index] : null));
  return { page, x, y };
}
