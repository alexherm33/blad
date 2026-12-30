import { icon } from '../icons.js';

const NOT_FOUND = 1;
const PENDING = 3;

export class FindBar {
  /** `findScans()` tells whether pages were left out because they are pictures. */
  constructor({ root, eventBus, onClose, findScans, onScans, onFolder }) {
    this.root = root;
    this.eventBus = eventBus;
    this.onClose = onClose;
    this.findScans = findScans;
    this.scans = root.querySelector('.scan-hint');
    this.scans.querySelector('button').addEventListener('click', onScans);
    this.input = root.querySelector('input[type=search]');
    root.querySelector('.folder-link').addEventListener('click', () => onFolder(this.input.value));
    this.count = root.querySelector('output');
    this.options = root.querySelectorAll('input[type=checkbox]');
    for (const [name, back] of [['up', true], ['down', false]]) {
      const button = root.querySelector(`[data-find=${name}]`);
      button.append(icon(name));
      button.addEventListener('click', () => this.next(back));
    }
    root.querySelector('[data-find=close]').append(icon('close'));
    root.querySelector('[data-find=close]').addEventListener('click', () => this.close());
    this.input.addEventListener('input', () => this.#send(''));
    for (const option of this.options) option.addEventListener('change', () => this.#send(''));
    root.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target === this.input) {
        event.preventDefault();
        this.next(event.shiftKey);
      } else if (event.key === 'Escape') {
        event.stopPropagation();
        this.close();
      }
    });
    eventBus.on('updatefindmatchescount', ({ matchesCount }) => this.#show(matchesCount));
    eventBus.on('updatefindcontrolstate', ({ state, matchesCount }) => this.#show(matchesCount, state));
  }

  get isOpen() {
    return !this.root.hidden;
  }

  open(text) {
    this.root.hidden = false;
    if (text) this.input.value = text;
    this.input.focus();
    this.input.select();
    if (this.input.value) this.#send('');
  }

  /** Look for these words from the page on screen, as if they were typed anew. */
  search(words, wholeWords) {
    const [matchCase, whole] = this.options;
    matchCase.checked = false;
    whole.checked = wholeWords;
    this.root.hidden = false;
    this.input.value = '';
    this.#send(''); // Forgets the last match, or it would go on to the one after it.
    this.input.value = words;
    this.input.focus();
    this.input.select();
    this.#send('');
  }

  close() {
    if (!this.isOpen) return;
    this.root.hidden = this.scans.hidden = true;
    this.eventBus.dispatch('findbarclose', { source: this });
    this.onClose();
  }

  next(back = false) {
    if (!this.isOpen) this.open();
    else this.#send('again', back);
  }

  /** The document was reloaded: search it again without moving the reader. */
  refresh() {
    if (this.isOpen && this.input.value) this.#send('');
  }

  #send(type, back = false) {
    const [matchCase, wholeWords] = [...this.options].map(({ checked }) => checked);
    this.eventBus.dispatch('find', {
      source: this,
      type,
      query: this.input.value,
      caseSensitive: matchCase,
      entireWord: wholeWords,
      highlightAll: true,
      findPrevious: back,
      matchDiacritics: false,
    });
    if (!this.input.value) this.#show({ current: 0, total: 0 });
    else this.#mentionScans();
  }

  async #mentionScans() {
    const found = await this.findScans();
    this.scans.hidden = !found || !this.isOpen;
  }

  #show({ current = 0, total = 0 } = {}, state) {
    const none = state === NOT_FOUND && this.input.value;
    this.root.classList.toggle('none', Boolean(none));
    if (!this.input.value) this.count.value = '';
    else if (none) this.count.value = 'No matches';
    else if (total) this.count.value = `${current || 1} of ${total}`;
    else if (state === PENDING) this.count.value = 'Searching…';
  }
}
