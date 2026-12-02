// Month grid and week strip. Weeks start on Monday.
// TODO: events from the local store + Google Calendar sync.

const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const mondayIndex = (d) => (d.getDay() + 6) % 7;
const sameDay = (a, b) => a.toDateString() === b.toDateString();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function renderCalendar(now) {
  document.getElementById('calTitle').textContent =
    now.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  const grid = document.getElementById('calGrid');
  grid.replaceChildren(...DOW.map((d) => el('div', 'cal-dow', d)));

  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const start = new Date(first);
  start.setDate(1 - mondayIndex(first));

  const lastOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const cellsNeeded = Math.ceil((mondayIndex(first) + lastOfMonth.getDate()) / 7) * 7;

  for (let i = 0; i < cellsNeeded; i++) {
    const day = new Date(start);
    day.setDate(start.getDate() + i);
    const classes = ['cal-cell'];
    if (day.getMonth() !== now.getMonth()) classes.push('out');
    if (sameDay(day, now)) classes.push('today');
    grid.append(el('div', classes.join(' '), String(day.getDate())));
  }
}

export function renderWeek(now) {
  const monday = new Date(now);
  monday.setDate(now.getDate() - mondayIndex(now));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  const fmt = { day: 'numeric', month: 'short' };
  document.getElementById('weekRange').textContent =
    `${monday.toLocaleDateString(undefined, fmt)} – ${sunday.toLocaleDateString(undefined, fmt)}`;

  const week = document.getElementById('week');
  week.replaceChildren();
  for (let i = 0; i < 7; i++) {
    const day = new Date(monday);
    day.setDate(monday.getDate() + i);
    const col = el('div', sameDay(day, now) ? 'week-day today' : 'week-day');
    col.append(el('div', 'week-day-head', `${DOW[i]} ${day.getDate()}`), el('div', 'week-slot'));
    week.append(col);
  }
}
