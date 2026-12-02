// To-do list stored in localStorage (persists inside WebView2's profile folder).
// TODO: move storage to SQLite in the C# host so it can sync with Google Tasks.

const KEY = 'verti.todos';

const load = () => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; }
};
const save = (todos) => localStorage.setItem(KEY, JSON.stringify(todos));

export function initTodo() {
  let todos = load();
  const list = document.getElementById('todoList');
  const count = document.getElementById('todoCount');
  const form = document.getElementById('todoForm');
  const input = document.getElementById('todoInput');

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
        save(todos);
        render(t.done ? t.id : null);
      });
      label.append(box, document.createTextNode(t.text));

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'todo-remove';
      remove.setAttribute('aria-label', `Remove "${t.text}"`);
      remove.textContent = '×';
      remove.addEventListener('click', () => {
        todos = todos.filter((x) => x.id !== t.id);
        save(todos);
        render();
      });

      li.append(label, remove);
      return li;
    }));

    const done = todos.filter((t) => t.done).length;
    count.textContent = todos.length ? `${done} of ${todos.length} done` : '';
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    todos.push({ id: crypto.randomUUID(), text, done: false });
    save(todos);
    input.value = '';
    render();
  });

  render();
}
