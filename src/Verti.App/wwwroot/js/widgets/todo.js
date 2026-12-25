// To-do list. Hosted: stored in SQLite by the host. In a plain browser: localStorage.
// A to-do with a reminder (bell button) has a time (`remind`, local 'YYYY-MM-DDTHH:mm') and may repeat every day, week
// or month. When the time comes the host shows a Windows notification and the item turns due here: checking it off
// ends a one-time reminder, or moves a repeating one to its next time; Snooze puts it off 10 minutes.
import * as bridge from '../bridge.js';
import { t as tx, locale, time as clock } from '../i18n.js';
import { dayKey } from './calendar.js';
import { defineTools, findOne } from '../tools.js';

const KEY = 'verti.todos';
const REPEAT = { day: tx('every day'), week: tx('every week'), month: tx('every month') };
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const isDue = (t, now = new Date()) => !t.done && Boolean(t.remind) && (t.snooze ?? t.remind) <= stamp(now);

/**
 * A repeating reminder's next time once it is checked off: `remind` plus whole periods (a month from the 31st: the
 * month's last day), the first one after `now` and at least one on. Checked off before it rang (the 20:00 pills taken
 * at 19:00), today's is done too and it moves to tomorrow.
 */
export function nextReminder(remind, repeat, now) {
  const start = new Date(remind);
  const at = (n) => {
    const d = new Date(start);
    if (repeat === 'month') {
      d.setDate(1);
      d.setMonth(d.getMonth() + n);
      d.setDate(Math.min(start.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    } else d.setDate(d.getDate() + n * (repeat === 'week' ? 7 : 1));
    return d;
  };
  let n = 1;
  while (at(n) <= now) n++;
  return stamp(at(n));
}

function whenText(t) {
  const d = new Date(t.snooze ?? t.remind);
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const time = clock(d);
  const day = dayKey(d) === dayKey(today) ? tx('Today') : dayKey(d) === dayKey(tomorrow) ? tx('Tomorrow')
    : d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  const when = dayKey(d) === dayKey(today) ? time : `${day} ${time}`;
  const text = isDue(t) ? tx('Due since {0}', when) : t.snooze ? tx('Snoozed to {0}', time) : `${day} ${time}`;
  return t.repeat && t.repeat !== 'none' && !t.snooze ? `${text} · ${REPEAT[t.repeat]}` : text;
}

const loadLocal = () => {
  try {
    const items = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(items)
      ? items.filter((t) => typeof t?.id === 'string' && typeof t.text === 'string' && t.text.trim())
      : [];
  } catch { return []; }
};

const BELL = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>';

let add = null;

/** Adds an open to-do, e.g. from a plan's milestone. */
export function addTodo(text) {
  add?.(text.trim().slice(0, 500));
}

// Leaving the row cancels an armed remove. Not 'mouseleave': on the wallpaper Windows reports a leave after every move.
document.addEventListener('pointermove', (e) => {
  for (const b of document.querySelectorAll('.todo-remove[data-armed]')) {
    if (!b.closest('.todo-item').contains(e.target)) b.dispatchEvent(new Event('disarm'));
  }
});

/** `onChange(items)` after every change, e.g. for the Next line. */
export function initTodo({ onChange } = {}) {
  let todos = [];
  const list = document.getElementById('todoList');
  const count = document.getElementById('todoCount');
  const form = document.getElementById('todoForm');
  const input = document.getElementById('todoInput');

  const save = (t) => {
    if (bridge.isHosted) bridge.send('saveTodo', { id: t.id, text: t.text, done: t.done, remind: t.remind ?? null, repeat: t.repeat ?? 'none', snooze: t.snooze ?? null });
    else localStorage.setItem(KEY, JSON.stringify(todos));
  };
  const remove = (id) => {
    todos = todos.filter((x) => x.id !== id);
    if (bridge.isHosted) bridge.send('deleteTodo', { id });
    else localStorage.setItem(KEY, JSON.stringify(todos));
  };

  const render = (justDoneId) => {
    onChange?.(todos);
    // Due reminders first, done items sink to the bottom.
    const rank = (t) => (t.done ? 2 : isDue(t) ? 0 : 1);
    const ordered = [...todos].sort((a, b) => rank(a) - rank(b));
    dueKey = key();
    list.replaceChildren(...ordered.map((t) => {
      const li = document.createElement('li');
      li.className = 'todo-item' + (t.done ? ' done' : '') + (isDue(t) ? ' due' : '') + (t.id === justDoneId ? ' just-done' : '');

      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = t.done;
      box.addEventListener('change', () => {
        t.snooze = null;
        // A repeating reminder checked off isn't done: it moves on to its next time.
        if (box.checked && t.remind && t.repeat && t.repeat !== 'none') t.remind = nextReminder(t.remind, t.repeat, new Date());
        else t.done = box.checked;
        save(t);
        render(box.checked ? t.id : null);
      });
      const text = Object.assign(document.createElement('span'), { className: 'todo-text' });
      text.append(Object.assign(document.createElement('span'), { className: 'todo-title', textContent: t.text })); // one column: two lines at most (app.css)
      if (t.remind && !t.done) text.append(Object.assign(document.createElement('span'), { className: 'todo-when', textContent: whenText(t) }));
      label.append(box, text);

      const bell = Object.assign(document.createElement('button'), { type: 'button', className: 'todo-bell' + (t.remind ? ' on' : '') });
      bell.innerHTML = BELL;
      bell.setAttribute('aria-label', tx(t.remind ? 'Reminder for "{0}"' : 'Remind me of "{0}"', t.text));
      bell.addEventListener('click', () => openReminder(t));
      const extra = [];
      if (isDue(t)) {
        const snooze = Object.assign(document.createElement('button'), { type: 'button', className: 'btn small', textContent: tx('Snooze') });
        snooze.setAttribute('aria-label', tx('Snooze "{0}" for 10 minutes', t.text));
        snooze.addEventListener('click', () => {
          t.snooze = stamp(new Date(Date.now() + 10 * 60_000));
          save(t);
          render();
        });
        // On a line of its own under the item, so a narrow card keeps room for the text.
        extra.push(Object.assign(document.createElement('div'), { className: 'todo-actions' }));
        extra.at(-1).append(snooze);
      }

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'todo-remove';
      removeBtn.setAttribute('aria-label', tx('Delete "{0}"', t.text));
      removeBtn.textContent = '×';
      // Two clicks, like an agenda event: the first asks "Delete?"; leaving the row or tabbing away cancels.
      removeBtn.addEventListener('click', () => {
        if (!removeBtn.dataset.armed) {
          removeBtn.dataset.armed = '1';
          removeBtn.textContent = tx('Delete?');
          removeBtn.setAttribute('aria-label', tx('Click again to delete'));
          return;
        }
        remove(t.id);
        render();
      });
      removeBtn.addEventListener('disarm', () => {
        delete removeBtn.dataset.armed;
        removeBtn.textContent = '×';
        removeBtn.setAttribute('aria-label', tx('Delete "{0}"', t.text));
      });
      removeBtn.addEventListener('blur', (e) => {
        if (e.relatedTarget) removeBtn.dispatchEvent(new Event('disarm')); // on the wallpaper the page loses focus between clicks
      });

      li.append(label, bell, removeBtn, ...extra);
      return li;
    }));

    document.getElementById('todoEmpty').hidden = todos.length > 0;
    const done = todos.filter((t) => t.done).length;
    // One column has no room for the sentence beside the card's name: "2/7" there (app.css).
    count.replaceChildren(...(todos.length ? [
      Object.assign(document.createElement('span'), { className: 'wide-only', textContent: tx('{0} of {1} done', done, todos.length) }),
      Object.assign(document.createElement('span'), { className: 'narrow-only', textContent: `${done}/${todos.length}` }),
    ] : []));
    if (todos.length) count.lastChild.setAttribute('aria-hidden', 'true');
  };

  // The reminder dialog.
  const dialog = document.getElementById('remindDialog');
  const f = document.getElementById('remindForm').elements;
  let editing = null;
  const openReminder = (t) => {
    editing = t;
    const at = t.remind ? new Date(t.remind) : new Date(Date.now() + 60 * 60_000);
    document.getElementById('remindWhat').textContent = t.text;
    f.date.value = dayKey(at);
    f.time.value = t.remind ? t.remind.slice(11) : `${pad(at.getHours())}:00`;
    f.repeat.value = t.repeat ?? 'none';
    document.getElementById('remindError').textContent = '';
    document.getElementById('removeReminder').hidden = !t.remind;
    dialog.showModal();
  };
  document.getElementById('remindForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!f.date.value || !f.time.value) {
      document.getElementById('remindError').textContent = tx('Pick a date and a time.');
      return;
    }
    Object.assign(editing, { remind: `${f.date.value}T${f.time.value}`, repeat: f.repeat.value, snooze: null, done: false });
    save(editing);
    render();
    dialog.close();
  });
  document.getElementById('removeReminder').addEventListener('click', () => {
    Object.assign(editing, { remind: null, repeat: 'none', snooze: null });
    save(editing);
    render();
    dialog.close();
  });
  document.getElementById('cancelReminder').addEventListener('click', () => dialog.close());

  // Draws again when a reminder turns due (or the day changes its "Today").
  let dueKey = '';
  const key = () => dayKey(new Date()) + todos.filter((t) => isDue(t)).map((t) => t.id).join();
  setInterval(() => { if (key() !== dueKey) render(); }, 20_000);
  document.addEventListener('clock24', render);

  add = (text, more = {}) => {
    const t = { id: crypto.randomUUID(), text, done: false, ...more };
    todos.push(t);
    save(t);
    render();
    return t;
  };

  // The assistant's actions (js/tools.js): the same steps as the card's checkbox, bell and ×.
  const find = (item) => findOne(todos, item, 'to-do');
  const restore = (copy) => () => {
    const t = todos.find((x) => x.id === copy.id);
    if (!t) return;
    Object.assign(t, copy);
    save(t);
    render();
  };
  const shown = (t) => ({ id: t.id, text: t.text, done: t.done, remind: t.remind ?? null, repeat: t.repeat ?? 'none' });
  defineTools('todo', [
    {
      name: 'todo_list',
      description: 'List the to-dos and reminders, with their ids.',
      run: () => ({ result: { items: todos.map(shown) } }),
    },
    {
      name: 'todo_add',
      description: 'Add a to-do. With "remind" it becomes a reminder: a Windows notification at that time, and it can repeat.',
      params: {
        text: { type: 'string', required: true, maxLength: 500, description: 'What to do, in the words the owner used.' },
        remind: { type: 'string', format: 'datetime', description: 'When to remind, local time.' },
        repeat: { type: 'string', enum: ['none', 'day', 'week', 'month'], description: 'Repeat the reminder every day, week or month.' },
      },
      run: ({ text, remind, repeat }) => {
        const t = add(text.slice(0, 500), remind ? { remind, repeat: repeat ?? 'none' } : {});
        return {
          result: shown(t),
          done: remind ? tx('Reminder "{0}" at {1}', t.text, whenText(t)) : tx('Added to-do "{0}"', t.text),
          undo: () => { remove(t.id); render(); },
        };
      },
    },
    {
      name: 'todo_check',
      description: 'Check off a to-do (or uncheck it with done false). A repeating reminder moves on to its next time instead.',
      params: {
        item: { type: 'string', required: true, description: 'The to-do\'s id, or words from its text.' },
        done: { type: 'boolean', description: 'false to open it again. Default true.' },
      },
      run: ({ item, done = true }) => {
        const { item: t, ...miss } = find(item);
        if (!t) return miss;
        const before = { ...t };
        t.snooze = null;
        if (done && t.remind && t.repeat && t.repeat !== 'none') t.remind = nextReminder(t.remind, t.repeat, new Date());
        else t.done = done;
        save(t);
        render(done ? t.id : null);
        return { result: shown(t), done: tx(done ? 'Checked off "{0}"' : 'Opened "{0}" again', t.text), undo: restore(before) };
      },
    },
    {
      name: 'todo_change',
      description: 'Change a to-do\'s text or its reminder.',
      params: {
        item: { type: 'string', required: true, description: 'The to-do\'s id, or words from its text.' },
        text: { type: 'string', maxLength: 500, description: 'The new text.' },
        remind: { type: 'string', format: 'datetime', description: 'A new reminder time, local time.' },
        repeat: { type: 'string', enum: ['none', 'day', 'week', 'month'], description: 'How the reminder repeats.' },
        noReminder: { type: 'boolean', description: 'true to take the reminder off.' },
      },
      run: ({ item, text, remind, repeat, noReminder }) => {
        const { item: t, ...miss } = find(item);
        if (!t) return miss;
        if (text != null && !text) return { error: 'The text can\'t be empty.' };
        const before = { ...t };
        if (text) t.text = text.slice(0, 500);
        if (noReminder) Object.assign(t, { remind: null, repeat: 'none', snooze: null });
        if (remind) Object.assign(t, { remind, snooze: null, done: false });
        if (repeat && t.remind) t.repeat = repeat;
        save(t);
        render();
        return { result: shown(t), done: tx('Changed to-do "{0}"', t.text), undo: restore(before) };
      },
    },
    {
      name: 'todo_remove',
      description: 'Delete a to-do or reminder.',
      params: { item: { type: 'string', required: true, description: 'The to-do\'s id, or words from its text.' } },
      run: ({ item }) => {
        const { item: t, ...miss } = find(item);
        if (!t) return miss;
        remove(t.id);
        render();
        // Undo adds it back as a new item: a synced one's delete may already be on its way to Google.
        const { id, ...rest } = t;
        return { result: { removed: t.text }, done: tx('Deleted to-do "{0}"', t.text), undo: () => add(rest.text, { done: rest.done, remind: rest.remind ?? null, repeat: rest.repeat ?? 'none' }) };
      },
    },
  ]);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    add(text);
    input.value = '';
  });

  if (!bridge.isHosted) {
    todos = loadLocal();
    render();
    return;
  }

  // One-time move from localStorage: send the old items, and drop the old copy
  // only once the host's list holds every one of them.
  const old = loadLocal();
  bridge.on('todos', ({ items }) => {
    todos = items;
    render();
    if (old.length && old.every((o) => items.some((t) => t.id === o.id))) localStorage.removeItem(KEY);
  });
  for (const t of old) bridge.send('saveTodo', { id: t.id, text: t.text, done: t.done === true });
  bridge.send('getTodos');
}
