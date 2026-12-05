// Layout (js/layout.js): loading saved layouts, size limits, fixed rows, snapping, hiding, dragging, resizing.
import { test, host, sent, lastSent, eq, ok, tall, english, $ } from './harness.js';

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

const load = (items) => host('layout', { items });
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
  for (const id of IDS) ok(!card(id).hidden || $('hiddenWidgets').querySelector(`[data-widget="${id}"]`), `${id} is neither shown nor on the shelf`);
}, once);

test('A card new in this version goes into free space, or onto the shelf when there is none', () => {
  // The saved layout has no server card: its spot is free, so it goes there.
  const saved = Object.entries(TALL).filter(([id]) => id !== 'server').map(([id, i]) => ({ id, ...i }));
  load(saved);
  ok(!card('server').hidden, 'server not placed in the free space');
  checkFits();
  // Here This PC fills that row: no room, so it waits on the banner's shelf, and the rest stays as saved.
  load(saved.map((i) => (i.id === 'pc' ? { ...i, w: 4 } : i)));
  ok(card('server').hidden && $('hiddenWidgets').querySelector('[data-widget="server"]'), 'server not on the shelf of a full layout');
  eq(placed().pc, { x: 0, y: 53, w: 4, h: 11 }, 'This PC');
}, () => once() && tall());

test('A card saved too small grows to its smallest size', () => {
  load([{ id: 'calendar', x: 0, y: 7, w: 1, h: 1 }, { id: 'music', x: 1, y: 7, w: 1, h: 1 }]);
  checkFits();
  ok(size('calendar').width >= 299 && size('calendar').height >= 299, `calendar is ${size('calendar').width} × ${size('calendar').height}`);
  ok(size('music').width >= 399 && size('music').height >= 319, `music is ${size('music').width} × ${size('music').height}`);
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

test('Hide a card with its ×, bring it back from the banner', () => {
  load(null);
  editing(true);
  card('server').querySelector('.card-hide').click();
  ok(card('server').hidden, 'server still shown');
  ok(lastSent('saveLayout').items.find((i) => i.id === 'server').hidden, 'saved without hidden: true');
  const back = $('hiddenWidgets').querySelector('button[data-widget="server"]');
  ok(back && !back.disabled, 'no button to bring it back');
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
  eq(saves(from).at(-1)?.items.find((i) => i.id === 'pc').x, 2, 'saved pc column');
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
  const saved = lastSent('saveLayout').items.find((i) => i.id === 'clock');
  eq([saved.align, saved.valign], ['center', 'bottom'], 'saved alignment');
  editing(false);
}, once);
