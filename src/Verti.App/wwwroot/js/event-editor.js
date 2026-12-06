// Dialog to add, edit and delete an event.
import { saveEvent, deleteEvent } from './events.js';
import { t } from './i18n.js';

const $ = (id) => document.getElementById(id);
const dialog = $('eventDialog');
const form = $('eventForm');
const f = form.elements;
let editing = null;

const syncTimes = () => { $('eventTimes').hidden = f.allDay.checked; };

/** Opens the editor for an existing event, or for a new one on `date` ('YYYY-MM-DD'). */
export function openEventEditor(ev, date) {
  editing = ev ?? null;
  $('eventDialogTitle').textContent = ev ? t('Edit event') : t('New event');
  f.title.value = ev?.title ?? '';
  f.date.value = ev?.date ?? date;
  f.allDay.checked = ev ? !ev.start : false;
  f.start.value = ev?.start ?? '09:00';
  f.end.value = ev ? ev.end ?? '' : '10:00';
  f.note.value = ev?.note ?? '';
  for (const box of f.early) box.checked = (ev?.early ?? []).includes(Number(box.value));
  $('eventError').textContent = '';
  const del = $('deleteEvent');
  del.hidden = !ev;
  del.textContent = t('Delete');
  delete del.dataset.armed;
  syncTimes();
  dialog.showModal();
}

function closeEventEditor() {
  if (dialog.open) dialog.close();
}

f.allDay.addEventListener('change', syncTimes);
$('cancelEvent').addEventListener('click', closeEventEditor);

// Two clicks to delete, in the dialog itself (a confirm() box opens at the top of the screen).
$('deleteEvent').addEventListener('click', (e) => {
  const del = e.currentTarget;
  if (!editing) return;
  if (!del.dataset.armed) {
    Object.assign(del, { textContent: t('Sure? Delete') }).dataset.armed = '1';
    return;
  }
  deleteEvent(editing.id);
  closeEventEditor();
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const title = f.title.value.trim();
  const allDay = f.allDay.checked;
  const start = allDay ? null : f.start.value || null;
  const end = allDay ? null : f.end.value || null;
  const error =
    !title ? t('Give the event a title.') :
    !f.date.value ? t('Pick a date.') :
    !allDay && !start ? 'Pick a start time, or tick All day.' :
    end && end <= start ? t('The end time has to be after the start time.') : '';
  $('eventError').textContent = error;
  if (error) return;

  const early = [...f.early].filter((b) => b.checked).map((b) => Number(b.value));
  saveEvent({ id: editing?.id, title, date: f.date.value, start, end, note: f.note.value.trim(), early });
  closeEventEditor();
});
