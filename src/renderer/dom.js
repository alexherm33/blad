/** el('button', { class: 'x', onclick }, 'text', child) */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

/**
 * Ask a question in a modal dialog. Resolves with the chosen button's value,
 * or null when the dialog is dismissed with Escape.
 */
export function ask({ title, text, buttons, content }) {
  return new Promise((resolve) => {
    const dialog = el('dialog', { 'aria-labelledby': 'ask-title' }, el('h2', { id: 'ask-title' }, title));
    if (text) dialog.append(el('p', {}, text));
    if (content) dialog.append(content);
    // Something to fill in comes first, and Enter there means the main button.
    const field = content?.matches?.('input') ? content : null;
    if (field) {
      field.autofocus = true;
      field.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault(); // Or the same key presses the button that gets the focus back.
        actions.querySelector('.primary')?.click();
      });
    }
    const actions = el('div', { class: 'actions' });
    for (const { label, value, kind } of buttons) {
      const button = el('button', { type: 'button', class: `button ${kind ?? ''}` }, label);
      button.addEventListener('click', () => {
        dialog.returnValue = '';
        finish(value);
      });
      if (kind === 'primary') button.autofocus = !field;
      actions.append(button);
    }
    dialog.append(actions);
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    dialog.addEventListener('close', () => finish(null));
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** In a group of radio buttons the arrow keys go to the next one, and pick it. */
export function withArrows(group) {
  group.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!step || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    const all = [...group.querySelectorAll('[role=radio]')];
    const next = all[(all.indexOf(event.target.closest('[role=radio]')) + step + all.length) % all.length];
    next.focus();
    next.click();
  });
  return group;
}

export const isTyping = (target) =>
  target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? '');
