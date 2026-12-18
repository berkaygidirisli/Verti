// Calendar events. Stored in SQLite by the host; in a plain browser, in localStorage.
// Event: { id, title, date: 'YYYY-MM-DD', start: 'HH:mm' | null (all day), end: 'HH:mm' | null, note }
import * as bridge from './bridge.js';

const KEY = 'verti.events';
let range = null;
let show = () => {};

const local = () => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; }
};

export function initEvents(onEvents) {
  show = onEvents;
  bridge.on('events', ({ items }) => show(items));
  // Google sync changed something: reload what's on screen.
  bridge.on('eventsChanged', () => range && loadEvents(range));
}

/** Loads events with from <= date <= to (both 'YYYY-MM-DD'). */
export function loadEvents(r) {
  range = r;
  if (bridge.isHosted) bridge.send('getEvents', r);
  else show(local().filter((e) => e.date >= r.from && e.date <= r.to));
}

// The host handles messages in order, so the reload after a change sees it.
export function saveEvent(ev) {
  if (bridge.isHosted) bridge.send('saveEvent', ev);
  else localStorage.setItem(KEY, JSON.stringify([...local().filter((e) => e.id !== ev.id), { ...ev, id: ev.id ?? crypto.randomUUID() }]));
  loadEvents(range);
}

export function deleteEvent(id) {
  if (bridge.isHosted) bridge.send('deleteEvent', { id });
  else localStorage.setItem(KEY, JSON.stringify(local().filter((e) => e.id !== id)));
  loadEvents(range);
}

// Events for the assistant, without changing what the calendar shows: the host answers `findEvents` with
// `foundEvents`, matched by `id`.
const finding = new Map();
let asked = 0;
bridge.on('foundEvents', ({ id, items }) => {
  finding.get(id)?.(items);
  finding.delete(id);
});

/** Events with from <= date <= to (both 'YYYY-MM-DD'). */
export function findEvents(from, to) {
  if (!bridge.isHosted) return Promise.resolve(local().filter((e) => e.date >= from && e.date <= to));
  const id = `f${++asked}`;
  return new Promise((resolve) => {
    finding.set(id, resolve);
    bridge.send('findEvents', { id, from, to });
    setTimeout(() => { if (finding.delete(id)) resolve([]); }, 5000);
  });
}
