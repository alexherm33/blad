// The study summary: everything the reader marked and wrote, on one sheet.
import { ask, el, withArrows } from '../dom.js';
import { icon } from '../icons.js';
import { asText, byColour, inSummary, tally } from '../study.mjs';
import { collectMarks, release } from './marks.js';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });
const WAYS = { page: 'By page', colour: 'By colour' };
/** Higher than this, a picture is made smaller. */
const TALLEST = 420;
/** An item with more signs than this may be spread over two pages. */
const LONG = 900;

/** The sheet itself. With `onGo` the page numbers can be clicked, with `onName` the colours can be given a title. */
function sheetOf({ title, source, groups }, { onGo, onName } = {}) {
  const item = (mark) => {
    const { label, kind, css, dark, text, note, author, picture } = mark;
    const look = { class: `page-stamp ${kind}${dark ? ' dark' : ''}`, style: kind === 'note' ? undefined : `--mark: ${css}` };
    const stamp = onGo ? el('button', { type: 'button', ...look, title: `Go to page ${label}`, 'aria-label': `Go to page ${label}`, onclick: () => onGo(mark) }, label) : el('span', look, label);
    const fit = picture && Math.min(1, TALLEST / picture.height);
    return el(
      'li',
      { class: text.length + note.length > LONG ? 'long' : null },
      stamp,
      el(
        'div',
        {},
        text ? el('p', { dir: 'auto' }, text) : null,
        picture ? el('img', { src: picture.url, width: Math.round(picture.width * fit), height: Math.round(picture.height * fit), alt: `Part of page ${label}` }) : null,
        note ? el('div', { class: 'own-note' }, icon('note'), el('p', { class: 'said', dir: 'auto' }, note + (author ? ` (${author})` : ''))) : null,
      ),
    );
  };
  const heading = ({ key, name, own, marks }) => {
    if (!name) return null;
    if (!onName || key === 'notes') return el('h2', {}, own ?? name);
    const input = el('input', { class: marks[0].kind === 'highlight' ? 'group-name' : 'group-name lined', type: 'text', maxlength: 60, value: own ?? '', placeholder: name, 'aria-label': `Title for ${name.toLowerCase()}`, title: 'Give this colour your own title', autocomplete: 'off', style: `--mark: ${marks[0].css}` });
    input.addEventListener('change', () => onName(key, input.value.trim()));
    input.addEventListener('keydown', (event) => event.key === 'Enter' && input.blur());
    return el('h2', {}, input);
  };
  // Pages can be called "xxxviii" or "Appendix A-12". Their column is as wide as the longest name, within reason.
  const longest = Math.max(...groups.flatMap(({ marks }) => marks.map(({ label }) => label.length)));
  return el('article', { class: 'summary-sheet', style: `--stamp: ${Math.min(150, Math.max(34, 12 + 9 * longest))}px` }, el('h1', {}, title), el('p', { class: 'source' }, source), ...groups.map((group) => el('section', {}, heading(group), el('ul', {}, ...group.marks.map(item)))));
}

/** For Word and the like. They only understand a style on every element itself. */
function htmlOf({ title, source, groups }) {
  const lines = (note) => note.split('\n').flatMap((one, i) => (i ? [el('br'), one] : [one]));
  const line = ({ label, kind, css, dark, text, note, author, picture }) => {
    const style = kind === 'note' ? '' : kind === 'highlight' ? `background-color: ${css}${dark ? '; color: #fff' : ''}` : `text-decoration: ${kind === 'strike' ? 'line-through' : 'underline'}`;
    const said = text || (picture ? '(part of the page without text)' : '');
    return el('p', { style: 'margin: 0 0 6pt' }, el('span', { style }, `\u00a0${label}\u00a0`), said ? ` ${said}` : ' ', ...(note ? [said ? el('br') : '', el('i', {}, ...lines(note + (author ? ` (${author})` : '')))] : []));
  };
  return el('div', {}, el('h1', {}, title), el('p', {}, source), ...groups.flatMap(({ name, own, marks }) => [name && el('h2', {}, own ?? name), ...marks.map(line)].filter(Boolean))).outerHTML;
}

export class StudySummary {
  #dialog = null;
  #abort = null;
  #marks = [];

  /**
   * `info()` tells about the document: { doc, name, labels }. `names` keeps the user's titles for
   * colours and the last order: { get(), set(changes) }. `inFront()` waits until the document is on screen.
   */
  constructor({ info, names, inFront, onGo, onTest, toPdf, savePdf }) {
    Object.assign(this, { info, names, inFront, onGo, onTest, toPdf, savePdf });
  }

  async open() {
    this.close();
    const { doc, name, labels } = this.info();
    const abort = (this.#abort = new AbortController());
    this.title = name.replace(/\.pdf$/i, '');
    const status = el('p', { class: 'summary-status', role: 'status' }, 'Collecting your highlights…');
    const body = el('div', { class: 'summary-desk' }, status);
    const dialog = (this.#dialog = el('dialog', { class: 'summary-dialog', 'aria-labelledby': 'summary-title' }, el('div', { class: 'summary-bar' }, el('h2', { id: 'summary-title' }, 'Study summary')), body, el('div', { class: 'actions' }, this.#button('Close', () => this.close()))));
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    dialog.addEventListener('close', () => this.#dialog === dialog && this.close());
    document.body.append(dialog);
    dialog.showModal();
    let marks;
    try {
      marks = await collectMarks(doc, { signal: abort.signal, notes: true, pictures: true, onProgress: (page, all) => all > 20 && (status.textContent = `Collecting your highlights… page ${page} of ${all}`) });
    } catch (error) {
      if (abort.signal.aborted) return;
      console.error(error);
      this.close();
      await ask({ title: 'Can’t make the summary', text: error.message, buttons: [{ label: 'OK', value: null, kind: 'primary' }] });
      return;
    }
    await this.inFront(); // Or the buttons here would take the keys from another document.
    if (abort.signal.aborted) return release(marks);
    this.#marks = marks.map((mark) => ({ ...mark, label: labels?.[mark.page - 1] || String(mark.page) }));
    this.#show(body);
  }

  close() {
    const dialog = this.#dialog;
    this.#abort?.abort();
    this.#dialog = this.#abort = null;
    release(this.#marks);
    this.#marks = [];
    if (dialog?.open) dialog.close();
    dialog?.remove();
  }

  #button(label, onclick, kind = '') {
    return el('button', { type: 'button', class: `button ${kind}`, onclick }, label);
  }

  /** What is on the sheet, in the order that was chosen. */
  get #content() {
    const { summaryOrder, colourNames } = this.names.get();
    const marks = this.#marks.filter(inSummary);
    const source = `Study summary, ${dateFormat.format(new Date())}. ${tally(marks)} from ${this.info().name}.`;
    return { title: this.title, source, groups: summaryOrder === 'colour' ? byColour(marks, colourNames) : [{ marks }] };
  }

  #show(body) {
    const dialog = this.#dialog;
    const actions = dialog.querySelector('.actions');
    if (!this.#marks.some(inSummary)) {
      body.replaceChildren(
        el('div', { class: 'summary-empty' }, el('strong', {}, 'Nothing is highlighted yet'), el('p', {}, 'Mark what matters while you read: press H and drag over the text. Everything you highlight, and every note you add, then comes together here with its page number.')),
      );
      actions.firstChild.classList.add('primary');
      actions.firstChild.focus();
      return;
    }
    const order = withArrows(el(
      'div',
      { class: 'kinds', role: 'radiogroup', 'aria-label': 'Order' },
      ...Object.entries(WAYS).map(([way, label]) =>
        el('button', { type: 'button', role: 'radio', dataset: { way }, onclick: () => {
          this.names.set({ summaryOrder: way });
          draw();
        } }, label),
      ),
    ));
    const hint = el('p', { class: 'summary-hint' }, 'Click a colour to give it your own title, such as Definitions.');
    const draw = () => {
      const { summaryOrder: way = 'page', colourNames } = this.names.get();
      for (const button of order.children) button.setAttribute('aria-checked', String(button.dataset.way === way));
      hint.hidden = way !== 'colour';
      body.replaceChildren(
        sheetOf(this.#content, {
          onGo: (mark) => {
            this.close();
            this.onGo(mark);
          },
          onName: (key, title) => this.names.set({ colourNames: { ...colourNames, ...this.names.get().colourNames, [key]: title } }),
        }),
      );
      body.scrollTop = 0;
    };
    dialog.querySelector('.summary-bar').append(order, hint);
    const copy = this.#button('Copy', () => this.#copy(copy));
    const save = this.#button('Save as PDF…', () => this.#save(save), 'primary');
    const test = this.#marks.some(({ kind }) => kind === 'highlight') && this.#button('Test yourself', () => {
      const marks = this.#marks;
      this.#marks = []; // They go along. Their pictures are not needed there.
      release(marks);
      this.close();
      this.onTest(marks);
    });
    actions.append(...[test, copy, save].filter(Boolean));
    draw();
    save.focus({ preventScroll: true });
  }

  async #copy(button) {
    const content = this.#content;
    const as = (type, text) => new Blob([text], { type });
    let said = 'Copied';
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': as('text/html', htmlOf(content)), 'text/plain': as('text/plain', asText(content)) })]);
    } catch (error) {
      console.warn('Copying failed:', error.message);
      said = 'Couldn’t copy';
    }
    button.textContent = said;
    clearTimeout(this.copied);
    this.copied = setTimeout(() => (button.textContent = 'Copy'), 2000);
  }

  async #save(button) {
    const { signal } = this.#abort;
    button.disabled = true;
    try {
      const data = await this.toPdf(sheetOf(this.#content), `${this.title}, study summary`);
      if (signal.aborted) return;
      if (await this.savePdf(`${this.title}, study summary.pdf`, data)) this.close();
    } catch (error) {
      console.error(error);
      await ask({ title: 'Can’t save the summary', text: error.message, buttons: [{ label: 'OK', value: null, kind: 'primary' }] });
    } finally {
      button.disabled = false;
    }
  }
}
