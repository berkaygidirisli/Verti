// Custom cards: cards the owner makes. Each is a recipe, never code: a name and one of Verti's views, which this file
// draws for every size: progress (a number a day against a goal), streak (a tick a day), chart (a number logged, as a
// line over 30 days), countdown (the days to a date, or since one) and terminal (what a command on this PC writes: the
// host runs it, and only once the owner said yes to that exact command in a window of Windows; this page can ask for
// the question, never answer it) and animation (one of Verti's braille animations, drawn here by js/braille.js). Hosted: recipes and a number per card and day in
// SQLite (Services/CustomCardStore.cs). In a plain browser: localStorage.
// One kind is code: app, a card the assistant built. It is not drawn here: it runs in its box (js/box.js), and this
// file only gives it its place, its name and its sizes. The form can rename, resize and delete it, not make one.
// Layout mode's "Add card" has "+ New card" (the form below, with a live preview) and a pencil on each custom card.
import * as bridge from '../bridge.js';
import { setFill } from '../fill.js';
import { t, num, locale } from '../i18n.js';
import { dayKey } from './calendar.js';
import { defineTools } from '../tools.js';
import { customCards } from '../features.js';
import { BRAILLE, brailleFrame } from '../braille.js';
import { mountBox, updateBox, unmountBox } from '../box.js';
import { assistantModel } from '../assistant.js';
import { registerCard, unregisterCard, refreshLayout, addCard, onAPage } from '../layout.js';

const KEY = 'verti.custom';
const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => t(d));
const $ = (id) => document.getElementById(id);
const ICONS = {
  undo: '<svg class="btn-icon" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
  check: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 12 10 17 19 7"/></svg>',
};
// Each view: its name and what it is for (the form), the sizes it is drawn in ([columns, blocks], smallest first), and
// its card's markup, which `render` fills. No recipe text ever goes into markup: names and units are set as text.
const VIEWS = {
  progress: {
    name: t('Progress'), about: t('A number a day against a goal, with a quick add button'), sizes: [[1, 1], [1, 2], [2, 2]],
    head: `<button type="button" class="btn quiet compact" data-act="undo" hidden>${ICONS.undo}<span></span></button><button type="button" class="btn small" data-act="add"></button>`,
    body: '<div class="hydration-today"><div class="meter-row"><span class="meter-value" data-is="value"></span><span class="muted" data-is="left"></span></div>'
      + '<div class="meter-track"><div class="meter-fill"></div></div></div><div class="hydration-week" data-is="week"></div><p class="muted hydration-total" data-is="total"></p>',
  },
  streak: {
    name: t('Streak'), about: t('A tick a day, and how many days in a row'), sizes: [[1, 1], [1, 2]],
    head: `<button type="button" class="btn small custom-tick" data-act="tick" aria-pressed="false">${ICONS.check}</button>`,
    body: '<div class="streak-days" data-is="days"></div><p class="muted" data-is="line"></p>'
      + '<div class="streak-stats"><div class="meter-row"><span></span><span class="meter-value" data-is="best"></span></div><div class="meter-row"><span></span><span class="meter-value" data-is="month"></span></div></div>',
  },
  chart: {
    name: t('Chart'), about: t('A number you log, as a line over the last 30 days'), sizes: [[1, 1], [2, 1], [2, 2]],
    head: '<button type="button" class="btn small" data-act="log"></button>',
    body: '<div class="custom-figure"><span class="custom-number" data-is="value"></span> <span class="muted" data-is="unit"></span><p class="muted" data-is="left"></p></div>'
      + '<div class="custom-chart" data-is="chart" role="img"><svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><polyline/></svg><span class="custom-point"></span></div><p class="muted" data-is="total"></p>',
  },
  countdown: {
    name: t('Countdown'), about: t('The days to a date, or since one'), sizes: [[1, 1], [2, 1]],
    head: '',
    body: '<div class="custom-figure"><span class="custom-number" data-is="value"></span> <span class="muted" data-is="unit"></span><p class="muted" data-is="left"></p></div>',
  },
  terminal: {
    name: t('Command'), about: t('What a command on this PC writes: a log, or a picture made of text'), sizes: [],
    head: '<button type="button" class="btn small" data-act="rerun" hidden></button>',
    body: '<div class="term-ask" data-is="ask"><p class="muted" data-is="why"></p><code data-is="command"></code><button type="button" class="btn small" data-act="allow"></button></div>'
      + '<div class="term" data-is="screen"><pre data-is="out"></pre></div><p class="muted" data-is="left"></p>',
  },
  animation: {
    name: t('Animation'), about: t('A moving picture made of braille dots, drawn by Verti'), sizes: [],
    head: '',
    body: '<div class="term anim" data-is="screen" role="img"><pre aria-hidden="true"></pre></div>',
  },
  app: {
    name: t('Built by the assistant'), about: t('A card the assistant built. It runs in a closed box and reaches nothing outside it.'), sizes: [], made: true,
    head: '',
    body: '',
  },
};
// The animations' names as the form lists them (js/braille.js has the styles).
const ANIMATIONS = {
  braille: t('Braille'), orbit: t('Orbit'), breathe: t('Breathe'), snake: t('Snake'), fillsweep: t('Fill sweep'), diagswipe: t('Diagonal swipe'),
  scan: t('Scan'), pulse: t('Pulse'), cascade: t('Cascade'), columns: t('Columns'), scanline: t('Scan line'), checkerboard: t('Checkerboard'),
  rain: t('Rain'), sparkle: t('Sparkle'), waverows: t('Wave rows'), helix: t('Helix'), braillewave: t('Braille wave'), dna: t('DNA'),
};
/** A card that comes in every size up to the largest its recipe names, and is added at that size. */
const anySize = (item) => ['terminal', 'animation', 'app'].includes(item.view);
/** The sizes a card comes in; a command or animation card: every size up to the largest its recipe names. */
const sizesOf = (item) => (!anySize(item) ? VIEWS[item.view].sizes
  : Array.from({ length: item.cols * item.blocks }, (_, i) => [1 + (i % item.cols), 1 + Math.floor(i / item.cols)]));

let items = []; // the recipes, each with its `days` (date → number)
const cards = new Map(); // recipe id → its card
const boxed = new Map(); // app card id → its box (js/box.js)
const outputs = new Map(); // command card id → { text, running, exit }: what its command wrote (`commandOutput`)
const undone = new Map(); // recipe id → { day, before: [the day's numbers before each + of this session] }
let adding = null; // the recipe the form just made: its card goes onto the page once it is here

const round = (n) => Math.round(n * 100) / 100;
/** The day `n` days from today (noon, so a clock change can't move it). */
function dayAt(n) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d;
}
const valueAt = (item, n) => item.days[dayKey(dayAt(n))] ?? 0;
const mondayOffset = () => -((new Date().getDay() + 6) % 7);
const amount = (item, n) => (item.unit ? `${num(n, 2)} ${item.unit}` : num(n, 2));
const shortDate = (d) => d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });

/** A streak's runs: the days in a row up to today (or yesterday, while today isn't ticked yet) and the longest run kept. */
function runs(item) {
  let now = 0;
  for (let n = valueAt(item, 0) ? 0 : -1; valueAt(item, n); n--) now++;
  let [best, run, before] = [0, 0, null];
  for (const key of Object.keys(item.days).sort()) {
    const day = new Date(`${key}T12:00`);
    run = before && Math.round((day - before) / 86_400_000) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    before = day;
  }
  return { now, best };
}
/** A countdown's days from today to its date (negative: since). */
const daysTo = (item) => Math.round((new Date(`${item.date}T12:00`) - dayAt(0)) / 86_400_000);

// ---------- Drawing ----------

function build(item) {
  const card = document.createElement('article');
  card.className = 'card custom-card';
  Object.assign(card.dataset, { widget: `custom-${item.id}`, view: item.view });
  card.innerHTML = `<header class="card-head"><h2></h2><span class="head-end">${VIEWS[item.view].head}</span></header><div class="custom-body">${VIEWS[item.view].body}</div>`;
  if (item.view === 'terminal' && item.id !== 'preview') {
    new MutationObserver(tellShown).observe(card, { attributes: true, attributeFilter: ['hidden'] }); // on or off the page on screen
    new ResizeObserver(() => fitScreen(card)).observe(card.querySelector('.term'));
  }
  if (item.view === 'app') card.box = mountBox(card, card.querySelector('.custom-body'), item, (data) => send('saveCardData', { id: item.id, data }), () => onAPage(card.dataset.widget));
  if (item.view === 'animation') new ResizeObserver(() => drawAnimation(card)).observe(card.querySelector('.term'));
  return card;
}

const DRAW = {
  progress(card, item, is) {
    const today = valueAt(item, 0);
    is('value').textContent = t('{0} of {1}', num(today, 2), amount(item, item.goal));
    is('left').textContent = today >= item.goal ? t('Target reached') : t('{0} to go', amount(item, round(item.goal - today)));
    setFill(card.querySelector('.meter-fill'), (today / item.goal) * 100);
    const add = card.querySelector('[data-act="add"]');
    add.textContent = `+${num(item.step, 2)}`;
    add.setAttribute('aria-label', t('Add {0}', amount(item, item.step)));
    const undo = card.querySelector('[data-act="undo"]');
    undo.hidden = !(undone.get(item.id)?.day === dayKey(dayAt(0)) && undone.get(item.id).before.length);
    undo.querySelector('span').textContent = t('Undo');
    const week = [0, 1, 2, 3, 4, 5, 6].map((i) => valueAt(item, mondayOffset() + i));
    const top = Math.max(item.goal, ...week);
    is('week').replaceChildren(...week.map((v, i) => {
      const day = dayAt(mondayOffset() + i);
      const col = Object.assign(document.createElement('div'), { className: 'hydration-day' });
      col.classList.toggle('today', i === -mondayOffset());
      col.classList.toggle('reached', v >= item.goal);
      col.setAttribute('role', 'img');
      col.setAttribute('aria-label', `${day.toLocaleDateString(locale, { weekday: 'long' })}: ${amount(item, v)}`);
      col.innerHTML = '<span class="hydration-bar"><span></span></span><span class="hydration-dow"></span>';
      col.querySelector('.hydration-bar > span').style.transform = `scaleY(${v / top})`;
      col.querySelector('.hydration-dow').textContent = DOW[i];
      return col;
    }));
    is('total').textContent = t('This week: {0}', amount(item, round(week.reduce((a, b) => a + b, 0))));
  },

  streak(card, item, is) {
    const tick = card.querySelector('[data-act="tick"]');
    tick.setAttribute('aria-pressed', String(valueAt(item, 0) > 0));
    tick.setAttribute('aria-label', t('Done today'));
    // Five weeks of days, Monday first, the last row this week; a 1-block card shows only that row (app.css).
    const first = mondayOffset() - 28;
    const days = Array.from({ length: 35 }, (_, i) => first + i);
    is('days').replaceChildren(...DOW.map((d) => Object.assign(document.createElement('span'), { className: 'streak-dow', textContent: d })), ...days.map((n) => {
      const dot = Object.assign(document.createElement('span'), { className: 'streak-dot' });
      dot.classList.toggle('on', valueAt(item, n) > 0);
      dot.classList.toggle('today', n === 0);
      dot.classList.toggle('later', n > 0);
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', `${dayAt(n).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}: ${valueAt(item, n) > 0 ? t('done') : t('not done')}`);
      return dot;
    }));
    const { now, best } = runs(item);
    const count = (list) => list.filter((n) => valueAt(item, n) > 0).length;
    is('line').textContent = t('{0} this week · {1} in a row', count(days.slice(28)), now);
    is('best').previousElementSibling.textContent = t('Longest run');
    is('best').textContent = t('{0} days', best);
    is('month').previousElementSibling.textContent = t('Last 5 weeks');
    is('month').textContent = t('{0} days', count(days));
  },

  chart(card, item, is) {
    card.querySelector('[data-act="log"]').textContent = `+ ${t('Today')}`;
    card.querySelector('[data-act="log"]').setAttribute('aria-label', t("Log today's number"));
    // The numbers of the last 30 days, oldest first: [days ago (0 = today), number].
    const points = Array.from({ length: 30 }, (_, i) => i - 29).filter((n) => valueAt(item, n) > 0).map((n) => [n, valueAt(item, n)]);
    const last = points.at(-1);
    const before = points.at(-2);
    is('value').textContent = last ? num(last[1], 2) : '–';
    is('unit').textContent = item.unit;
    const change = before && round(last[1] - before[1]);
    // Today's number against the one before it; without one today, when the last was.
    is('left').textContent = !last ? t('Nothing logged in the last 30 days')
      : last[0] < 0 ? t('Last logged {0}', shortDate(dayAt(last[0])))
        : before ? t('{0} since {1}', `${change > 0 ? '+' : ''}${num(change, 2)}`, shortDate(dayAt(before[0]))) : t('Today');
    const chart = is('chart');
    chart.classList.toggle('empty', points.length < 2);
    if (points.length < 2) return void (is('total').textContent = t('Log a number on two days to see the line'));
    const values = points.map(([, v]) => v);
    const [low, high] = [Math.min(...values), Math.max(...values)];
    // 30 days across, the lowest number at the foot and the highest at the top (a flat line runs through the middle).
    const at = ([n, v]) => [((n + 29) / 29) * 100, high === low ? 20 : 37 - ((v - low) / (high - low)) * 34];
    chart.querySelector('polyline').setAttribute('points', points.map((p) => at(p).map((c) => round(c)).join(',')).join(' '));
    const [x, y] = at(last);
    Object.assign(chart.querySelector('.custom-point').style, { left: `${x}%`, top: `${(y / 40) * 100}%` });
    chart.setAttribute('aria-label', t('{0} over the last 30 days: from {1} to {2}', item.name, amount(item, points[0][1]), amount(item, last[1])));
    is('total').textContent = t('Lowest {0} · Highest {1}', amount(item, low), amount(item, high));
  },

  countdown(card, item, is) {
    const n = daysTo(item);
    const date = new Date(`${item.date}T12:00`);
    is('value').textContent = n === 0 ? t('Today') : num(Math.abs(n), 0);
    is('unit').textContent = n === 0 ? '' : Math.abs(n) === 1 ? t('day') : t('days');
    // The weekday too where the card is wide (app.css shows one of the two).
    const long = date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const short = date.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
    const say = (text) => (n === 0 ? text : n > 0 ? t('until {0}', text) : t('since {0}', text));
    is('left').replaceChildren(Object.assign(document.createElement('span'), { className: 'when-wide', textContent: say(long) }),
      Object.assign(document.createElement('span'), { className: 'when-narrow', textContent: say(short) }));
  },
};

/** A log shows its newest lines; a picture made of text is drawn as large as its card allows (measured at 10 px, then scaled). */
function fitScreen(card) {
  const pre = card.querySelector('.term pre');
  const box = pre.parentElement;
  if (card.dataset.fit !== 'art' || !pre.textContent) {
    pre.style.removeProperty('font-size');
    box.scrollTop = box.scrollHeight;
    return;
  }
  pre.style.fontSize = '10px';
  const size = 10 * Math.min(box.clientWidth / pre.scrollWidth, box.clientHeight / pre.scrollHeight);
  pre.style.fontSize = `${Math.max(2, Math.min(64, Math.floor(size * 10) / 10))}px`;
}

DRAW.terminal = (card, item, is) => {
  const out = outputs.get(item.id);
  card.dataset.fit = item.fit;
  // Not allowed on this PC (yet, or its command changed): the whole command, and a button that asks the host to ask.
  card.querySelector('[data-is="ask"]').hidden = item.allowed;
  card.querySelector('[data-is="screen"]').hidden = !item.allowed;
  is('why').textContent = t('This card runs a command on this PC. It waits for your OK.');
  is('command').textContent = item.command;
  card.querySelector('[data-act="allow"]').textContent = t('Allow…');
  const text = (out?.text ?? '').replace(/\s+$/, '');
  card.querySelector('[data-is="out"]').textContent = text;
  const status = !item.allowed ? '' : !out ? t('Starting…') : out.exit ? t('Ended with code {0}', out.exit) : !text && !out.running ? t('It wrote nothing') : '';
  is('left').textContent = status;
  is('left').hidden = !status;
  const rerun = card.querySelector('[data-act="rerun"]');
  rerun.textContent = t('Run again');
  rerun.hidden = !(item.allowed && out && !out.running && item.every === 0); // one that repeats starts again by itself
  fitScreen(card);
};

// ---------- Animations ----------
// One clock for every animation card: about 10 pictures a second, only for cards on screen, and none while animations
// are off (the setting, reduce motion when followed) or a fullscreen app runs: then each card keeps one still picture.

let tick = 40; // the still picture's place in the animation: far enough in that every style has something to show
const stillNow = () => document.hidden || ['no-anim', 'paused'].some((c) => document.body.classList.contains(c))
  || (document.body.classList.contains('follow-rm') && matchMedia('(prefers-reduced-motion: reduce)').matches);

/** Draws the card's animation at the clock's tick, as many braille characters as fill its room. `fresh`: only if the room changed. */
function drawAnimation(card, fresh = false) {
  const box = card.querySelector('.term');
  const pre = box.querySelector('pre');
  if (card.hidden || !box.clientWidth) return; // on another page, or not on the page yet
  // A character's size, measured once per card (the type is fixed; app.css).
  if (!card.dataset.cell) {
    pre.removeAttribute('style');
    pre.textContent = `${'\u28ff'.repeat(10)}\n${'\u28ff'.repeat(10)}`;
    if (!pre.offsetWidth) return;
    card.dataset.cell = `${pre.offsetWidth / 10} ${pre.offsetHeight / 2}`;
    delete card.dataset.drawn;
  }
  const [w, h] = card.dataset.cell.split(' ').map(Number);
  const [cols, rows] = [Math.max(1, Math.min(160, Math.floor(box.clientWidth / w))), Math.max(1, Math.min(80, Math.floor(box.clientHeight / h)))];
  const room = `${card.dataset.style} ${cols}x${rows}`;
  if (fresh && card.dataset.drawn === room) return;
  card.dataset.drawn = room;
  // Spread over what is left of the room (less than a character each way), so the picture ends at the card's edges.
  Object.assign(pre.style, { lineHeight: `${box.clientHeight / rows}px`, letterSpacing: `${box.clientWidth / cols - w}px` });
  pre.textContent = brailleFrame(card.dataset.style, tick, cols, rows, (box.clientHeight / rows / 4) / (box.clientWidth / cols / 2));
}

function animate() {
  const still = stillNow();
  if (!still) tick++;
  for (const card of document.querySelectorAll('.custom-card[data-view="animation"]')) drawAnimation(card, still);
}

DRAW.animation = (card, item) => {
  card.dataset.style = item.fit;
  const screen = card.querySelector('.term');
  screen.setAttribute('aria-label', t('{0} animation', ANIMATIONS[item.fit] ?? item.fit));
  drawAnimation(card, true);
};

DRAW.app = (card, item) => updateBox(card.box, item);

/** Tells the host which command cards are on the page on screen: only their commands run. */
let told = '';
function tellShown() {
  const ids = items.filter((i) => i.view === 'terminal' && cards.get(i.id) && !cards.get(i.id).hidden).map((i) => i.id);
  if (!bridge.isHosted || told === ids.join()) return;
  told = ids.join();
  bridge.send('showCommands', { ids });
}

function render(card, item) {
  card.querySelector('h2').textContent = item.name;
  DRAW[item.view](card, item, (name) => card.querySelector(`[data-is="${name}"]`));
}

/** The `customCards` message: cards come, change and go with their recipes. */
function show({ items: list }) {
  items = (Array.isArray(list) ? list : []).filter((i) => VIEWS[i?.view] && i.days && typeof i.days === 'object');
  let changed = false;
  let gone = false; // a card that was on a page left
  for (const [id, card] of cards) {
    if (items.some((i) => i.id === id && i.view === card.dataset.view)) continue;
    gone ||= onAPage(card.dataset.widget);
    unregisterCard(card.dataset.widget);
    if (card.box) unmountBox(card.box);
    cards.delete(id);
    outputs.delete(id);
    changed = true;
  }
  for (const item of items) {
    let card = cards.get(item.id);
    const sizes = sizesOf(item);
    changed ||= !card || card.querySelector('h2').textContent !== item.name || card.dataset.sizes !== String(sizes.length);
    if (!card) cards.set(item.id, card = build(item));
    card.dataset.sizes = sizes.length;
    // A command or animation card is added at its largest size, the others at their smallest.
    registerCard(card, { name: item.name, about: VIEWS[item.view].name, sizes, d: anySize(item) ? sizes.length - 1 : 0 });
    render(card, item);
  }
  if (changed) refreshLayout(gone);
  if (adding && cards.has(adding)) addCard(`custom-${adding}`);
  if (cards.has(adding)) adding = null;
  tellShown();
}

// ---------- Messages (in a plain browser: the same state in localStorage) ----------

const local = () => ({ items: [], ...JSON.parse(localStorage.getItem(KEY) ?? '{}') });
function send(type, data) {
  if (bridge.isHosted) return bridge.send(type, data);
  const s = local();
  const at = s.items.findIndex((i) => i.id === data.id);
  if (type === 'saveCustomCard' && at < 0) s.items.push({ ...data, days: {} });
  else if (type === 'saveCustomCard') Object.assign(s.items[at], data);
  else if (type === 'deleteCustomCard' && at >= 0) s.items.splice(at, 1);
  else if (type === 'saveCardData' && at >= 0) return void localStorage.setItem(KEY, JSON.stringify(Object.assign(s, { items: s.items.with(at, { ...s.items[at], data: JSON.parse(data.data) }) })));
  else if (type === 'logCustom' && at >= 0 && data.value) s.items[at].days[data.date] = data.value;
  else if (type === 'logCustom' && at >= 0) delete s.items[at].days[data.date];
  localStorage.setItem(KEY, JSON.stringify(s));
  show(s);
}
/** Today's number of a card. */
const log = (item, value) => send('logCustom', { id: item.id, date: dayKey(dayAt(0)), value });

/** Asks for the state again (a new day). */
export function refreshCustom() {
  if (!customCards) return;
  if (bridge.isHosted) bridge.send('getCustomCards');
  else show(local());
}

// ---------- The cards' buttons ----------

/** Adds to today's number, remembering what it was for Undo. */
function add(item, by) {
  const today = dayKey(dayAt(0));
  const now = valueAt(item, 0);
  const kept = undone.get(item.id)?.day === today ? undone.get(item.id) : { day: today, before: [] };
  kept.before.push(now);
  undone.set(item.id, kept);
  log(item, Math.min(round(now + by), 1_000_000_000));
}

function press(e) {
  const btn = e.target.closest('[data-act]');
  const item = btn && items.find((i) => `custom-${i.id}` === btn.closest('.custom-card')?.dataset.widget);
  if (!item) return;
  if (btn.dataset.act === 'add') add(item, item.step);
  if (btn.dataset.act === 'undo') log(item, undone.get(item.id)?.before.pop() ?? 0);
  if (btn.dataset.act === 'tick') log(item, valueAt(item, 0) ? 0 : 1);
  if (btn.dataset.act === 'log') openLog(item);
  if (btn.dataset.act === 'allow') send('allowCommand', { id: item.id });
  if (btn.dataset.act === 'rerun') send('runCommand', { id: item.id });
}

// A chart's number for today, typed in a small dialog (a 1-block card has no room for a field).
let logging = null;
function openLog(item) {
  logging = item;
  $('customLogTitle').textContent = item.name;
  $('customLogLabel').textContent = item.unit ? t('Today ({0})', item.unit) : t('Today');
  $('customLogValue').value = valueAt(item, 0) || '';
  $('customLogError').textContent = '';
  $('customLogDialog').showModal();
}

// ---------- The form: a new card, or a card's recipe changed ----------

let editing = null; // the recipe being changed; null = a new one
let view = 'progress';

/** The recipe the form holds, or an error text. */
function fromForm() {
  const f = $('customForm');
  const name = f.name.value.trim();
  if (!name) return t('Give the card a name.');
  const recipe = { id: editing?.id ?? crypto.randomUUID(), name, view };
  if (view === 'progress') {
    Object.assign(recipe, { goal: Number(f.goal.value), step: Number(f.step.value), unit: f.unit.value.trim() });
    if (!(recipe.goal > 0 && recipe.goal <= 1_000_000)) return t('The goal must be a number above 0.');
    if (!(recipe.step > 0 && recipe.step <= 1_000_000)) return t('The quick add must be a number above 0.');
  }
  if (view === 'chart') recipe.unit = f.chartUnit.value.trim();
  if (view === 'terminal') {
    Object.assign(recipe, { command: f.command.value.trim(), every: Number(f.every.value), fit: f.fit.value, cols: Number(f.cols.value), blocks: Number(f.blocks.value) });
    if (!recipe.command) return t('Type the command.');
  }
  if (view === 'animation') Object.assign(recipe, { fit: f.anim.value, cols: Number(f.cols.value), blocks: Number(f.blocks.value) });
  if (view === 'app') Object.assign(recipe, { cols: Number(f.cols.value), blocks: Number(f.blocks.value) }); // its code stays as it is (the host keeps it)
  if (view === 'countdown') {
    recipe.date = f.date.value;
    if (Number.isNaN(new Date(`${recipe.date}T12:00`).getTime())) return t('Choose a date.');
  }
  return recipe;
}

// The preview: the card as it will be, at its smallest size, with a few days of sample numbers.
function preview() {
  const made = fromForm();
  const recipe = typeof made === 'string' ? { id: 'preview', name: $('customForm').name.value.trim() || t('New card'), view, goal: 20, step: 5, unit: '', date: dayKey(dayAt(30)) } : made;
  const sample = { progress: (n) => (n === 0 ? recipe.goal * 0.6 : recipe.goal * [1, 0.5, 0.8, 1, 0.3, 1, 0.7][(-n) % 7]), streak: (n) => (n % 3 === -2 ? 0 : 1), chart: (n) => 60 + n * 0.4 + (n % 4), countdown: () => 0, terminal: () => 0, animation: () => 0, app: () => 0 }[view];
  const days = Object.fromEntries(Array.from({ length: 30 }, (_, i) => -i).map((n) => [dayKey(dayAt(n)), round(sample(n))]).filter(([, v]) => v > 0));
  if (view === 'app') return void $('customPreview').replaceChildren(); // it is on the page already, and a second copy would run beside it
  const card = build({ ...recipe, id: 'preview' });
  Object.assign(card.dataset, { cols: 1, blocks: 1 });
  card.inert = true; // a picture of the card: its buttons do nothing here
  outputs.set('preview', { running: true, text: recipe.fit === 'art' ? ' /\\_/\\\n( o.o )\n > ^ <' : `09:00 ${t('started')}\n09:02 ${t('all quiet')}\n09:04 ${t('all quiet')}` });
  render(card, { ...recipe, id: 'preview', allowed: true, days });
  $('customPreview').replaceChildren(card);
  if (view === 'animation') drawAnimation(card); // now that it has a size
}

/** `fill`: values to put in the form over the card's own (the assistant's suggestions; the owner still presses the button). */
function openForm(item = null, fill = {}) {
  editing = item;
  view = item?.view ?? (VIEWS[fill.view] ? fill.view : 'progress');
  const f = $('customForm');
  f.reset();
  $('customDialogTitle').textContent = item ? t('Edit {0}', item.name) : t('New card');
  $('customSave').textContent = item ? t('Save') : t('Add card');
  $('customDelete').hidden = !item;
  delete $('customDelete').dataset.armed;
  $('customDelete').textContent = t('Delete');
  $('customViews').hidden = Boolean(item); // a card keeps its view: its numbers mean something else in another
  if (item) Object.assign(f.name, { value: item.name });
  if (item?.view === 'progress') for (const k of ['goal', 'step', 'unit']) f[k].value = item[k];
  if (item?.view === 'chart') f.chartUnit.value = item.unit;
  if (item?.view === 'countdown') f.date.value = item.date;
  if (item?.view === 'terminal') for (const k of ['command', 'every', 'fit', 'cols', 'blocks']) f[k].value = item[k];
  if (item?.view === 'app') ['cols', 'blocks'].forEach((k) => { f[k].value = item[k]; });
  if (item?.view === 'animation') Object.assign(f.anim, { value: item.fit }) && ['cols', 'blocks'].forEach((k) => { f[k].value = item[k]; });
  // Only what the form has a field (and, in a list, a choice) for.
  for (const [k, v] of Object.entries(fill)) {
    const field = f.elements[k === 'unit' && view === 'chart' ? 'chartUnit' : k];
    if (field && v != null && (field.tagName !== 'SELECT' || [...field.options].some((o) => o.value === String(v)))) field.value = v;
  }
  $('customError').textContent = '';
  showView();
  $('customDialog').showModal();
}

function showView() {
  for (const b of $('customViews').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  for (const el of $('customForm').querySelectorAll('[data-for]')) el.hidden = !el.dataset.for.split(' ').includes(view);
  $('customAbout').textContent = VIEWS[view].about;
  preview();
}

export function initCustom() {
  if (!customCards) return; // left out of this release: no cards, no form, nothing asked of the host
  document.querySelector('.grid').addEventListener('click', press);
  document.addEventListener('verti-new-card', () => openForm());
  document.addEventListener('verti-edit-card', (e) => {
    const item = items.find((i) => `custom-${i.id}` === e.detail);
    if (item) openForm(item);
  });

  $('customViews').replaceChildren(...Object.entries(VIEWS).filter(([, v]) => !v.made).map(([id, v]) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'pill', textContent: v.name });
    b.dataset.view = id;
    return b;
  }));
  $('customViews').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    view = b.dataset.view;
    showView();
  });
  $('customForm').anim.replaceChildren(...BRAILLE.map((id) => Object.assign(document.createElement('option'), { value: id, textContent: ANIMATIONS[id] ?? id })));
  setInterval(animate, 100);
  $('customForm').addEventListener('input', preview);
  $('customForm').addEventListener('change', preview);
  $('customForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const recipe = fromForm();
    if (typeof recipe === 'string') return void ($('customError').textContent = recipe);
    if (!editing && items.length >= 50) return void ($('customError').textContent = t('There is room for 50 custom cards.'));
    if (!editing) adding = recipe.id;
    send('saveCustomCard', recipe);
    $('customDialog').close();
  });
  $('customCancel').addEventListener('click', () => $('customDialog').close());
  // Two clicks: the card's numbers go with it.
  $('customDelete').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    if (!btn.dataset.armed) return void Object.assign(btn, { textContent: t('Delete the card and its numbers?') }).setAttribute('data-armed', '1');
    send('deleteCustomCard', { id: editing.id });
    $('customDialog').close();
  });

  $('customLogForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const value = Number($('customLogValue').value);
    if (!($('customLogValue').value.trim() && value >= 0 && value <= 1_000_000_000)) return void ($('customLogError').textContent = t('Type a number, 0 or more.'));
    log(logging, round(value));
    $('customLogDialog').close();
  });
  $('customLogCancel').addEventListener('click', () => $('customLogDialog').close());

  $('buildForm').name.addEventListener('input', (e) => { $('buildPreview').querySelector('h2').textContent = e.target.value; });
  $('buildForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('buildForm').name.value.trim();
    if (!name) return void ($('buildError').textContent = t('Give the card a name.'));
    if (!building.old && items.length >= 50) return void ($('buildError').textContent = t('There is room for 50 custom cards.'));
    const { old, code, style, cols, blocks } = building;
    const recipe = { id: old?.id ?? crypto.randomUUID(), name, view: 'app', cols, blocks, code, style };
    if (!old) adding = recipe.id;
    send('saveCustomCard', recipe);
    $('buildDialog').close();
  });
  $('buildCancel').addEventListener('click', () => $('buildDialog').close());
  $('buildDialog').addEventListener('close', closeBuild);
  if (bridge.isHosted) bridge.on('cardCode', (m) => { codeAsked.get(m?.id)?.(m); codeAsked.delete(m?.id); });

  if (bridge.isHosted) {
    bridge.on('customCards', show);
    bridge.on('commandOutput', (out) => {
      const item = items.find((i) => i.id === out?.id && i.view === 'terminal');
      if (!item) return;
      outputs.set(item.id, { text: String(out.text ?? ''), running: out.running === true, exit: Number.isInteger(out.exit) ? out.exit : null });
      render(cards.get(item.id), item);
    });
  } else show(local());
}

// ---------- A card the assistant wrote: its preview, and the owner's button ----------
// The code never comes near this page: the host keeps the draft and serves it to the preview's box (js/box.js).

let building = null; // { old, code, style, cols, blocks, box }
const TILE = [232, 168, 20]; // a tile's width and height and the gap between two, as cards are drawn for

/** Opens the preview of a built card; resolves with how it went there: { started } or { failed: why }. */
function openBuild(old, { name, code, style, cols, blocks }) {
  if (building?.box) unmountBox(building.box);
  bridge.send('previewCard', { code, style });
  const f = $('buildForm');
  f.name.value = name;
  $('buildTitle').textContent = old ? t('Change {0}', old.name) : t('New card');
  $('buildSave').textContent = old ? t('Save') : t('Add card');
  $('buildError').textContent = '';
  const model = assistantModel();
  $('buildModel').textContent = (model ? t('Written by {0}.', model) + ' ' : '') + t('A more capable model usually writes better cards. You can change it in Settings, under Assistant.');
  const card = document.createElement('article');
  card.className = 'card custom-card';
  const [w, h] = [Math.min(cols, 2), Math.min(blocks, 2)];
  Object.assign(card.dataset, { view: 'app', cols: w, blocks: h });
  Object.assign(card.style, { width: `${w * TILE[0] + (w - 1) * TILE[2]}px`, height: `${h * TILE[1] + (h - 1) * TILE[2]}px` });
  card.innerHTML = '<header class="card-head"><h2></h2></header><div class="custom-body"></div>';
  card.querySelector('h2').textContent = name;
  $('buildPreview').replaceChildren(card);
  if (!$('buildDialog').open) $('buildDialog').showModal();
  // A two-column card is wider than the dialog: shown smaller, whole.
  card.style.zoom = Math.min(1, ($('buildPreview').clientWidth - 32) / (w * TILE[0] + (w - 1) * TILE[2]));
  const box = mountBox(card, card.querySelector('.custom-body'), { id: 'preview', name, version: String(Date.now()) }, null, () => true);
  building = { old, code, style, cols, blocks, box };
  return new Promise((done) => {
    box.onState = (state, detail) => done(state === 'started' ? { started: true } : { failed: detail });
    setTimeout(() => done({}), 6000); // still loading: the owner sees how it goes
  });
}
function closeBuild() {
  if (building?.box) unmountBox(building.box);
  building = null;
  $('buildPreview').replaceChildren();
}

const codeAsked = new Map(); // card id → the answer's resolver (`cardCode`)

// ---------- The assistant's actions (js/tools.js) ----------
// The cards' own buttons: + (progress), the tick (streak) and today's number (chart), each through `log`.

const find = (name) => items.find((i) => i.name.toLocaleLowerCase(locale) === String(name).trim().toLocaleLowerCase(locale));
if (customCards) defineTools('custom', [
  {
    name: 'my_cards',
    description: "The owner's own cards (habits, goals, logged numbers, countdowns): each one's name, kind and where it stands today.",
    run: () => ({
      result: items.map((i) => ({
        name: i.name, kind: i.view,
        ...(i.view === 'progress' && { today: valueAt(i, 0), goal: i.goal, unit: i.unit }),
        ...(i.view === 'streak' && { doneToday: valueAt(i, 0) > 0, daysInARow: runs(i).now }),
        ...(i.view === 'chart' && { today: valueAt(i, 0) || null, unit: i.unit }),
        ...(i.view === 'countdown' && { date: i.date, daysLeft: daysTo(i) }),
        ...(i.view === 'animation' && { animation: i.fit }),
        ...(i.view === 'app' && { builtByAssistant: true }),
        ...(i.view === 'terminal' && { command: i.command, everySeconds: i.every, allowedByOwner: i.allowed }),
      })),
    }),
  },
  {
    name: 'my_card_log',
    description: "Log today on one of the owner's own cards: add to a progress card, tick a streak card, or set a chart card's number.",
    params: {
      card: { type: 'string', required: true, maxLength: 40, description: "The card's name, as my_cards gives it." },
      amount: { type: 'number', min: 0, max: 1000000000, description: 'Progress: how much to add (left out: its quick add). Chart: the number for today. Streak: not used.' },
    },
    run: ({ card, amount: by }) => {
      const item = find(card);
      if (!item) return { error: `There is no card named "${card}". The cards: ${items.map((i) => i.name).join(', ') || 'none'}.` };
      if (item.view === 'countdown' || anySize(item)) return { error: 'This card has nothing to log.' };
      if (item.view === 'chart' && by == null) return { error: 'Give the number for today.' };
      const before = valueAt(item, 0);
      log(item, item.view === 'streak' ? 1 : item.view === 'chart' ? round(by) : round(before + (by ?? item.step)));
      const done = item.view === 'streak' ? t('{0}: done today', item.name)
        : item.view === 'chart' ? t('{0}: {1} today', item.name, amount(item, round(by))) : t('{0}: added {1}', item.name, amount(item, by ?? item.step));
      return { done, undo: () => log(item, before) };
    },
  },
  {
    name: 'my_card_build',
    description: "Build a card that does something Verti has no card for (a timer, a dice roller, a counter, a small game, a tool), by writing it as code with the card kit (the guide's \"Building a card\" says how). Use this only when no kind of my_card_make fits. The card runs in a closed box: it cannot fetch from the web, read files or reach the rest of Verti, so never promise that. This opens a preview where the card runs; the owner reads it and presses the button, so say that the preview is open, not that the card is made. If the result says the card failed, fix the code and call this again.",
    params: {
      change: { type: 'string', maxLength: 40, description: 'To rebuild a card you built before: its name, as my_cards gives it (read its code with my_card_code first). Left out: a new card.' },
      name: { type: 'string', maxLength: 40, description: "The card's name, short, in the owner's language (required for a new card)." },
      code: { type: 'string', required: true, maxLength: 50000, description: 'card.js: a JavaScript module with export default function start(verti) { … }. No imports.' },
      style: { type: 'string', maxLength: 20000, description: "card.css: the card's own layout rules. Colors only as var(--text), var(--muted), var(--accent), var(--line), var(--soft), var(--track), var(--meter)." },
      columns: { type: 'integer', min: 1, max: 4, description: 'Its largest width in columns (default 2). It must also look right at every smaller size.' },
      blocks: { type: 'integer', min: 1, max: 4, description: 'Its largest height in blocks (default 2).' },
    },
    run: async ({ change, name, code, style = '', columns, blocks }) => {
      const old = change == null ? null : find(change);
      if (change != null && !old) return { error: `There is no card named "${change}". The cards: ${items.map((i) => i.name).join(', ') || 'none'}.` };
      if (old && old.view !== 'app') return { error: 'Only a card built with my_card_build can be rebuilt. Change other cards with my_card_make.' };
      if (!old && !name) return { error: 'A new card needs a name.' };
      if (!old && items.length >= 50) return { error: 'There is room for 50 custom cards.' };
      if (!bridge.isHosted && !window.vertiCards) return { error: 'Cards can only be built inside Verti.' };
      const how = await openBuild(old, { name: name ?? old.name, code, style, cols: columns ?? old?.cols ?? 2, blocks: blocks ?? old?.blocks ?? 2 });
      if (how.failed) return { error: `The card failed in the preview: ${how.failed}. Fix the code and call my_card_build again.` };
      return { result: `The preview is open${how.started ? ' and the card started without an error' : ''}. The owner looks at it and presses the button to ${old ? 'save the change' : 'add the card'}.` };
    },
  },
  {
    name: 'my_card_code',
    description: 'The code and style of a card you built before (my_cards marks them builtByAssistant), to change it: read it here, then call my_card_build with change and the whole new code.',
    params: { card: { type: 'string', required: true, maxLength: 40, description: "The card's name, as my_cards gives it." } },
    run: async ({ card }) => {
      const item = find(card);
      if (!item) return { error: `There is no card named "${card}". The cards: ${items.map((i) => i.name).join(', ') || 'none'}.` };
      if (item.view !== 'app') return { error: 'This card is not code: change it with my_card_make.' };
      if (!bridge.isHosted) return { error: 'Cards can only be read inside Verti.' };
      const got = await new Promise((done) => {
        codeAsked.set(item.id, done);
        bridge.send('getCardCode', { id: item.id });
        setTimeout(() => done(null), 5000);
      });
      if (typeof got?.code !== 'string') return { error: "The card's code could not be read." };
      return { result: { name: item.name, columns: item.cols, blocks: item.blocks, code: got.code, style: got.style ?? '' } };
    },
  },
  {
    name: 'my_card_make',
    description: "Make a new card of the owner's own, or change one. This opens the card's form filled in, with a preview: the owner reads it and presses the button, so say that the form is open, not that the card is made. Kinds: progress (a number a day against a goal), streak (a tick a day), chart (a logged number as a line), countdown (days to a date), animation (one of Verti's own smooth animations made of braille dots, drawn by Verti itself: always use this when asked for an animation, a terminal animation or moving ASCII art, never a command), command (shows what a command line on this PC writes, like a log or a program's output; Verti asks the owner to allow the command before it ever runs; not for animations). The new card goes into free space; the owner moves it in layout mode.",
    params: {
      change: { type: 'string', maxLength: 40, description: "To change a card: its name, as my_cards gives it. Left out: a new card." },
      name: { type: 'string', maxLength: 40, description: "The card's name (required for a new card)." },
      kind: { type: 'string', enum: ['progress', 'streak', 'chart', 'countdown', 'animation', 'command'], description: "A new card's kind (a card keeps its kind)." },
      goal: { type: 'number', min: 0.01, max: 1000000, description: 'Progress: the daily goal.' },
      quick_add: { type: 'number', min: 0.01, max: 1000000, description: 'Progress: how much its + button adds.' },
      unit: { type: 'string', maxLength: 12, description: 'Progress and chart: the unit, like pages or kg.' },
      date: { type: 'string', description: 'Countdown: the date, YYYY-MM-DD.' },
      animation: { type: 'string', enum: BRAILLE, description: 'Animation: which one. rain, helix, dna, orbit, pulse and braillewave fill a large card well.' },
      command: { type: 'string', maxLength: 2000, description: 'Command: one command line for cmd.exe on Windows (PowerShell through powershell -NoProfile -Command "…"). Only what reads or shows things; nothing that deletes, installs or changes the PC. It must print plain text lines. Write & as it is, never &amp;. In PowerShell, Invoke-RestMethod on an RSS or Atom feed already returns the items, so headlines are (Invoke-RestMethod \'URL\') | Select-Object -First 10 -ExpandProperty title (there is no .rss.channel.item); on a JSON address it returns the object.' },
      every_seconds: { type: 'integer', enum: [0, 5, 30, 60, 300, 3600], description: 'Command: run it again this long after it ends; 0 for one that keeps running (a log that follows).' },
      show_as: { type: 'string', enum: ['log', 'art'], description: 'Command: log keeps the newest lines readable; art shrinks a picture made of text to fit.' },
    },
    run: ({ change, name, kind, goal, quick_add: step, unit, date, command, every_seconds: every, show_as: fit, animation: anim }) => {
      const item = change == null ? null : find(change);
      if (change != null && !item) return { error: `There is no card named "${change}". The cards: ${items.map((i) => i.name).join(', ') || 'none'}.` };
      if (!item && !(name && kind)) return { error: 'A new card needs a name and a kind.' };
      if (!item && items.length >= 50) return { error: 'There is room for 50 custom cards.' };
      openForm(item, { name, view: kind === 'command' ? 'terminal' : kind, goal, step, unit, date, command, every, fit, anim });
      return { result: 'The form is open with these values and a preview. The owner checks it and presses the button to finish' + ((item?.view ?? kind) === 'terminal' || kind === 'command' ? '; then the card shows the command and waits for the owner to allow it.' : '.') };
    },
  },
]);
