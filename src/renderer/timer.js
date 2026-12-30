import { el } from './dom.js';
import { icon } from './icons.js';

const { blad } = window;
const $ = (id) => document.getElementById(id);
const NAMES = { focus: 'focus', short: 'short break', long: 'long break' };
/** How long the panel stays when it opened by itself and nothing has to be done. */
const GLANCE = 8_000;

const panel = $('timer-panel');
const fields = [...panel.querySelectorAll('[name]')];
let state;
/** On the clock of this window. The main process has one of its own. */
let endsAt;
let ticking;
let leaving;
/** The keys are for the panel. When it closes they need a new place. */
let held = false;
let giveBack = () => {};
/** The number that is being typed. */
let unfinished = null;

const clock = (time) => {
  const seconds = Math.ceil(Math.max(0, time) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};
const left = () => (state.running ? endsAt - performance.now() : state.left);

/** Only the digits, once a second. */
function tick() {
  clearTimeout(ticking);
  const time = left();
  $('timer-time').textContent = $('timer-left').textContent = clock(time);
  if (state.running && time > 0) ticking = setTimeout(tick, (time % 1000) + 5);
}

function show(now) {
  state = now;
  endsAt = performance.now() + now.left;
  draw();
}

function draw() {
  const { phase, running, used, done, waiting, options } = state;
  const pause = phase !== 'focus';
  const button = $('timer');
  const how = running ? 'running' : waiting ? 'ready to start' : 'paused';
  const say = used || waiting ? `Focus timer: ${NAMES[phase]}, ${how}` : 'Focus timer';
  button.classList.toggle('used', used);
  button.classList.toggle('running', running);
  button.classList.toggle('waiting', waiting);
  button.setAttribute('aria-label', say);
  button.title = say;
  button.querySelector('.icon').replaceWith(icon(pause ? 'cup' : 'timer'));
  $('timer-left').hidden = !used && !waiting;

  for (const choice of panel.querySelectorAll('[data-phase]')) choice.setAttribute('aria-pressed', String(choice.dataset.phase === phase));
  $('timer-holes').replaceChildren(...Array.from({ length: options.rounds }, (_, at) => el('i', { class: at < done ? 'done' : at === done && !pause ? 'now' : '' })));
  $('timer-round').textContent = pause ? `${done} of ${options.rounds} rounds done` : `Round ${done + 1} of ${options.rounds}`;
  $('timer-clear').hidden = done === 0;
  $('timer-go').textContent = running ? 'Pause' : used ? 'Continue' : pause ? 'Start break' : 'Start';
  $('timer-reset').disabled = !used;
  for (const field of fields) {
    if (field === unfinished) continue;
    if (field.type === 'checkbox') field.checked = options[field.name];
    else field.value = options[field.name];
  }
  tick();
}

/** Two soft strokes on a bell: down when it is time to rest, up when it is time to work. */
function ring(ended) {
  const sound = new AudioContext();
  const strokes = ended === 'focus' ? [784, 587] : [587, 784];
  strokes.forEach((pitch, at) => {
    const start = sound.currentTime + 0.05 + at * 0.45;
    // A bell has overtones that are not whole multiples, and they fade first.
    for (const [ratio, loud, fade] of [[1, 0.2, 2.2], [2.76, 0.07, 1.1], [5.4, 0.025, 0.5]]) {
      const tone = new OscillatorNode(sound, { frequency: pitch * ratio });
      const volume = new GainNode(sound, { gain: 0 });
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(loud, start + 0.008);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + fade);
      tone.connect(volume).connect(sound.destination);
      tone.start(start);
      tone.stop(start + fade);
    }
  });
  setTimeout(() => sound.close(), 3500);
}

function announce({ ended, title, body }) {
  $('timer-news').replaceChildren(el('strong', {}, title), ` ${body}`);
  panel.scrollTop = 0;
  // Behind a question of Blad's nothing can be clicked; the button in the title bar shows it too.
  if (!document.querySelector('dialog[open]') && !panel.matches(':popover-open')) {
    panel.showPopover(); // Without the focus: someone may be typing.
    if (state.running) leaveSoon();
  }
  if (!state.options.sound) return;
  try {
    ring(ended);
  } catch (error) {
    console.warn('No sound:', error.message);
  }
}

function leaveSoon() {
  clearTimeout(leaving);
  leaving = setTimeout(() => {
    if (panel.matches(':hover, :focus-within')) leaveSoon();
    else closeTimer();
  }, GLANCE);
}

/** A click or a key in a document does not reach the window, so the document says so. */
export function closeTimer() {
  const open = panel.matches(':popover-open');
  if (open) {
    panel.hidePopover();
    tidy();
  }
  return open;
}

/** After closing. The browser only reports that a moment later, and by then someone may have pressed a key. */
function tidy() {
  clearTimeout(leaving);
  $('timer-news').replaceChildren();
  panel.querySelector('details').open = false;
  if ((held || [document.body, $('timer')].includes(document.activeElement)) && !document.querySelector('dialog[open]')) giveBack();
  held = false;
}

/** `back` gives the keys back to the document when the panel closes. */
export async function startTimer(back) {
  giveBack = back;
  for (const choice of panel.querySelectorAll('[data-phase]')) choice.addEventListener('click', () => blad.timer('choose', choice.dataset.phase));
  $('timer-go').addEventListener('click', () => {
    blad.timer(state.running ? 'pause' : 'start');
    // Back to reading. Otherwise the space bar, meant for scrolling, would pause the timer.
    if (!state.running) closeTimer();
  });
  $('timer-reset').addEventListener('click', () => blad.timer('reset'));
  $('timer-clear').addEventListener('click', () => {
    blad.timer('clearRounds');
    $('timer-go').focus(); // The button that had the focus goes away.
  });
  for (const field of fields) {
    field.addEventListener('input', () => (unfinished = field));
    field.addEventListener('blur', () => {
      unfinished = null;
      draw();
    });
    field.addEventListener('change', () => {
      unfinished = null;
      if (field.type === 'checkbox') blad.timer('set', { [field.name]: field.checked });
      else if (field.value === '') draw(); // Emptied, or not a number.
      else blad.timer('set', { [field.name]: Number(field.value) });
    });
  }
  // Whatever is clicked, the news has been read.
  panel.addEventListener('click', () => {
    clearTimeout(leaving);
    $('timer-news').replaceChildren();
  });
  // Opened with the button it takes the keys at once. When it opens by itself it leaves them where they are.
  $('timer').addEventListener('click', () => $('timer-go').toggleAttribute('autofocus', true));
  panel.addEventListener('beforetoggle', () => (held = panel.contains(document.activeElement)));
  panel.addEventListener('toggle', ({ newState }) => {
    $('timer-go').toggleAttribute('autofocus', false);
    $('timer').classList.toggle('open', newState === 'open');
    if (newState !== 'open') tidy();
  });
  // For example Ctrl+F: the document goes on, and its search bar is under the panel.
  window.addEventListener('blur', () => document.activeElement?.tagName === 'IFRAME' && closeTimer());
  blad.onTimer((now, news) => {
    show(now);
    if (news) announce(news);
  });
  show(await blad.timer('get'));
}
