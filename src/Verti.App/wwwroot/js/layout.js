// Widget grid. Cards are drawn for a tile of TILE CSS pixels (one column × one block of rows). The grid takes the
// number of columns and blocks whose tiles come closest to that size and shape on this screen, and fills the screen
// with them: nothing is left over for margins (owner, 2026-12-18). Where the tiles are a little bigger or smaller
// than TILE, the cards' contents are drawn that much bigger or smaller (--tile-zoom, app.css), so each card fills its
// tile on any resolution, Windows scaling and Size. Zoomed in, fewer cards fit (the rest go to the next page);
// zoomed out, more do.
// Each card has a few sizes (PRESETS, columns × blocks), and resizing snaps between them; each size is drawn to be
// filled exactly (app.css). A block is BLOCK rows; a row gap is two rows, so the last block ends at the bottom of the
// screen.
// Each item is { id, x, y, w, h, hidden? } in grid units.
// In layout mode (Win + Shift + D): drag a card's header to move it (the clock: anywhere on it), drag its corner
// handle to resize it, x takes it off the page, back into the banner's catalog ("Add card").
// Pages: each has its own arrangement. A card is on one page at most (the clock on any). A card
// added from the catalog goes into free space on the page on screen, or onto a new page when there is none; a page
// whose last item is removed goes away. Pages change only when the owner turns them (turnPage, showPage).
// With snapping on (Settings → Layout), cards fall upward to fill gaps; off, they stay where they are dropped, and a
// card dropped onto others pushes only those down. A move or resize that would push a card past the bottom is refused: the
// drop hint says so, and the card goes back.
// A saved layout remembers the grid it was made on ({ grid: { cols, row } }). On another grid (another Size, Windows
// scaling or monitor) it is fitted to this one, and what doesn't fit goes onto pages after it; the file keeps the
// arrangement as made until the owner changes it, so going back brings it back.

import { t } from './i18n.js';
import { defineTools } from './tools.js';
import { customCards } from './features.js';

const TILE = { w: 232, h: 168 }; // CSS px: the 1 × 1 tile the cards are drawn for
// How far a tile may be from TILE before the grid takes another column or block instead: contents are drawn at
// 88% (text of 14 px at 12.3) to 125%.
const ZOOM = { min: 0.88, max: 1.25 };
const EDGE = 28; // CSS px around the grid (app.css, --edge)
const ROW = 10; // CSS px per row at TILE's height; a row gap is two rows (app.css), so h rows are (3h - 2) rows tall
const BLOCK = 6; // rows in a block: 6 rows and their 5 gaps, 16 rows tall
// Cards that can be on every page (each on its own arrangement there); the others are on one page at most. Alone,
// they don't keep a page.
const ANY = ['clock'];
// Each card's sizes, [columns, blocks], smallest first; `d` is the one it comes in at from the catalog.
// The clock holds the date and greeting since 2026-12-17 (owner): 1 × 1 the time, 2 × 1 the time and date, 2 × 2
// the time, date, greeting and the Next line.
export const PRESETS = {
  clock: { sizes: [[1, 1], [2, 1], [2, 2]], d: 1 },
  calendar: { sizes: [[1, 2], [2, 2], [2, 3]], d: 1 },
  today: { sizes: [[1, 1], [1, 2], [2, 2], [2, 3]], d: 1 },
  week: { sizes: [[2, 1], [4, 1], [4, 2]], d: 1 },
  todo: { sizes: [[1, 2], [2, 2], [2, 3]], d: 0 }, // no 1 × 1: too few tasks to go through (owner, 2026-12-16)
  plans: { sizes: [[1, 1], [1, 2], [2, 2], [2, 4]], d: 1 },
  music: { sizes: [[1, 1], [2, 1], [2, 2]], d: 2 }, // no 2 × 3 (owner, 2026-12-21); a card saved at it takes 2 × 2
  photos: { sizes: [[1, 1], [2, 1], [2, 2], [2, 3], [4, 2]], d: 1 },
  pc: { sizes: [[1, 1], [1, 2], [2, 2]], d: 1 },
  server: { sizes: [[1, 1], [1, 2], [2, 2], [2, 3]], d: 1 },
  hydration: { sizes: [[1, 1], [1, 2], [2, 2]], d: 1 },
  subscriptions: { sizes: [[1, 1], [1, 2], [2, 2]], d: 1 },
  finance: { sizes: [[1, 1], [1, 2], [2, 2], [2, 3]], d: 1 },
  astrology: { sizes: [[1, 1], [1, 2], [2, 2], [2, 3]], d: 1 },
  diet: { sizes: [[1, 1], [1, 2], [2, 2], [2, 3]], d: 1 },
};
// The catalog's groups. Categories only sort the catalog: cards are added one at a time.
export const CATALOG = {
  Basics: ['clock'], Planning: ['calendar', 'today', 'week', 'todo', 'plans'], Health: ['hydration', 'diet'],
  Money: ['subscriptions', 'finance'], Media: ['music', 'photos'],
  Devices: ['pc', 'server'], Personal: ['astrology'],
};
// What each card is for, shown in the catalog under its name.
export const ABOUT = Object.fromEntries(Object.entries({
  clock: 'The time and date', calendar: 'The month at a glance',
  today: "A day's events", week: "This week's events", todo: 'Tasks and reminders', plans: 'Goals with milestones',
  music: 'What is playing, YouTube playlists and your own songs', photos: 'A slideshow from your folders', pc: 'CPU, GPU, memory and drives',
  server: 'Your home server, through Glances', hydration: 'Water today against a goal', subscriptions: 'What renews when, the monthly total',
  finance: 'Currencies, gold, crypto and funds, and what you own', astrology: "Your sign, today's sky and the moon calendar", diet: 'Calories and protein, carbs and fat by meal',
}).map(([k, v]) => [k, t(v)]));
export const NAMES = Object.fromEntries(Object.entries({ clock: 'Clock', calendar: 'Calendar', today: 'Agenda', week: 'This week', todo: 'To-do', plans: 'Plans', music: 'Now playing', photos: 'Photo album', pc: 'This PC', server: 'Home server', hydration: 'Hydration', subscriptions: 'Subscriptions', finance: 'Finance', astrology: 'Astrology', diet: 'Diet' }).map(([k, v]) => [k, t(v)]));

// The default layouts (`defaultPages`): `first` are the cards of page 1 in packing order, each at its catalog size
// unless given one ([columns, blocks]): the day's cards, so the page a new install opens on is calm. `more`, the
// trackers and the machines, start on page 2 and go on to further pages when it is full, so no card is left in the
// catalog. The clock comes first, top left, with the Agenda beside it.
const MORE = ['hydration', 'diet', 'pc', 'server', 'subscriptions', 'finance', 'astrology'];
// Upright, the goals close page 1 under the music: it then fills a 4 × 10 screen to the last tile.
const TALL = { first: [['clock', [2, 2]], ['today', [2, 2]], ['week', [4, 2]], ['todo', [2, 2]], ['calendar', [2, 3]], ['music', [2, 2]], ['photos', [2, 3]], ['plans', [2, 2]]], more: MORE };
const WIDE = { first: [['clock', [2, 2]], ['today', [2, 2]], ['todo', [2, 2]], ['calendar', [2, 2]], ['week', [4, 1]], ['music', [2, 2]], ['photos', [2, 2]], 'plans'], more: MORE };
// The largest size a default layout grows a card to, where its largest only adds empty room (the owner can still pick it).
const GROW_TO = { plans: [2, 2] };
const ORDER = Object.keys(PRESETS);
const mine = []; // the owner's custom cards (registerCard): the catalog's last group, after CATALOG's
const tallScreen = () => innerHeight >= innerWidth;

const grid = document.querySelector('.grid');
const cards = new Map([...grid.querySelectorAll('.card')].map((c) => [c.dataset.widget, c]));
const hint = Object.assign(document.createElement('div'), { className: 'drop-hint', hidden: true });
grid.append(hint);
const catalog = document.getElementById('catalog');
const edges = [...document.querySelectorAll('.page-edge')];
const dots = document.getElementById('pageDots');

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

// The grid on this screen (`gridFor`). Kept in `dims` once measured, so a resize can tell whether the grid changed
// (refit).
let dims = { cols: 0, rows: 0 };
function measure(w = grid.clientWidth, h = grid.clientHeight) {
  if (!(w > 0 && h > 0)) return { cols: tallScreen() ? 4 : 7, rows: tallScreen() ? 60 : 30 };
  const { cols, blocks } = gridFor(w, h, gapPx());
  return { cols, rows: blocks * BLOCK };
}
/** A tile's size with `cols` columns and `blocks` blocks in w × h CSS px (the row gap is an eighth of a block). */
const tileOf = (w, h, gap, cols, blocks) => ({ w: (w - (cols - 1) * gap) / cols, h: (h * 16) / (3 * blocks * BLOCK - 2) });
/**
 * The columns and blocks for a grid of w × h CSS px: of all the counts whose tiles are at least ZOOM.min of TILE
 * each way, the one closest to TILE in size and in shape (a tile 10% too small counts as much as one 20% too big:
 * small text is the worse fault). At least one of each.
 */
export function gridFor(w, h, gap = 20) {
  let best = null;
  for (let cols = 1; cols <= 64; cols++) {
    for (let blocks = 1; blocks <= 64; blocks++) {
      const tile = tileOf(w, h, gap, cols, blocks);
      const [a, b] = [Math.log(tile.w / TILE.w), Math.log(tile.h / TILE.h)];
      if (blocks > 1 && Math.exp(b) < ZOOM.min) break;
      if (cols > 1 && Math.exp(a) < ZOOM.min) continue;
      const size = Math.min(a, b); // what the contents are drawn at
      const score = (size < 0 ? -2 * size : size) + Math.abs(a - b);
      if (!best || score < best.score - 1e-9) best = { cols, blocks, score };
    }
    if (cols > 1 && tileOf(w, h, gap, cols, 1).w < TILE.w * ZOOM.min) break;
  }
  return best;
}
/** What a card's contents are drawn at on this grid: 1 on a tile of TILE's size (and within 3% of it, to stay sharp). */
function tileZoom() {
  if (!(grid.clientWidth > 0 && grid.clientHeight > 0)) return 1;
  const tile = tileOf(grid.clientWidth, grid.clientHeight, gapPx(), COLS(), ROWS() / BLOCK);
  const z = clamp(Math.min(tile.w / TILE.w, tile.h / TILE.h), ZOOM.min, ZOOM.max);
  return Math.abs(z - 1) < 0.03 ? 1 : Math.round(z * 100) / 100;
}
const COLS = () => dims.cols || measure().cols;
const ROWS = () => dims.rows || measure().rows;
// The rows stretch a little (less than a block in all) so the last block ends at the bottom of the screen.
const rowPx = () => (grid.clientHeight > 0 ? grid.clientHeight / (3 * ROWS() - 2) : ROW);
const colPx = () => (grid.clientWidth > 0 ? (grid.clientWidth - (COLS() - 1) * gapPx()) / COLS() : TILE.w);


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
const fits = (list) => rowsOf(list) <= ROWS();
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** A card takes its nearest size and stays on the screen. */
function settle(it) {
  [it.w, it.h] = nearest(it.id, it.w, it.h, COLS());
  it.x = clamp(it.x, 0, COLS() - it.w);
  return it;
}

// Cards start on whole blocks, so they line up with layout mode's tiles (one per column and block).
/** The block start nearest row `y`. */
const onBlock = (y) => Math.max(0, Math.round(y / BLOCK)) * BLOCK;
const nextBlock = (y) => Math.max(0, Math.floor(y / BLOCK) + 1) * BLOCK;

// Settle the items, top to bottom: with snapping (or `gravity`), each moves up as far as it can go; without, each
// stays unless it overlaps one above it, and then moves down just below. `pinned` stays where it is.
function compact(list, pinned, gravity = snap) {
  const placed = pinned ? [pinned] : [];
  for (const it of list.filter((i) => i !== pinned && !i.hidden).sort((a, b) => a.y - b.y || a.x - b.x)) {
    it.y = gravity ? 0 : onBlock(it.y);
    while (placed.some((p) => overlaps(it, p))) it.y = nextBlock(it.y);
    placed.push(it);
  }
  return list;
}

/** Puts `it` (its size set) in the first free spot from the top, among `list`'s shown items; false when none. */
function spot(list, it) {
  const others = list.filter((i) => i !== it && !i.hidden);
  for (let y = 0; y + it.h <= ROWS(); y += BLOCK) {
    for (let x = 0; x + it.w <= COLS(); x++) {
      if (!others.some((o) => overlaps({ ...it, x, y }, o))) return Object.assign(it, { x, y });
    }
  }
  return false;
}

// The default layout for this screen, made again for each grid so it fills the one it is on.
// Page 1: the `first` cards packed in order at the sizes given; if they don't all fit, all at their catalog sizes;
// if they still don't, all at their smallest, and what is left over goes on. Then the left-over ones and the `more`
// cards, each on the first page after page 1 with room at its catalog size (its smallest on a page it would otherwise
// open), so every card is on a page. On a screen so big that page 1's own cards leave a block empty, they go on
// page 1 too. Last, on each page, cards step up a size while the page's cards all still fit (`grow`), which closes
// the gaps the packing left.
let made = { key: '', tight: false, pages: [] };
function defaultPages() {
  const key = `${tallScreen()}:${COLS()}:${ROWS()}`;
  if (made.key === key) return made.pages;
  const plan = tallScreen() ? TALL : WIDE;
  const entries = plan.first.map((e) => (Array.isArray(e) ? e : [e]));
  const tiers = [
    ([id, size]) => (size ? nearest(id, size[0], size[1] * BLOCK) : defaultSize(id)),
    ([id]) => defaultSize(id),
    ([id]) => sizesOf(id)[0],
  ];
  let order = [];
  let tight = false; // page 1's cards only fit at their smallest, or not even so
  for (const sizeOf of tiers) {
    tight = sizeOf === tiers[2];
    order = entries.map((e) => [e[0], sizeOf(e)]);
    if (pack(order).every((i) => !i.hidden || !order.some(([id]) => id === i.id))) break;
  }
  const first = pack(order);
  const left = [...order.map(([id]) => id).filter((id) => first.find((i) => i.id === id).hidden), ...plan.more];
  // `from` 1: page 1 keeps to its own cards. 0, on a screen where those leave a block or more empty at the bottom
  // even at their largest: the others fill it.
  const build = (from) => {
    const orders = [order.filter(([id]) => !first.find((i) => i.id === id).hidden)];
    for (const id of left) {
      const fitsAt = (o, size) => { const next = [...o, [id, size]]; return pack(next).every((i) => i.hidden !== next.some(([n]) => n === i.id)) ? next : null; };
      const at = orders.findIndex((o, n) => n >= from && fitsAt(o, defaultSize(id)));
      if (at >= 0) orders[at] = fitsAt(orders[at], defaultSize(id));
      else {
        const small = orders.length - 1;
        const here = small >= from && fitsAt(orders[small], sizesOf(id)[0]);
        if (here) orders[small] = here;
        else orders.push([[id, defaultSize(id)]]);
      }
    }
    return orders.map((o) => pack(grow(o)));
  };
  let pagesMade = build(1);
  const bottom = Math.max(...pagesMade[0].filter((i) => !i.hidden).map((i) => i.y + i.h));
  if (ROWS() - bottom >= BLOCK) pagesMade = build(0);
  made = { key, tight, pages: pagesMade };
  return made.pages;
}
const defaults = () => defaultPages()[0];
/** A page with these cards ([id, [w, h]]) packed in this order, each in the first free spot; one without a spot stays hidden. */
function pack(order) {
  const list = ORDER.map((id) => ({ id, x: 0, y: 0, w: 1, h: BLOCK, hidden: true }));
  for (const [id, [w, h]] of order) {
    const it = Object.assign(list.find((i) => i.id === id), { w, h });
    it.hidden = !spot(list, it);
  }
  for (const it of list.filter((i) => i.hidden)) [it.w, it.h] = defaultSize(it.id);
  return list;
}
/** `order` with cards stepped up a size, one or two at a time (the last packed first), while all still fit when packed again. */
function grow(order) {
  const next = (id, [w, h]) => {
    const all = sizesOf(id);
    const cap = GROW_TO[id] ? nearest(id, GROW_TO[id][0], GROW_TO[id][1] * BLOCK) : all.at(-1);
    const up = all[all.findIndex(([pw, ph]) => pw === w && ph === h) + 1];
    return up && up[0] * up[1] <= cap[0] * cap[1] ? up : null;
  };
  const ids = order.map(([id]) => id).reverse();
  const tries = [...ids.map((a) => [a]), ...ids.flatMap((a, n) => ids.slice(n + 1).map((b) => [a, b]))];
  for (let grew = true; grew;) {
    grew = false;
    for (const set of tries) {
      if (set.some((id) => !next(id, order.find(([o]) => o === id)[1]))) continue;
      const bigger = order.map(([id, size]) => [id, set.includes(id) ? next(id, size) : size]);
      if (pack(bigger).some((i) => i.hidden && bigger.some(([id]) => id === i.id))) continue;
      [order, grew] = [bigger, true];
      break;
    }
  }
  return order;
}

/**
 * A new install's Size (Settings → Appearance → Size, the zoom on top of Windows scaling): the largest of `options`
 * at which the default layout's first cards (TALL or WIDE's `first`) all fit on page 1 at their usual sizes, up to about the text
 * size of a 1080p screen at 100% (so a 4K screen at 100% Windows scaling gets a bigger Size); else the smallest.
 * `now` is the Size the page is drawn at now.
 */
export function bestScale(now, options) {
  const w = grid.clientWidth;
  const h = grid.clientHeight;
  if (!(w > 0 && h > 0) || !options.length) return now;
  const up = clamp(Math.floor((Math.min(w, h) * now) / 1200 * 10) / 10, 1, 2); // CSS px of the short side at Size 100%
  const keep = dims;
  try {
    for (const scale of [...options].sort((a, b) => b - a).filter((o) => o <= up)) {
      dims = measure((w * now) / scale, (h * now) / scale);
      if (defaultPages() && !made.tight) return scale;
    }
    return Math.min(...options);
  } finally {
    dims = keep;
  }
}

// Saved layouts come from a file on disk: keep known widgets only, fix bad numbers. In a layout from before pages
// (`legacy`, one list), a widget it doesn't have yet (new in that version) comes in at its catalog size in the first
// free spot, or stays in the catalog when there is none. On a page, a missing widget is simply not on it.
// Before 2026-12-17 the clock, date and greeting were three items sized freely: the clock card takes the room the
// three took on that page, at its nearest size (`merged`).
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
  const byId = new Map(merged(saved).map((s) => [s?.id, s]));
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
    if (!s) return legacy ? { ...d, hidden: true, added: true } : { ...d, hidden: true };
    const w0 = int(s.w, 1, from.cols, 1);
    const [x, w] = span(int(s.x, 0, from.cols - w0, 0), w0, fx);
    const [y, h] = span(int(s.y, 0, 1000, 0), int(s.h, 1, 1000, d.h), fy);
    return { id: d.id, x, y, w, h, hidden: s.hidden === true };
  });
}
/** A page's clock, date and greeting from before 2026-12-17 become one clock item over the room they took. */
function merged(saved) {
  const old = saved.filter((s) => ['clock', 'date', 'greeting'].includes(s?.id) && s.hidden !== true
    && [s.x, s.y, s.w, s.h].every(Number.isInteger));
  if (!old.some((s) => s.id !== 'clock')) return saved;
  const x = Math.min(...old.map((s) => s.x));
  const y = Math.min(...old.map((s) => s.y));
  const clock = { id: 'clock', x, y, w: Math.max(...old.map((s) => s.x + s.w)) - x, h: Math.max(...old.map((s) => s.y + s.h)) - y };
  return [clock, ...saved.filter((s) => !['clock', 'date', 'greeting'].includes(s?.id))];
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
    const big = shown.filter((i) => over(i) && smaller(i)).sort((a, b) => b.w * b.h - a.w * a.h)[0];
    if (!big) break;
    [big.w, big.h] = smaller(big);
    compact(list, null, true);
  }
  return list;
}

// A 1-block card can't scroll, so its "+N more" line brings the card forward (owner, 2026-12-21): it takes a bigger
// size of its own over its neighbours, with its whole list, and no card moves. The next draw puts it back.
let popped = null;
export const poppedCard = () => popped;
export function popCard(id) {
  closePop();
  const it = items.find((i) => i.id === id && !i.hidden);
  if (!it || cancelDrag || document.body.classList.contains('editing')) return;
  const [w, h] = sizesOf(id).filter(([sw, sh]) => sw <= 2 && sh <= Math.min(3 * BLOCK, ROWS())).at(-1) ?? [it.w, it.h];
  if (w * h <= it.w * it.h) return;
  // Where it is, moved left or up only as far as it needs to stay on the screen.
  const at = { x: Math.min(it.x, COLS() - w), y: Math.min(it.y, ROWS() - h), w, h };
  const card = cards.get(id);
  place(card, at);
  Object.assign(card.dataset, { cols: w, blocks: Math.round(h / BLOCK) });
  card.classList.toggle('by-gear', at.y < 2 && at.x + at.w === COLS());
  card.classList.add('popped');
  popped = id;
}
export function closePop() {
  if (popped) draw();
}

function place(el, it) {
  el.style.gridColumn = `${it.x + 1} / span ${it.w}`;
  el.style.gridRow = `${it.y + 1} / span ${it.h}`;
}

/**
 * Cards that still run past the bottom (even at their smallest: a page from a bigger screen, or a bigger Size) leave
 * the page; they go onto pages of their own after it, so no card is cut off.
 */
function spill(page) {
  const over = page.filter((i) => !i.hidden && i.y + i.h > ROWS());
  for (const i of over) i.hidden = true;
  const extra = [];
  for (const { id } of over) {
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
  grid.style.setProperty('--blocks', ROWS() / BLOCK);
  grid.style.setProperty('--tile-zoom', tileZoom());
  // Layout mode's tiles: one per column and block, filling the grid.
  const n = COLS() * Math.floor(ROWS() / BLOCK);
  if (tiles.childElementCount !== n) tiles.replaceChildren(...Array.from({ length: n }, () => document.createElement('span')));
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
  const room = document.body.classList.contains('editing') ? Math.max(112, bannerHeight + 24) - EDGE : 0;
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
    if ((Math.abs(was.width - now.width) >= 1 || Math.abs(was.height - now.height) >= 1)) {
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
  if (popped) { cards.get(popped).classList.remove('popped'); popped = null; }
  for (const it of items) {
    const card = cards.get(it.id);
    card.hidden = Boolean(it.hidden);
    place(card, it);
    card.classList.toggle('by-gear', it.y < 2 && it.x + it.w === COLS()); // keep its text and buttons clear of the Settings button
    // Its size, for app.css to draw each one to fill it (columns, and blocks of BLOCK rows).
    Object.assign(card.dataset, { cols: Math.min(it.w, 4), blocks: Math.max(1, Math.round(it.h / BLOCK)) });
  }
  document.dispatchEvent(new CustomEvent('verti-layout')); // which cards are on a page may have changed (js/box.js)
  // The Agenda card on this page has the Next line: the clock leaves it out (owner, 2026-12-17).
  cards.get('clock').classList.toggle('next-elsewhere', items.some((i) => i.id === 'today' && !i.hidden));
  // The catalog: cards on no page, and the clock when not on this one.
  const groups = [...Object.entries(CATALOG), ['My cards', mine]].map(([name, ids]) => {
    const free = ids.filter((id) => (ANY.includes(id) ? items : pages.flat()).every((i) => i.id !== id || i.hidden));
    if (!free.length) return null;
    const group = Object.assign(document.createElement('span'), { className: 'catalog-group' });
    group.append(Object.assign(document.createElement('b'), { textContent: t(name) }), ...free.map((id) => {
      // Its name and what it is for (adds it at its usual size), then each size it comes in (columns × blocks) to
      // add it at that one.
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: `+ ${NAMES[id]}` });
      b.append(Object.assign(document.createElement('small'), { textContent: ABOUT[id] }));
      b.dataset.widget = id;
      b.setAttribute('aria-label', t('Add {0}', NAMES[id]));
      b.setAttribute('aria-description', ABOUT[id]);
      const entry = Object.assign(document.createElement('span'), { className: 'catalog-card' });
      const sizes = Object.assign(document.createElement('span'), { className: 'catalog-sizes' });
      sizes.setAttribute('role', 'group');
      sizes.setAttribute('aria-label', t('Sizes of {0}', NAMES[id]));
      sizes.append(...PRESETS[id].sizes.filter(([w]) => w <= COLS()).map(([w, h], n) => {
        const c = Object.assign(document.createElement('button'), { type: 'button', className: 'catalog-size', textContent: `${w}×${h}` });
        Object.assign(c.dataset, { widget: id, size: `${w}x${h}` });
        if (n === PRESETS[id].d) c.classList.add('usual');
        c.setAttribute('aria-label', t('Add {0} at {1} × {2}', NAMES[id], w, h));
        return c;
      }));
      entry.append(b, sizes);
      return entry;
    }));
    return group;
  }).filter(Boolean);
  // Last, a card of the owner's own making (js/widgets/custom.js opens its form).
  const fresh = Object.assign(document.createElement('button'), { type: 'button', className: 'catalog-new', textContent: `+ ${t('New card')}` });
  fresh.append(Object.assign(document.createElement('small'), { textContent: t('Make your own') }));
  catalog.replaceChildren(...(groups.length ? groups : [t('Every card is on a page.')]), ...(customCards ? [fresh] : []));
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
// free spot from the top; only if there is one (else it is left below the bottom, so `fits` says no).
const back = (list, id, size = false) => {
  const it = list.find((i) => i.id === id);
  const [w, h] = Array.isArray(size) ? nearest(id, size[0], size[1] * BLOCK) : (size ? sizesOf(id)[0] : defaultSize(id));
  Object.assign(it, { hidden: false, x: 0, y: 1000, w, h });
  spot(list, it);
  return compact(list);
};
const empty = () => defaults().map((d) => ({ ...d, hidden: true }));
// A new page for `id` keeps `from`'s clock where it is, so the time stays in view; unless the card needs the room.
function newPage(from, id) {
  const fresh = empty();
  for (const it of from.filter((i) => ANY.includes(i.id) && !i.hidden)) Object.assign(fresh.find((i) => i.id === it.id), it, { hidden: false });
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
  // A page goes with its last card; the clock alone doesn't keep it.
  const left = items.filter((i) => !i.hidden);
  if (pages.length > 1 && (!left.length || (!ANY.includes(id) && left.every((i) => ANY.includes(i.id))))) {
    pages.splice(page, 1);
    const dir = page < pages.length ? 1 : -1; // the next page takes its place, or the one before when it was last
    page = Math.min(page, pages.length - 1);
    items = pages[page];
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

let shownDefault = null;
let parked = []; // [page, item]: cards in the file that this release leaves out (features.js); they keep their places in it // the default layout on screen, while no saved one is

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
  parked = customCards ? [] : lists.flatMap((list, n) => list.filter((i) => typeof i?.id === 'string' && i.id.startsWith('custom-') && i.hidden !== true).map((i) => [n, i]));
  const placed = new Set(); // cards already on an earlier page
  let start = null; // the page that was on screen (or, if it is empty, the next): spilled and dropped pages move the others
  pages = lists.flatMap((list, n) => {
    const p = sanitize(list.filter((i) => i && typeof i === 'object'), legacy, from);
    for (const it of p.filter((i) => !i.hidden && !ANY.includes(i.id))) {
      if (placed.has(it.id)) it.hidden = true;
      placed.add(it.id);
    }
    if (!start && n >= saved?.page && p.some((i) => !i.hidden)) start = p;
    return [p, ...spill(p)];
  }).filter((p) => p.some((i) => !i.hidden));
  if (saved !== file) sameCards(file);
  shownDefault = pages.length ? null : defaultPages();
  if (shownDefault) pages = shownDefault.map((p) => toScreen(p.map((d) => ({ ...d }))));
  page = Math.max(0, pages.indexOf(start));
  items = pages[page];
  render();
}

/**
 * An arrangement kept for this grid can be older than the one saved last (on another grid): the cards follow the last
 * one. Those removed since leave (and a page left without cards goes); those added since go onto the page they are on
 * there, or the first after it with room (putCard).
 */
function sameCards(last) {
  const onPages = (Array.isArray(last?.pages) ? last.pages : []).map((p) => (Array.isArray(p?.items) ? p.items : [])
    .filter((i) => i && i.hidden !== true && PRESETS[i.id] && !ANY.includes(i.id)).map((i) => i.id));
  const want = new Set(onPages.flat());
  for (const it of pages.flat()) if (!ANY.includes(it.id) && !want.has(it.id)) it.hidden = true;
  pages = pages.filter((p) => p.some((i) => !i.hidden && !ANY.includes(i.id)));
  if (!want.size) return;
  if (!pages.length) pages = [empty()];
  onPages.forEach((ids, n) => {
    for (const id of ids) if (!currentCards().includes(id)) putCard(id, Math.min(n, pages.length - 1));
  });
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
  render();
  save();
}

/**
 * The first-run setup's layout: the clock where the default has it, then `ids` in this order,
 * each packed after the one before (putCard on the last page). Returns how many pages it made.
 */
export function buildLayout(ids) {
  pages = [toScreen(defaults().map((d) => ({ ...d, hidden: !ANY.includes(d.id) })))];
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
  const removed = now.filter((id) => !ids.includes(id) && !mine.includes(id)); // the setup doesn't list custom cards
  const added = ids.filter((id) => !now.includes(id));
  for (const it of pages.flat()) if (removed.includes(it.id)) it.hidden = true;
  const kept = pages.filter((p) => p.some((i) => !i.hidden && !ANY.includes(i.id)));
  const at = Math.max(0, kept.indexOf(pages[page])); // the page on screen stays on screen, if it stays
  pages = kept.length ? kept : [pages[0]];
  for (const p of pages) compact(p);
  for (const id of added) putCard(id, 0);
  shown(at);
  return { added, removed, pages: pages.length };
}

/** The cards on the pages now (not the clock). */
export const currentCards = () => pages.flat().filter((i) => !i.hidden && !ANY.includes(i.id)).map((i) => i.id);

export function resetLayout() {
  setLayout(null);
  save();
}

/** What layout mode adds to a card: the resize corner, the size label, the grip, × (and, on a custom card, its pencil). */
function chrome(card) {
  card.insertAdjacentHTML('beforeend', '<div class="resize-handle" aria-hidden="true"></div><span class="size-label" aria-hidden="true"></span>'
    + '<div class="grip" aria-hidden="true"></div><button type="button" class="card-hide">×</button><button type="button" class="pop-close">×</button>');
  card.querySelector('.grip').title = t('Drag to move');
  card.querySelector('.pop-close').setAttribute('aria-label', t('Close'));
  card.querySelector('.card-hide').setAttribute('aria-label', t('Remove {0}', NAMES[card.dataset.widget]));
}

// Custom cards (js/widgets/custom.js) come and go while Verti runs. A new one joins the grid, the catalog's "My cards"
// and every page (off it, until added); one already known takes its new name and sizes. After a batch of these the
// caller draws the layout again with `refreshLayout`.
export function registerCard(card, { name, about, sizes, d }) {
  const id = card.dataset.widget;
  Object.assign(PRESETS, { [id]: { sizes, d } });
  Object.assign(NAMES, { [id]: name });
  Object.assign(ABOUT, { [id]: about });
  if (!cards.has(id)) {
    grid.append(card);
    chrome(card);
    card.querySelector('.card-hide').insertAdjacentHTML('beforebegin', '<button type="button" class="card-edit"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>');
    cards.set(id, card);
    ORDER.push(id);
    mine.push(id);
  }
  card.querySelector('.card-hide').setAttribute('aria-label', t('Remove {0}', name));
  card.querySelector('.card-edit').setAttribute('aria-label', t('Edit {0}', name));
  made.key = '';
}
/** A deleted custom card leaves the grid, the catalog and its page. */
export function unregisterCard(id) {
  if (!mine.includes(id)) return;
  cards.get(id).remove();
  cards.delete(id);
  for (const list of [ORDER, mine]) list.splice(list.indexOf(id), 1);
  for (const table of [PRESETS, NAMES, ABOUT]) delete table[id];
  made.key = '';
}
/**
 * Draws the layout again from the arrangement as saved, after cards were registered or unregistered. `gone`: a card
 * that was on a page left, so the arrangement without it is saved.
 */
export function refreshLayout(gone = false) {
  cancelDrag?.();
  setLayout(base, true);
  if (gone) save();
}
/** Puts a card that is on no page onto the page on screen (or a new one), as the catalog does. */
export function addCard(id) {
  if (cards.has(id) && pages.flat().every((i) => i.id !== id || i.hidden)) add(id);
}
/** Whether a card is on a page. */
export const onAPage = (id) => pages.flat().some((i) => i.id === id && !i.hidden);

/** `onSave` gets { page, pages: [{ items: [{ id, x, y, w, h }] }] }: each page's items on it. */
export function initLayout(onSave) {
  save = () => {
    const now = { page, grid: { cols: COLS(), rows: ROWS(), row: Math.round(rowPx() * 100) / 100 }, pages: pages.map((p) => ({ items: p.filter((i) => !i.hidden).map(({ hidden, ...i }) => i) })) };
    for (const [n, it] of parked) now.pages[Math.min(n, now.pages.length - 1)]?.items.push(it);
    // The arrangements of other grids stay (forThisGrid); this grid's is replaced.
    const was = base && typeof base === 'object' && !Array.isArray(base) ? [{ page: base.page, grid: base.grid, pages: base.pages }, ...(Array.isArray(base.others) ? base.others : [])] : [];
    base = { ...now, others: was.filter((o) => o && Array.isArray(o.pages) && Number.isInteger(o.grid?.rows) && !sameGrid(o.grid, now.grid.cols, now.grid.rows)).slice(0, 5) };
    onSave(base);
  };
  for (const card of cards.values()) chrome(card);
  // "+N more" on a 1-block card brings it forward; × , Escape or a press anywhere else puts it back.
  grid.addEventListener('click', (e) => {
    if (e.target.closest('.pop-close')) return closePop();
    const more = e.target.closest('.card[data-blocks="1"] .list-more');
    if (more) popCard(more.closest('.card').dataset.widget);
  });
  document.addEventListener('pointerdown', (e) => { if (popped && !cards.get(popped).contains(e.target)) closePop(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && popped) closePop(); });
  hint.dataset.label = t("Doesn't fit");
  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('.card-hide');
    if (btn) remove(btn.closest('.card').dataset.widget);
    const edit = e.target.closest('.card-edit');
    if (edit) document.dispatchEvent(new CustomEvent('verti-edit-card', { detail: edit.closest('.card').dataset.widget }));
  });
  catalog.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (btn?.classList.contains('catalog-new')) document.dispatchEvent(new CustomEvent('verti-new-card'));
    else if (btn) add(btn.dataset.widget, btn.dataset.size?.split('x').map(Number));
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
  if (e.shiftKey) {
    // A card steps to its next size up (right, down) or down (left, up), skipping sizes too wide for where it is.
    const all = sizesOf(it.id).filter(([w]) => w <= COLS() - it.x);
    const now = all.findIndex(([w, h]) => w === it.w && h === it.h);
    const next = all[clamp((now < 0 ? 0 : now) + (dx + dy > 0 ? 1 : -1), 0, all.length - 1)];
    if (next) [it.w, it.h] = next;
  } else Object.assign(it, { x: clamp(it.x + dx, 0, COLS() - it.w), y: onBlock(it.y + dy * BLOCK) });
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
  // A card is held by its header or grip; the clock, which has neither, anywhere.
  const handle = e.target.closest('.card-head, .grip') || card?.dataset.widget === 'clock';
  if (!card || (!resizing && (!handle || e.target.closest('button, input')))) return;
  e.preventDefault();

  const it = items.find((i) => i.id === card.dataset.widget);
  const start = { ...it, px: e.clientX, py: e.clientY, width: card.offsetWidth, height: card.offsetHeight };
  // Each move re-packs from the layout as it was when the drag began, so other cards don't drift.
  const before = items.map((i) => [i, i.x, i.y]);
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
    if (resizing) {
      // A card snaps to the size nearest the pointer.
      [it.w, it.h] = nearest(it.id, (start.width + dx + colGap) / colStep, (start.height + dy + parseFloat(cs.rowGap)) / rowStep, COLS() - start.x);
    } else {
      it.x = clamp(start.x + Math.round(dx / colStep), 0, COLS() - start.w);
      it.y = Math.max(0, start.y + Math.round(dy / rowStep));
      it.y = onBlock(it.y); // a card moves block by block, from tile to tile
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

// ---------- The assistant's actions (js/tools.js) ----------
// Turning pages, as the dots and edge buttons do. Arranging cards stays the owner's, in layout mode.

/** What is on each page, for the assistant's context: [['clock', 'todo', …], …] and the page on screen. */
export const pagesNow = () => ({ page, pages: pages.map((items) => items.filter((i) => !i.hidden).map((i) => i.id)) });

defineTools('pages', [
  {
    name: 'pages_show',
    description: 'Turn to a page: the one a card is on, or a page by number (1 = first), or the next or previous one.',
    params: {
      card: { type: 'string', enum: Object.keys(NAMES).filter((k) => !ANY.includes(k)), description: 'Show the page with this card.' },
      page: { type: 'integer', min: 1, max: 50, description: 'Page number.' },
      turn: { type: 'string', enum: ['next', 'previous'], description: 'One page on or back.' },
    },
    run: ({ card, page: number, turn }) => {
      const before = page;
      const to = card ? pages.findIndex((items) => items.some((i) => i.id === card && !i.hidden))
        : number != null ? number - 1 : turn ? page + (turn === 'next' ? 1 : -1) : -1;
      if (card && to < 0) return { error: `The ${NAMES[card]} card isn't on any page (add it in layout mode).` };
      if (!pages[to]) return { error: `There is no such page (there are ${pages.length}).` };
      showPage(to);
      return { result: { page: to + 1, of: pages.length }, done: t('Page {0} of {1}', to + 1, pages.length), undo: () => showPage(before) };
    },
  },
]);
