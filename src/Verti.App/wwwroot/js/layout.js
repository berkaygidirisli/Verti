// Widget grid. Each card has { id, x, y, w, h, hidden? } in grid units: 4 columns, and a fixed number of rows per
// orientation (ROWS) that always fills the screen, so a card's size never depends on the other cards.
// Every widget has a smallest size (and the bare items a largest), in CSS pixels (SIZES), so none gets too small to read.
// In layout mode (Win + Shift + D): drag a card's header to move it, drag its corner handle to resize it,
// x takes it off the page, back into the banner's catalog ("Add card"). The clock, date and greeting are bare items
// (no card around them): dragged anywhere, their text follows their size (app.css); clicking one selects it for the
// banner's alignment and remove buttons.
// Pages: each has its own arrangement. A card is on one page at most (the clock, date and greeting on any). A card
// added from the catalog goes into free space on the page on screen, or onto a new page when there is none; a page
// whose last item is removed goes away. Pages change only when the owner turns them (turnPage, showPage).
// With snapping on (Settings → Layout), cards fall upward to fill gaps; off, they stay where they are dropped, and a
// card dropped onto others pushes only those down. A move or resize that would push a card past the bottom is refused: the
// drop hint says so, and the card goes back.

import { t } from './i18n.js';
import { defineTools } from './tools.js';

const COLS = 4;
const BARE = ['clock', 'date', 'greeting'];
// Their text alignment, set in layout mode with the banner's buttons for the selected one (clicked last). Not set: middle, and left (the greeting: right).
const ALIGN = ['start', 'center', 'end'];
const VALIGN = ['top', 'middle', 'bottom'];
// Smallest width and height, and largest height, in CSS pixels (converted to grid units for the screen at hand).
const SIZES = {
  clock: { w: 160, h: 60, maxH: 260 }, date: { w: 160, h: 28, maxH: 120 }, greeting: { w: 160, h: 28, maxH: 200 }, // room for the Next line under it
  calendar: { w: 300, h: 300 }, today: { w: 220, h: 160 }, week: { w: 380, h: 160 }, todo: { w: 220, h: 230 },
  plans: { w: 220, h: 160 }, music: { w: 400, h: 300 }, photos: { w: 200, h: 160 }, pc: { w: 260, h: 240 },
  server: { w: 260, h: 200 }, hydration: { w: 260, h: 300 },
  subscriptions: { w: 260, h: 200 }, finance: { w: 280, h: 260 }, astrology: { w: 260, h: 300 }, diet: { w: 280, h: 320 },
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
  // Cards new in v2 are only in the catalog at first (hidden), with the size they come in at.
  { id: 'hydration', x: 0, y: 0, w: 2, h: 12, hidden: true },
  { id: 'subscriptions', x: 0, y: 0, w: 2, h: 11, hidden: true },
  { id: 'finance', x: 0, y: 0, w: 2, h: 13, hidden: true },
  { id: 'astrology', x: 0, y: 0, w: 2, h: 15, hidden: true },
  { id: 'diet', x: 0, y: 0, w: 2, h: 18, hidden: true },
];
// Wide screens: cards side by side, 30 rows (rows shrink a little to fit a 1080p screen).
const WIDE = [
  { id: 'clock', x: 0, y: 0, w: 1, h: 5 },
  { id: 'date', x: 0, y: 5, w: 1, h: 2 },
  { id: 'plans', x: 1, y: 0, w: 2, h: HEAD }, // the top band, between the clock and the greeting
  { id: 'greeting', x: 3, y: 0, w: 1, h: HEAD },
  ...below([
    { id: 'calendar', x: 0, y: 0, w: 1, h: 13 },
    { id: 'todo', x: 1, y: 0, w: 1, h: 13 },
    { id: 'music', x: 2, y: 0, w: 1, h: 13 },
    { id: 'photos', x: 3, y: 0, w: 1, h: 13 },
    { id: 'week', x: 0, y: 13, w: 2, h: 7 },
    { id: 'today', x: 0, y: 20, w: 2, h: 10 }, // a day's events need the height
    { id: 'pc', x: 2, y: 13, w: 1, h: 17 },
    { id: 'server', x: 3, y: 13, w: 1, h: 17 },
  ]),
  { id: 'hydration', x: 0, y: 0, w: 1, h: 12, hidden: true },
  { id: 'subscriptions', x: 0, y: 0, w: 1, h: 11, hidden: true },
  { id: 'finance', x: 0, y: 0, w: 1, h: 13, hidden: true },
  { id: 'astrology', x: 0, y: 0, w: 1, h: 15, hidden: true },
  { id: 'diet', x: 0, y: 0, w: 1, h: 18, hidden: true },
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

// Saved layouts come from a file on disk: keep known widgets only, fix bad numbers. In a layout from before pages
// (`legacy`, one list), a widget it doesn't have yet (new in that version) comes in at its smallest in the first free
// spot, or stays in the catalog when there is none; a layout saved before the clock, date and greeting were items
// (v1.0) gets them at the top, as they were then. On a page, a missing widget is simply not on it.
function sanitize(saved, legacy) {
  const list = toScreen(read(saved, legacy));
  for (const it of list.filter((i) => i.added)) {
    delete it.added;
    if (fits(back(list.map((i) => ({ ...i })), it.id))) back(list, it.id);
  }
  return list;
}
function read(saved, legacy) {
  const byId = new Map(saved.map((s) => [s?.id, s]));
  const old = legacy && !byId.has('clock');
  const int = (v, min, max, fallback) => (Number.isInteger(v) ? clamp(v, min, max) : fallback);
  return defaults().map((d) => {
    const s = byId.get(d.id);
    if (!s) return old && BARE.includes(d.id) ? { ...d } : (legacy && !d.hidden ? { ...d, hidden: true, added: true } : { ...d, hidden: true });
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
// the roomiest cards trimmed. When even the smallest sizes don't fit, setLayout moves what is left over (spill).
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
    card.classList.toggle('by-gear', it.y < 2 && it.x + it.w === COLS); // keep its text and buttons clear of the Settings button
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
      // Its name, then what it is for and how wide it comes in (it comes back at its smallest, see back()).
      const w = Math.max(defaults().find((i) => i.id === id).w, minW(id));
      const size = t(w >= COLS ? 'full width' : w * 2 >= COLS ? 'half width' : 'quarter width');
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: `+ ${NAMES[id]}` });
      b.append(Object.assign(document.createElement('small'), { textContent: t('{0}, {1}', ABOUT[id], size) }));
      b.dataset.widget = id;
      b.setAttribute('aria-label', t('Add {0}', NAMES[id]));
      b.setAttribute('aria-description', t('{0}, {1}', ABOUT[id], size));
      return b;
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

// A hidden card comes back at its smallest (`full`: at its size in the default layout), in the first free spot from
// the top; only if there is one.
const back = (list, id, full = false) => {
  const it = list.find((i) => i.id === id);
  const d = defaults().find((i) => i.id === id);
  Object.assign(it, { hidden: false, y: 1000, h: full ? clamp(d.h, minH(id), maxH(id)) : minH(id), w: Math.max(full ? d.w : it.w, minW(id)) });
  it.x = Math.min(it.x, COLS - it.w);
  const others = list.filter((i) => i !== it && !i.hidden);
  free: for (let y = 0; y + it.h <= ROWS(); y++) {
    for (let x = 0; x + it.w <= COLS; x++) {
      if (!others.some((o) => overlaps({ ...it, x, y }, o))) { Object.assign(it, { x, y }); break free; }
    }
  }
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

/** From the catalog: into free space on this page, or onto a new page at the end. */
function add(id) {
  if (!fits(back(items.map((i) => ({ ...i })), id))) {
    pages.push(newPage(items, id));
    page = pages.length - 1;
    items = pages[page];
    back(items, id);
    slide(1);
    note(t('Added on a new page ({0})', pages.length));
  } else {
    back(items, id);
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
  const still = document.body.classList.contains('no-anim')
    || (document.body.classList.contains('follow-rm') && matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (still) return draw();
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
/** `saved`: { page, pages: [{ items }] }, or one list of items (a layout from before pages, becomes page 1). */
export function setLayout(saved) {
  const legacy = Array.isArray(saved) && saved.length > 0;
  const lists = legacy ? [saved] : (Array.isArray(saved?.pages) ? saved.pages : []).map((p) => (Array.isArray(p?.items) ? p.items : []));
  const placed = new Set(); // cards already on an earlier page
  let start = null; // the page that was on screen (or, if it is empty, the next): spilled and dropped pages move the others
  pages = lists.flatMap((list, n) => {
    const p = sanitize(list.filter((i) => i && typeof i === 'object'), legacy);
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

/**
 * Puts card `id` on the first page from `from` on with room for it, at its default size in the first free spot (at
 * its smallest when only that fits), or on a new page after the last.
 */
function putCard(id, from) {
  const tryOn = (list, full) => {
    const copy = list.map((i) => ({ ...i }));
    return fits(back(copy, id, full)) ? copy : null;
  };
  for (let n = from; n < pages.length; n++) {
    const here = tryOn(pages[n], true) ?? tryOn(pages[n], false);
    if (here) return void (pages[n] = here);
  }
  const last = pages.at(-1);
  pages.push(tryOn(newPage(last, id), true) ?? tryOn(newPage(last, id), false));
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
  save = () => onSave({ page, pages: pages.map((p) => ({ items: p.filter((i) => !i.hidden).map(({ hidden, ...i }) => i) })) });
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
    if (btn) add(btn.dataset.widget);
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
  if (e.shiftKey) Object.assign(it, { w: clamp(it.w + dx, minW(it.id), COLS - it.x), h: clamp(it.h + dy, minH(it.id), maxH(it.id)) });
  else Object.assign(it, { x: clamp(it.x + dx, 0, COLS - it.w), y: Math.max(0, it.y + dy) });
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
      card: { type: 'string', enum: Object.keys(NAMES).filter((k) => !BARE.includes(k)), description: 'Show the page with this card.' },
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
