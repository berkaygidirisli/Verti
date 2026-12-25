// The "Next" line on the clock and the Agenda card, readable from the desk: a to-do reminder that is due, else the
// event on now, else the next one. Events are the ones the calendar has loaded (the month on screen, a few days either side).
import { t, locale, time } from '../i18n.js';
import { dayKey } from './calendar.js';
import { isDue } from './todo.js';

const at = (date, time) => new Date(`${date}T${time}`);

/** "in 25 min", "in 2 h", "in 2 h 15 min". */
function wait(ms) {
  const min = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(min / 60);
  return h ? (min % 60 ? t('{0} h {1} min', h, min % 60) : t('{0} h', h)) : t('{0} min', min);
}

/** The line for `now`, or null when there is nothing to show. */
export function nextLine(now, events, todos) {
  const due = todos.find((x) => isDue(x, now));
  if (due) return t('Due: {0}', due.text);

  const timed = events.filter((e) => e.start).map((e) => ({ ...e, from: at(e.date, e.start), to: e.end ? at(e.date, e.end) : null }));
  const on = timed.find((e) => e.from <= now && e.to && now < e.to);
  if (on) return t('Now: {0}, until {1}', on.title, time(on.end));

  const today = dayKey(now);
  const next = timed.filter((e) => e.from > now).sort((a, b) => a.from - b.from)[0];
  if (next?.date === today) return t('{0} {1} · in {2}', time(next.start), next.title, wait(next.from - now));
  const allDay = events.find((e) => !e.start && e.date === today);
  if (allDay) return t('Today: {0}', allDay.title);
  if (!next) return null;
  const tomorrow = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  if (next.date === tomorrow) return t('Tomorrow {0} {1}', time(next.start), next.title);
  return `${next.from.toLocaleDateString(locale, { weekday: 'short', day: 'numeric' })} ${time(next.start)} ${next.title}`;
}

let events = [];
let todos = [];

// Shown twice: at the foot of the 2 × 2 clock, and at the top of the Agenda card while it shows today (calendar.js).
// The clock leaves it out when the Agenda is on the same page (layout.js), so the page shows it once.
function render() {
  const line = nextLine(new Date(), events, todos);
  for (const id of ['next', 'agendaNow']) {
    const el = document.getElementById(id);
    el.replaceChildren(Object.assign(document.createElement('span'), { textContent: line ?? '' })); // the span: two lines at most on a 1-block agenda (app.css)
    el.hidden = !line;
  }
}

export function setNextEvents(items) { events = items; render(); }
export function setNextTodos(items) { todos = items; render(); }

document.addEventListener('clock24', () => render());
setInterval(render, 30_000); // the countdown, and a reminder coming due
