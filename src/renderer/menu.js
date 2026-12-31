import { el } from './dom.js';

/**
 * A menu that opens from a button, or at a point. An item is { label, key, note, run, checked, disabled },
 * '-' for a line, or { title }. `disabled` may be the reason, in words.
 */
export class Menu {
  constructor(items, button) {
    this.items = items;
    this.button = button;
    this.node = el('div', { class: 'menu', role: 'menu', popover: 'auto' });
    this.node.addEventListener('keydown', (event) => this.#onKey(event));
    document.body.append(this.node);
    button?.addEventListener('click', () => {
      const { left, right, bottom } = button.getBoundingClientRect();
      this.openAt(left, bottom + 4, right);
    });
  }

  openAt(x, y, right) {
    this.node.replaceChildren(
      ...this.items().filter(Boolean).map((item) => {
        if (item === '-') return el('hr');
        if (item.title) return el('p', { class: 'menu-title', role: 'presentation' }, item.title);
        const { label, key, note, run, checked, disabled } = item;
        const role = checked === undefined ? 'menuitem' : 'menuitemcheckbox';
        const node = el('button', { type: 'button', role, class: note ? 'noted' : null, title: typeof disabled === 'string' ? disabled : null, disabled: Boolean(disabled), tabindex: '-1', 'aria-checked': checked === undefined ? undefined : String(checked) }, note ? el('span', {}, el('b', {}, label), el('small', {}, note)) : el('span', {}, label), key ? el('kbd', {}, key) : null);
        node.addEventListener('click', () => {
          this.node.hidePopover();
          run();
        });
        return node;
      }),
    );
    // In a low window it scrolls, instead of lying over its own button.
    this.node.style.maxHeight = right === undefined ? '' : `${Math.max(innerHeight - y - 8, 160)}px`;
    this.node.showPopover();
    const { width, height } = this.node.getBoundingClientRect();
    if (right !== undefined && x + width > innerWidth - 8) x = right - width;
    this.node.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
    this.node.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
    this.node.querySelector('button:not(:disabled)')?.focus();
  }

  #onKey(event) {
    const buttons = [...this.node.querySelectorAll('button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement);
    const to = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: -1 }[event.key];
    event.stopPropagation();
    if (to === undefined) return;
    event.preventDefault();
    buttons.at(to % buttons.length)?.focus();
  }
}

/** A click in another frame, or outside the document doesn't close them by itself. */
export function closeMenus() {
  for (const open of document.querySelectorAll('[popover=auto]:popover-open')) open.hidePopover();
}
