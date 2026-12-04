// Widget grid. Each card has { id, x, y, w, h, hidden? } in grid units (4 columns, 10px rows + 20px gap; both rows
// and row gaps shrink when the layout is taller than the screen, so every card fits).
// In layout mode (Win + Shift + D): drag a card's header to move it, drag its corner handle to resize it,
// x hides it, and the banner lists hidden cards to bring back.
// Cards always fall upward to fill gaps.

import { t } from './i18n.js';

const COLS = 4;
const MIN_H = 4;
const NAMES = Object.fromEntries(Object.entries({ calendar: 'Calendar', today: 'Agenda', week: 'This week', todo: 'To-do', plans: 'Plans', music: 'Now playing', photos: 'Photo album', pc: 'This PC', server: 'Home server' }).map(([k, v]) => [k, t(v)]));

// Tall screens: matches the original two-column look.
const TALL = [
  { id: 'calendar', x: 0, y: 0, w: 2, h: 13 },
  { id: 'today', x: 2, y: 0, w: 2, h: 13 },
  { id: 'week', x: 0, y: 13, w: 4, h: 10 },
  { id: 'todo', x: 0, y: 23, w: 2, h: 11 },
  { id: 'plans', x: 2, y: 23, w: 2, h: 11 },
  { id: 'music', x: 0, y: 34, w: 2, h: 11 },
  { id: 'photos', x: 2, y: 34, w: 2, h: 11 },
  { id: 'pc', x: 0, y: 45, w: 2, h: 12 },
  { id: 'server', x: 2, y: 45, w: 2, h: 12 },
];
// Wide screens: cards side by side, 30 rows (rows shrink a little to fit a 1080p screen under the clock).
const WIDE = [
  { id: 'calendar', x: 0, y: 0, w: 1, h: 13 },
  { id: 'today', x: 1, y: 0, w: 1, h: 13 },
  { id: 'music', x: 2, y: 0, w: 1, h: 13 },
  { id: 'photos', x: 3, y: 0, w: 1, h: 13 },
  { id: 'week', x: 0, y: 13, w: 2, h: 7 },
  { id: 'todo', x: 0, y: 20, w: 1, h: 10 },
  { id: 'plans', x: 1, y: 20, w: 1, h: 10 },
  { id: 'pc', x: 2, y: 13, w: 1, h: 17 },
  { id: 'server', x: 3, y: 13, w: 1, h: 17 },
];
// Each monitor orientation has its own saved layout (host: layouts\<monitor>-<orientation>.json).
const defaults = () => (innerWidth > innerHeight ? WIDE : TALL);

const grid = document.querySelector('.grid');
const cards = new Map([...grid.querySelectorAll('.card')].map((c) => [c.dataset.widget, c]));
const hint = Object.assign(document.createElement('div'), { className: 'drop-hint', hidden: true });
grid.append(hint);
const shelf = document.getElementById('hiddenWidgets');

let items = [];
let save = () => {};

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Move every item up as far as it can go, top to bottom. `pinned` stays where it is.
function compact(list, pinned) {
  const placed = pinned ? [pinned] : [];
  for (const it of list.filter((i) => i !== pinned && !i.hidden).sort((a, b) => a.y - b.y || a.x - b.x)) {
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
  return defaults().map((d) => {
    const s = byId.get(d.id);
    if (!s) return { ...d, y: 1000 };
    const w = int(s.w, 1, COLS, d.w);
    return { id: d.id, w, x: int(s.x, 0, COLS - w, d.x), y: int(s.y, 0, 1000, d.y), h: int(s.h, MIN_H, 200, d.h), hidden: s.hidden === true };
  });
}

function place(el, it) {
  el.style.gridColumn = `${it.x + 1} / span ${it.w}`;
  el.style.gridRow = `${it.y + 1} / span ${it.h}`;
}

/** Row height that fits the whole layout in the grid: 10px, or less (row gaps are 2 rows, see app.css). */
function fit() {
  const rows = Math.max(1, ...items.filter((i) => !i.hidden).map((i) => i.y + i.h));
  grid.style.setProperty('--row', `${Math.min(10, Math.floor(grid.clientHeight / (3 * rows - 2) * 100) / 100)}px`);
}
new ResizeObserver(() => fit()).observe(grid);

function render() {
  fit();
  for (const it of items) {
    const card = cards.get(it.id);
    card.hidden = Boolean(it.hidden);
    place(card, it);
  }
  const hidden = items.filter((i) => i.hidden);
  shelf.hidden = !hidden.length;
  shelf.replaceChildren(t('Hidden:'), ...hidden.map((it) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: `+ ${NAMES[it.id]}` });
    b.dataset.widget = it.id;
    b.setAttribute('aria-label', t('Show {0}', NAMES[it.id]));
    return b;
  }));
}

function setHidden(id, hidden) {
  const it = items.find((i) => i.id === id);
  it.hidden = hidden;
  if (!hidden) it.y = 1000; // comes back at the bottom, then falls up into the first gap
  compact(items);
  render();
  save(items);
}

let shownDefault = null; // the default layout on screen, while no saved one is
export function setLayout(saved) {
  shownDefault = Array.isArray(saved) && saved.length ? null : defaults();
  items = compact(shownDefault ? shownDefault.map((d) => ({ ...d })) : sanitize(saved));
  render();
}
// A new monitor's layout can arrive before the window has its new size: swap the default when the orientation flips.
addEventListener('resize', () => { if (shownDefault && shownDefault !== defaults()) setLayout(null); });

export function resetLayout() {
  setLayout(null);
  save(items);
}

export function initLayout(onSave) {
  save = onSave;
  for (const card of cards.values()) {
    card.insertAdjacentHTML('beforeend', '<div class="resize-handle" aria-hidden="true"></div>'
      + `<button type="button" class="card-hide" aria-label="${t('Hide {0}', NAMES[card.dataset.widget])}">×</button>`);
  }
  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('.card-hide');
    if (btn) setHidden(btn.closest('.card').dataset.widget, true);
  });
  shelf.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (btn) setHidden(btn.dataset.widget, false);
  });
  setLayout(null);
}

grid.addEventListener('pointerdown', (e) => {
  if (!document.body.classList.contains('editing') || e.button !== 0) return;
  const card = e.target.closest('.card');
  const resizing = Boolean(e.target.closest('.resize-handle'));
  if (!card || (!resizing && (!e.target.closest('.card-head') || e.target.closest('button, input')))) return;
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
