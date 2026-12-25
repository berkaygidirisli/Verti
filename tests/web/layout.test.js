// Layout (js/layout.js): loading saved layouts, card sizes, the grid, snapping, the catalog, pages, dragging, resizing.
import { test, host, sent, lastSent, eq, ok, wait, tall, english, gridNow, $ } from './harness.js';
import { PRESETS, bestScale, pagesNow, showPage } from '/js/layout.js';

const grid = document.querySelector('.grid');
const card = (id) => grid.querySelector(`.card[data-widget="${id}"]`);
const MORE = ['hydration', 'subscriptions', 'finance', 'diet', 'astrology'];
const IDS = ['clock', 'calendar', 'today', 'week', 'todo', 'plans', 'music', 'photos', 'pc', 'server', ...MORE];
const BLOCK = 6; // rows in a block
// The grid: the columns and blocks whose tiles come closest to 232 × 168 CSS px (layout.js, gridFor).
const COLS = () => gridNow().cols;
const ROWS = () => gridNow().rows;
const G = () => ({ cols: COLS(), rows: ROWS(), row: Math.round((grid.clientHeight / (3 * ROWS() - 2)) * 100) / 100 }); // as saveLayout has it
const once = () => english(); // layout doesn't depend on the language: skip the Turkish run

// An arrangement of every card on a 1080 × 1920 screen at 100% (4 columns, 60 rows: 10 blocks), as the owner might save it.
const TALL = {
  clock: { x: 0, y: 0, w: 2, h: 12 }, calendar: { x: 2, y: 0, w: 2, h: 12 }, today: { x: 0, y: 12, w: 1, h: 12 },
  week: { x: 0, y: 24, w: 4, h: 6 }, todo: { x: 1, y: 12, w: 1, h: 12 }, plans: { x: 2, y: 12, w: 1, h: 12 },
  music: { x: 0, y: 30, w: 2, h: 12 }, photos: { x: 2, y: 30, w: 2, h: 12 }, pc: { x: 3, y: 12, w: 1, h: 12 },
  server: { x: 0, y: 42, w: 1, h: 12 }, hydration: { x: 1, y: 42, w: 1, h: 12 }, subscriptions: { x: 2, y: 42, w: 1, h: 12 },
  finance: { x: 3, y: 42, w: 1, h: 12 }, diet: { x: 0, y: 54, w: 1, h: 6 }, astrology: { x: 1, y: 54, w: 1, h: 6 },
};
// The default layout on that screen: page 1 is the day (the clock with the Agenda beside it, the week, to-do and
// calendar, music, photos and goals), filled to the last tile; page 2 the trackers and machines.
const DEFAULT_TALL = [{
  clock: { x: 0, y: 0, w: 2, h: 12 }, today: { x: 2, y: 0, w: 2, h: 12 }, week: { x: 0, y: 12, w: 4, h: 12 },
  todo: { x: 0, y: 24, w: 2, h: 12 }, calendar: { x: 2, y: 24, w: 2, h: 18 }, music: { x: 0, y: 36, w: 2, h: 12 }, photos: { x: 2, y: 42, w: 2, h: 18 },
  plans: { x: 0, y: 48, w: 2, h: 12 },
}, {
  hydration: { x: 0, y: 0, w: 2, h: 12 }, diet: { x: 2, y: 0, w: 2, h: 18 }, pc: { x: 0, y: 12, w: 2, h: 12 },
  server: { x: 2, y: 18, w: 2, h: 18 }, subscriptions: { x: 0, y: 24, w: 2, h: 12 }, finance: { x: 0, y: 36, w: 2, h: 18 }, astrology: { x: 2, y: 36, w: 2, h: 18 },
}];
// The owner's portrait layout as saved before the grid followed the page (4 columns, 64 rows: no `grid` in the file),
// with the clock, date and greeting as they were before the clock card.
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
    if (!c.style.gridColumn) continue; // never placed (a card from before)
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
    ok(isSize(id, i), `${id} is ${i.w} × ${i.h}, not one of its sizes`);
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

test('Default layout: every card on a page at one of its sizes, none overlapping, filling the rows', () => {
  still(); // no page slide: the next test would measure cards on their way
  load(null);
  const all = pagesNow().pages;
  eq([...new Set(all.flat())].sort(), [...IDS].sort(), 'cards on the pages (none left in the catalog)');
  all.forEach((_, n) => {
    showPage(n);
    const p = placed();
    checkFits(p);
    if (n > 0) return;
    const bottom = Math.max(...Object.values(p).filter((i) => !i.hidden).map((i) => i.y + i.h));
    // Room left at the bottom of page 1 only on a screen bigger than every card at its largest.
    ok(ROWS() - bottom < BLOCK || all.length === 1, `${ROWS() - bottom} empty rows at the bottom of page 1 of ${all.length}`);
  });
  showPage(0);
}, once);

test('Default portrait layout', () => {
  still();
  load(null);
  eq([COLS(), ROWS()], [4, 60], 'grid');
  const sorted = (o) => Object.fromEntries(Object.entries(o).filter(([, i]) => !i.hidden).sort(([a], [b]) => a.localeCompare(b)));
  eq(sorted(placed()), sorted(DEFAULT_TALL[0]), 'page 1');
  showPage(1);
  eq(sorted(placed()), sorted(DEFAULT_TALL[1]), 'page 2');
  showPage(0);
  // The blocks stretch so the last one ends at the bottom of the grid: the tiles and cards fill the screen.
  // In the grid's own pixels (offsets): the cards' load animation moves them on screen for a moment.
  const last = Object.entries(DEFAULT_TALL[0]).find(([, i]) => i.y + i.h === 60)[0];
  const end = card(last).offsetTop + card(last).offsetHeight;
  ok(Math.abs(end - grid.clientHeight) < 1.5, `last block ends ${grid.clientHeight - end}px above the bottom`);
}, () => once() && tall());

test('A layout from before (no grid in the file) comes onto this grid: every card kept, at one of its sizes', () => {
  still();
  load({ page: 0, pages: [{ items: list(OLD_TALL) }] });
  checkFits();
  const on = new Set(pagesShown().flat());
  for (const id of Object.keys(OLD_TALL).filter((id) => !['date', 'greeting'].includes(id))) ok(on.has(id), `${id} lost`);
  const p = placed();
  eq([p.calendar.x, p.week.x, p.week.w, p.photos.x], [0, 0, 4, 2], 'columns');
}, () => once() && tall());

test('A layout from before the clock card: the clock, date and greeting become one clock card where they were', () => {
  still();
  load({ page: 0, grid: G(), pages: [
    { items: [{ id: 'clock', x: 0, y: 0, w: 2, h: 5 }, { id: 'date', x: 0, y: 5, w: 2, h: 2 }, { id: 'greeting', x: 2, y: 5, w: 2, h: 2 }, { id: 'calendar', x: 0, y: 7, w: 2, h: 12 }] },
    { items: [{ id: 'greeting', x: 2, y: 0, w: 2, h: 3 }, { id: 'music', x: 0, y: 7, w: 2, h: 12 }] },
  ] });
  checkFits();
  const p = placed();
  eq([p.clock, p.calendar], [{ x: 0, y: 0, w: 2, h: 6 }, { x: 0, y: 6, w: 2, h: 12 }], 'page 1');
  eq([card('date'), card('greeting')], [null, null], 'date and greeting cards');
  dots()[1].click();
  eq([placed().clock, placed().music.y], [{ x: 2, y: 0, w: 2, h: 6 }, 6], 'page 2: the greeting alone became a clock');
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

test('A layout per screen setup: arranged on another grid, each grid gets its own back, with the same cards', async () => {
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
  // Removed on the 3-column grid, so gone on this one too: the cards follow the arrangement saved last.
  const wide = { ...TALL, server: { ...TALL.server, hidden: true } };
  eq(placed(), wide, 'the 4-column arrangement after going back');
  load(s); // as at start, on the 4-column grid
  eq(placed(), wide, 'the 4-column arrangement from the file');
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
  const few = { clock: TALL.clock, calendar: { ...TALL.calendar, y: 24 } };
  load(saved(few));
  eq(placed().calendar.y, 24, 'calendar row with snapping off');
  const from = sent.length;
  host('settings', { snapCards: true });
  eq(placed().calendar.y, 0, 'calendar row with snapping on');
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
  card('photos').querySelector('.card-hide').click();
  ok(card('photos').hidden, 'photos still shown');
  eq(lastSent('saveLayout').pages[0].items.map((i) => i.id).sort(), on.filter((id) => id !== 'photos').sort(), 'saved page');
  ok(!$('catalog').querySelector('button[data-widget="calendar"]'), 'a card on the page is in the catalog');
  const back = $('catalog').querySelector('button[data-widget="photos"]');
  ok(back, 'photos not in the catalog');
  back.click();
  ok(!card('photos').hidden, 'photos not back');
  checkFits();
  editing(false);
}, once);

test('Drag a card into free space', () => {
  load(saved(TALL, ['server']));
  editing(true);
  const from = sent.length;
  drag(card('hydration').querySelector('.grip'), -colStep(), 0);
  eq(placed().hydration.x, 0, 'hydration column');
  eq(saves(from).at(-1)?.pages[0].items.find((i) => i.id === 'hydration').x, 0, 'saved hydration column');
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
  load(saved({ clock: { x: 0, y: 0, w: 1, h: 6 }, plans: { x: 0, y: 12, w: 1, h: 12 } }));
  editing(true);
  drag(card('clock').querySelector('.resize-handle'), 2000, 2000);
  eq([placed().clock.w, placed().clock.h], [2, 12], 'clock at its largest');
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
  // The tiles fill the grid: the last row of them ends at its bottom.
  const last = tiles.lastElementChild;
  const end = tiles.offsetTop + last.offsetTop + last.offsetHeight;
  ok(Math.abs(end - grid.clientHeight) < 1.5, `the last tile ends ${grid.clientHeight - end}px above the bottom`);
  editing(false);
}, once);

test('A size change glides and shows the new size; not without animations', () => {
  load(saved({ clock: { x: 0, y: 0, w: 2, h: 6 }, plans: { x: 0, y: 6, w: 1, h: 12 } }));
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
  load(saved({ clock: { x: 0, y: 0, w: 2, h: 6 }, plans: { x: 0, y: 9, w: 1, h: 12 }, calendar: { x: 1, y: 7, w: 1, h: 12 } }));
  editing(true);
  // In the grid's own pixels (offsets): the cards' load animation moves them on screen for a moment.
  const box = grid.querySelector('.grid-tiles');
  const tiles = [...box.children].map((s) => ({ top: box.offsetTop + s.offsetTop, left: box.offsetLeft + s.offsetLeft }));
  for (const id of ['plans', 'calendar']) {
    const z = card(id).currentCSSZoom ?? 1; // a card's offsets are in its own zoom (--tile-zoom)
    const r = { top: card(id).offsetTop * z, left: card(id).offsetLeft * z };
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

test('The clock card: 1 × 1 the time, 2 × 1 the date beside it, 2 × 2 the date, greeting and Next; held anywhere', () => {
  const shows = (id) => getComputedStyle($(id)).display !== 'none' && $(id).getBoundingClientRect().height > 0;
  const at = (w, h, more = {}) => load(saved({ clock: { x: 0, y: 0, w, h }, ...more }));
  at(1, 6);
  eq(['clockTime', 'clockWeekday', 'date', 'greeting'].map(shows), [true, false, false, false], '1 × 1');
  at(2, 6);
  eq(['clockTime', 'clockWeekday', 'clockDate', 'date', 'greeting'].map(shows), [true, true, true, false, false], '2 × 1');
  host('todos', { items: [{ id: 'due', text: 'Call', done: false, remind: '2000-01-01T09:00', repeat: 'none', snooze: null }] });
  at(2, 12);
  eq(['clockTime', 'date', 'greeting', 'next'].map(shows), [true, true, true, true], '2 × 2');
  const big = parseFloat(getComputedStyle($('clock')).fontSize);
  at(2, 12, { today: { x: 2, y: 0, w: 1, h: 12 } });
  eq([shows('next'), shows('agendaNow'), $('agendaNow').textContent], [false, true, 'Due: Call'], 'Next on the Agenda on the same page, not on the clock');
  ok(parseFloat(getComputedStyle($('clock')).fontSize) > big, 'the time grows without the Next line');
  host('todos', { items: [] });
  // The time fits its card at every size, at 24 and 12 hours.
  for (const clock24 of [true, false]) {
    host('settings', { clock24 });
    for (const [w, h] of [[1, 6], [2, 6], [2, 12]]) {
      at(w, h);
      const c = card('clock').getBoundingClientRect(), tm = $('clock').getBoundingClientRect();
      ok(tm.left >= c.left && tm.right <= c.right && tm.top >= c.top && tm.bottom <= c.bottom, `the time spills out of ${w} × ${h / 6} at ${clock24 ? 24 : 12} hours`);
    }
  }
  host('settings', { clock24: true });
  // Moved by a press anywhere on it.
  at(1, 6, { plans: { x: 2, y: 0, w: 1, h: 6 } });
  editing(true);
  drag($('clockTime'), colStep(), 0);
  eq(placed().clock.x, 1, 'clock moved');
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
  { id: 'clock', x: 0, y: 0, w: 2, h: 6 }, { id: 'music', x: 0, y: 6, w: 2, h: 12 }] }] });
/** Page turns without the slide, so a test sees the new page at once (the harness turns animations back on). */
const still = () => host('settings', { animations: false });
/** The wheel over Verti as wallpaper at CSS pixel (x, y), as the host sends it. */
const wheel = (x, y, delta, horizontal = false) => host('wheel', { x: x * devicePixelRatio, y: y * devicePixelRatio, delta, horizontal });

test('A card with no room on the page makes a new page; removing its last card removes the page', () => {
  still();
  load(saved(TALL, ['server'], { hydration: { x: 0, w: 2 } })); // full: no room for the server
  ok($('pageDots').hidden, 'dots with one page');
  editing(true);
  $('catalog').querySelector('button[data-widget="server"]').click();
  eq(shown(), ['clock', 'server'], 'cards on the new page: the clock comes along');
  eq([$('bannerNote').hidden, $('bannerNote').textContent], [false, 'Added on a new page (2)'], 'banner note');
  eq([dots().length, current()], [2, 1], 'dots');
  ok(!document.querySelector('.page-edge.prev').hidden && document.querySelector('.page-edge.next').hidden, 'edge buttons');
  const s = lastSent('saveLayout');
  eq([s.page, s.pages.length, s.pages[1].items.map((i) => i.id).sort()], [1, 2, ['clock', 'server']], 'saved pages');
  card('server').querySelector('.card-hide').click();
  eq([lastSent('saveLayout').page, lastSent('saveLayout').pages.length], [0, 1], 'saved after removing');
  ok($('pageDots').hidden && !card('calendar').hidden, 'not back on page 1');
  editing(false);
}, () => once() && tall());

test('Saved pages: the page on screen comes back, a card is on one page only, empty pages go', () => {
  still();
  load({ page: 1, grid: G(), pages: [{ items: list(TALL, ['music']) }, { items: [] }, { items: [{ id: 'music', x: 0, y: 6, w: 2, h: 12 }, { id: 'calendar', x: 2, y: 6, w: 2, h: 12 }, { id: 'clock', x: 0, y: 0, w: 2, h: 6 }] }] });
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
  wheel(r.left + r.width / 2, r.top + r.height / 2, 120); // up, over the clock (nothing to scroll: like empty space)
  eq(current(), 0, 'page after the wheel over the clock');
  await wait(350);
  const c = card('calendar').getBoundingClientRect();
  wheel(c.left + c.width / 2, c.top + c.height / 2, -120);
  eq(current(), 0, 'page after the wheel over a card');
  wheel(c.left + c.width / 2, c.top + c.height / 2, 120, true); // sideways (a touchpad swipe) over a card
  eq(current(), 1, 'page after a sideways swipe');
  await wait(350);
}, () => once() && tall());
test('A touchpad scrolls on the wallpaper: its small wheel steps add up, notches glide', async () => {
  load(saved({ clock: TALL.clock, todo: { x: 0, y: 12, w: 1, h: 12 } }));
  host('todos', { items: Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, text: `Task ${i}`, done: false })) });
  const list = $('todoList');
  ok(list.scrollHeight - list.clientHeight > 120, 'list too short to test');
  list.scrollTop = 0;
  const r = list.children[1].getBoundingClientRect();
  for (let i = 0; i < 40; i++) {
    wheel(r.left + 30, r.top + r.height / 2, -3); // 2.5 px each, as a precision touchpad sends them
    await wait(8);
  }
  ok(Math.abs(list.scrollTop - 100) <= 2, `scrolled ${list.scrollTop} px, not 100`);
  wheel(r.left + 30, r.top + r.height / 2, 120); // a mouse wheel notch back up
  await wait(600);
  ok(list.scrollTop <= 2, `at ${list.scrollTop} px after a notch up`);
  host('todos', { items: [] });
}, () => once() && tall());

test('The to-do card has no 1 × 1; at its smallest the wheel goes through the list', async () => {
  eq(PRESETS.todo.sizes[0], [1, 2], 'smallest to-do size');
  load(saved({ clock: TALL.clock, todo: { x: 0, y: 12, w: 1, h: 6 } })); // a layout saved with the old 1 × 1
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
  // Only the button is drawn; the strip around it (the pointer's room to reach it) stays clear.
  eq(getComputedStyle(document.querySelector('.page-edge.next')).backgroundColor, 'rgba(0, 0, 0, 0)', 'next-page strip background');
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
  // Music and the clock are on this page, the rest of the first cards on page 1; the v2 cards are on none.
  // No "+ New card" and no "My cards": custom cards are left out of 2.0 (features.js; custom.test.js has them on).
  eq(listed, ['hydration', 'diet', 'subscriptions', 'finance', 'astrology'], 'listed');
  ok(!$('catalog').querySelector('.catalog-new'), '+ New card is offered');
  eq([...$('catalog').querySelectorAll('b')].map((b) => b.textContent), ['Health', 'Money', 'Personal'], 'categories');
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
  // A block stretches (up to a sixth) so the blocks fill the screen: that much more room may be left.
  ok(empty() <= 40 + (size('pc').height - 160), `${Math.round(empty())}px under the last meter at the smallest size`);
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

test('Landscape: a new page keeps the clock too', () => {
  still();
  load(null);
  // Page 1 of the default layout, its free tiles taken by page 2's cards at 1 × 1: full, no room for the server.
  const items = Object.entries(placed()).filter(([, i]) => !i.hidden).map(([id, i]) => ({ id, ...i }));
  const taken = (x, y) => items.some((i) => x >= i.x && x < i.x + i.w && y >= i.y && y < i.y + i.h);
  const small = ['pc', 'hydration', 'subscriptions', 'finance', 'astrology', 'diet'];
  for (let y = 0; y < ROWS(); y += BLOCK) for (let x = 0; x < COLS(); x++) if (!taken(x, y) && small.length) items.push({ id: small.shift(), x, y, w: 1, h: BLOCK });
  for (let y = 0; y < ROWS(); y += BLOCK) for (let x = 0; x < COLS(); x++) if (!taken(x, y)) return; // a screen with room to spare
  load({ page: 0, grid: G(), pages: [{ items }] });
  editing(true);
  $('catalog').querySelector('button[data-widget="server"]').click();
  eq(shown(), ['clock', 'server'], 'cards on the new page');
  card('server').querySelector('.card-hide').click();
  editing(false);
}, () => once() && !tall());

test('The keyboard: arrows move a focused card, Shift + arrows step through its sizes, a step that does not fit is refused', () => {
  still();
  load(saved({ clock: { x: 0, y: 0, w: 2, h: 6 }, plans: { x: 0, y: 6, w: 1, h: 12 } }));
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
  eq(placed().plans.y, 12, 'moved down a block');
  for (let i = 0; i < 80; i++) key('ArrowDown'); // past the screen
  eq(placed().plans.y, ROWS() - 12, 'stops at the last block');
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
  // The banner's ResizeObserver, then the grid's: each comes with a drawn frame, so wait for them (up to 2 s) instead
  // of a fixed time, which a busy PC overran.
  let bottom, top;
  for (let i = 0; i < 40; i++) {
    await wait(50);
    bottom = $('editBanner').getBoundingClientRect().bottom;
    top = Math.min(...[...grid.querySelectorAll('.card:not([hidden])')].map((c) => c.getBoundingClientRect().top));
    if (top >= bottom) break;
  }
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
  load(saved(TALL));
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
  // One column of 11 cards at their smallest (66 rows) on a screen of 60.
  const stack = ['today', 'todo', 'plans', 'diet', 'photos', 'pc', 'server', 'hydration', 'subscriptions', 'finance', 'astrology'];
  const full = [{ id: 'clock', x: 1, y: 0, w: 2, h: 6 }, ...stack.map((id, n) => ({ id, x: 0, y: n * 6, w: 1, h: 6 }))];
  load({ page: 0, grid: G(), pages: [{ items: full }] });
  for (const c of grid.querySelectorAll('.card:not([hidden])')) ok(c.getBoundingClientRect().bottom <= innerHeight, `${c.dataset.widget} off the screen`);
  eq(dots().length, 2, 'pages');
  // Verti starts on the page it was on, though a spilled page now comes before it; a spilled page keeps the clock.
  load({ page: 1, grid: G(), pages: [{ items: full }, { items: [{ id: 'music', x: 0, y: 0, w: 2, h: 12 }] }] });
  eq([dots().length, current()], [3, 2], 'page on screen');
  ok(!card('music').hidden, 'not on the page it was on');
  load({ page: 0, grid: G(), pages: [{ items: full }] });
  dots()[1].click();
  ok(!card('clock').hidden && card('today').hidden, 'spilled page without the clock');
}, () => once() && tall());

// Owner, 2026-12-21: a 1 × 1 card can't scroll, so its "+N more" brings it forward with the whole list, over its
// neighbours, and nothing in the layout moves.
test('"+N more" on a 1 × 1 card brings it forward over its neighbours; a press elsewhere puts it back', async () => {
  if (COLS() < 2 || ROWS() < 18) return;
  const subs = ['A', 'B', 'C', 'D'].map((name, i) => ({ id: 's' + i, name, price: 10, currency: 'TRY', period: 'month', start: '2026-01-0' + (i + 1) }));
  host('subscriptions', { items: subs });
  load({ page: 0, grid: G(), pages: [{ items: [{ id: 'subscriptions', x: COLS() - 1, y: 6, w: 1, h: 6 }, { id: 'pc', x: COLS() - 2, y: 6, w: 1, h: 6 }, { id: 'hydration', x: COLS() - 1, y: 12, w: 1, h: 6 }] }] });
  await wait(50);
  const where = (id) => [card(id).style.gridColumn, card(id).style.gridRow].join(' | ');
  const before = ['subscriptions', 'pc', 'hydration'].map(where);
  const more = card('subscriptions').querySelector('.list-more:not([hidden])');
  ok(/^\+3 /.test(more?.textContent ?? ''), `the line: ${more?.textContent}`);
  const count = sent.length;
  more.click();
  await wait(50);
  const c = card('subscriptions');
  ok(c.classList.contains('popped') && c.dataset.cols === '2' && c.dataset.blocks === '2', `forward at 2 × 2: ${c.dataset.cols} × ${c.dataset.blocks}`);
  const box = c.getBoundingClientRect();
  ok(box.right <= grid.getBoundingClientRect().right + 1 && box.left >= grid.getBoundingClientRect().left - 1, 'on the screen');
  const pc = card('pc').getBoundingClientRect();
  ok(box.left < pc.right && pc.left < box.right && +getComputedStyle(c).zIndex > 0, 'over its neighbour');
  eq(['pc', 'hydration'].map(where), before.slice(1), 'the other cards stay');
  eq(c.querySelectorAll('#subsList > li').length, 4, 'the whole list');
  ok(getComputedStyle($('subsList')).display !== 'none', 'the list shows');
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  await wait(50);
  ok(!c.classList.contains('popped') && c.dataset.blocks === '1', 'back at 1 × 1');
  eq(['subscriptions', 'pc', 'hydration'].map(where), before, 'everything where it was');
  ok(!sent.slice(count).some((m) => m.type === 'saveLayout'), 'the layout was saved');
  load(null);
});

test('A card added on one Size is there on the others, though their arrangements are older', async () => {
  // The owner's landscape file: last saved at 5 columns, with arrangements kept for 6 and 8. This PC was added on the
  // 8-column grid (Size 70%) after the other two were made, and Plans removed there.
  const file = { page: 0, grid: { cols: 5, rows: 18, row: 12.48 }, pages: [
    { items: [{ id: 'clock', x: 3, y: 0, w: 2, h: 6 }, { id: 'calendar', x: 4, y: 6, w: 1, h: 12 }, { id: 'todo', x: 3, y: 6, w: 1, h: 12 }] },
    { items: [{ id: 'clock', x: 3, y: 0, w: 2, h: 6 }, { id: 'today', x: 0, y: 0, w: 1, h: 12 }, { id: 'plans', x: 1, y: 0, w: 1, h: 12 }] },
  ], others: [{ page: 0, grid: { cols: 6, rows: 24, row: 10.1 }, pages: [{ items: [
    { id: 'clock', x: 4, y: 0, w: 2, h: 6 }, { id: 'calendar', x: 5, y: 6, w: 1, h: 12 }, { id: 'today', x: 5, y: 18, w: 1, h: 6 },
    { id: 'todo', x: 4, y: 6, w: 1, h: 12 }, { id: 'plans', x: 4, y: 18, w: 1, h: 6 },
  ] }] }] };
  const last = { page: 0, grid: { cols: 8, rows: 36, row: 10.36 }, pages: [{ items: [
    { id: 'clock', x: 6, y: 0, w: 2, h: 6 }, { id: 'calendar', x: 6, y: 6, w: 1, h: 12 }, { id: 'today', x: 6, y: 18, w: 1, h: 6 },
    { id: 'todo', x: 5, y: 0, w: 1, h: 12 }, { id: 'pc', x: 7, y: 6, w: 1, h: 12 },
  ] }], others: [{ ...file, others: undefined }, ...file.others] };
  const want = ['calendar', 'pc', 'today', 'todo'];
  try {
    // 80%, 100% and 125% of the 70% grid: 6 columns × 24 rows (kept), 5 × 18 (kept), 4 × 18 (fitted).
    for (const [w, h] of [[1460, 760], [1300, 620], [1000, 620]]) {
      Object.assign(grid.style, { maxWidth: `${w}px`, maxHeight: `${h}px` });
      await wait(100);
      load(last);
      const on = pagesNow().pages;
      const where = `at ${COLS()} columns × ${ROWS()} rows`;
      eq(on.flat().filter((id) => id !== 'clock').sort(), want, `cards on the pages ${where}`);
      for (let n = 0; n < on.length; n++) {
        showPage(n);
        try { checkFits(); } catch (e) { throw new Error(`${e.message} on page ${n + 1} ${where}`); }
      }
      showPage(0);
    }
  } finally {
    Object.assign(grid.style, { maxWidth: '', maxHeight: '' });
    await wait(500); // the page turns' slides end
  }
}, () => once() && !tall());
