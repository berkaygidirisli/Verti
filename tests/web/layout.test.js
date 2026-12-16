// Layout (js/layout.js): loading saved layouts, card sizes, the grid, snapping, the catalog, pages, dragging, resizing.
import { test, host, sent, lastSent, eq, ok, wait, tall, english, $ } from './harness.js';
import { PRESETS, bestScale } from '/js/layout.js';

const grid = document.querySelector('.grid');
const card = (id) => grid.querySelector(`.card[data-widget="${id}"]`);
const BARE = ['clock', 'date', 'greeting'];
const MORE = ['hydration', 'subscriptions', 'finance', 'diet', 'astrology'];
const IDS = [...BARE, 'calendar', 'today', 'week', 'todo', 'plans', 'music', 'photos', 'pc', 'server', ...MORE];
const BLOCK = 6; // rows in a block
// The grid: columns of at least 220 CSS px, rows of 10 (a row gap is 2 rows), as many as fit.
const COLS = () => Number(getComputedStyle(grid).getPropertyValue('--cols'));
const ROWS = () => Math.floor((grid.clientHeight / 10 + 2) / 3);
const G = () => ({ cols: COLS(), rows: ROWS(), row: Math.round((grid.clientHeight / (3 * ROWS() - 2)) * 100) / 100 }); // as saveLayout has it
const once = () => english(); // layout doesn't depend on the language: skip the Turkish run

// The default portrait layout on a 1080 × 1920 screen at 100% (4 columns, 61 rows).
const TALL = {
  clock: { x: 0, y: 0, w: 2, h: 5 }, date: { x: 0, y: 5, w: 2, h: 2 }, greeting: { x: 2, y: 5, w: 2, h: 2 },
  calendar: { x: 0, y: 7, w: 2, h: 12 }, today: { x: 2, y: 7, w: 1, h: 12 }, week: { x: 0, y: 19, w: 4, h: 6 },
  todo: { x: 3, y: 7, w: 1, h: 12 }, plans: { x: 0, y: 25, w: 1, h: 12 }, music: { x: 2, y: 25, w: 2, h: 12 },
  photos: { x: 0, y: 37, w: 2, h: 12 }, pc: { x: 1, y: 25, w: 1, h: 12 }, server: { x: 2, y: 37, w: 1, h: 12 },
  hydration: { x: 3, y: 37, w: 1, h: 12 }, subscriptions: { x: 0, y: 49, w: 1, h: 12 }, finance: { x: 1, y: 49, w: 1, h: 12 },
  diet: { x: 2, y: 49, w: 1, h: 12 }, astrology: { x: 3, y: 49, w: 1, h: 12 },
};
// The owner's portrait layout as saved before the grid followed the page (4 columns, 64 rows: no `grid` in the file).
const OLD_TALL = {
  clock: { x: 0, y: 0, w: 2, h: 5 }, date: { x: 0, y: 5, w: 2, h: 2 }, greeting: { x: 2, y: 5, w: 2, h: 2 },
  calendar: { x: 0, y: 7, w: 2, h: 13 }, today: { x: 2, y: 7, w: 2, h: 13 }, week: { x: 0, y: 20, w: 4, h: 10 },
  todo: { x: 0, y: 30, w: 2, h: 11 }, plans: { x: 2, y: 30, w: 2, h: 11 }, music: { x: 0, y: 41, w: 2, h: 12 },
  photos: { x: 2, y: 41, w: 2, h: 12 }, pc: { x: 0, y: 53, w: 2, h: 11 }, server: { x: 2, y: 53, w: 2, h: 11 },
};

/** Where each card is drawn, in grid units, read back from its CSS grid placement. */
function placed() {
  const span = (s) => {
    const m = /^(\d+) \/ span (\d+)$/.exec(s);
    return [Number(m[1]) - 1, Number(m[2])];
  };
  const out = {};
  for (const id of IDS) {
    const c = card(id);
    const [x, w] = span(c.style.gridColumn);
    const [y, h] = span(c.style.gridRow);
    out[id] = c.hidden ? { x, y, w, h, hidden: true } : { x, y, w, h };
  }
  return out;
}
/** Is w × h one of the card's sizes (columns × blocks, no wider than the screen)? */
const isSize = (id, { w, h }) => PRESETS[id].sizes.some(([pw, b]) => Math.min(pw, COLS()) === w && b * BLOCK === h);

/** Every shown card inside the columns and the screen's rows, at one of its sizes, and no two overlapping. */
function checkFits(p = placed()) {
  const shown = Object.entries(p).filter(([, i]) => !i.hidden);
  for (const [id, i] of shown) {
    ok(i.x >= 0 && i.x + i.w <= COLS(), `${id} is outside the columns (${i.x} + ${i.w} of ${COLS()})`);
    ok(i.y >= 0 && i.y + i.h <= ROWS(), `${id} runs past the bottom (row ${i.y + i.h} of ${ROWS()})`);
    ok(BARE.includes(id) || isSize(id, i), `${id} is ${i.w} × ${i.h}, not one of its sizes`);
  }
  for (const [a, i] of shown) {
    for (const [b, j] of shown) {
      if (a < b && i.x < j.x + j.w && j.x < i.x + i.w && i.y < j.y + j.h && j.y < i.y + i.h) throw new Error(`${a} overlaps ${b}`);
    }
  }
}
/** A layout in this grid's units, as the page saves it. */
const saved = (layout, skip = [], extra = {}) => ({ page: 0, grid: G(), pages: [{ items: list(layout, skip, extra) }] });
const list = (layout, skip = [], extra = {}) => Object.entries(layout).filter(([id]) => !skip.includes(id)).map(([id, i]) => ({ id, ...i, ...extra[id] }));

const load = (saved) => host('layout', { saved });
const editing = (edit) => host('mode', { edit, attach: '' });
const saves = (from) => sent.slice(from).filter((m) => m.type === 'saveLayout').map((m) => m.data);
const size = (id) => card(id).getBoundingClientRect();

/** Pointer events as a mouse drag: press on `from`, move by (dx, dy) in steps, then release (or not). */
function drag(from, dx, dy, { release = true } = {}) {
  const r = from.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const at = (px, py, buttons = 1) => ({ bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons, clientX: px, clientY: py });
  from.dispatchEvent(new PointerEvent('pointerdown', at(x, y)));
  const held = from.closest('.card');
  for (let i = 1; i <= 5; i++) held.dispatchEvent(new PointerEvent('pointermove', at(x + (dx * i) / 5, y + (dy * i) / 5)));
  if (release) held.dispatchEvent(new PointerEvent('pointerup', at(x + dx, y + dy, 0)));
}
// One column and one row, in screen pixels: in layout mode the grid is drawn smaller (its `scale`).
const zoom = () => Number(grid.style.scale || 1);
const colStep = () => {
  const gap = parseFloat(getComputedStyle(grid).columnGap);
  return ((grid.clientWidth - (COLS() - 1) * gap) / COLS() + gap) * zoom();
};
const rowStep = () => (parseFloat(getComputedStyle(grid).gridAutoRows) + parseFloat(getComputedStyle(grid).rowGap)) * zoom();

test('Default layout: every card on screen at one of its sizes, none overlapping, filling the rows', () => {
  load(null);
  const p = placed();
  checkFits(p);
  const bottom = Math.max(...Object.values(p).filter((i) => !i.hidden).map((i) => i.y + i.h));
  // Room left over only on a screen bigger than every card at its largest.
  const largest = (id, i) => { const [w, b] = PRESETS[id].sizes.at(-1); return i.w === Math.min(w, COLS()) && i.h === b * BLOCK; };
  const all = Object.entries(p).every(([id, i]) => BARE.includes(id) || (!i.hidden && largest(id, i)));
  ok(ROWS() - bottom < BLOCK || all, `${ROWS() - bottom} empty rows at the bottom`);
}, once);

test('Default portrait layout', () => {
  load(null);
  eq([COLS(), ROWS()], [4, 61], 'grid');
  eq(placed(), TALL, 'layout');
}, () => once() && tall());

test('A layout from before (no grid in the file) comes onto this grid: every card kept, at one of its sizes', () => {
  still();
  load({ page: 0, pages: [{ items: list(OLD_TALL) }] });
  checkFits();
  const on = new Set(pagesShown().flat());
  for (const id of Object.keys(OLD_TALL)) ok(on.has(id), `${id} lost`);
  const p = placed();
  eq([p.calendar.x, p.week.x, p.week.w, p.photos.x], [0, 0, 4, 2], 'columns');
}, () => once() && tall());

test('A v1.0 layout (no clock, date, greeting items) gets them on top, the cards below', () => {
  const old = list(OLD_TALL, BARE).map((i) => ({ ...i, y: i.y - 7 }));
  load(old);
  checkFits();
  const p = placed();
  eq([p.clock, p.date, p.greeting], [TALL.clock, TALL.date, TALL.greeting], 'top');
  for (const [id, i] of Object.entries(p)) ok(BARE.includes(id) || i.hidden || i.y >= 7, `${id} at row ${i.y}`);
}, () => once() && tall());

test('Bad numbers and unknown cards in a saved layout are fixed', () => {
  load([{ id: 'calendar', x: -3, y: 'a', w: 9, h: null }, { id: 'nope', x: 0, y: 0, w: 1, h: 1 }, {}, null]);
  checkFits();
  ok(!grid.querySelector('[data-widget="nope"]'), 'an unknown card was added');
  ok(!card('calendar').hidden, 'calendar missing');
  for (const id of IDS) ok(!card(id).hidden || $('catalog').querySelector(`[data-widget="${id}"]`), `${id} is neither shown nor in the catalog`);
  load({ page: 0, grid: { cols: 'x', row: -1 }, pages: [{ items: [{ id: 'todo', x: 0, y: 7, w: 1, h: 12 }] }] });
  checkFits();
}, once);

test('A card new in this version goes into free space', () => {
  load(list(OLD_TALL, ['server']));
  ok(!card('server').hidden, 'server not placed in the free space');
  checkFits();
}, () => once() && tall());

test('A card saved at a size it does not have takes its nearest size', () => {
  load({ page: 0, grid: G(), pages: [{ items: [{ id: 'calendar', x: 0, y: 7, w: 1, h: 1 }, { id: 'music', x: 1, y: 7, w: 1, h: 1 }, { id: 'todo', x: 2, y: 7, w: 2, h: 15 }] }] });
  checkFits();
  const p = placed();
  eq([p.calendar.w, p.calendar.h, p.music.w, p.music.h, p.todo.w, p.todo.h], [1, 12, 1, 6, 2, 12], 'sizes');
}, once);

test('A layout taller than the screen is fitted to it', () => {
  const cols = tall() ? 2 : 4;
  load(IDS.map((id, i) => ({ id, x: (i % cols) * (4 / cols), y: i * 20, w: 4 / cols, h: 20 })));
  checkFits();
}, once);

test('Saving remembers the grid; a layout comes back as saved', () => {
  load(saved(TALL));
  editing(true);
  card('server').querySelector('.card-hide').click();
  const s = lastSent('saveLayout');
  eq(s.grid, G(), 'grid');
  load(s);
  eq(placed(), { ...TALL, server: { ...placed().server, hidden: true } }, 'layout');
  editing(false);
}, () => once() && tall());

test('Another grid (Size, scaling, monitor) refits the layout without saving; going back brings it back', async () => {
  load(saved(TALL));
  const from = sent.length;
  grid.style.maxWidth = '700px'; // 3 columns
  await wait(100);
  eq(COLS(), 3, 'columns');
  checkFits();
  grid.style.maxWidth = '';
  await wait(100);
  eq(placed(), TALL, 'layout after going back');
  eq(saves(from).length, 0, 'layouts saved');
}, () => once() && tall());

test('A layout per screen setup: arranged on another grid, each grid gets its own back', async () => {
  try {
  load(saved(TALL));
  grid.style.maxWidth = '700px'; // 3 columns: another Size or scaling
  await wait(100);
  editing(true);
  card('server').querySelector('.card-hide').click(); // arranged here: saved for this grid
  const onScreen = () => Object.fromEntries(Object.entries(placed()).filter(([, i]) => !i.hidden));
  const narrow = onScreen();
  const s = lastSent('saveLayout');
  eq([s.grid.cols, s.others.length, s.others[0].grid.cols], [3, 1, 4], 'saved');
  editing(false);
  await wait(100);
  eq(onScreen(), narrow, 'the 3-column arrangement after layout mode');
  grid.style.maxWidth = '';
  await wait(100);
  eq(placed(), TALL, 'the 4-column arrangement after going back');
  load(s); // as at start, on the 4-column grid
  eq(placed(), TALL, 'the 4-column arrangement from the file');
  grid.style.maxWidth = '700px';
  await wait(100);
  eq(onScreen(), narrow, 'the 3-column arrangement');
  } finally {
    grid.style.maxWidth = '';
    await wait(100);
  }
}, () => once() && tall());

test('A new install gets a Size that fits the screen', () => {
  const options = [0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
  eq(bestScale(1, options), 1, 'this screen at 100%');
  eq(bestScale(0.5, options), 0.7, 'a screen half as big: the smallest');
  eq(bestScale(2.5, options), 1.5, 'a screen 2.5 times as big (4K at 100%): bigger text');
}, once);

test('Snapping off: a card stays where it was put; turning snapping on packs the cards without saving', () => {
  const few = { clock: TALL.clock, date: TALL.date, greeting: TALL.greeting, calendar: { ...TALL.calendar, y: 13 } };
  load(saved(few));
  eq(placed().calendar.y, 13, 'calendar row with snapping off');
  const from = sent.length;
  host('settings', { snapCards: true });
  eq(placed().calendar.y, 7, 'calendar row with snapping on');
  eq(saves(from).length, 0, 'layouts saved');
  host('settings', { snapCards: false });
}, () => once() && tall());

test("Snapping on at start-up doesn't overwrite the saved layout", () => {
  const from = sent.length;
  load(null);
  host('settings', { snapCards: true });
  load(saved(TALL));
  eq(saves(from).length, 0, 'layouts saved');
  host('settings', { snapCards: false });
}, once);

test('Remove a card with its ×, add it back from the catalog', () => {
  load(null);
  const on = IDS.filter((id) => !card(id).hidden);
  editing(true);
  card('server').querySelector('.card-hide').click();
  ok(card('server').hidden, 'server still shown');
  eq(lastSent('saveLayout').pages[0].items.map((i) => i.id).sort(), on.filter((id) => id !== 'server').sort(), 'saved page');
  ok(!$('catalog').querySelector('button[data-widget="calendar"]'), 'a card on the page is in the catalog');
  const back = $('catalog').querySelector('button[data-widget="server"]');
  ok(back, 'server not in the catalog');
  back.click();
  ok(!card('server').hidden, 'server not back');
  checkFits();
  editing(false);
}, once);

test('Drag a card into free space', () => {
  load(saved(TALL, ['server']));
  editing(true);
  const from = sent.length;
  drag(card('hydration').querySelector('.grip'), -colStep(), 0);
  eq(placed().hydration.x, 2, 'hydration column');
  eq(saves(from).at(-1)?.pages[0].items.find((i) => i.id === 'hydration').x, 2, 'saved hydration column');
  checkFits();
  editing(false);
}, () => once() && tall());

test("A drop that doesn't fit is refused, and the hint says so", () => {
  load(saved(TALL));
  const before = placed();
  editing(true);
  drag(card('calendar').querySelector('.grip'), 0, rowStep() * 6, { release: false });
  ok(grid.querySelector('.drop-hint.blocked'), "the hint didn't show it doesn't fit");
  card('calendar').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, button: 0, buttons: 0 }));
  eq(placed(), before, 'layout after the drop');
  editing(false);
}, () => once() && tall());

test('Resizing snaps to the card sizes; the clock stops at its largest', () => {
  load(saved({ clock: TALL.clock, date: TALL.date, greeting: TALL.greeting, plans: { x: 0, y: 7, w: 1, h: 12 } }));
  editing(true);
  drag(card('clock').querySelector('.resize-handle'), 0, 2000);
  ok(size('clock').height / zoom() <= 260 + 30, `clock grew to ${size('clock').height / zoom()}px`);
  // While held, the card is already at the size it will take, never in between.
  drag(card('plans').querySelector('.resize-handle'), colStep(), rowStep() * 3, { release: false }); // a bit past 2 × 2 blocks
  eq([placed().plans.w, placed().plans.h], [2, 12], 'plans while held');
  eq([card('plans').style.width, card('plans').style.height], ['', ''], 'plans stretched between sizes');
  card('plans').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, button: 0, buttons: 0 }));
  eq([placed().plans.w, placed().plans.h], [2, 12], 'plans after growing');
  drag(card('plans').querySelector('.resize-handle'), -2000, -2000);
  eq([placed().plans.w, placed().plans.h], [1, 6], 'plans after shrinking');
  checkFits();
  editing(false);
}, once);

test('Layout mode shows a tile per column and block, only while arranging', () => {
  load(null);
  const tiles = grid.querySelector('.grid-tiles');
  eq(getComputedStyle(tiles).display, 'none', 'tiles outside layout mode');
  editing(true);
  eq(tiles.children.length, COLS() * Math.floor(ROWS() / BLOCK), 'tiles');
  const t = tiles.children[0].getBoundingClientRect(), c = card('calendar').getBoundingClientRect();
  ok(Math.abs(t.width - grid.querySelector('.grid-tiles > span').offsetWidth * zoom()) < 1 && t.width > 0, 'tile width');
  const cs = getComputedStyle(tiles.children[0]);
  ok(cs.borderTopLeftRadius === '22px', `tile corners ${cs.borderTopLeftRadius}`);
  ok(c.width > 0, 'calendar');
  // No tile shows under the clock, date or greeting.
  const clock = card('clock').getBoundingClientRect();
  for (const tile of tiles.children) {
    const r = tile.getBoundingClientRect();
    const under = r.left < clock.right - 1 && clock.left < r.right - 1 && r.top < clock.bottom - 1 && clock.top < r.bottom - 1;
    ok(!under || getComputedStyle(tile).visibility === 'hidden', 'a tile shows under the clock');
  }
  editing(false);
}, once);

test('A size change glides and shows the new size; not without animations', () => {
  load(saved({ clock: TALL.clock, date: TALL.date, greeting: TALL.greeting, plans: { x: 0, y: 7, w: 1, h: 12 } }));
  editing(true);
  const glides = () => card('plans').getAnimations().filter((a) => a.id === 'resize').length;
  drag(card('plans').querySelector('.resize-handle'), colStep(), 0, { release: false }); // to 2 × 2
  eq([placed().plans.w, placed().plans.h], [2, 12], 'plans while held');
  eq(glides(), 1, 'size glides');
  const label = card('plans').querySelector('.size-label');
  ok(label.classList.contains('on'), 'size label not shown');
  eq(label.textContent, '2×2', 'size label');
  card('plans').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, button: 0, buttons: 0 }));
  host('settings', { animations: false });
  for (const a of card('plans').getAnimations()) if (a.id === 'resize') a.cancel();
  drag(card('plans').querySelector('.resize-handle'), -colStep(), 0);
  eq([placed().plans.w, glides()], [1, 0], 'without animations');
  host('settings', { animations: true });
  editing(false);
}, once);

test("The tiles line up with the cards; a size change doesn't fade the card's text", () => {
  load(saved({ clock: TALL.clock, date: TALL.date, greeting: TALL.greeting, plans: { x: 0, y: 9, w: 1, h: 12 }, calendar: { x: 1, y: 7, w: 1, h: 12 } }));
  editing(true);
  // In the grid's own pixels (offsets): the cards' load animation moves them on screen for a moment.
  const box = grid.querySelector('.grid-tiles');
  const tiles = [...box.children].map((s) => ({ top: box.offsetTop + s.offsetTop, left: box.offsetLeft + s.offsetLeft }));
  for (const id of ['plans', 'calendar']) {
    const r = { top: card(id).offsetTop, left: card(id).offsetLeft };
    ok(tiles.some((t) => Math.abs(t.top - r.top) < 1.5 && Math.abs(t.left - r.left) < 1.5), `${id} not on a tile's corner (top ${r.top}, tiles ${tiles.slice(0, 12).map((t) => Math.round(t.top))})`);
  }
  drag(card('plans').querySelector('.resize-handle'), colStep(), 0, { release: false });
  const fades = [...card('plans').querySelectorAll('*')].flatMap((el) => el.getAnimations());
  eq(fades.length, 0, 'animations on the card text');
  card('plans').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, button: 0, buttons: 0 }));
  editing(false);
}, once);

test('Layout mode draws the grid smaller under the banner; the cards keep their size', async () => {
  load(saved(TALL));
  const was = [card('calendar').offsetWidth, card('calendar').offsetHeight];
  editing(true);
  await wait(100);
  ok(zoom() < 1, 'grid not drawn smaller');
  eq([card('calendar').offsetWidth, card('calendar').offsetHeight], was, 'calendar size in layout mode');
  ok(card('calendar').getBoundingClientRect().top >= $('editBanner').getBoundingClientRect().bottom, 'calendar under the banner');
  editing(false);
  await wait(50);
  eq(zoom(), 1, 'grid after layout mode');
}, () => once() && tall());

test('Leaving layout mode mid-drag puts the card back', () => {
  load(null);
  const before = placed();
  editing(true);
  const from = sent.length;
  drag(card('calendar').querySelector('.resize-handle'), 300, 300, { release: false });
  editing(false);
  eq(placed(), before, 'layout');
  ok(!card('calendar').classList.contains('dragging'), 'calendar still held');
  eq(card('calendar').style.width, '', 'calendar width left set');
  eq(saves(from).length, 0, 'layouts saved');
}, once);

test("The banner's buttons align the selected clock", () => {
  load(null);
  editing(true);
  drag(card('clock'), 0, 0); // a click: selects it
  ok(!$('alignTools').hidden, 'no alignment buttons in the banner');
  $('alignTools').querySelector('[data-align="center"]').click();
  $('alignTools').querySelector('[data-valign="bottom"]').click();
  eq([card('clock').dataset.align, card('clock').dataset.valign], ['center', 'bottom'], 'clock alignment');
  const s = lastSent('saveLayout').pages[0].items.find((i) => i.id === 'clock');
  eq([s.align, s.valign], ['center', 'bottom'], 'saved alignment');
  editing(false);
}, once);

// ---------- Pages ----------

const shown = () => IDS.filter((id) => !card(id).hidden);
const dots = () => [...$('pageDots').querySelectorAll('button')];
const current = () => dots().findIndex((b) => b.getAttribute('aria-current') === 'page');
/** The cards on each page, from the last save (or the screen when there is one page). */
const pagesShown = () => (dots().length > 1 ? lastSent('saveLayout').pages.map((p) => p.items.map((i) => i.id)) : [shown()]);
/** Two pages: page 1 the default without music and the v2 cards, page 2 the clock and music. */
const twoPages = (page = 0) => load({ page, grid: G(), pages: [{ items: list(TALL, ['music', ...MORE]) }, { items: [
  { id: 'clock', x: 0, y: 0, w: 2, h: 5 }, { id: 'music', x: 0, y: 7, w: 2, h: 12 }] }] });
/** Page turns without the slide, so a test sees the new page at once (the harness turns animations back on). */
const still = () => host('settings', { animations: false });
/** The wheel over Verti as wallpaper at CSS pixel (x, y), as the host sends it. */
const wheel = (x, y, delta, horizontal = false) => host('wheel', { x: x * devicePixelRatio, y: y * devicePixelRatio, delta, horizontal });

test('A card with no room on the page makes a new page; removing its last card removes the page', () => {
  still();
  load(saved(TALL, ['server'], { hydration: { x: 2, w: 2 } })); // full: no room for the server
  ok($('pageDots').hidden, 'dots with one page');
  editing(true);
  $('catalog').querySelector('button[data-widget="server"]').click();
  eq(shown(), ['clock', 'date', 'server'], 'cards on the new page: the clock and date come along');
  eq([$('bannerNote').hidden, $('bannerNote').textContent], [false, 'Added on a new page (2)'], 'banner note');
  eq([dots().length, current()], [2, 1], 'dots');
  ok(!document.querySelector('.page-edge.prev').hidden && document.querySelector('.page-edge.next').hidden, 'edge buttons');
  const s = lastSent('saveLayout');
  eq([s.page, s.pages.length, s.pages[1].items.map((i) => i.id).sort()], [1, 2, ['clock', 'date', 'server']], 'saved pages');
  card('server').querySelector('.card-hide').click();
  eq([lastSent('saveLayout').page, lastSent('saveLayout').pages.length], [0, 1], 'saved after removing');
  ok($('pageDots').hidden && !card('calendar').hidden, 'not back on page 1');
  editing(false);
}, () => once() && tall());

test('Saved pages: the page on screen comes back, a card is on one page only, empty pages go', () => {
  still();
  load({ page: 1, grid: G(), pages: [{ items: list(TALL, ['music']) }, { items: [] }, { items: [{ id: 'music', x: 0, y: 7, w: 2, h: 12 }, { id: 'calendar', x: 2, y: 7, w: 2, h: 12 }, { id: 'clock', x: 0, y: 0, w: 2, h: 5 }] }] });
  eq([dots().length, current()], [2, 1], 'pages');
  eq(shown(), ['clock', 'music'], 'cards on page 2');
  dots()[0].click();
  ok(!card('calendar').hidden && card('music').hidden, 'page 1 not shown');
  eq(lastSent('saveLayout').page, 0, 'page saved');
}, () => once() && tall());
test('The wheel turns pages over empty space and scrolls cards; one gesture turns one page', async () => {
  still();
  twoPages();
  wheel(20, innerHeight / 2, -120); // down, over the left edge
  eq(current(), 1, 'page after the wheel');
  wheel(20, innerHeight / 2, -120); // the same gesture
  eq(current(), 1, 'page after more of the same gesture');
  await wait(350);
  const r = card('clock').getBoundingClientRect();
  wheel(r.left + r.width / 2, r.top + r.height / 2, 120); // up, over the clock (bare: empty space)
  eq(current(), 0, 'page after the wheel over the clock');
  await wait(350);
  const c = card('calendar').getBoundingClientRect();
  wheel(c.left + c.width / 2, c.top + c.height / 2, -120);
  eq(current(), 0, 'page after the wheel over a card');
  wheel(c.left + c.width / 2, c.top + c.height / 2, 120, true); // sideways (a touchpad swipe) over a card
  eq(current(), 1, 'page after a sideways swipe');
  await wait(350);
}, () => once() && tall());

test('The to-do card has no 1 × 1; at its smallest the wheel goes through the list', async () => {
  eq(PRESETS.todo.sizes[0], [1, 2], 'smallest to-do size');
  load(saved({ clock: TALL.clock, todo: { x: 0, y: 7, w: 1, h: 6 } })); // a layout saved with the old 1 × 1
  eq([placed().todo.w, placed().todo.h], [1, 12], 'old 1 × 1 to-do');
  host('todos', { items: Array.from({ length: 15 }, (_, i) => ({ id: `w${i}`, text: `Task ${i}`, done: false })) });
  const list = $('todoList');
  ok(list.scrollHeight > list.clientHeight, 'list too short to test');
  list.scrollTop = 0;
  const r = list.children[1].getBoundingClientRect();
  wheel(r.left + 30, r.top + r.height / 2, -120);
  await wait(400);
  ok(list.scrollTop > 0, 'the wheel did not scroll the list');
  host('todos', { items: [] });
}, () => once() && tall());

test('Edge buttons turn the page', () => {
  still();
  twoPages();
  ok(document.querySelector('.page-edge.prev').hidden, 'previous button on the first page');
  document.querySelector('.page-edge.next button').click();
  eq(current(), 1, 'page');
  ok(!card('music').hidden && card('calendar').hidden, 'page 2 not shown');
}, () => once() && tall());

test('The catalog lists cards on no page, by category', () => {
  twoPages(1);
  editing(true);
  $('addCard').click();
  ok(!$('catalog').hidden, 'catalog closed');
  const listed = [...$('catalog').querySelectorAll('button:not(.catalog-size)')].map((b) => b.dataset.widget);
  // Music is on this page, the rest of the first cards on page 1; the date, greeting and the v2 cards are on none.
  eq(listed, ['date', 'greeting', 'hydration', 'diet', 'subscriptions', 'finance', 'astrology'], 'listed');
  eq([...$('catalog').querySelectorAll('b')].map((b) => b.textContent), ['Basics', 'Health', 'Money', 'Personal'], 'categories');
  $('addCard').click();
  editing(false);
}, () => once() && tall());

test('A page turn slides: the dots change at once, the cards after the old page has slid out', async () => {
  twoPages();
  document.querySelector('.page-edge.next button').click();
  eq(current(), 1, 'dot right after the click');
  ok(!card('calendar').hidden, 'page 1 gone before sliding out');
  ok(document.querySelector('.grid').getAnimations().length > 0, 'no slide');
  await wait(500);
  ok(!card('music').hidden && card('calendar').hidden, 'page 2 not shown after the slide');
  eq(getComputedStyle(card('music')).animationName, 'none', "music's load animation played again");
}, () => once() && tall());

test('This PC at its smallest is its meters with no empty space below, and shows its processes at 2 × 2', async () => {
  host('stats', {
    machine: 'TEST', cpu: 4, cpuTemp: null, gpu: { name: 'GPU', load: 0, temp: 41 }, ram: { usedGb: 11.7, totalGb: 31.7 },
    disks: [{ name: 'C:', usedGb: 386, totalGb: 954 }], processes: [{ name: 'a', cpu: 3 }, { name: 'b', cpu: 2 }, { name: 'c', cpu: 1 }],
  });
  const pc = card('pc');
  const meters = pc.querySelector('.meters');
  const list = pc.querySelector('.item-list');
  const empty = () => pc.getBoundingClientRect().bottom - Math.max(...[...pc.querySelectorAll('.meter')].map((m) => m.getBoundingClientRect().bottom));
  load({ page: 0, grid: G(), pages: [{ items: [{ id: 'pc', x: 0, y: 7, w: 1, h: 6 }] }] }); // 1 × 1
  await wait(50);
  ok(meters.scrollHeight <= meters.clientHeight + 1, 'the meters are cut off at the smallest size');
  ok(empty() <= 40, `${Math.round(empty())}px under the last meter at the smallest size`);
  eq(getComputedStyle(list).display, 'none', 'the process list shown in a short card');
  load({ page: 0, grid: G(), pages: [{ items: [{ id: 'pc', x: 0, y: 7, w: 1, h: 12 }] }] }); // 1 × 2: the drives under each other
  await wait(50);
  ok(meters.scrollHeight <= meters.clientHeight + 1, 'the meters are cut off at 1 × 2');
  load({ page: 0, grid: G(), pages: [{ items: [{ id: 'pc', x: 0, y: 7, w: 2, h: 12 }] }] }); // 2 × 2
  await wait(50);
  ok(getComputedStyle(list).display !== 'none', `no process list at ${size('pc').height}px`);
  ok(meters.scrollHeight <= meters.clientHeight + 1, 'the process list overflows when it shows');
}, once);

test('The month fits the calendar card, the device lists scroll, and a card under the Settings button keeps clear of it', () => {
  load(null);
  const cal = card('calendar');
  ok(cal.scrollHeight <= cal.clientHeight + 1, `the calendar is cut off: ${cal.scrollHeight}px in ${cal.clientHeight}px`);
  eq(getComputedStyle(card('pc').querySelector('.meters')).overflowY, 'auto', 'This PC list');
  load({ page: 0, grid: G(), pages: [{ items: [{ id: 'calendar', x: COLS() - 2, y: 0, w: 2, h: 12 }] }] });
  ok(card('calendar').classList.contains('by-gear'), 'calendar in the top-right corner not kept clear of the Settings button');
}, once);

test('Landscape: a new page keeps the clock and date too', () => {
  still();
  load(null);
  const items = Object.entries(placed()).filter(([id, i]) => id !== 'server' && !i.hidden).map(([id, i]) => ({ id, ...i, ...(id === 'pc' ? { w: 2 } : {}) }));
  load({ page: 0, grid: G(), pages: [{ items }] }); // full: no room for the server
  editing(true);
  $('catalog').querySelector('button[data-widget="server"]').click();
  eq(shown(), ['clock', 'date', 'server'], 'cards on the new page');
  card('server').querySelector('.card-hide').click();
  editing(false);
}, () => once() && !tall());

test('The keyboard: arrows move a focused card, Shift + arrows step through its sizes, a step that does not fit is refused', () => {
  still();
  load(saved({ clock: TALL.clock, date: TALL.date, greeting: TALL.greeting, plans: { x: 0, y: 7, w: 1, h: 12 } }));
  editing(true);
  const c = card('plans');
  eq(c.tabIndex, 0, 'card focusable in layout mode');
  const key = (k, shiftKey = false) => c.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true }));
  key('ArrowDown', true);
  eq([placed().plans.w, placed().plans.h], [2, 12], 'next size');
  eq(lastSent('saveLayout').pages[0].items.find((i) => i.id === 'plans').w, 2, 'saved');
  key('ArrowDown', true);
  eq([placed().plans.w, placed().plans.h], [2, 24], 'largest');
  key('ArrowUp', true);
  eq([placed().plans.w, placed().plans.h], [2, 12], 'back');
  key('ArrowDown');
  eq(placed().plans.y, 13, 'moved down a block');
  for (let i = 0; i < 80; i++) key('ArrowDown'); // past the screen
  eq(placed().plans.y, 1 + Math.floor((ROWS() - 12 - 1) / 6) * 6, 'stops at the last block');
  key('ArrowDown', true); // 4 blocks no longer fit
  eq(placed().plans.h, 12, 'grew past the screen');
  checkFits();
  load(null);
  editing(false);
  eq(c.tabIndex, -1, 'card out of the tab order on the wallpaper');
}, once);

test('The open catalog covers no card: the cards keep below the banner', async () => {
  editing(true);
  $('addCard').click();
  await wait(100); // the banner's ResizeObserver, then the grid's
  const bottom = $('editBanner').getBoundingClientRect().bottom;
  const top = Math.min(...[...grid.querySelectorAll('.card:not([hidden])')].map((c) => c.getBoundingClientRect().top));
  ok(top >= bottom, `a card at ${top}px is under the banner (to ${bottom}px)`);
  $('addCard').click();
  editing(false);
});

test('The catalog says what each card is for and offers its sizes', () => {
  twoPages(1);
  editing(true);
  const hydration = $('catalog').querySelector('button[data-widget="hydration"]:not(.catalog-size)');
  eq(hydration.querySelector('small').textContent, 'Water today against a goal', 'description');
  eq(hydration.getAttribute('aria-label'), 'Add Hydration', 'name');
  const sizes = [...$('catalog').querySelectorAll('.catalog-size[data-widget="hydration"]')];
  eq(sizes.map((b) => b.textContent), ['1×1', '1×2', '2×2'], 'sizes');
  eq(sizes.map((b) => b.classList.contains('usual')), [false, true, false], 'usual size');
  eq($('catalog').querySelector('.catalog-card:has([data-widget="date"]) .catalog-sizes').textContent, 'free size', 'date');
  editing(false);
}, () => once() && tall());

test('A size picked in the catalog is the size the card comes in', () => {
  twoPages(1);
  editing(true);
  const from = sent.length;
  $('catalog').querySelector('.catalog-size[data-widget="hydration"][data-size="2x2"]').click();
  ok(!card('hydration').hidden, 'hydration not added');
  eq([placed().hydration.w, placed().hydration.h], [2, 2 * BLOCK], 'hydration size');
  ok(saves(from).length > 0, 'not saved');
  checkFits();
  editing(false);
}, () => once() && tall());

test('The first time there are pages, a hint says how to turn them; only once', () => {
  localStorage.removeItem('verti.pageHint');
  $('pageHint').hidden = true; // shown by an earlier test's pages
  load(null);
  ok($('pageHint').hidden, 'hint with one page');
  twoPages();
  ok(!$('pageHint').hidden, 'no hint with two pages');
  $('pageHint').hidden = true;
  load(null);
  twoPages();
  ok($('pageHint').hidden, 'hint again');
}, () => once() && tall());

test("Cards that don't fit even at their smallest go onto a new page, not off the screen", () => {
  still();
  // One column of 11 cards at their smallest (66 rows) on a screen of 61.
  const stack = ['today', 'todo', 'plans', 'diet', 'photos', 'pc', 'server', 'hydration', 'subscriptions', 'finance', 'astrology'];
  const full = [{ id: 'date', x: 1, y: 0, w: 2, h: 2 }, ...stack.map((id, n) => ({ id, x: 0, y: n * 6, w: 1, h: 6 }))];
  load({ page: 0, grid: G(), pages: [{ items: full }] });
  for (const c of grid.querySelectorAll('.card:not([hidden])')) ok(c.getBoundingClientRect().bottom <= innerHeight, `${c.dataset.widget} off the screen`);
  eq(dots().length, 2, 'pages');
  // Verti starts on the page it was on, though a spilled page now comes before it; a spilled page keeps the date.
  load({ page: 1, grid: G(), pages: [{ items: full }, { items: [{ id: 'music', x: 0, y: 0, w: 2, h: 12 }] }] });
  eq([dots().length, current()], [3, 2], 'page on screen');
  ok(!card('music').hidden, 'not on the page it was on');
  load({ page: 0, grid: G(), pages: [{ items: full }] });
  dots()[1].click();
  ok(!card('date').hidden && card('today').hidden, 'spilled page without the date');
}, () => once() && tall());
