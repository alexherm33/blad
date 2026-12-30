// Which paper a note page gets.
import { ask, el } from '../dom.js';

const PAPERS = { lined: 'Lined', squared: 'Squared' };

/** Resolves with 'lined' or 'squared', or null. `number` is the page it comes after, as the page box shows it. */
export async function askPaper(number, last) {
  const radios = Object.keys(PAPERS).map((id) => el('input', { type: 'radio', name: 'paper', value: id, class: 'sr' }));
  const chosen = radios.find((radio) => radio.value === last) ?? radios[0];
  chosen.checked = chosen.autofocus = true;
  const tiles = radios.map((radio) => el('label', { class: 'theme-tile' }, radio, el('span', { class: `mini-frame paper-mini ${radio.value}`, 'aria-hidden': 'true' }), el('span', { class: 'theme-name' }, PAPERS[radio.value])));
  const group = el('div', { class: 'paper-tiles', role: 'radiogroup', 'aria-label': 'Paper' }, ...tiles);
  group.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    group.closest('dialog').querySelector('.primary').click();
  });
  const add = await ask({
    title: 'Add a note page',
    text: `It comes after page ${number}.`,
    content: group,
    buttons: [{ label: 'Cancel', value: false }, { label: 'Add page', value: true, kind: 'primary' }],
  });
  return add ? radios.find((radio) => radio.checked).value : null;
}
