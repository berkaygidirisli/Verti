// Random layouts: cards at random sizes and places, over several pages, filled with real-looking data. Every page
// is checked for cards off the screen or on top of each other, content cut off at a card's edge, a crowded card
// header, and (portrait) text under 14px. The seed is fixed, so a failure can be reproduced.
import { test, host, eq, tall, english, matrix, $ } from './harness.js';
import { PRESETS } from '/js/layout.js';

const grid = document.querySelector('.grid');
const COLS = () => Number(getComputedStyle(grid).getPropertyValue('--cols'));
const ROWS = () => Math.floor((grid.clientHeight / 10 + 2) / 3);
const G = () => ({ cols: COLS(), rows: ROWS(), row: Math.round((grid.clientHeight / (3 * ROWS() - 2)) * 100) / 100 });
const CARDS = ['calendar', 'today', 'week', 'todo', 'plans', 'music', 'photos', 'pc', 'server', 'hydration', 'subscriptions', 'finance', 'astrology', 'diet'];
const BARE = ['clock', 'date', 'greeting'];

function random(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

/** Cards in a random order at random sizes, each in the first free spot; a card with no room starts a new page. */
function randomLayout(rnd) {
  const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const order = [...CARDS].sort(() => rnd() - 0.5);
  const bare = BARE.filter(() => rnd() < 0.8);
  const pages = [];
  let taken = [];
  const free = (it) => it.x + it.w <= COLS() && it.y + it.h <= ROWS()
    && !taken.some((o) => it.x < o.x + o.w && o.x < it.x + it.w && it.y < o.y + o.h && o.y < it.y + it.h);
  const place = (it) => {
    for (let y = 0; y + it.h <= ROWS(); y++) for (let x = 0; x + it.w <= COLS(); x++) if (free({ ...it, x, y })) return { ...it, x, y };
    return null;
  };
  let items = [];
  for (const id of [...bare, ...order]) {
    const preset = PRESETS[id]?.sizes[int(0, PRESETS[id].sizes.length - 1)];
    const size = id === 'clock' ? { w: int(1, 4), h: int(3, 9) } : BARE.includes(id) ? { w: int(1, 4), h: int(1, 5) }
      : { w: Math.min(preset[0], COLS()), h: preset[1] * 6 }; // one of the card's sizes (columns × blocks of 6 rows)
    let it = place({ id, ...size });
    if (!it) {
      pages.push({ items });
      items = [];
      taken = [];
      it = place({ id, ...size }) ?? { id, x: 0, y: 0, w: size.w, h: Math.min(size.h, ROWS()) };
    }
    items.push(it);
    taken.push(it);
  }
  pages.push({ items });
  return pages;
}

/** Every card with something in it, as the host would fill them. */
export function fill() {
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const ev = (n, title, start, end) => ({ id: `${n}${title}`, title, date: key(day(n)), start, end, note: '', early: [] });
  host('events', { from: key(day(-40)), to: key(day(400)), items: [
    ev(0, 'Dentist appointment with a long name', '09:00', '10:00'), ev(0, 'Standup', '10:15', '10:30'), ev(0, 'Lunch with the team', '12:00', null),
    ev(0, 'Birthday', null, null), ev(1, 'Gym', '07:00', '08:00'), ev(2, 'Flight to Izmir', '18:45', '20:00'), ev(2, 'Call', '21:00', null),
  ] });
  host('todos', { items: [
    { id: 'a', text: 'Buy milk', done: false }, { id: 'b', text: 'Renew the car insurance before the end of the month', done: false, remind: `${key(day(-1))}T09:00`, repeat: 'month', snooze: null },
    { id: 'c', text: 'Pills', done: false, remind: `${key(day(1))}T08:00`, repeat: 'day', snooze: null }, { id: 'd', text: 'v1.0', done: true },
  ] });
  host('plans', { items: [
    { id: 'p', title: 'Learn Japanese well enough to read a newspaper', milestones: [{ id: 'm1', text: 'Kana', done: true }, { id: 'm2', text: 'First 1000 kanji', done: false }] },
    { id: 'q', title: 'Move', milestones: [{ id: 'm3', text: 'Pack', done: true }] },
  ] });
  host('stats', {
    machine: 'GEEDOW11', cpu: 95, cpuTemp: 71.5, gpu: { name: 'GPU', load: 50, temp: 61 }, ram: { usedGb: 15.4, totalGb: 31.8 },
    disks: [{ name: 'C:', usedGb: 401, totalGb: 466 }, { name: 'D:', usedGb: 112, totalGb: 466 }, { name: 'E:', usedGb: 721, totalGb: 932 }],
    processes: [{ name: 'a-program-with-a-long-name.exe', cpu: 8.44 }, { name: 'browser', cpu: 5.1 }, { name: 'editor', cpu: 2.7 }],
  });
  host('server', {
    address: '192.168.1.20', online: true, machine: 'casaos-home-server', uptime: '25 days, 3:22:11', cpu: 3, cpuTemp: 48,
    ram: { usedGb: 2.1, totalGb: 8 }, disks: [{ name: '/', usedGb: 40, totalGb: 120 }, { name: '/sandisk_4tb', usedGb: 2100, totalGb: 3700 }],
    containers: [{ name: 'jellyfin', status: 'running', cpu: 2 }, { name: 'immich-server', status: 'running', cpu: 1 }, { name: 'old', status: 'exited', cpu: 0 }],
  });
  host('media', {
    app: 'Brave', title: 'A very long track title that does not fit on one line at all', artist: 'Someone', playing: true,
    canPlayPause: true, canNext: true, canPrevious: true, canRepeat: true, repeat: 'list', canShuffle: true, shuffle: false,
    volume: 0.5, positionMs: 30_000, durationMs: 200_000, updatedAt: null, art: null,
  });
  const monday = day(-((new Date().getDay() + 6) % 7));
  host('hydration', { target: 3800, sizes: [250, 500], remind: 60, today: 2750, canUndo: true, weekStart: key(monday), week: [2750, 3000, 0, 0, 0, 0, 0] });
  host('subscriptions', { items: [
    { id: 's1', name: 'iCloud 2 TB storage', price: 200, currency: 'TRY', period: 'month', start: key(day(0)) },
    { id: 's2', name: 'Gemini Pro', price: 799.99, currency: 'TRY', period: 'month', start: key(day(2)) },
    { id: 's3', name: 'Domain', price: 20, currency: 'USD', period: 'year', start: key(day(40)) },
  ] });
  const at = `${key(day(0))}T14:05`;
  host('finance', { items: [
    { id: 'currency:USD', kind: 'currency', code: 'USD', name: 'USD · US Dollar', price: 50, change: 1, date: key(day(0)), at },
    { id: 'gold:gram-altin', kind: 'gold', code: 'gram-altin', name: 'Gram gold', price: 6000, change: -0.5, date: key(day(0)), at },
    { id: 'crypto:bitcoin', kind: 'crypto', code: 'bitcoin', name: 'Bitcoin', price: 3900000, change: 2.4, date: key(day(0)), at },
  ], holdings: [
    { id: 'h1', item: 'gold:gram-altin', amount: 10, cost: 50000, date: '2026-01-02' },
    { id: 'h2', item: 'currency:USD', amount: 100, cost: 4000, date: '2026-03-04' },
  ], error: null });
  const today = (new Date().getDay() + 6) % 7;
  const bread = { id: 'bread', name: 'Bread', unit: 'g', kcal: 250, protein: 9, carbs: 49, fat: 3.2, portion: 30 };
  host('diet', {
    goal: { kcal: 2000, protein: 100, carbs: 250, fat: 70 }, date: key(day(0)), weekStart: key(monday),
    week: [0, 1, 2, 3, 4, 5, 6].map((i) => (i < today ? 1800 + i * 100 : i === today ? 1220 : 0)), foods: [bread],
    entries: [
      { id: 'e1', date: key(day(0)), meal: 'breakfast', food: 'bread', name: 'Bread', amount: 60, unit: 'g', kcal: 150, protein: 5.4, carbs: 29.4, fat: 1.9 },
      { id: 'e2', date: key(day(0)), meal: 'lunch', food: 'bread', name: 'Chicken with rice and a long name', amount: 1, unit: 'portion', kcal: 1070, protein: 60, carbs: 90, fat: 30 },
    ],
  });
}

/** Where `el` is still seen: its box cut by the scrolling or clipping boxes between it and its card. */
function seen(el, card) {
  let r = el.getBoundingClientRect();
  r = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  for (let a = el.parentElement; a && a !== card; a = a.parentElement) {
    const cs = getComputedStyle(a);
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
    const c = a.getBoundingClientRect();
    if (cs.overflowX !== 'visible') { r.left = Math.max(r.left, c.left); r.right = Math.min(r.right, c.right); }
    if (cs.overflowY !== 'visible') { r.top = Math.max(r.top, c.top); r.bottom = Math.min(r.bottom, c.bottom); }
  }
  return r;
}

function problems(where) {
  const out = [];
  const shown = [...document.querySelectorAll('main .card')].filter((c) => !c.hidden);
  const box = (c) => c.getBoundingClientRect();
  for (const c of shown) {
    const id = c.dataset.widget;
    const r = box(c);
    if (r.top < -1 || r.left < -1 || r.bottom > innerHeight + 1 || r.right > innerWidth + 1) out.push(`${where} ${id}: off the screen`);
    for (const d of shown) {
      const s = box(d);
      if (c !== d && c.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING
        && r.left < s.right - 2 && s.left < r.right - 2 && r.top < s.bottom - 2 && s.top < r.bottom - 2) out.push(`${where} ${id} overlaps ${d.dataset.widget}`);
    }
    for (const el of c.querySelectorAll('*')) {
      if (!el.getClientRects().length || el.closest('[hidden], .repeat-one, .photo-layer, .resize-handle, .grip, .card-hide')) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const v = seen(el, c);
      if (v.right <= v.left || v.bottom <= v.top) continue; // scrolled out of its list: fine
      const cut = v.right > r.right + 1 || v.left < r.left - 1 || (!c.classList.contains('bare') && v.bottom > r.bottom + 1);
      if (cut && (own || el.matches('button, input, select, .meter-track'))) out.push(`${where} ${id}: ${el.id || el.className || el.tagName} cut off`);
      if (own && tall() && !c.classList.contains('bare') && parseFloat(getComputedStyle(el).fontSize) < 14) out.push(`${where} ${id}: ${el.className || el.tagName} ${getComputedStyle(el).fontSize}`);
    }
    // A header whose title runs into its buttons.
    const head = c.querySelector(':scope > .card-head');
    if (head) {
      const h2 = head.querySelector('h2');
      for (const b of head.querySelectorAll(':scope > :not(h2)')) {
        if (!b.getClientRects().length) continue;
        const a = h2.getBoundingClientRect();
        const e = b.getBoundingClientRect();
        if (a.right > e.left + 1 && e.right > a.left && a.bottom > e.top && e.bottom > a.top) out.push(`${where} ${id}: header title runs into its buttons`);
      }
      if (h2.scrollWidth > h2.clientWidth + 1) out.push(`${where} ${id}: header title cut`);
    }
  }
  return out;
}

test('Random layouts: nothing off the screen, overlapping, cut off or too small', async () => {
  host('settings', { animations: false });
  fill();
  const rnd = random(tall() ? 7 : 11);
  const found = [];
  for (let n = 0; n < (matrix() ? 8 : 25); n++) { // the screen matrix has 40 screens
    const pages = randomLayout(rnd);
    for (let p = 0; p < pages.length; p++) {
      host('layout', { saved: { page: p, grid: G(), pages } });
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      found.push(...problems(`#${n} page ${p + 1}:`));
    }
  }
  const kinds = [...new Set(found.map((f) => f.replace(/^#\d+ page \d+: /, '')))];
  eq(kinds.slice(0, 40), [], `${found.length} problems, e.g. ${found.slice(0, 5).join(' | ')}`);
}, () => english());
