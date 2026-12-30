import { ask, el } from './dom.js';
import THEMES from './themes.json' with { type: 'json' };

const find = (id) => THEMES.find((theme) => theme.id === id) ?? THEMES[0];
export const themeName = ({ theme }) => find(theme).name;

/** Put the chosen theme on the window, or on the frame of a document. */
export function wear(root, { theme, movingBackground }) {
  root.dataset.theme = find(theme).id;
  root.toggleAttribute('data-still', movingBackground === false);
}

/** Blad in miniature. It gets its colours from the theme itself, so it can't show anything else. */
export function miniature(id) {
  const sheet = (theme) => el('span', { class: 'mini', dataset: { theme } }, el('i', { class: 'mini-bar' }), el('i', { class: 'mini-rail' }), el('i', { class: 'mini-page' }));
  return el('span', { class: 'mini-frame', 'aria-hidden': 'true' }, ...(id === 'system' ? [sheet('light'), sheet('dark')] : [sheet(id)]));
}

/** The menu of themes. A choice shows at once, in the whole window. */
export async function chooseTheme(settings, change) {
  const moving = el('input', { type: 'checkbox' });
  moving.checked = settings.movingBackground !== false;
  const photo = el('p', { class: 'theme-photo' });
  const allow = (id) => {
    moving.disabled = !find(id).picture;
    photo.textContent = find(id).photo ?? '';
  };
  const tiles = THEMES.map(({ id, name }) => {
    const radio = el('input', { type: 'radio', name: 'theme', value: id, class: 'sr' });
    radio.checked = radio.autofocus = id === find(settings.theme).id;
    radio.addEventListener('change', () => {
      allow(id);
      change({ theme: id });
    });
    return el('label', { class: 'theme-tile' }, radio, miniature(id), el('span', { class: 'theme-name' }, name));
  });
  allow(settings.theme);
  moving.addEventListener('change', () => change({ movingBackground: moving.checked }));
  await ask({
    title: 'Theme',
    content: el('div', { class: 'theme-menu' }, el('div', { class: 'theme-tiles', role: 'radiogroup', 'aria-label': 'Theme' }, ...tiles), el('label', { class: 'theme-moving' }, moving, 'Let the background move slowly'), photo),
    buttons: [{ label: 'Done', value: null, kind: 'primary' }],
  });
}
