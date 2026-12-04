// To-do list. Hosted: stored in SQLite by the host. In a plain browser: localStorage.
import * as bridge from '../bridge.js';
import { t as tx } from '../i18n.js';

const KEY = 'verti.todos';

const loadLocal = () => {
  try {
    const items = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(items)
      ? items.filter((t) => typeof t?.id === 'string' && typeof t.text === 'string' && t.text.trim())
      : [];
  } catch { return []; }
};

let add = null;

/** Adds an open to-do, e.g. from a plan's milestone. */
export function addTodo(text) {
  add?.(text.trim().slice(0, 500));
}

export function initTodo() {
  let todos = [];
  const list = document.getElementById('todoList');
  const count = document.getElementById('todoCount');
  const form = document.getElementById('todoForm');
  const input = document.getElementById('todoInput');

  const save = (t) => {
    if (bridge.isHosted) bridge.send('saveTodo', { id: t.id, text: t.text, done: t.done });
    else localStorage.setItem(KEY, JSON.stringify(todos));
  };
  const remove = (id) => {
    todos = todos.filter((x) => x.id !== id);
    if (bridge.isHosted) bridge.send('deleteTodo', { id });
    else localStorage.setItem(KEY, JSON.stringify(todos));
  };

  const render = (justDoneId) => {
    // Open items first, done items sink to the bottom.
    const ordered = [...todos].sort((a, b) => Number(a.done) - Number(b.done));
    list.replaceChildren(...ordered.map((t) => {
      const li = document.createElement('li');
      li.className = 'todo-item' + (t.done ? ' done' : '') + (t.id === justDoneId ? ' just-done' : '');

      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = t.done;
      box.addEventListener('change', () => {
        t.done = box.checked;
        save(t);
        render(t.done ? t.id : null);
      });
      label.append(box, document.createTextNode(t.text));

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'todo-remove';
      removeBtn.setAttribute('aria-label', tx('Remove "{0}"', t.text));
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        remove(t.id);
        render();
      });

      li.append(label, removeBtn);
      return li;
    }));

    const done = todos.filter((t) => t.done).length;
    count.textContent = todos.length ? tx('{0} of {1} done', done, todos.length) : '';
  };

  add = (text) => {
    const t = { id: crypto.randomUUID(), text, done: false };
    todos.push(t);
    save(t);
    render();
  };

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
