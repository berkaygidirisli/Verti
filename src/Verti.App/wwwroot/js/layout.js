// Widget grid. Each card has { id, x, y, w, h, hidden? } in grid units: 4 columns, and a fixed number of rows per
// orientation (ROWS) that always fills the screen, so a card's size never depends on the other cards.
// Every widget has a smallest size (and the bare items a largest), in CSS pixels (SIZES), so none gets too small to read.
// In layout mode (Win + Shift + D): drag a card's header to move it, drag its corner handle to resize it,
// x hides it, and the banner lists hidden cards to bring back. The clock, date and greeting are bare items (no card
// around them): dragged anywhere, their text follows their size (app.css); clicking one selects it for the
// banner's alignment and hide buttons.
// With snapping on (Settings → Layout), cards fall upward to fill gaps; off, they stay where they are dropped, and a
// card dropped onto others pushes only those down. A move or resize that would push a card past the bottom is refused: the
// drop hint says so, and the card goes back.

import { t } from './i18n.js';

const COLS = 4;
const BARE = ['clock', 'date', 'greeting'];
// Their text alignment, set in layout mode with the banner's buttons for the selected one (clicked last). Not set: middle, and left (the greeting: right).
const ALIGN = ['start', 'center', 'end'];
const VALIGN = ['top', 'middle', 'bottom'];
// Smallest width and height, and largest height, in CSS pixels (converted to grid units for the screen at hand).
const SIZES = {
  clock: { w: 160, h: 60, maxH: 260 }, date: { w: 160, h: 28, maxH: 120 }, greeting: { w: 160, h: 28, maxH: 160 },
  calendar: { w: 300, h: 300 }, today: { w: 220, h: 160 }, week: { w: 380, h: 160 }, todo: { w: 220, h: 230 },
  plans: { w: 220, h: 160 }, music: { w: 400, h: 320 }, photos: { w: 200, h: 160 }, pc: { w: 260, h: 240 },
  server: { w: 260, h: 200 },
};
const HEAD = 7; // rows the clock, date and greeting take at the top of the default layouts
const NAMES = Object.fromEntries(Object.entries({ clock: 'Clock', date: 'Date', greeting: 'Greeting', calendar: 'Calendar', today: 'Agenda', week: 'This week', todo: 'To-do', plans: 'Plans', music: 'Now playing', photos: 'Photo album', pc: 'This PC', server: 'Home server' }).map(([k, v]) => [k, t(v)]));

// Below the clock, date and greeting (HEAD rows). Tall screens: two columns, the greeting level with the date (it
// stays there because snapping is off by default).
const below = (list) => list.map((i) => ({ ...i, y: i.y + HEAD }));
const TALL = [
  { id: 'clock', x: 0, y: 0, w: 2, h: 5 },
  { id: 'date', x: 0, y: 5, w: 2, h: 2 },
  { id: 'greeting', x: 2, y: 5, w: 2, h: 2 },
  ...below([
    { id: 'calendar', x: 0, y: 0, w: 2, h: 13 },
    { id: 'today', x: 2, y: 0, w: 2, h: 13 },
    { id: 'week', x: 0, y: 13, w: 4, h: 10 },
    { id: 'todo', x: 0, y: 23, w: 2, h: 11 },
    { id: 'plans', x: 2, y: 23, w: 2, h: 11 },
    { id: 'music', x: 0, y: 34, w: 2, h: 12 },
    { id: 'photos', x: 2, y: 34, w: 2, h: 12 },
    { id: 'pc', x: 0, y: 46, w: 2, h: 11 },
    { id: 'server', x: 2, y: 46, w: 2, h: 11 },
  ]),
];
// Wide screens: cards side by side, 30 rows (rows shrink a little to fit a 1080p screen).
const WIDE = [
  { id: 'clock', x: 0, y: 0, w: 1, h: 5 },
  { id: 'date', x: 0, y: 5, w: 1, h: 2 },
  { id: 'greeting', x: 3, y: 0, w: 1, h: HEAD },
  ...below([
    { id: 'calendar', x: 0, y: 0, w: 1, h: 13 },
    { id: 'today', x: 1, y: 0, w: 1, h: 13 },
    { id: 'music', x: 2, y: 0, w: 1, h: 13 },
    { id: 'photos', x: 3, y: 0, w: 1, h: 13 },
    { id: 'week', x: 0, y: 13, w: 2, h: 7 },
    { id: 'todo', x: 0, y: 20, w: 1, h: 10 },
    { id: 'plans', x: 1, y: 20, w: 1, h: 10 },
    { id: 'pc', x: 2, y: 13, w: 1, h: 17 },
    { id: 'server', x: 3, y: 13, w: 1, h: 17 },
  ]),
];
// Each monitor orientation has its own saved layout (host: layouts\<monitor>-<orientation>.json), and its own number
// of rows: the height of its default layout.
const defaults = () => (innerWidth > innerHeight ? WIDE : TALL);
const rowsOf = (list) => Math.max(1, ...list.filter((i) => !i.hidden).map((i) => i.y + i.h));
const ROWS = () => rowsOf(defaults());

const grid = document.querySelector('.grid');
const cards = new Map([...grid.querySelectorAll('.card')].map((c) => [c.dataset.widget, c]));
const hint = Object.assign(document.createElement('div'), { className: 'drop-hint', hidden: true });
grid.append(hint);
const shelf = document.getElementById('hiddenWidgets');
const tools = document.getElementById('alignTools');
let selected = null; // the bare item the banner's alignment buttons act on

let items = [];
let save = () => {};
let snap = false; // cards float up to fill gaps (a setting, off by default)
let cancelDrag = null; // set while a card is held
/** Leaving layout mode mid-drag: the held card goes back to where and how it was. */
export function endDrag() { cancelDrag?.(); }

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
// Grid units for the screen at hand. A row gap is two rows (app.css), so h rows are (3h - 2) rows tall.
const rowPx = () => (grid.clientHeight > 0 ? grid.clientHeight / (3 * ROWS() - 2) : 10);
const colPx = () => (grid.clientWidth - 3 * parseFloat(getComputedStyle(grid).columnGap)) / COLS;
const rowsFor = (px) => Math.ceil((px / rowPx() + 2) / 3 - 0.01);
const minH = (id) => Math.max(1, rowsFor(SIZES[id].h));
const maxH = (id) => (SIZES[id].maxH ? Math.max(minH(id), rowsFor(SIZES[id].maxH)) : ROWS());
const minW = (id) => {
  const gap = parseFloat(getComputedStyle(grid).columnGap);
  return clamp(Math.ceil((SIZES[id].w + gap) / (colPx() + gap) - 0.01), 1, COLS);
};
const fits = (list) => rowsOf(list) <= ROWS();
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Settle the items, top to bottom: with snapping (or `gravity`), each moves up as far as it can go; without, each
// stays unless it overlaps one above it, and then moves down just below. `pinned` stays where it is.
function compact(list, pinned, gravity = snap) {
  const placed = pinned ? [pinned] : [];
  for (const it of list.filter((i) => i !== pinned && !i.hidden).sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (gravity) it.y = 0;
    while (placed.some((p) => overlaps(it, p))) it.y++;
    placed.push(it);
  }
  return list;
}

// Saved layouts come from a file on disk: keep known widgets only, fix bad numbers. A widget the layout doesn't have
// yet (new in this version) comes in at its smallest in the first free spot, or on the banner's shelf when there is
// none. A layout saved before the clock, date and greeting were items (v1.0) gets them at the top, as they were then.
function sanitize(saved) {
  const list = toScreen(read(saved));
  for (const it of list.filter((i) => i.added)) {
    delete it.added;
    if (fits(back(list.map((i) => ({ ...i })), it.id))) back(list, it.id);
  }
  return list;
}
function read(saved) {
  const byId = new Map(saved.map((s) => [s?.id, s]));
  const old = !byId.has('clock');
  const int = (v, min, max, fallback) => (Number.isInteger(v) ? clamp(v, min, max) : fallback);
  return defaults().map((d) => {
    const s = byId.get(d.id);
    if (!s) return old && BARE.includes(d.id) ? { ...d } : { ...d, hidden: true, added: true };
    const w = int(s.w, 1, COLS, d.w);
    const y = int(s.y, 0, 1000, d.y) + (old ? HEAD : 0);
    const it = { id: d.id, w, x: int(s.x, 0, COLS - w, d.x), y, h: int(s.h, 1, 1000, d.h), hidden: s.hidden === true };
    if (ALIGN.includes(s.align)) it.align = s.align;
    if (VALIGN.includes(s.valign)) it.valign = s.valign;
    return it;
  });
}

// Make a layout obey the sizes and the screen: each card within its limits, and if the whole is taller than the
// screen (a layout saved before rows were fixed, or another screen size), scaled down to fit, its gaps closed, then
// the roomiest cards trimmed. Only when even the smallest sizes don't fit does the bottom stay cut off.
function toScreen(list) {
  for (const it of list) {
    it.w = clamp(it.w, minW(it.id), COLS);
    it.x = clamp(it.x, 0, COLS - it.w);
    it.h = clamp(it.h, minH(it.id), maxH(it.id));
  }
  compact(list);
  const f = ROWS() / rowsOf(list);
  if (f < 1) {
    for (const it of list) Object.assign(it, { y: Math.floor(it.y * f), h: clamp(Math.round(it.h * f), minH(it.id), maxH(it.id)) });
    compact(list);
  }
  if (!fits(list)) compact(list, null, true);
  while (!fits(list)) {
    // Only cards in a column that runs past the bottom: trimming the others would not help.
    const shown = list.filter((i) => !i.hidden);
    const over = (i) => shown.some((o) => o.y + o.h > ROWS() && o.x < i.x + i.w && i.x < o.x + o.w);
    const roomiest = shown.filter((i) => i.h > minH(i.id) && over(i)).sort((a, b) => (b.h - minH(b.id)) - (a.h - minH(a.id)))[0];
    if (!roomiest) break;
    roomiest.h--;
    compact(list);
  }
  return list;
}

function place(el, it) {
  el.style.gridColumn = `${it.x + 1} / span ${it.w}`;
  el.style.gridRow = `${it.y + 1} / span ${it.h}`;
}

/** Row height: ROWS rows fill the grid (row gaps are 2 rows, see app.css). */
function fit() {
  grid.style.setProperty('--row', `${Math.floor(rowPx() * 100) / 100}px`);
}
new ResizeObserver(() => fit()).observe(grid);

// Cards that change place glide there (FLIP: draw at the new spot, shifted back to the old one, then let go).
function render(skip) {
  const before = new Map([...cards.values()].filter((c) => !c.hidden && c !== skip).map((c) => [c, c.getBoundingClientRect()]));
  draw();
  if (!document.body.classList.contains('editing')) return;
  for (const [card, was] of before) {
    const now = card.getBoundingClientRect();
    if (card.hidden || (Math.abs(was.left - now.left) < 1 && Math.abs(was.top - now.top) < 1)) continue;
    card.classList.add('no-glide');
    card.style.translate = `${was.left - now.left}px ${was.top - now.top}px`;
    card.getBoundingClientRect(); // apply the shift before letting go
    card.classList.remove('no-glide');
    card.style.translate = '';
  }
}

function draw() {
  fit();
  for (const it of items) {
    const card = cards.get(it.id);
    card.hidden = Boolean(it.hidden);
    place(card, it);
    if (BARE.includes(it.id)) {
      card.dataset.align = it.align ?? (it.id === 'greeting' ? 'end' : 'start');
      card.dataset.valign = it.valign ?? 'middle';
      card.classList.toggle('by-gear', it.y < 2 && it.x + it.w === COLS); // keep the text clear of the Settings button
      card.classList.toggle('selected', it.id === selected);
    }
  }
  const sel = cards.get(selected);
  tools.hidden = !sel || sel.hidden;
  if (!tools.hidden) {
    tools.querySelector('.align-name').textContent = NAMES[selected];
    for (const b of tools.querySelectorAll('[data-align], [data-valign]'))
      b.setAttribute('aria-pressed', String(b.dataset.align ? b.dataset.align === sel.dataset.align : b.dataset.valign === sel.dataset.valign));
  }
  const hidden = items.filter((i) => i.hidden);
  shelf.hidden = !hidden.length;
  shelf.replaceChildren(t('Hidden:'), ...hidden.map((it) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: `+ ${NAMES[it.id]}` });
    b.dataset.widget = it.id;
    b.setAttribute('aria-label', t('Show {0}', NAMES[it.id]));
    if (!showable(it)) Object.assign(b, { disabled: true, title: t('Not enough room: make a card smaller first') });
    return b;
  }));
}

// A hidden card comes back at its smallest, in the first free spot from the top; only if there is one.
const back = (list, id) => {
  const it = list.find((i) => i.id === id);
  Object.assign(it, { hidden: false, y: 1000, h: minH(id), w: Math.max(it.w, minW(id)) });
  it.x = Math.min(it.x, COLS - it.w);
  const others = list.filter((i) => i !== it && !i.hidden);
  free: for (let y = 0; y + it.h <= ROWS(); y++) {
    for (let x = 0; x + it.w <= COLS; x++) {
      if (!others.some((o) => overlaps({ ...it, x, y }, o))) { Object.assign(it, { x, y }); break free; }
    }
  }
  return compact(list);
};
const showable = (it) => fits(back(items.map((i) => ({ ...i })), it.id));

function setHidden(id, hidden) {
  if (hidden) items.find((i) => i.id === id).hidden = true;
  else if (showable({ id })) back(items, id);
  else return;
  compact(items);
  render();
  save(items);
}

let shownDefault = null; // the default layout on screen, while no saved one is
export function setLayout(saved) {
  shownDefault = Array.isArray(saved) && saved.length ? null : defaults();
  items = shownDefault ? toScreen(shownDefault.map((d) => ({ ...d }))) : sanitize(saved);
  render();
}
// A new monitor's layout can arrive before the window has its new size: swap the default when the orientation flips.
addEventListener('resize', () => { if (shownDefault && shownDefault !== defaults()) setLayout(null); });

/** Snapping on or off (a setting). Turning it on packs the cards up now. */
export function setSnap(on) {
  if (on === snap) return;
  snap = on;
  if (!on || !items.length) return;
  // Not saved here: at start this runs on the default layout before the saved one arrives, and would overwrite it.
  // Loading packs again (toScreen), and the next move saves.
  compact(items);
  render();
}

export function resetLayout() {
  setLayout(null);
  save(items);
}

export function initLayout(onSave) {
  save = onSave;
  const ICONS = {
    top: 'M4 4h16M9 9h6M9 13h6', middle: 'M9 8h6M4 12h16M9 16h6', bottom: 'M9 11h6M9 15h6M4 20h16',
    start: 'M4 6h16M4 10h10M4 14h16M4 18h10', center: 'M4 6h16M7 10h10M4 14h16M7 18h10', end: 'M4 6h16M10 10h10M4 14h16M10 18h10',
  };
  const LABELS = { top: 'Top', middle: 'Middle', bottom: 'Bottom', start: 'Left', center: 'Center', end: 'Right' };
  const icon = (key, attr) => `<button type="button" data-${attr}="${key}" aria-label="${t(LABELS[key])}" title="${t(LABELS[key])}">`
    + `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="${ICONS[key]}" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>`;
  // Bare items have no buttons of their own (they would spill over their neighbours): their alignment buttons
  // (like a spreadsheet's) and hide button sit in the banner, for the selected one.
  for (const card of cards.values()) {
    card.insertAdjacentHTML('beforeend', '<div class="resize-handle" aria-hidden="true"></div>' + (card.classList.contains('bare') ? ''
      : `<div class="grip" title="${t('Drag to move')}" aria-hidden="true"></div><button type="button" class="card-hide" aria-label="${t('Hide {0}', NAMES[card.dataset.widget])}">×</button>`));
  }
  hint.dataset.label = t("Doesn't fit");
  tools.innerHTML = `<b class="align-name"></b>${VALIGN.map((k) => icon(k, 'valign')).join('')}<span></span>${ALIGN.map((k) => icon(k, 'align')).join('')}<span></span>`
    + `<button type="button" class="align-hide">${t('Hide')}</button>`;
  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('.card-hide');
    if (btn) setHidden(btn.closest('.card').dataset.widget, true);
  });
  tools.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.classList.contains('align-hide')) return setHidden(selected, true);
    const it = items.find((i) => i.id === selected);
    if (btn.dataset.align) it.align = btn.dataset.align;
    else it.valign = btn.dataset.valign;
    draw();
    save(items);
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
  if (card && card.dataset.widget !== selected) {
    selected = card.classList.contains('bare') ? card.dataset.widget : null;
    draw();
  }
  if (!card || (!resizing && (!(e.target.closest('.card-head, .grip') || card.classList.contains('bare')) || e.target.closest('button, input')))) return;
  e.preventDefault();

  const it = items.find((i) => i.id === card.dataset.widget);
  const start = { ...it, px: e.clientX, py: e.clientY, width: card.offsetWidth, height: card.offsetHeight };
  // Each move re-packs from the layout as it was when the drag began, so other cards don't drift.
  const before = items.map((i) => [i, i.x, i.y]);
  const limits = { minW: minW(it.id), minH: minH(it.id), maxH: maxH(it.id) };
  const cs = getComputedStyle(grid);
  const colGap = parseFloat(cs.columnGap);
  const colStep = (grid.clientWidth - colGap * (COLS - 1)) / COLS + colGap;
  const rowStep = parseFloat(cs.gridAutoRows) + parseFloat(cs.rowGap);
  // While resizing, the card itself stops at its limits (not only the snapped spot).
  const span = (n, step, gap) => n * step - gap;
  const sizePx = {
    minW: span(limits.minW, colStep, colGap), maxW: span(COLS - start.x, colStep, colGap),
    minH: span(limits.minH, rowStep, parseFloat(cs.rowGap)), maxH: span(limits.maxH, rowStep, parseFloat(cs.rowGap)),
  };

  card.setPointerCapture(e.pointerId);
  card.classList.add('dragging');
  hint.hidden = false;
  place(hint, it);

  const move = (ev) => {
    const dx = ev.clientX - start.px;
    const dy = ev.clientY - start.py;
    if (resizing) {
      it.w = clamp(start.w + Math.round(dx / colStep), limits.minW, COLS - start.x);
      it.h = clamp(start.h + Math.round(dy / rowStep), limits.minH, limits.maxH);
    } else {
      it.x = clamp(start.x + Math.round(dx / colStep), 0, COLS - start.w);
      it.y = Math.max(0, start.y + Math.round(dy / rowStep));
    }
    for (const [i, x, y] of before) if (i !== it) Object.assign(i, { x, y });
    compact(items, it);
    render(card);
    place(hint, it);
    hint.classList.toggle('blocked', !fits(items));
    // The card follows the pointer; the hint shows the snapped spot.
    if (resizing) {
      card.style.width = `${clamp(start.width + dx, sizePx.minW, sizePx.maxW)}px`;
      card.style.height = `${clamp(start.height + dy, sizePx.minH, sizePx.maxH)}px`;
    } else {
      // `translate`, not `transform`: the card's load animation holds `transform` and would override it.
      card.style.translate = `${(start.x - it.x) * colStep + dx}px ${(start.y - it.y) * rowStep + dy}px`;
    }
  };

  // Drop (keep) or cancel. The card glides from under the pointer into its spot, like the others; a drop that
  // doesn't fit is undone, like a cancel.
  const finish = (keep) => {
    cancelDrag = null;
    card.removeEventListener('pointermove', move);
    card.removeEventListener('pointerup', end);
    card.removeEventListener('pointercancel', end);
    if (card.hasPointerCapture(e.pointerId)) card.releasePointerCapture(e.pointerId);
    card.classList.remove('dragging');
    const was = card.getBoundingClientRect();
    card.style.translate = card.style.width = card.style.height = '';
    hint.hidden = true;
    compact(items);
    if (!keep || !fits(items)) {
      for (const [i, x, y] of before) Object.assign(i, { x, y });
      Object.assign(it, { w: start.w, h: start.h });
    }
    render();
    const now = card.getBoundingClientRect();
    card.classList.add('no-glide');
    card.style.translate = `${was.left - now.left}px ${was.top - now.top}px`;
    card.getBoundingClientRect();
    card.classList.remove('no-glide');
    card.style.translate = '';
    if (keep) save(items);
  };
  const end = () => finish(true);
  cancelDrag = () => finish(false);

  card.addEventListener('pointermove', move);
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
});
