// How long someone studied: a line in the focus timer, and a window with the days of a week.
import { el } from './dom.js';
import { icon } from './icons.js';
import { duration, perDocument, totalOf, weekOf, weeksBack } from './study-time.mjs';

const $ = (id) => document.getElementById(id);
const HOUR = 3_600_000;
/** The line in the timer goes along while the timer is open. */
const REFRESH = 10_000;
const OUTSIDE = 'Focus rounds without a PDF in front';

const written = (options) => {
  const format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
  return (day) => format.format(new Date(`${day}T00:00:00Z`));
};
const weekday = written({ weekday: 'short' });
const short = written({ day: 'numeric', month: 'short' });
const long = written({ weekday: 'long', day: 'numeric', month: 'long' });

export function studyTimeDialog({ blad, opening, closed, showPrivacy }) {
  let dialog = null;

  return async function open() {
    if (document.querySelector('dialog[open]')) return;
    const { on, today, days, others } = await blad.studyTime.get();
    if (document.querySelector('dialog[open]')) return; // Something else was asked in the meantime.
    const first = weeksBack(days, today);
    let back = 0;
    /** The day that was picked, or the whole week. */
    let picked = null;

    const arrow = (label, direction, step) =>
      el('button', { type: 'button', class: `studied-step ${direction}`, title: label, 'aria-label': label, onclick: () => { back += step; picked = null; draw(); } }, icon('up'));
    const earlier = arrow('The week before', 'earlier', 1);
    const later = arrow('The week after', 'later', -1);
    const week = el('div', { class: 'studied-week', role: 'status' });
    const chart = el('div', { class: 'studied-days', role: 'group', 'aria-label': 'The days of this week' });
    const heading = el('h3', {});
    const list = el('ul', { class: 'studied-list' });

    function drawList(dates) {
      const { documents, short: few } = perDocument((picked ? [picked] : dates).map((day) => days[day] ?? []));
      heading.textContent = picked ? long(picked) : 'The whole week';
      list.replaceChildren(
        ...documents.map(({ name, path, ms }) => el('li', { class: name ? '' : 'outside' }, el('span', { title: path }, name ?? OUTSIDE), el('b', {}, duration(ms)))),
        ...(few ? [el('li', { class: 'outside' }, el('span', {}, documents.length ? `${few} more, each under a minute` : 'Less than a minute'))] : []),
        ...(documents.length || few ? [] : [el('li', { class: 'outside' }, el('span', {}, picked ? 'Nothing on this day.' : 'Nothing in this week.'))]),
      );
      for (const button of chart.children) button.setAttribute('aria-pressed', String(button.dataset.day === picked));
    }

    function draw() {
      const dates = weekOf(today, back);
      const totals = dates.map((day) => totalOf(days[day]));
      // A few minutes may not look like a full day, so the tallest bar is at least an hour.
      const most = Math.max(HOUR, ...totals);
      const range = `${short(dates[0])} – ${short(dates[6])}`;
      week.replaceChildren(el('strong', {}, duration(totals.reduce((sum, ms) => sum + ms, 0))), el('span', {}, back > 1 ? range : `${back ? 'Last week' : 'This week'}, ${range}`));
      chart.replaceChildren(
        ...dates.map((day, index) => {
          const ms = totals[index];
          const bar = el('i', {});
          bar.style.setProperty('--part', String(ms / most));
          const label = `${long(day)}: ${duration(ms)}`;
          const pick = () => {
            picked = picked === day ? null : day;
            drawList(dates);
          };
          return el('button', { type: 'button', class: day === today ? 'today' : '', dataset: { day }, title: label, 'aria-label': label, disabled: day > today, onclick: pick }, el('span', { class: 'studied-bar' }, ms >= 60_000 ? el('small', {}, duration(ms)) : null, bar), el('span', {}, weekday(day)));
        }),
      );
      drawList(dates);
      const had = [earlier, later].find((button) => button === document.activeElement);
      earlier.disabled = back >= first;
      later.disabled = back <= 0;
      if (had?.disabled) [earlier, later].find((button) => button !== had && !button.disabled)?.focus(); // A button that goes grey loses the keys.
    }

    const shut = () => {
      if (!dialog?.isConnected) return;
      dialog.close();
      dialog.remove();
      closed();
    };
    const toPrivacy = () => {
      shut();
      showPrivacy();
    };
    const done = el('button', { type: 'button', class: 'button primary', onclick: shut }, 'Done');
    dialog = el(
      'dialog',
      { class: 'studied', 'aria-labelledby': 'studied-title' },
      el('h2', { id: 'studied-title' }, 'Study time'),
      on ? null : el('p', { class: 'studied-off' }, 'Study time is off, so nothing new is counted. ', el('button', { type: 'button', class: 'link', onclick: toPrivacy }, 'Turn it on')),
      el('div', { class: 'studied-head' }, earlier, week, later),
      chart,
      heading,
      list,
      el('p', { class: 'studied-note' }, 'Time counts while you use a PDF, listen to it or run a focus round. It stops after 5 minutes without any of these, and during breaks.', others ? ` The time of your other computer${others > 1 ? 's' : ''} is in here too.` : null),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'link', onclick: toPrivacy }, 'Turn off or clear…'), done),
    );
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    dialog.addEventListener('close', shut);
    draw();
    document.body.append(dialog);
    opening();
    dialog.showModal();
    done.focus();
  };
}

/** Today's total in the focus timer. A click shows the rest. */
export function startStudyLine({ blad, show }) {
  const panel = $('timer-panel');
  let again;
  async function refresh() {
    clearTimeout(again);
    const { on, today, days } = await blad.studyTime.get();
    $('timer-studied-time').textContent = on ? duration(totalOf(days[today])) : 'Off';
    clearTimeout(again);
    if (panel.matches(':popover-open')) again = setTimeout(refresh, REFRESH);
  }
  panel.addEventListener('beforetoggle', ({ newState }) => newState === 'open' && refresh());
  $('timer-studied').addEventListener('click', show);
}
