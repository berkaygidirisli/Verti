// Month grid, week strip and day agenda, with local events. Weeks start on Monday.
// Click a day (month or week) to list its events in the agenda; double-click it, or "+ Add", to add and remove events.
// TODO: Google Calendar sync.

import { t, locale, time } from '../i18n.js';

const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => t(d));
const mondayIndex = (d) => (d.getDay() + 6) % 7;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const pad = (n) => String(n).padStart(2, '0');
/** Local-date key 'YYYY-MM-DD' (not toISOString, which is UTC and can be a day off). */
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = (k) => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)));

const $ = (id) => document.getElementById(id);
let today = new Date();
let month = new Date(today.getFullYear(), today.getMonth(), 1);
let selected = dayKey(today);
let events = [];
let opts = {};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function eventButton(ev, className, range = true) {
  const b = el('button', className);
  b.type = 'button';
  b.dataset.eventId = ev.id;
  if (ev.start) b.append(el('span', 'event-time', ev.end && range ? `${time(ev.start)}–${time(ev.end)}` : time(ev.start)), ' ');
  b.append(el('span', 'event-title', ev.title));
  b.title = ev.note ? `${ev.title}\n${ev.note}` : ev.title;
  return b;
}

const eventsOn = (key) => events.filter((e) => e.date === key);

function monthGrid() {
  const start = addDays(month, -mondayIndex(month));
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  return { start, cells: Math.ceil((mondayIndex(month) + last.getDate()) / 7) * 7 };
}

const weekStart = () => addDays(today, -mondayIndex(today));

/** Dates the month grid and the week strip show, for loading events. */
export function visibleRange() {
  const { start, cells } = monthGrid();
  const monday = weekStart();
  const end = addDays(start, cells - 1);
  const sunday = addDays(monday, 6);
  return { from: dayKey(start < monday ? start : monday), to: dayKey(end > sunday ? end : sunday) };
}

function renderMonth() {
  $('calTitle').textContent = month.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  const { start, cells } = monthGrid();
  const todayKey = dayKey(today);
  const grid = $('calGrid');
  grid.replaceChildren(...DOW.map((d) => el('div', 'cal-dow', d)));
  for (let i = 0; i < cells; i++) {
    const day = addDays(start, i);
    const key = dayKey(day);
    const count = eventsOn(key).length;
    const cell = el('button', 'cal-cell');
    cell.type = 'button';
    cell.dataset.date = key;
    cell.classList.toggle('out', day.getMonth() !== month.getMonth());
    cell.classList.toggle('today', key === todayKey);
    cell.classList.toggle('selected', key === selected && key !== todayKey);
    cell.setAttribute('aria-pressed', String(key === selected));
    cell.setAttribute('aria-label', day.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })
      + (count ? ', ' + (count > 1 ? t('{0} events', count) : t('1 event')) : ''));
    cell.append(el('span', '', String(day.getDate())));
    if (count) cell.append(el('span', 'cal-dot'));
    grid.append(cell);
  }
}

function renderWeek() {
  const monday = weekStart();
  const sunday = addDays(monday, 6);
  const fmt = { day: 'numeric', month: 'short' };
  $('weekRange').textContent = `${monday.toLocaleDateString(locale, fmt)} – ${sunday.toLocaleDateString(locale, fmt)}`;

  const todayKey = dayKey(today);
  $('week').replaceChildren(...DOW.map((name, i) => {
    const day = addDays(monday, i);
    const key = dayKey(day);
    const col = el('div', key === todayKey ? 'week-day today' : 'week-day');
    const slot = el('div', key === selected ? 'week-slot selected' : 'week-slot');
    slot.dataset.date = key;
    slot.append(...eventsOn(key).map((ev) => eventButton(ev, 'event-chip', false)));
    col.append(el('div', 'week-day-head', `${name} ${day.getDate()}`), slot);
    return col;
  }));
  fitWeek();
}

/** A day with more events than fit shows the first ones and "+N more"; clicking that selects the day, so the agenda lists them all. */
function fitWeek() {
  for (const slot of $('week').querySelectorAll('.week-slot')) {
    slot.querySelector('.week-more')?.remove();
    const chips = [...slot.querySelectorAll('.event-chip')];
    for (const c of chips) c.hidden = false;
    if (slot.scrollHeight <= slot.clientHeight) continue;
    const more = el('button', 'event-chip week-more');
    more.type = 'button';
    slot.append(more);
    let hidden = 0;
    // The first event always stays: a day never shows only "+N more".
    for (let i = chips.length - 1; i >= 1 && (hidden === 0 || slot.scrollHeight > slot.clientHeight); i--) {
      chips[i].hidden = true;
      more.textContent = t('+{0} more', ++hidden);
    }
    if (!hidden) { more.remove(); continue; } // one event that doesn't fit: shown, clipped
    more.setAttribute('aria-label', t('{0} more on this day, show them in the agenda', hidden));
  }
}

// Leaving the row cancels an armed delete. Not 'mouseleave': as wallpaper, Windows reports a leave after every
// mouse move the host forwards (app.js), so this checks where the pointer actually is.
document.addEventListener('pointermove', (e) => {
  for (const b of document.querySelectorAll('.agenda-remove[data-armed]')) {
    if (!b.closest('.agenda-row').contains(e.target)) b.dispatchEvent(new Event('disarm'));
  }
});

function renderAgenda() {
  const isToday = selected === dayKey(today);
  $('agendaTitle').textContent = isToday
    ? t('Today')
    : fromKey(selected).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  $('addEvent').setAttribute('aria-label', t('Add an event on {0}', isToday ? t('today') : $('agendaTitle').textContent));
  $('agendaToday').hidden = isToday && month.getFullYear() === today.getFullYear() && month.getMonth() === today.getMonth();
  // The highlighted Next line at the top (next.js) is about now: only on today (app.css).
  $('agendaTitle').closest('.card').classList.toggle('other-day', !isToday);
  const list = eventsOn(selected);
  $('agendaEmpty').hidden = list.length > 0;
  // An empty day still says what comes next, so the card is useful at a glance.
  const next = list.length ? null : events.find((e) => e.date > selected);
  $('agendaNext').hidden = !next;
  if (next) {
    const day = fromKey(next.date).toLocaleDateString(locale, { weekday: 'short', day: 'numeric' });
    $('agendaNext').textContent = t('Next: {0}', `${day}${next.start ? `, ${time(next.start)}` : ''} · ${next.title}`);
  }
  $('agenda').replaceChildren(...list.map((ev) => {
    const li = el('li', 'agenda-row');
    // Two clicks: the first asks "Delete?"; a press elsewhere, or tabbing away, cancels.
    const remove = el('button', 'btn small agenda-remove', '×');
    remove.type = 'button';
    remove.dataset.removeId = ev.id;
    remove.setAttribute('aria-label', t('Delete "{0}"', ev.title));
    const disarm = () => {
      if (!remove.dataset.armed) return;
      delete remove.dataset.armed;
      remove.textContent = '×';
      remove.setAttribute('aria-label', t('Delete "{0}"', ev.title));
    };
    // Only when focus moves to something else here: on the wallpaper the page loses focus between the two clicks.
    remove.addEventListener('blur', (e) => { if (e.relatedTarget) disarm(); });
    remove.addEventListener('disarm', disarm);
    li.append(eventButton(ev, 'agenda-item'), remove);
    return li;
  }));
}

function render() {
  renderMonth();
  renderWeek();
  renderAgenda();
}

/** Replaces the loaded events and redraws. */
export function setEvents(items) {
  events = [...items].sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? '').localeCompare(b.start ?? ''));
  render();
}

/** Back to today's month and today's agenda (at start-up and midnight). */
export function showToday(now = new Date()) {
  const monthChanged = month.getFullYear() !== now.getFullYear() || month.getMonth() !== now.getMonth();
  const dayChanged = dayKey(today) !== dayKey(now);
  today = now;
  month = new Date(now.getFullYear(), now.getMonth(), 1);
  selected = dayKey(now);
  render();
  if (monthChanged || dayChanged) opts.onRangeChange(visibleRange());
}

/** opts: { onRangeChange({ from, to }), onEdit(event), onDay(dateKey), onDelete(id) } */
export function initCalendar(options) {
  opts = options;
  const findEvent = (target) => events.find((e) => e.id === target.closest('[data-event-id]')?.dataset.eventId);

  const step = (n) => {
    month = new Date(month.getFullYear(), month.getMonth() + n, 1);
    // Keep the selected day inside the loaded range: today in this month, else the 1st.
    const isThisMonth = month.getFullYear() === today.getFullYear() && month.getMonth() === today.getMonth();
    selected = dayKey(isThisMonth ? today : month);
    render();
    opts.onRangeChange(visibleRange());
    backSoon();
  };
  // Another day or month goes back to today after a minute left alone, so a glance never reads the wrong day.
  let idle = 0;
  const backSoon = () => {
    clearTimeout(idle);
    idle = setTimeout(() => (document.querySelector('dialog[open]') ? backSoon() : showToday(new Date())), 60_000);
  };
  $('agendaToday').addEventListener('click', () => { clearTimeout(idle); showToday(new Date()); });
  document.addEventListener('clock24', render);
  $('calPrev').addEventListener('click', () => step(-1));
  $('calNext').addEventListener('click', () => step(1));

  // Click a day (month or week) to select it, double-click to add to it. Selecting only moves the outline,
  // without redrawing, so the second click of a double-click lands on the same element.
  const select = (key) => {
    selected = key;
    const todayKey = dayKey(today);
    for (const cell of $('calGrid').querySelectorAll('.cal-cell')) {
      cell.classList.toggle('selected', cell.dataset.date === key && key !== todayKey);
      cell.setAttribute('aria-pressed', String(cell.dataset.date === key));
    }
    for (const slot of $('week').querySelectorAll('.week-slot')) slot.classList.toggle('selected', slot.dataset.date === key);
    renderAgenda();
    backSoon();
  };
  // The week card can be resized in layout mode: refit what each day shows.
  new ResizeObserver(() => fitWeek()).observe($('week'));

  for (const id of ['calGrid', 'week']) {
    $(id).addEventListener('click', (e) => {
      const day = e.target.closest('[data-date]');
      if (day) select(day.dataset.date); // week days are always inside the loaded range
    });
    $(id).addEventListener('dblclick', (e) => {
      const day = e.target.closest('[data-date]');
      if (day) opts.onDay(day.dataset.date);
    });
  }

  $('agenda').addEventListener('click', (e) => {
    const remove = e.target.closest('.agenda-remove');
    if (remove) {
      if (remove.dataset.armed) { opts.onDelete(remove.dataset.removeId); return; }
      remove.dataset.armed = '1';
      remove.textContent = t('Delete?');
      remove.setAttribute('aria-label', t('Click again to delete'));
      return;
    }
    const ev = findEvent(e.target);
    if (ev) opts.onEdit(ev);
  });

  $('addEvent').addEventListener('click', () => opts.onDay(selected));

  render();
  opts.onRangeChange(visibleRange());
}
