// Layout (js/layout.js): loading saved layouts, size limits, fixed rows, snapping, the catalog, pages, dragging, resizing.
import { test, host, sent, lastSent, eq, ok, wait, tall, english, $ } from './harness.js';

const grid = document.querySelector('.grid');
const card = (id) => grid.querySelector(`.card[data-widget="${id}"]`);
const IDS = ['clock', 'date', 'greeting', 'calendar', 'today', 'week', 'todo', 'plans', 'music', 'photos', 'pc', 'server'];
const ROWS = () => (tall() ? 64 : 37); // the height of each orientation's default layout
const once = () => english(); // layout doesn't depend on the language: skip the Turkish run

// The owner's portrait layout (chosen 2026-12-05).
const TALL = {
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

/** Every shown card inside the 4 columns and the screen's rows, and no two overlapping. */
function checkFits(p = placed()) {
  const shown = Object.entries(p).filter(([, i]) => !i.hidden);
  for (const [id, i] of shown) {
    ok(i.x >= 0 && i.x + i.w <= 4, `${id} is outside the columns`);
    ok(i.y >= 0 && i.y + i.h <= ROWS(), `${id} runs past the bottom (row ${i.y + i.h} of ${ROWS()})`);
  }
  for (const [a, i] of shown) {
    for (const [b, j] of shown) {
      if (a < b && i.x < j.x + j.w && j.x < i.x + i.w && i.y < j.y + j.h && j.y < i.y + i.h) throw new Error(`${a} overlaps ${b}`);
    }
  }
}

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
const colStep = () => {
  const gap = parseFloat(getComputedStyle(grid).columnGap);
  return (grid.clientWidth - 3 * gap) / 4 + gap;
};
const rowStep = () => parseFloat(getComputedStyle(grid).gridAutoRows) + parseFloat(getComputedStyle(grid).rowGap);

test('Default layout: every card on screen, none overlapping, filling the rows', () => {
  load(null);
  const p = placed();
  checkFits(p);
  eq(Math.max(...Object.values(p).map((i) => i.y + i.h)), ROWS(), 'bottom row');
}, once);

test("Default portrait layout is the owner's", () => {
  load(null);
  eq(placed(), TALL, 'layout');
}, () => once() && tall());

test('A v1.0 layout (no clock, date, greeting items) gets them on top, the cards below', () => {
  const old = Object.entries(TALL).filter(([id]) => !['clock', 'date', 'greeting'].includes(id)).map(([id, i]) => ({ id, ...i, y: i.y - 7 }));
  load(old);
  eq(placed(), TALL, 'layout');
}, () => once() && tall());

test('Bad numbers and unknown cards in a saved layout are fixed', () => {
  load([{ id: 'calendar', x: -3, y: 'a', w: 9, h: null }, { id: 'nope', x: 0, y: 0, w: 1, h: 1 }, {}, null]);
  checkFits();
  ok(!grid.querySelector('[data-widget="nope"]'), 'an unknown card was added');
  ok(!card('calendar').hidden, 'calendar missing');
  for (const id of IDS) ok(!card(id).hidden || $('catalog').querySelector(`[data-widget="${id}"]`), `${id} is neither shown nor in the catalog`);
}, once);

test('A card new in this version goes into free space, or stays in the catalog when there is none', () => {
  // The saved layout has no server card: its spot is free, so it goes there.
  const saved = Object.entries(TALL).filter(([id]) => id !== 'server').map(([id, i]) => ({ id, ...i }));
  load(saved);
  ok(!card('server').hidden, 'server not placed in the free space');
  checkFits();
  // Here This PC fills that row: no room, so it waits in the catalog, and the rest stays as saved.
  load(saved.map((i) => (i.id === 'pc' ? { ...i, w: 4 } : i)));
  ok(card('server').hidden && $('catalog').querySelector('[data-widget="server"]'), 'server not in the catalog of a full layout');
  eq(placed().pc, { x: 0, y: 53, w: 4, h: 11 }, 'This PC');
}, () => once() && tall());

test('A card saved too small grows to its smallest size', () => {
  load([{ id: 'calendar', x: 0, y: 7, w: 1, h: 1 }, { id: 'music', x: 1, y: 7, w: 1, h: 1 }]);
  checkFits();
  ok(size('calendar').width >= 299 && size('calendar').height >= 299, `calendar is ${size('calendar').width} × ${size('calendar').height}`);
  ok(size('music').width >= 399 && size('music').height >= 299, `music is ${size('music').width} × ${size('music').height}`);
}, once);

test('A layout taller than the screen is fitted to it', () => {
  const cols = tall() ? 2 : 4; // the smallest sizes fit side by side, not in two columns of a wide screen
  load(IDS.map((id, i) => ({ id, x: (i % cols) * (4 / cols), y: i * 20, w: 4 / cols, h: 20 })));
  checkFits();
}, once);

test('Snapping off: a card stays where it was put; turning snapping on packs the cards without saving', () => {
  const gap = { ...TALL, pc: { ...TALL.pc, y: 55, h: 9 }, server: { ...TALL.server, y: 55, h: 9 } };
  load(Object.entries(gap).map(([id, i]) => ({ id, ...i })));
  eq(placed().pc.y, 55, 'pc row with snapping off');
  const from = sent.length;
  host('settings', { snapCards: true });
  eq(placed().pc.y, 53, 'pc row with snapping on');
  eq(saves(from).length, 0, 'layouts saved');
  host('settings', { snapCards: false });
}, () => once() && tall());

test("Snapping on at start-up doesn't overwrite the saved layout", () => {
  // As at start: the default layout is on screen, then the settings arrive, then the saved layout.
  const from = sent.length;
  load(null);
  host('settings', { snapCards: true });
  load(Object.entries(TALL).map(([id, i]) => ({ id, ...i })));
  eq(saves(from).length, 0, 'layouts saved');
  host('settings', { snapCards: false });
}, once);

test('Remove a card with its ×, add it back from the catalog', () => {
  load(null);
  editing(true);
  card('server').querySelector('.card-hide').click();
  ok(card('server').hidden, 'server still shown');
  eq(lastSent('saveLayout').pages[0].items.map((i) => i.id).sort(), IDS.filter((id) => id !== 'server').sort(), 'saved page');
  ok(!$('catalog').querySelector('button[data-widget="calendar"]'), 'a card on the page is in the catalog');
  const back = $('catalog').querySelector('button[data-widget="server"]');
  ok(back, 'server not in the catalog');
  back.click();
  ok(!card('server').hidden, 'server not back');
  checkFits();
  ok(size('server').height >= 199, 'server came back smaller than its smallest size');
  editing(false);
}, once);

test('Drag a card into free space', () => {
  load(Object.entries(TALL).map(([id, i]) => ({ id, ...i, hidden: id === 'server' })));
  editing(true);
  const from = sent.length;
  drag(card('pc').querySelector('.grip'), colStep() * 2, 0);
  eq(placed().pc.x, 2, 'pc column');
  eq(saves(from).at(-1)?.pages[0].items.find((i) => i.id === 'pc').x, 2, 'saved pc column');
  checkFits();
  editing(false);
}, () => once() && tall());

test("A drop that doesn't fit is refused, and the hint says so", () => {
  load(null);
  const before = placed();
  editing(true);
  drag(card('calendar').querySelector('.grip'), 0, rowStep() * 6, { release: false });
  ok(grid.querySelector('.drop-hint.blocked'), "the hint didn't show it doesn't fit");
  card('calendar').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, button: 0, buttons: 0 }));
  eq(placed(), before, 'layout after the drop');
  editing(false);
}, () => once() && tall());

test('Resizing stops at the largest and smallest size', () => {
  load(null);
  editing(true);
  drag(card('clock').querySelector('.resize-handle'), 0, 2000);
  ok(size('clock').height <= 260 + rowStep() * 3, `clock grew to ${size('clock').height}px`);
  drag(card('calendar').querySelector('.resize-handle'), -2000, -2000);
  ok(size('calendar').height >= 299 && size('calendar').width >= 299, `calendar shrank to ${size('calendar').width} × ${size('calendar').height}`);
  checkFits();
  editing(false);
}, once);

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
  const saved = lastSent('saveLayout').pages[0].items.find((i) => i.id === 'clock');
  eq([saved.align, saved.valign], ['center', 'bottom'], 'saved alignment');
  editing(false);
}, once);

// ---------- Pages ----------

const tallList = (skip = []) => Object.entries(TALL).filter(([id]) => !skip.includes(id)).map(([id, i]) => ({ id, ...i }));
const shown = () => IDS.filter((id) => !card(id).hidden);
const dots = () => [...$('pageDots').querySelectorAll('button')];
const current = () => dots().findIndex((b) => b.getAttribute('aria-current') === 'page');
/** Two pages: page 1 the owner's layout without music, page 2 the clock and music. */
const twoPages = (page = 0) => load({ page, pages: [{ items: tallList(['music']) }, { items: [
  { id: 'clock', x: 0, y: 0, w: 2, h: 5 }, { id: 'music', x: 0, y: 7, w: 2, h: 12 }] }] });
/** The wheel over Verti as wallpaper at CSS pixel (x, y), as the host sends it. */
/** Page turns without the slide, so a test sees the new page at once (the harness turns animations back on). */
const still = () => host('settings', { animations: false });
const wheel = (x, y, delta, horizontal = false) => host('wheel', { x: x * devicePixelRatio, y: y * devicePixelRatio, delta, horizontal });

test('A card with no room on the page makes a new page; removing its last card removes the page', () => {
  still();
  load(tallList(['server']).map((i) => (i.id === 'pc' ? { ...i, w: 4 } : i))); // full: no room for the server
  ok($('pageDots').hidden, 'dots with one page');
  editing(true);
  $('catalog').querySelector('button[data-widget="server"]').click();
  eq(shown(), ['clock', 'date', 'server'], 'cards on the new page: the clock and date come along');
  eq([$('bannerNote').hidden, $('bannerNote').textContent], [false, 'Added on a new page (2)'], 'banner note');
  eq([dots().length, current()], [2, 1], 'dots');
  ok(!document.querySelector('.page-edge.prev').hidden && document.querySelector('.page-edge.next').hidden, 'edge buttons');
  const saved = lastSent('saveLayout');
  eq([saved.page, saved.pages.length, saved.pages[1].items.map((i) => i.id).sort()], [1, 2, ['clock', 'date', 'server']], 'saved pages');
  card('server').querySelector('.card-hide').click();
  eq([lastSent('saveLayout').page, lastSent('saveLayout').pages.length], [0, 1], 'saved after removing');
  ok($('pageDots').hidden && !card('calendar').hidden, 'not back on page 1');
  editing(false);
}, () => once() && tall());

test('Saved pages: the page on screen comes back, a card is on one page only, empty pages go', () => {
  still();
  load({ page: 1, pages: [{ items: tallList(['music']) }, { items: [] }, { items: [{ id: 'music', x: 0, y: 7, w: 2, h: 12 }, { id: 'calendar', x: 2, y: 7, w: 2, h: 13 }, { id: 'clock', x: 0, y: 0, w: 2, h: 5 }] }] });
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
  const listed = [...$('catalog').querySelectorAll('button')].map((b) => b.dataset.widget);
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

test('This PC at its smallest is its meters with no empty space below, and shows its processes once they fit', async () => {
  host('stats', {
    machine: 'TEST', cpu: 4, cpuTemp: null, gpu: { name: 'GPU', load: 0, temp: 41 }, ram: { usedGb: 11.7, totalGb: 31.7 },
    disks: [{ name: 'C:', usedGb: 386, totalGb: 954 }], processes: [{ name: 'a', cpu: 3 }, { name: 'b', cpu: 2 }, { name: 'c', cpu: 1 }],
  });
  const pc = card('pc');
  const meters = pc.querySelector('.meters');
  const list = pc.querySelector('.item-list');
  const empty = () => pc.getBoundingClientRect().bottom - Math.max(...[...pc.querySelectorAll('.meter')].map((m) => m.getBoundingClientRect().bottom));
  load([{ id: 'pc', x: 0, y: 7, w: 2, h: 1 }]); // grows to its smallest
  await wait(50);
  ok(size('pc').height <= 230, `This PC's smallest height is ${size('pc').height}px`);
  ok(meters.scrollHeight <= meters.clientHeight + 1, 'the meters are cut off at the smallest size');
  ok(empty() <= 40, `${Math.round(empty())}px under the last meter at the smallest size`);
  eq(getComputedStyle(list).display, 'none', 'the process list shown in a short card');
  load([{ id: 'pc', x: 0, y: 7, w: 2, h: tall() ? 15 : 22 }]); // about 380px
  await wait(50);
  ok(getComputedStyle(list).display !== 'none', `no process list at ${size('pc').height}px`);
  ok(meters.scrollHeight <= meters.clientHeight + 1, 'the process list overflows when it shows');
  host('layout', { saved: null });
}, once);

test('The month fits the calendar card, the device lists scroll, and a card under the Settings button keeps clear of it', () => {
  host('layout', { saved: null });
  const cal = card('calendar');
  ok(cal.scrollHeight <= cal.clientHeight + 1, `the calendar is cut off: ${cal.scrollHeight}px in ${cal.clientHeight}px`);
  eq(getComputedStyle(card('pc').querySelector('.meters')).overflowY, 'auto', 'This PC list');
  load({ page: 0, pages: [{ items: [{ id: 'calendar', x: 2, y: 0, w: 2, h: 13 }] }] });
  ok(card('calendar').classList.contains('by-gear'), 'calendar in the top-right corner not kept clear of the Settings button');
  host('layout', { saved: null });
}, once);

test('Landscape: a new page keeps the clock and date too', () => {
  still();
  load(null);
  const items = Object.entries(placed()).filter(([id]) => id !== 'server').map(([id, i]) => ({ id, ...i, ...(id === 'pc' ? { w: 2 } : {}) }));
  load({ page: 0, pages: [{ items }] }); // full: no room for the server
  editing(true);
  $('catalog').querySelector('button[data-widget="server"]').click();
  eq(Object.entries(placed()).filter(([, i]) => !i.hidden).map(([id]) => id), ['clock', 'date', 'server'], 'cards on the new page');
  card('server').querySelector('.card-hide').click();
  editing(false);
}, () => once() && !tall());

test('The keyboard: arrows move a focused card, Shift + arrows resize it, a step that does not fit is refused', () => {
  still();
  load(null);
  editing(true);
  card('pc').querySelector('.card-hide').click(); // room below the to-do's column
  const c = card('todo');
  eq(c.tabIndex, 0, 'card focusable in layout mode');
  const key = (k, shiftKey = false) => c.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true }));
  const start = placed().todo;
  key('ArrowDown', true);
  eq(placed().todo.h, start.h + 1, 'taller');
  eq(lastSent('saveLayout').pages[0].items.find((i) => i.id === 'todo').h, start.h + 1, 'saved');
  key('ArrowUp', true);
  eq(placed().todo.h, start.h, 'back');
  for (let i = 0; i < 80; i++) key('ArrowDown', true); // past the screen
  checkFits();
  ok(placed().todo.h < start.h + 80, 'grew past the screen');
  load(null);
  editing(false);
  eq(c.tabIndex, -1, 'card out of the tab order on the wallpaper');
}, () => once() && tall());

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

test('The catalog says what each card is for and how wide it comes in', () => {
  twoPages(1);
  editing(true);
  const hydration = $('catalog').querySelector('button[data-widget="hydration"]');
  eq(hydration.querySelector('small').textContent, 'Water today against a goal, half width', 'description');
  eq(hydration.getAttribute('aria-label'), 'Add Hydration', 'name');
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
  // Saved on a bigger screen: grown to their smallest, the cards run past the bottom.
  const full = [
    { id: 'date', x: 0, y: 0, w: 2, h: 1 }, { id: 'greeting', x: 2, y: 0, w: 1, h: 1 }, { id: 'calendar', x: 3, y: 0, w: 1, h: 25 },
    { id: 'pc', x: 0, y: 1, w: 1, h: 15 }, { id: 'todo', x: 1, y: 1, w: 2, h: 30 }, { id: 'hydration', x: 0, y: 16, w: 1, h: 19 },
    { id: 'today', x: 1, y: 31, w: 3, h: 16 }, { id: 'photos', x: 0, y: 47, w: 3, h: 7 },
  ];
  load({ page: 0, pages: [{ items: full }] });
  for (const c of grid.querySelectorAll('.card:not([hidden])')) ok(c.getBoundingClientRect().bottom <= innerHeight, `${c.dataset.widget} off the screen`);
  eq(dots().length, 2, 'pages');
  // Verti starts on the page it was on, though a spilled page now comes before it; a spilled page keeps the date.
  load({ page: 1, pages: [{ items: full }, { items: [{ id: 'music', x: 0, y: 0, w: 2, h: 12 }] }] });
  eq([dots().length, current()], [3, 2], 'page on screen');
  ok(!card('music').hidden, 'not on the page it was on');
  load({ page: 0, pages: [{ items: full }] });
  dots()[1].click();
  ok(!card('date').hidden && card('calendar').hidden, 'spilled page without the date');
}, () => once() && tall());
