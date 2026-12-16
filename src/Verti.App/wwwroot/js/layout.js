// Widget grid, in units that follow the page's text: columns of at least COL_MIN CSS pixels and rows of ROW CSS
// pixels, as many as fit the screen. Windows scaling and Verti's Size zoom the page, so they zoom the cards with their
// content: zoomed in, fewer cards fit (the rest go to the next page); zoomed out, more do.
// Each card has a few sizes (PRESETS, columns × blocks), and resizing snaps between them; each size is drawn to be
// filled exactly (app.css). The clock, date and greeting are bare items (no card around them), sized freely between
// SIZES' smallest and largest.
// Each item is { id, x, y, w, h, hidden? } in grid units.
// In layout mode (Win + Shift + D): drag a card's header to move it, drag its corner handle to resize it,
// x takes it off the page, back into the banner's catalog ("Add card"). The clock, date and greeting follow their size
// (app.css); clicking one selects it for the banner's alignment and remove buttons.
// Pages: each has its own arrangement. A card is on one page at most (the clock, date and greeting on any). A card
// added from the catalog goes into free space on the page on screen, or onto a new page when there is none; a page
// whose last item is removed goes away. Pages change only when the owner turns them (turnPage, showPage).
// With snapping on (Settings → Layout), cards fall upward to fill gaps; off, they stay where they are dropped, and a
// card dropped onto others pushes only those down. A move or resize that would push a card past the bottom is refused: the
// drop hint says so, and the card goes back.
// A saved layout remembers the grid it was made on ({ grid: { cols, row } }). On another grid (another Size, Windows
// scaling or monitor) it is fitted to this one, and what doesn't fit goes onto pages after it; the file keeps the
// arrangement as made until the owner changes it, so going back brings it back.

import { t } from './i18n.js';

const COL_MIN = 220; // CSS px: a column is at least this wide (4 on a 1080 px wide portrait screen at 100%)
const ROW = 10; // CSS px per row; a row gap is two rows (app.css), so h rows are (3h - 2) rows tall
const BLOCK = 6; // rows in a block: a card's height comes in blocks of 160 px (2 blocks: 340 px)
const BARE = ['clock', 'date', 'greeting'];
// Their text alignment, set in layout mode with the banner's buttons for the selected one (clicked last). Not set: middle, and left (the greeting: right).
const ALIGN = ['start', 'center', 'end'];
const VALIGN = ['top', 'middle', 'bottom'];
// The clock, date and greeting: smallest width and height, and largest height, in CSS pixels.
const SIZES = {
  clock: { w: 160, h: 60, maxH: 260 }, date: { w: 160, h: 28, maxH: 120 }, greeting: { w: 160, h: 28, maxH: 200 }, // room for the Next line under it
};
// Each card's sizes, [columns, blocks], smallest first; `d` is the one it comes in at from the catalog.
export const PRESETS = {
  calendar: { sizes: [[1, 2], [2, 2], [2, 3]], d: 1 },
  today: { sizes: [[1, 1], [1, 2], [2, 2], [2, 3]], d: 1 },
  week: { sizes: [[2, 1], [4, 1], [4, 2]], d: 1 },
  todo: { sizes: [[1, 2], [2, 2], [2, 3]], d: 0 }, // no 1 × 1: too few tasks to go through (owner, 2026-12-16)
  plans: { sizes: [[1, 1], [1, 2], [2, 2], [2, 4]], d: 1 },
  music: { sizes: [[1, 1], [2, 1], [2, 2], [2, 3]], d: 2 },
  photos: { sizes: [[1, 1], [2, 1], [2, 2], [2, 3], [4, 2]], d: 1 },
  pc: { sizes: [[1, 1], [1, 2], [2, 2]], d: 1 },
  server: { sizes: [[1, 1], [1, 2], [2, 2], [2, 3]], d: 1 },
  hydration: { sizes: [[1, 1], [1, 2], [2, 2]], d: 1 },
  subscriptions: { sizes: [[1, 1], [1, 2], [2, 2]], d: 1 },
  finance: { sizes: [[1, 1], [1, 2], [2, 2], [2, 3]], d: 1 },
  astrology: { sizes: [[1, 1], [1, 2], [2, 2], [2, 3]], d: 1 },
  diet: { sizes: [[1, 1], [1, 2], [2, 2], [2, 3]], d: 1 },
};
const HEAD = 7; // rows the clock, date and greeting take at the top of the default layouts
// The catalog's groups. Categories only sort the catalog: cards are added one at a time.
export const CATALOG = {
  Basics: BARE, Planning: ['calendar', 'today', 'week', 'todo', 'plans'], Health: ['hydration', 'diet'],
  Money: ['subscriptions', 'finance'], Media: ['music', 'photos'],
  Devices: ['pc', 'server'], Personal: ['astrology'],
};
// What each card is for, shown in the catalog under its name.
export const ABOUT = Object.fromEntries(Object.entries({
  clock: 'The time', date: "Today's date", greeting: 'Hello, and what comes next', calendar: 'The month at a glance',
  today: "A day's events", week: "This week's events", todo: 'Tasks and reminders', plans: 'Goals with milestones',
  music: 'What is playing, YouTube playlists and your own songs', photos: 'A slideshow from your folders', pc: 'CPU, GPU, memory and drives',
  server: 'Your home server, through Glances', hydration: 'Water today against a goal', subscriptions: 'What renews when, the monthly total',
  finance: 'Currencies, gold, crypto and funds, and what you own', astrology: "Your sign, today's sky and the moon calendar", diet: 'Calories and protein, carbs and fat by meal',
}).map(([k, v]) => [k, t(v)]));
export const NAMES = Object.fromEntries(Object.entries({ clock: 'Clock', date: 'Date', greeting: 'Greeting', calendar: 'Calendar', today: 'Agenda', week: 'This week', todo: 'To-do', plans: 'Plans', music: 'Now playing', photos: 'Photo album', pc: 'This PC', server: 'Home server', hydration: 'Hydration', subscriptions: 'Subscriptions', finance: 'Finance', astrology: 'Astrology', diet: 'Diet' }).map(([k, v]) => [k, t(v)]));

// The default layouts: the clock, date and greeting across the top (HEAD rows), then these cards packed in order, each
// at its catalog size unless given one ([columns, blocks]), or its smallest when only that fits; what doesn't fit stays
// in the catalog. The v2 cards come last, to fill what room is left (more of it on a zoomed-out screen).
const MORE = ['hydration', 'subscriptions', 'finance', 'diet', 'astrology'];
const TALL = ['calendar', 'today', 'todo', 'week', 'plans', 'pc', ['music', [2, 2]], ['photos', [2, 2]], 'server', ...MORE];
const WIDE = ['calendar', 'todo', 'music', ['photos', [2, 2]], 'week', 'today', 'pc', 'server', 'plans', ...MORE];
const ORDER = [...BARE, ...Object.keys(PRESETS)];
const tallScreen = () => innerHeight >= innerWidth;

const grid = document.querySelector('.grid');
const cards = new Map([...grid.querySelectorAll('.card')].map((c) => [c.dataset.widget, c]));
const hint = Object.assign(document.createElement('div'), { className: 'drop-hint', hidden: true });
grid.append(hint);
const catalog = document.getElementById('catalog');
const edges = [...document.querySelectorAll('.page-edge')];
const dots = document.getElementById('pageDots');
const tools = document.getElementById('alignTools');
let selected = null; // the bare item the banner's alignment buttons act on

// Every page lists every card: `hidden` = not on this page. `items` is the page on screen.
let pages = [];
let page = 0;
let items = [];
let save = () => {};
let snap = false; // cards float up to fill gaps (a setting, off by default)
let cancelDrag = null; // set while a card is held
/** Leaving layout mode mid-drag: the held card goes back to where and how it was. */
export function endDrag() { cancelDrag?.(); }

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const rowsOf = (list) => Math.max(1, ...list.filter((i) => !i.hidden).map((i) => i.y + i.h));
const gapPx = () => parseFloat(getComputedStyle(grid).columnGap) || 20;

// The grid on this screen: as many COL_MIN columns and ROW rows as fit. Kept in `dims` once measured, so a resize
// can tell whether the grid changed (refit).
let dims = { cols: 0, rows: 0 };
function measure(w = grid.clientWidth, h = grid.clientHeight) {
  if (!(w > 0 && h > 0)) return { cols: tallScreen() ? 4 : 7, rows: tallScreen() ? 61 : 32 };
  return { cols: Math.max(1, Math.floor((w + gapPx()) / (COL_MIN + gapPx()))), rows: Math.max(BLOCK, Math.floor((h / ROW + 2) / 3)) };
}
const COLS = () => dims.cols || measure().cols;
const ROWS = () => dims.rows || measure().rows;
// The rows stretch a little (less than one row in all) so they end at the bottom of the screen.
const rowPx = () => (grid.clientHeight > 0 ? grid.clientHeight / (3 * ROWS() - 2) : ROW);
const colPx = () => (grid.clientWidth > 0 ? (grid.clientWidth - (COLS() - 1) * gapPx()) / COLS() : COL_MIN);
const rowsFor = (px) => Math.ceil((px / rowPx() + 2) / 3 - 0.01);

/** A card's sizes in grid units [w, h], smallest first, none wider than the screen. */
const sizesOf = (id) => {
  const seen = new Set();
  return PRESETS[id].sizes.map(([w, b]) => [Math.min(w, COLS()), b * BLOCK]).filter(([w, h]) => !seen.has(`${w}x${h}`) && seen.add(`${w}x${h}`));
};
const defaultSize = (id) => sizesOf(id)[Math.min(PRESETS[id].d, sizesOf(id).length - 1)];
/** The size of `id` nearest to w × h grid units, no wider than `maxW` columns (else its narrowest). */
function nearest(id, w, h, maxW = COLS()) {
  const all = sizesOf(id);
  const ok = all.filter(([pw]) => pw <= maxW);
  const dist = ([pw, ph]) => Math.abs(pw - w) * (colPx() + gapPx()) + Math.abs(ph - h) * 3 * rowPx();
  return (ok.length ? ok : [all.reduce((a, b) => (b[0] < a[0] ? b : a))]).reduce((a, b) => (dist(b) < dist(a) ? b : a));
}
const minH = (id) => (BARE.includes(id) ? Math.max(1, rowsFor(SIZES[id].h)) : sizesOf(id)[0][1]);
const maxH = (id) => (BARE.includes(id) ? Math.max(minH(id), rowsFor(SIZES[id].maxH)) : Math.max(...sizesOf(id).map(([, h]) => h)));
const minW = (id) => (BARE.includes(id)
  ? clamp(Math.ceil((SIZES[id].w + gapPx()) / (colPx() + gapPx()) - 0.01), 1, COLS())
  : Math.min(...sizesOf(id).map(([w]) => w)));
const fits = (list) => rowsOf(list) <= ROWS();
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** A card takes its nearest size; the clock, date and greeting stay within their limits. Both stay on the screen. */
function settle(it) {
  if (BARE.includes(it.id)) {
    it.w = clamp(it.w, minW(it.id), COLS());
    it.h = clamp(it.h, minH(it.id), maxH(it.id));
  } else {
    [it.w, it.h] = nearest(it.id, it.w, it.h, COLS());
  }
  it.x = clamp(it.x, 0, COLS() - it.w);
  return it;
}

// Cards (not the clock, date and greeting) start on whole blocks, so they line up with layout mode's tiles (one per
// column and block). The blocks are counted from `origin` rows down: where the clock, date and greeting end, within a
// block (owner, 2026-12-17: the tiles and the cards must match).
const origin = (list) => Math.max(0, ...list.filter((i) => BARE.includes(i.id) && !i.hidden).map((i) => i.y + i.h)) % BLOCK;
/** The block start nearest row `y`, from origin `o`. */
const onBlock = (y, o) => o + Math.max(0, Math.round((y - o) / BLOCK)) * BLOCK;
const nextBlock = (y, o) => o + Math.max(0, Math.floor((y - o) / BLOCK) + 1) * BLOCK;

// Settle the items, top to bottom: with snapping (or `gravity`), each moves up as far as it can go; without, each
// stays unless it overlaps one above it, and then moves down just below. `pinned` stays where it is.
function compact(list, pinned, gravity = snap) {
  const o = origin(list);
  const placed = pinned ? [pinned] : [];
  for (const it of list.filter((i) => i !== pinned && !i.hidden).sort((a, b) => a.y - b.y || a.x - b.x)) {
    const bare = BARE.includes(it.id); // the clock, date and greeting stay as put, row by row
    if (!bare) it.y = gravity ? o : onBlock(it.y, o);
    while (placed.some((p) => overlaps(it, p))) it.y = bare ? it.y + 1 : nextBlock(it.y, o);
    placed.push(it);
  }
  return list;
}

/** Puts `it` (its size set) in the first free spot from the top, among `list`'s shown items; false when none. */
function spot(list, it) {
  const others = list.filter((i) => i !== it && !i.hidden);
  const bare = BARE.includes(it.id);
  for (let y = bare ? 0 : origin(list); y + it.h <= ROWS(); y += bare ? 1 : BLOCK) {
    for (let x = 0; x + it.w <= COLS(); x++) {
      if (!others.some((o) => overlaps({ ...it, x, y }, o))) return Object.assign(it, { x, y });
    }
  }
  return false;
}

// The default layout for this screen: the clock, date and greeting across the top, then the screen's cards packed
// in order (TALL, WIDE). Made again for each grid, so it always fills the screen it is on: when every card fits with
// a block or more to spare, the cards step up a size (all of them, up to 4 times) while they all still fit.
let made = { key: '', list: [] };
function defaults() {
  const key = `${tallScreen()}:${COLS()}:${ROWS()}`;
  if (made.key === key) return made.list;
  const on = (l) => l.filter((i) => !i.hidden).length;
  const ups = {};
  let list = layoutAt(ups);
  const want = on(list);
  const room = (l) => ROWS() - rowsOf(l) >= BLOCK;
  // All up a size while they all fit, then one at a time (the last packed first) while a block is left.
  for (let n = 1; n <= 4 && room(list); n++) {
    const bigger = layoutAt(Object.fromEntries(ORDER.map((id) => [id, n])));
    if (on(bigger) < want) break;
    Object.assign(ups, Object.fromEntries(ORDER.map((id) => [id, n])));
    list = bigger;
  }
  const ids = (tallScreen() ? TALL : WIDE).map((e) => (Array.isArray(e) ? e[0] : e)).reverse();
  for (let grew = true; grew && room(list);) {
    grew = false;
    for (const id of ids) {
      const next = { ...ups, [id]: (ups[id] ?? 0) + 1 };
      if ((ups[id] ?? 0) + 1 >= sizesOf(id).length) continue;
      const bigger = layoutAt(next);
      if (on(bigger) < want) continue;
      Object.assign(ups, next);
      list = bigger;
      grew = true;
      break;
    }
  }
  made = { key, list };
  return list;
}
/** The default layout with each card `ups[id]` sizes above the one it comes in at. */
function layoutAt(ups) {
  const cols = COLS();
  const half = Math.ceil(cols / 2);
  const list = ORDER.map((id) => ({ id, x: 0, y: 0, w: 1, h: BARE.includes(id) ? 2 : BLOCK, hidden: true }));
  const get = (id) => list.find((i) => i.id === id);
  Object.assign(get('clock'), { x: 0, y: 0, w: half, h: 5, hidden: false });
  Object.assign(get('date'), { x: 0, y: 5, w: half, h: 2, hidden: false });
  Object.assign(get('greeting'), cols > 1 ? { x: half, y: 5, w: cols - half, h: 2, hidden: false } : { x: 0, y: 7, w: 1, h: 2, hidden: false });
  for (const entry of tallScreen() ? TALL : WIDE) {
    const [id, size] = Array.isArray(entry) ? entry : [entry];
    const it = get(id);
    const all = sizesOf(id);
    const start = size ? nearest(id, size[0], size[1] * BLOCK) : defaultSize(id);
    const at = all.findIndex(([w, h]) => w === start[0] && h === start[1]);
    [it.w, it.h] = all[Math.min(all.length - 1, Math.max(0, at) + (ups[id] ?? 0))];
    if (!spot(list, it)) [it.w, it.h] = all[0]; // no room at that size: its smallest, if that fits
    it.hidden = !spot(list, it);
  }
  for (const it of list.filter((i) => i.hidden && !BARE.includes(i.id))) [it.w, it.h] = defaultSize(it.id);
  return list;
}

/**
 * A new install's Size (Settings → Appearance → Size, the zoom on top of Windows scaling): the largest of `options`
 * at which the default layout's cards (TALL or WIDE, without the v2 cards) all fit on one page, up to about the text
 * size of a 1080p screen at 100% (so a 4K screen at 100% Windows scaling gets a bigger Size); else the smallest.
 * `now` is the Size the page is drawn at now.
 */
export function bestScale(now, options) {
  const w = grid.clientWidth;
  const h = grid.clientHeight;
  if (!(w > 0 && h > 0) || !options.length) return now;
  const up = clamp(Math.floor((Math.min(w, h) * now) / 1200 * 10) / 10, 1, 2); // CSS px of the short side at Size 100%
  const want = (tallScreen() ? TALL : WIDE).filter((e) => !MORE.includes(e)).map((e) => (Array.isArray(e) ? e[0] : e));
  const keep = dims;
  try {
    for (const scale of [...options].sort((a, b) => b - a).filter((o) => o <= up)) {
      dims = measure((w * now) / scale, (h * now) / scale);
      if (want.every((id) => !defaults().find((i) => i.id === id).hidden)) return scale;
    }
    return Math.min(...options);
  } finally {
    dims = keep;
  }
}

// Saved layouts come from a file on disk: keep known widgets only, fix bad numbers. In a layout from before pages
// (`legacy`, one list), a widget it doesn't have yet (new in that version) comes in at its catalog size in the first
// free spot, or stays in the catalog when there is none; a layout saved before the clock, date and greeting were
// items (v1.0) gets them at the top, as they were then. On a page, a missing widget is simply not on it.
// `from` is the grid it was saved on; its items are scaled to this one.
function sanitize(saved, legacy, from) {
  const list = toScreen(read(saved, legacy, from));
  for (const it of list.filter((i) => i.added)) {
    delete it.added;
    if (fits(back(list.map((i) => ({ ...i })), it.id))) back(list, it.id);
  }
  return list;
}
function read(saved, legacy, from) {
  const byId = new Map(saved.map((s) => [s?.id, s]));
  const old = legacy && !byId.has('clock');
  const int = (v, min, max, fallback) => (Number.isInteger(v) ? clamp(v, min, max) : fallback);
  // To this grid: columns by their count, rows by their height (only when it differs by more than the stretch).
  const fx = COLS() / from.cols;
  const fy = Math.abs(from.row / rowPx() - 1) > 0.02 ? from.row / rowPx() : 1;
  const span = (a, n, f) => {
    const start = Math.round(a * f);
    return [start, Math.max(1, Math.round((a + n) * f) - start)];
  };
  return defaults().map((d) => {
    const s = byId.get(d.id);
    if (!s) return old && BARE.includes(d.id) ? { ...d } : (legacy && !d.hidden ? { ...d, hidden: true, added: true } : { ...d, hidden: true });
    const w0 = int(s.w, 1, from.cols, 1);
    const [x, w] = span(int(s.x, 0, from.cols - w0, 0), w0, fx);
    const [y, h] = span(int(s.y, 0, 1000, 0) + (old ? HEAD : 0), int(s.h, 1, 1000, d.h), fy);
    const it = { id: d.id, x, y, w, h, hidden: s.hidden === true };
    if (ALIGN.includes(s.align)) it.align = s.align;
    if (VALIGN.includes(s.valign)) it.valign = s.valign;
    return it;
  });
}

// Make a layout obey the sizes and the screen: each card at one of its sizes, and if the whole is taller than the
// screen, its gaps closed, then the cards in a column that runs past the bottom stepped down a size, biggest first.
// When even the smallest sizes don't fit, setLayout moves what is left over (spill).
function toScreen(list) {
  for (const it of list) settle(it);
  compact(list);
  if (!fits(list)) compact(list, null, true);
  while (!fits(list)) {
    const shown = list.filter((i) => !i.hidden);
    const over = (i) => shown.some((o) => o.y + o.h > ROWS() && o.x < i.x + i.w && i.x < o.x + o.w);
    const smaller = (i) => sizesOf(i.id).filter(([w, h]) => h < i.h && w <= i.w).at(-1);
    const big = shown.filter((i) => !BARE.includes(i.id) && over(i) && smaller(i)).sort((a, b) => b.w * b.h - a.w * a.h)[0];
    if (!big) break;
    [big.w, big.h] = smaller(big);
    compact(list, null, true);
  }
  return list;
}

function place(el, it) {
  el.style.gridColumn = `${it.x + 1} / span ${it.w}`;
  el.style.gridRow = `${it.y + 1} / span ${it.h}`;
}

/**
 * Cards that still run past the bottom (even at their smallest: a page from a bigger screen, or a bigger Size) leave
 * the page; they go onto pages of their own after it, so no card is cut off. A clock, date or greeting there is hidden.
 */
function spill(page) {
  const over = page.filter((i) => !i.hidden && i.y + i.h > ROWS());
  for (const i of over) i.hidden = true;
  const extra = [];
  for (const { id } of over.filter((i) => !BARE.includes(i.id))) {
    let p = extra.find((e) => fits(back(e.map((i) => ({ ...i })), id)));
    if (!p) extra.push(p = newPage(page, id));
    back(p, id);
  }
  return extra;
}

/** The grid's columns and row height (row gaps are 2 rows, see app.css). */
const tiles = Object.assign(document.createElement('div'), { className: 'grid-tiles' });
tiles.setAttribute('aria-hidden', 'true');
grid.prepend(tiles);
function fit() {
  grid.style.setProperty('--cols', COLS());
  grid.style.setProperty('--row', `${Math.floor(rowPx() * 100) / 100}px`);
  // Layout mode's tiles: one per column and whole block, starting where the cards' blocks do (origin).
  const o = origin(items);
  tiles.style.top = `${o * 3 * Math.floor(rowPx() * 100) / 100}px`;
  const n = COLS() * Math.floor((ROWS() - o) / BLOCK);
  if (tiles.childElementCount !== n) tiles.replaceChildren(...Array.from({ length: n }, () => document.createElement('span')));
  // The clock, date and greeting are sized freely, not in blocks: no tiles under them, where no card can go.
  const bare = items.filter((i) => BARE.includes(i.id) && !i.hidden);
  [...tiles.children].forEach((t, k) => {
    const cell = { x: k % COLS(), y: o + Math.floor(k / COLS()) * BLOCK, w: 1, h: BLOCK };
    t.style.visibility = bare.some((b) => overlaps(cell, b)) ? 'hidden' : '';
  });
}
// Another grid (Size, Windows scaling, the taskbar or the monitor changed): the layout is fitted again from the
// arrangement as loaded or last saved (`base`), not from the fitted one, so going back brings it back.
let base = null;
new ResizeObserver(() => {
  const m = measure();
  fitEditing();
  if (m.cols === dims.cols && m.rows === dims.rows) return fit();
  dims = m;
  if (!pages.length) return fit();
  cancelDrag?.();
  setLayout(base, true);
}).observe(grid);

// Layout mode: the banner sits over the top of the screen, so the grid is drawn a little smaller under it (from the
// bottom up). Its rows and columns stay as they are, so the cards keep the sizes they have on the wallpaper.
let zoom = 1;
let bannerH = 0;
export function fitEditing(bannerHeight = bannerH) {
  bannerH = bannerHeight;
  const room = document.body.classList.contains('editing') ? Math.max(112, bannerHeight + 24) - 44 : 0;
  zoom = grid.clientHeight > 0 && room > 0 ? Math.max(0.5, (grid.clientHeight - room) / grid.clientHeight) : 1;
  grid.style.scale = zoom === 1 ? '' : String(zoom);
}

// Without animations: body.no-anim, or reduce motion when followed.
const still = () => document.body.classList.contains('no-anim')
  || (document.body.classList.contains('follow-rm') && matchMedia('(prefers-reduced-motion: reduce)').matches);

// Cards that change place glide there (FLIP: draw at the new spot, shifted back to the old one, then let go). A card
// that changes size grows or shrinks into it (180 ms, transform only) while its contents fade into the new size's
// arrangement, and a label shows the size for a moment (agreed with the owner, 2026-12-17).
const labelTimers = new Map();
function render(skip) {
  const before = new Map([...cards.values()].filter((c) => !c.hidden && c !== skip).map((c) => [c, c.getBoundingClientRect()]));
  draw();
  if (!document.body.classList.contains('editing')) return;
  for (const [card, was] of before) {
    const now = card.getBoundingClientRect();
    if (card.hidden) continue;
    if (!card.classList.contains('bare') && (Math.abs(was.width - now.width) >= 1 || Math.abs(was.height - now.height) >= 1)) {
      for (const a of card.getAnimations()) if (a.id === 'resize') a.cancel(); // a new size starts a new glide
      resized(card, was, now);
      continue;
    }
    if (Math.abs(was.left - now.left) < 1 && Math.abs(was.top - now.top) < 1) continue;
    card.classList.add('no-glide');
    card.style.translate = `${(was.left - now.left) / zoom}px ${(was.top - now.top) / zoom}px`;
    card.getBoundingClientRect(); // apply the shift before letting go
    card.classList.remove('no-glide');
    card.style.translate = '';
  }
}

function resized(card, was, now) {
  const it = items.find((i) => i.id === card.dataset.widget);
  const label = card.querySelector('.size-label');
  if (label && it) {
    label.textContent = `${Math.min(it.w, 4)}×${Math.max(1, Math.round(it.h / BLOCK))}`;
    label.classList.add('on');
    clearTimeout(labelTimers.get(card));
    labelTimers.set(card, setTimeout(() => label.classList.remove('on'), 800));
  }
  if (still()) return;
  // The card itself is never scaled or faded, so its text stays still and sharp (a fade read as a blink, owner
  // 2026-12-17). Growing, it is uncovered from its old size to its new one; shrinking, a frame of its old size
  // closes in on it.
  card.style.translate = '';
  const timing = { id: 'resize', duration: 180, easing: 'cubic-bezier(.2, .8, .2, 1)' };
  const dx = (was.left - now.left) / zoom;
  const dy = (was.top - now.top) / zoom;
  const w = Math.min(was.width, now.width) / zoom;
  const h = Math.min(was.height, now.height) / zoom;
  const right = Math.max(0, now.width / zoom - w - Math.max(0, dx));
  const bottom = Math.max(0, now.height / zoom - h - Math.max(0, dy));
  if (right > 0 || bottom > 0) {
    const r = getComputedStyle(card).borderTopLeftRadius;
    card.animate([
      { clipPath: `inset(${Math.max(0, dy)}px ${right}px ${bottom}px ${Math.max(0, dx)}px round ${r})` },
      { clipPath: `inset(0 0 0 0 round ${r})` },
    ], timing);
  }
  if (was.width - now.width >= 1 || was.height - now.height >= 1) {
    const ghost = Object.assign(document.createElement('div'), { className: 'resize-ghost' });
    const g = grid.getBoundingClientRect();
    Object.assign(ghost.style, {
      left: `${(was.left - g.left) / zoom}px`, top: `${(was.top - g.top) / zoom}px`, width: `${was.width / zoom}px`, height: `${was.height / zoom}px`,
    });
    grid.append(ghost);
    ghost.animate([
      { transform: 'none', opacity: 1 },
      { transform: `translate(${-dx}px, ${-dy}px) scale(${now.width / was.width}, ${now.height / was.height})`, opacity: 0 },
    ], timing).onfinish = () => ghost.remove();
  }
}

function draw() {
  fit();
  for (const it of items) {
    const card = cards.get(it.id);
    card.hidden = Boolean(it.hidden);
    place(card, it);
    card.classList.toggle('by-gear', it.y < 2 && it.x + it.w === COLS()); // keep its text and buttons clear of the Settings button
    // Its size, for app.css to draw each one to fill it (columns, and blocks of BLOCK rows).
    if (!BARE.includes(it.id)) Object.assign(card.dataset, { cols: Math.min(it.w, 4), blocks: Math.max(1, Math.round(it.h / BLOCK)) });
    if (BARE.includes(it.id)) {
      card.dataset.align = it.align ?? (it.id === 'greeting' ? 'end' : 'start');
      card.dataset.valign = it.valign ?? 'middle';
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
  // The catalog: cards on no page, and the clock, date and greeting when not on this one.
  const groups = Object.entries(CATALOG).map(([name, ids]) => {
    const free = ids.filter((id) => (BARE.includes(id) ? items : pages.flat()).every((i) => i.id !== id || i.hidden));
    if (!free.length) return null;
    const group = Object.assign(document.createElement('span'), { className: 'catalog-group' });
    group.append(Object.assign(document.createElement('b'), { textContent: t(name) }), ...free.map((id) => {
      // Its name and what it is for (adds it at its usual size), then each size it comes in (columns × blocks) to
      // add it at that one; the clock, date and greeting are sized freely.
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: `+ ${NAMES[id]}` });
      b.append(Object.assign(document.createElement('small'), { textContent: ABOUT[id] }));
      b.dataset.widget = id;
      b.setAttribute('aria-label', t('Add {0}', NAMES[id]));
      b.setAttribute('aria-description', ABOUT[id]);
      const entry = Object.assign(document.createElement('span'), { className: 'catalog-card' });
      const sizes = Object.assign(document.createElement('span'), { className: 'catalog-sizes' });
      if (BARE.includes(id)) sizes.textContent = t('free size');
      else {
        sizes.setAttribute('role', 'group');
        sizes.setAttribute('aria-label', t('Sizes of {0}', NAMES[id]));
        sizes.append(...PRESETS[id].sizes.filter(([w]) => w <= COLS()).map(([w, h], n) => {
          const c = Object.assign(document.createElement('button'), { type: 'button', className: 'catalog-size', textContent: `${w}×${h}` });
          Object.assign(c.dataset, { widget: id, size: `${w}x${h}` });
          if (n === PRESETS[id].d) c.classList.add('usual');
          c.setAttribute('aria-label', t('Add {0} at {1} × {2}', NAMES[id], w, h));
          return c;
        }));
      }
      entry.append(b, sizes);
      return entry;
    }));
    return group;
  }).filter(Boolean);
  catalog.replaceChildren(...(groups.length ? groups : [t('Every card is on a page.')]));
  drawPages();
}

/** Page buttons and dots, only with more than one page. */
function drawPages() {
  edges[0].hidden = page === 0;
  edges[1].hidden = page >= pages.length - 1;
  dots.hidden = pages.length < 2;
  // The first time there is more than one page, say how to turn them (once; the dots alone are easy to miss).
  if (pages.length > 1 && !localStorage.getItem('verti.pageHint')) {
    localStorage.setItem('verti.pageHint', '1');
    const hint = document.getElementById('pageHint');
    hint.hidden = false;
    setTimeout(() => { hint.hidden = true; }, 15_000);
  }
  dots.replaceChildren(...pages.map((_, n) => {
    const b = Object.assign(document.createElement('button'), { type: 'button' });
    b.dataset.page = n;
    b.setAttribute('aria-label', t('Page {0}', n + 1));
    if (n === page) b.setAttribute('aria-current', 'page');
    return b;
  }));
}

// A hidden card comes back at its catalog size (`size`: true for its smallest, or [columns, blocks]), in the first
// free spot from the top; only if there is one (else it is left below the bottom, so `fits` says no). The clock, date
// and greeting at their default size.
const back = (list, id, size = false) => {
  const it = list.find((i) => i.id === id);
  const d = defaults().find((i) => i.id === id);
  const [w, h] = BARE.includes(id) ? [d.w, d.h] : Array.isArray(size) ? nearest(id, size[0], size[1] * BLOCK) : (size ? sizesOf(id)[0] : defaultSize(id));
  Object.assign(it, { hidden: false, x: 0, y: 1000, w, h });
  spot(list, it);
  return compact(list);
};
const empty = () => defaults().map((d) => ({ ...d, hidden: true }));
// A new page for `id` keeps `from`'s clock and date where they are, so the time stays in view; unless the card needs the room.
function newPage(from, id) {
  const fresh = empty();
  for (const it of from.filter((i) => ['clock', 'date'].includes(i.id) && !i.hidden)) Object.assign(fresh.find((i) => i.id === it.id), it, { hidden: false });
  if (!fits(back(fresh.map((i) => ({ ...i })), id))) for (const i of fresh) i.hidden = true;
  return fresh;
}

// A short note in the banner, e.g. that a card went onto a new page.
let noteTimer = 0;
function note(text) {
  const el = document.getElementById('bannerNote');
  Object.assign(el, { textContent: text, hidden: false });
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { el.hidden = true; }, 5000);
}

/** From the catalog (at `size`, [columns, blocks], or its usual one): into free space on this page, or onto a new page at the end. */
function add(id, size) {
  if (!fits(back(items.map((i) => ({ ...i })), id, size))) {
    pages.push(newPage(items, id));
    page = pages.length - 1;
    items = pages[page];
    back(items, id, size);
    slide(1);
    note(t('Added on a new page ({0})', pages.length));
  } else {
    back(items, id, size);
    render();
  }
  save();
}

/** Off this page, back into the catalog; an empty page goes away. */
function remove(id) {
  items.find((i) => i.id === id).hidden = true;
  // A page goes with its last card; the clock, date and greeting alone don't keep it.
  const left = items.filter((i) => !i.hidden);
  if (pages.length > 1 && (!left.length || (!BARE.includes(id) && left.every((i) => BARE.includes(i.id))))) {
    pages.splice(page, 1);
    const dir = page < pages.length ? 1 : -1; // the next page takes its place, or the one before when it was last
    page = Math.min(page, pages.length - 1);
    items = pages[page];
    selected = null;
    compact(items);
    slide(dir);
  } else {
    compact(items);
    render();
  }
  save();
}

/** Shows page n (from 0), if there is one. */
export function showPage(n) {
  if (n === page || !pages[n] || cancelDrag) return;
  const dir = Math.sign(n - page);
  page = n;
  items = pages[page];
  selected = null;
  compact(items);
  slide(dir);
  save();
}

// A page turn: the page on screen slides out and fades, the new one slides in from the side it is on (dir 1: from
// the right). The dots change at once. Without animations (body.no-anim, or reduce motion when followed) it just swaps.
let turn = null;
function slide(dir) {
  turn?.cancel();
  drawPages();
  if (still()) return draw();
  const shift = (x) => `translateX(${x}px)`;
  turn = grid.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: shift(-dir * 48) }], { duration: 150, easing: 'ease-in' });
  turn.onfinish = () => {
    // The cards' load animation (rise) would play again for each card that was hidden: the slide is enough.
    for (const card of cards.values()) card.style.animation = 'none';
    draw();
    turn = grid.animate([{ opacity: 0, transform: shift(dir * 48) }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
  };
}
/** The next (1) or previous (-1) page. */
export const turnPage = (dir) => showPage(page + dir);

let shownDefault = null; // the default layout on screen, while no saved one is

// A layout per screen setup: the file keeps the arrangement saved last and, in `others`, those made on other grids
// (another Size, Windows scaling or monitor resolution; up to 5). The one made on this grid (same columns, rows within
// 2, for a taskbar that changes) comes back; on a grid without one, the last saved is fitted to it.
const sameGrid = (g, cols = COLS(), rows = ROWS()) => g?.cols === cols && Number.isInteger(g?.rows) && Math.abs(g.rows - rows) <= 2;
function forThisGrid(file) {
  if (!file || Array.isArray(file) || typeof file !== 'object' || sameGrid(file.grid)) return file;
  return (Array.isArray(file.others) ? file.others : []).find((o) => o && typeof o === 'object' && sameGrid(o.grid)) ?? file;
}
/** `saved`: { page, pages: [{ items }] }, or one list of items (a layout from before pages, becomes page 1). */
export function setLayout(file, refit = false) {
  if (!refit) base = file;
  dims = measure();
  fit();
  const saved = forThisGrid(file);
  const legacy = Array.isArray(saved) && saved.length > 0;
  // The grid it was made on. Files from before had 4 columns and rows that were a share of the screen (64 tall, 37 wide).
  const g = saved?.grid;
  const from = Number.isInteger(g?.cols) && g.cols > 0 && g?.row > 0 ? { cols: g.cols, row: g.row }
    : { cols: 4, row: grid.clientHeight > 0 ? grid.clientHeight / (3 * (tallScreen() ? 64 : 37) - 2) : ROW };
  const lists = legacy ? [saved] : (Array.isArray(saved?.pages) ? saved.pages : []).map((p) => (Array.isArray(p?.items) ? p.items : []));
  const placed = new Set(); // cards already on an earlier page
  let start = null; // the page that was on screen (or, if it is empty, the next): spilled and dropped pages move the others
  pages = lists.flatMap((list, n) => {
    const p = sanitize(list.filter((i) => i && typeof i === 'object'), legacy, from);
    for (const it of p.filter((i) => !i.hidden && !BARE.includes(i.id))) {
      if (placed.has(it.id)) it.hidden = true;
      placed.add(it.id);
    }
    if (!start && n >= saved?.page && p.some((i) => !i.hidden)) start = p;
    return [p, ...spill(p)];
  }).filter((p) => p.some((i) => !i.hidden));
  shownDefault = pages.length ? null : defaults();
  if (shownDefault) pages = [toScreen(shownDefault.map((d) => ({ ...d })))];
  page = Math.max(0, pages.indexOf(start));
  items = pages[page];
  render();
}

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

/**
 * Puts card `id` on the first page from `from` on with room for it, at its default size in the first free spot (at
 * its smallest when only that fits), or on a new page after the last.
 */
function putCard(id, from) {
  const tryOn = (list, small) => {
    const copy = list.map((i) => ({ ...i }));
    return fits(back(copy, id, small)) ? copy : null;
  };
  for (let n = from; n < pages.length; n++) {
    const here = tryOn(pages[n], false) ?? tryOn(pages[n], true);
    if (here) return void (pages[n] = here);
  }
  const last = pages.at(-1);
  pages.push(tryOn(newPage(last, id), false) ?? tryOn(newPage(last, id), true));
}

function shown(n) {
  shownDefault = null;
  page = clamp(n, 0, pages.length - 1);
  items = pages[page];
  selected = null;
  render();
  save();
}

/**
 * The first-run setup's layout: the clock, date and greeting where the default has them, then `ids` in this order,
 * each packed after the one before (putCard on the last page). Returns how many pages it made.
 */
export function buildLayout(ids) {
  pages = [toScreen(defaults().map((d) => ({ ...d, hidden: !BARE.includes(d.id) })))];
  for (const id of ids) putCard(id, pages.length - 1);
  shown(0);
  return pages.length;
}

/**
 * The setup run again: only what changed. Cards not in `ids` leave their page (a page left without cards goes, but
 * one always stays), the others stay where they are, and new ones go into the first page with room (putCard).
 * Returns { added, removed, pages }.
 */
export function updateCards(ids) {
  const now = currentCards();
  const removed = now.filter((id) => !ids.includes(id));
  const added = ids.filter((id) => !now.includes(id));
  for (const it of pages.flat()) if (removed.includes(it.id)) it.hidden = true;
  const kept = pages.filter((p) => p.some((i) => !i.hidden && !BARE.includes(i.id)));
  const at = Math.max(0, kept.indexOf(pages[page])); // the page on screen stays on screen, if it stays
  pages = kept.length ? kept : [pages[0]];
  for (const p of pages) compact(p);
  for (const id of added) putCard(id, 0);
  shown(at);
  return { added, removed, pages: pages.length };
}

/** The cards on the pages now (not the clock, date and greeting). */
export const currentCards = () => pages.flat().filter((i) => !i.hidden && !BARE.includes(i.id)).map((i) => i.id);

export function resetLayout() {
  setLayout(null);
  save();
}

/** `onSave` gets { page, pages: [{ items: [{ id, x, y, w, h, align?, valign? }] }] }: each page's items on it. */
export function initLayout(onSave) {
  save = () => {
    const now = { page, grid: { cols: COLS(), rows: ROWS(), row: Math.round(rowPx() * 100) / 100 }, pages: pages.map((p) => ({ items: p.filter((i) => !i.hidden).map(({ hidden, ...i }) => i) })) };
    // The arrangements of other grids stay (forThisGrid); this grid's is replaced.
    const was = base && typeof base === 'object' && !Array.isArray(base) ? [{ page: base.page, grid: base.grid, pages: base.pages }, ...(Array.isArray(base.others) ? base.others : [])] : [];
    base = { ...now, others: was.filter((o) => o && Array.isArray(o.pages) && Number.isInteger(o.grid?.rows) && !sameGrid(o.grid, now.grid.cols, now.grid.rows)).slice(0, 5) };
    onSave(base);
  };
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
      : '<span class="size-label" aria-hidden="true"></span>') + (card.classList.contains('bare') ? ''
      : `<div class="grip" title="${t('Drag to move')}" aria-hidden="true"></div><button type="button" class="card-hide" aria-label="${t('Remove {0}', NAMES[card.dataset.widget])}">×</button>`));
  }
  hint.dataset.label = t("Doesn't fit");
  tools.innerHTML = `<b class="align-name"></b>${VALIGN.map((k) => icon(k, 'valign')).join('')}<span></span>${ALIGN.map((k) => icon(k, 'align')).join('')}<span></span>`
    + `<button type="button" class="align-hide">${t('Remove')}</button>`;
  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('.card-hide');
    if (btn) remove(btn.closest('.card').dataset.widget);
  });
  tools.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.classList.contains('align-hide')) return remove(selected);
    const it = items.find((i) => i.id === selected);
    if (btn.dataset.align) it.align = btn.dataset.align;
    else it.valign = btn.dataset.valign;
    draw();
    save();
  });
  catalog.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (btn) add(btn.dataset.widget, btn.dataset.size?.split('x').map(Number));
  });
  edges.forEach((edge, i) => edge.querySelector('button').addEventListener('click', () => turnPage(i ? 1 : -1)));
  dots.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (btn) showPage(Number(btn.dataset.page));
  });
  setLayout(null);
}

// The keyboard: a focused card moves a step with the arrow keys and resizes with Shift + arrows; a step that
// doesn't fit is refused.
grid.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  const card = e.target;
  if (!step || !document.body.classList.contains('editing') || !card.matches('.card') || cancelDrag) return;
  e.preventDefault();
  const it = items.find((i) => i.id === card.dataset.widget);
  const before = items.map((i) => [i, i.x, i.y, i.w, i.h]);
  const [dx, dy] = step;
  if (e.shiftKey && BARE.includes(it.id)) Object.assign(it, { w: clamp(it.w + dx, minW(it.id), COLS() - it.x), h: clamp(it.h + dy, minH(it.id), maxH(it.id)) });
  else if (e.shiftKey) {
    // A card steps to its next size up (right, down) or down (left, up), skipping sizes too wide for where it is.
    const all = sizesOf(it.id).filter(([w]) => w <= COLS() - it.x);
    const now = all.findIndex(([w, h]) => w === it.w && h === it.h);
    const next = all[clamp((now < 0 ? 0 : now) + (dx + dy > 0 ? 1 : -1), 0, all.length - 1)];
    if (next) [it.w, it.h] = next;
  } else Object.assign(it, { x: clamp(it.x + dx, 0, COLS() - it.w), y: BARE.includes(it.id) ? Math.max(0, it.y + dy) : onBlock(it.y + dy * BLOCK, origin(items)) });
  compact(items, it);
  if (!fits(items)) {
    for (const [i, x, y, w, h] of before) Object.assign(i, { x, y, w, h });
    return;
  }
  render();
  save();
});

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
  const bare = BARE.includes(it.id);
  // Each move re-packs from the layout as it was when the drag began, so other cards don't drift.
  const before = items.map((i) => [i, i.x, i.y]);
  const limits = { minW: minW(it.id), minH: minH(it.id), maxH: maxH(it.id) };
  const cs = getComputedStyle(grid);
  const colGap = parseFloat(cs.columnGap);
  const colStep = (grid.clientWidth - colGap * (COLS() - 1)) / COLS() + colGap;
  const rowStep = parseFloat(cs.gridAutoRows) + parseFloat(cs.rowGap);

  card.setPointerCapture(e.pointerId);
  card.classList.add('dragging');
  hint.hidden = false;
  place(hint, it);

  const move = (ev) => {
    // In layout mode the grid is drawn smaller (fitEditing): the pointer moves in screen pixels, the cards in the grid's.
    const dx = (ev.clientX - start.px) / zoom;
    const dy = (ev.clientY - start.py) / zoom;
    if (resizing && bare) {
      it.w = clamp(start.w + Math.round(dx / colStep), limits.minW, COLS() - start.x);
      it.h = clamp(start.h + Math.round(dy / rowStep), limits.minH, limits.maxH);
    } else if (resizing) {
      // A card snaps to the size nearest the pointer.
      [it.w, it.h] = nearest(it.id, (start.width + dx + colGap) / colStep, (start.height + dy + parseFloat(cs.rowGap)) / rowStep, COLS() - start.x);
    } else {
      it.x = clamp(start.x + Math.round(dx / colStep), 0, COLS() - start.w);
      it.y = Math.max(0, start.y + Math.round(dy / rowStep));
      if (!bare) it.y = onBlock(it.y, origin(items)); // a card moves block by block, from tile to tile
    }
    for (const [i, x, y] of before) if (i !== it) Object.assign(i, { x, y });
    compact(items, it);
    render(resizing ? undefined : card); // a moved card follows the pointer; a resized one glides to its new size
    place(hint, it);
    hint.classList.toggle('blocked', !fits(items));
    // A moved card follows the pointer and the hint shows its snapped spot; a resized one jumps from size to size.
    // `translate`, not `transform`: the card's load animation holds `transform` and would override it.
    if (!resizing) card.style.translate = `${(start.x - it.x) * colStep + dx}px ${(start.y - it.y) * rowStep + dy}px`;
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
    card.style.translate = '';
    hint.hidden = true;
    compact(items);
    if (!keep || !fits(items)) {
      for (const [i, x, y] of before) Object.assign(i, { x, y });
      Object.assign(it, { w: start.w, h: start.h });
    }
    render();
    if (resizing) { // render glides it to the size it keeps
      if (keep) save();
      return;
    }
    const now = card.getBoundingClientRect();
    card.classList.add('no-glide');
    card.style.translate = `${(was.left - now.left) / zoom}px ${(was.top - now.top) / zoom}px`;
    card.getBoundingClientRect();
    card.classList.remove('no-glide');
    card.style.translate = '';
    if (keep) save();
  };
  const end = () => finish(true);
  cancelDrag = () => finish(false);

  card.addEventListener('pointermove', move);
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
});
