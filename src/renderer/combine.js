import { el } from './dom.js';
import { icon } from './icons.js';

/** Let the user put the picked files in order. Resolves with the list, or null. */
export function arrangeFiles(files, pickMore) {
  return new Promise((resolve) => {
    let list = [...files];
    const stack = el('ol', { class: 'stack' });
    const combine = el('button', { type: 'button', class: 'button primary' }, 'Combine');
    const more = el('button', { type: 'button', class: 'button' }, 'Add files');
    const cancel = el('button', { type: 'button', class: 'button' }, 'Cancel');
    const dialog = el(
      'dialog',
      { 'aria-labelledby': 'combine-title' },
      el('h2', { id: 'combine-title' }, 'Combine files'),
      el('p', {}, 'The new PDF follows this order. Your original files are not changed.'),
      stack,
      el('div', { class: 'actions' }, more, cancel, combine),
    );
    const control = (name, label, disabled, action) =>
      el('button', { type: 'button', title: label, 'aria-label': label, disabled, onclick: action }, icon(name));
    const swap = (a, b) => {
      [list[a], list[b]] = [list[b], list[a]];
      draw();
    };
    const draw = () => {
      stack.replaceChildren(
        ...list.map((file, index) =>
          el(
            'li',
            {},
            el('span', { title: file.name }, file.name),
            control('up', `Move ${file.name} up`, index === 0, () => swap(index, index - 1)),
            control('down', `Move ${file.name} down`, index === list.length - 1, () => swap(index, index + 1)),
            control('close', `Leave out ${file.name}`, false, () => {
              list = list.filter((_, at) => at !== index);
              draw();
            }),
          ),
        ),
      );
      combine.disabled = list.length < 1;
    };
    const finish = (value) => {
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    more.addEventListener('click', async () => {
      list.push(...(await pickMore()));
      draw();
    });
    cancel.addEventListener('click', () => finish(null));
    combine.addEventListener('click', () => finish(list));
    dialog.addEventListener('cancel', () => finish(null));
    draw();
    document.body.append(dialog);
    dialog.showModal();
  });
}
