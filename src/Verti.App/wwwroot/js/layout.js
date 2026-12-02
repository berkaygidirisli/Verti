// Widget grid. Each card has { id, x, y, w, h } in grid units (4 columns, 10px rows + 20px gap).
// In edit mode: drag a card's header to move it, drag its corner handle to resize it.
// Cards always fall upward to fill gaps.

const COLS = 4;
const MIN_H = 4;

// Matches the original two-column look.
const DEFAULT = [
  { id: 'calendar', x: 0, y: 0, w: 2, h: 13 },
  { id: 'today', x: 2, y: 0, w: 2, h: 13 },
  { id: 'week', x: 0, y: 13, w: 4, h: 7 },
  { id: 'todo', x: 0, y: 20, w: 2, h: 6 },
  { id: 'plans', x: 2, y: 20, w: 2, h: 6 },
  { id: 'music', x: 0, y: 26, w: 2, h: 5 },
  { id: 'photos', x: 2, y: 26, w: 2, h: 5 },
  { id: 'pc', x: 0, y: 31, w: 2, h: 10 },
  { id: 'server', x: 2, y: 31, w: 2, h: 10 },
];

const grid = document.querySelector('.grid');
const cards = new Map([...grid.querySelectorAll('.card')].map((c) => [c.dataset.widget, c]));
const hint = Object.assign(document.createElement('div'), { className: 'drop-hint', hidden: true });
grid.append(hint);

let items = [];
let save = () => {};

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Move every item up as far as it can go, top to bottom. `pinned` stays where it is.
function compact(list, pinned) {
  const placed = pinned ? [pinned] : [];
  for (const it of list.filter((i) => i !== pinned).sort((a, b) => a.y - b.y || a.x - b.x)) {
    it.y = 0;
    while (placed.some((p) => overlaps(it, p))) it.y++;
    placed.push(it);
  }
  return list;
}

// Saved layouts come from a file on disk: keep known widgets only, fix bad numbers, add new widgets at the bottom.
function sanitize(saved) {
  const byId = new Map(saved.map((s) => [s?.id, s]));
  const int = (v, min, max, fallback) => (Number.isInteger(v) ? clamp(v, min, max) : fallback);
  return DEFAULT.map((d) => {
    const s = byId.get(d.id);
    if (!s) return { ...d, y: 1000 };
    const w = int(s.w, 1, COLS, d.w);
    return { id: d.id, w, x: int(s.x, 0, COLS - w, d.x), y: int(s.y, 0, 1000, d.y), h: int(s.h, MIN_H, 200, d.h) };
  });
}

function place(el, it) {
  el.style.gridColumn = `${it.x + 1} / span ${it.w}`;
  el.style.gridRow = `${it.y + 1} / span ${it.h}`;
}

const render = () => items.forEach((it) => place(cards.get(it.id), it));

export function setLayout(saved) {
  items = compact(Array.isArray(saved) && saved.length ? sanitize(saved) : DEFAULT.map((d) => ({ ...d })));
  render();
}

export function resetLayout() {
  setLayout(null);
  save(items);
}

export function initLayout(onSave) {
  save = onSave;
  for (const card of cards.values()) {
    card.insertAdjacentHTML('beforeend', '<div class="resize-handle" aria-hidden="true"></div>');
  }
  setLayout(null);
}

grid.addEventListener('pointerdown', (e) => {
  if (!document.body.classList.contains('editing') || e.button !== 0) return;
  const card = e.target.closest('.card');
  const resizing = Boolean(e.target.closest('.resize-handle'));
  if (!card || (!resizing && !e.target.closest('.card-head'))) return;
  e.preventDefault();

  const it = items.find((i) => i.id === card.dataset.widget);
  const start = { ...it, px: e.clientX, py: e.clientY, width: card.offsetWidth, height: card.offsetHeight };
  // Each move re-packs from the layout as it was when the drag began, so other cards don't drift.
  const before = items.map((i) => [i, i.x, i.y]);
  const cs = getComputedStyle(grid);
  const colGap = parseFloat(cs.columnGap);
  const colStep = (grid.clientWidth - colGap * (COLS - 1)) / COLS + colGap;
  const rowStep = parseFloat(cs.gridAutoRows) + parseFloat(cs.rowGap);

  card.setPointerCapture(e.pointerId);
  card.classList.add('dragging');
  hint.hidden = false;
  place(hint, it);

  const move = (ev) => {
    const dx = ev.clientX - start.px;
    const dy = ev.clientY - start.py;
    if (resizing) {
      it.w = clamp(start.w + Math.round(dx / colStep), 1, COLS - start.x);
      it.h = Math.max(MIN_H, start.h + Math.round(dy / rowStep));
    } else {
      it.x = clamp(start.x + Math.round(dx / colStep), 0, COLS - start.w);
      it.y = Math.max(0, start.y + Math.round(dy / rowStep));
    }
    for (const [i, x, y] of before) if (i !== it) Object.assign(i, { x, y });
    compact(items, it);
    render();
    place(hint, it);
    // The card follows the pointer; the hint shows the snapped spot.
    if (resizing) {
      card.style.width = `${Math.max(80, start.width + dx)}px`;
      card.style.height = `${Math.max(80, start.height + dy)}px`;
    } else {
      // `translate`, not `transform`: the card's load animation holds `transform` and would override it.
      card.style.translate = `${(start.x - it.x) * colStep + dx}px ${(start.y - it.y) * rowStep + dy}px`;
    }
  };

  const end = () => {
    card.removeEventListener('pointermove', move);
    card.removeEventListener('pointerup', end);
    card.removeEventListener('pointercancel', end);
    card.classList.remove('dragging');
    card.style.translate = card.style.width = card.style.height = '';
    hint.hidden = true;
    compact(items);
    render();
    save(items);
  };

  card.addEventListener('pointermove', move);
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
});
