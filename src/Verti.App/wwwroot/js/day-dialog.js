// One day: its events with Remove buttons, and a row to add a new one.
import { saveEvent, deleteEvent } from './events.js';
import { openEventEditor } from './event-editor.js';
import { t, locale, time } from './i18n.js';

const $ = (id) => document.getElementById(id);
const dialog = $('dayDialog');
const form = $('dayAddForm');
const f = form.elements;
let day = null;
let events = [];

const timeText = (ev) => (ev.start ? (ev.end ? `${time(ev.start)}–${time(ev.end)}` : time(ev.start)) : t('All day'));

function render() {
  if (!dialog.open) return;
  const list = events.filter((e) => e.date === day).sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''));
  $('dayEmpty').hidden = list.length > 0;
  $('dayEvents').replaceChildren(...list.map((ev) => {
    const li = document.createElement('li');
    li.className = 'day-event';

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'day-event-open';
    open.setAttribute('aria-label', t('Edit {0}', ev.title));
    const time = Object.assign(document.createElement('span'), { className: 'event-time', textContent: timeText(ev) });
    open.append(time, ` ${ev.title}`);
    open.addEventListener('click', () => openEventEditor(ev));

    // Two clicks to delete, so a stray click can't delete an event.
    const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'btn small', textContent: t('Delete') });
    remove.setAttribute('aria-label', t('Delete "{0}"', ev.title));
    remove.addEventListener('click', () => {
      if (remove.dataset.armed) deleteEvent(ev.id);
      else Object.assign(remove, { textContent: t('Delete?') }).dataset.armed = '1';
    });

    li.append(open, remove);
    return li;
  }));
}

/** Called whenever the loaded events change. */
export function setDayEvents(items) {
  events = items;
  render();
}

/** Opens the day ('YYYY-MM-DD'). */
export function openDay(key) {
  day = key;
  const [y, m, d] = key.split('-').map(Number);
  $('dayTitle').textContent = new Date(y, m - 1, d).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  form.reset();
  $('dayError').textContent = '';
  dialog.showModal();
  render();
  f.title.focus();
}

$('closeDay').addEventListener('click', () => dialog.close());

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const title = f.title.value.trim();
  const start = f.start.value || null;
  const end = f.end.value || null;
  const error =
    !title ? t('Type what you are planning.') :
    end && !start ? 'Add a start time too, or clear the end time.' :
    end && end <= start ? t('The end time has to be after the start time.') : '';
  $('dayError').textContent = error;
  if (error) return;
  saveEvent({ title, date: day, start, end, note: '' });
  form.reset();
  f.title.focus();
});
