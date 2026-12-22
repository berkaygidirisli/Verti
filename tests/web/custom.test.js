// Custom cards (js/widgets/custom.js): the owner's recipes as the host sends them (`customCards`), each drawn by one of
// Verti's views, and the form that makes them.
import { test, host, sent, lastSent, eq, ok, wait, tall, english, $, gridNow } from './harness.js';

const once = () => tall() && english();
const pad = (n) => String(n).padStart(2, '0');
/** The day `n` days from today, as the host names days. */
const day = (n = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const days = (list) => Object.fromEntries(list.map(([n, v]) => [day(n), v]));
const card = (id) => document.querySelector(`.card[data-widget="custom-${id}"]`);
const is = (id, name) => card(id).querySelector(`[data-is="${name}"]`).textContent;
const RECIPES = [
  { id: 'read', name: 'Reading', view: 'progress', goal: 30, unit: 'pages', step: 10, date: null, days: days([[0, 20], [-1, 30]]) },
  { id: 'gym', name: 'Workout', view: 'streak', goal: null, unit: '', step: null, date: null, days: days([[-1, 1], [-2, 1], [-3, 1], [-6, 1], [-7, 1], [-8, 1], [-9, 1]]) },
  { id: 'kg', name: 'Weight', view: 'chart', goal: null, unit: 'kg', step: null, date: null, days: days([[0, 78.4], [-3, 79], [-10, 80.5]]) },
  { id: 'trip', name: 'Holiday', view: 'countdown', goal: null, unit: '', step: null, date: day(38), days: {} },
];
const add = (id, size) => document.querySelector(`.catalog-size[data-widget="custom-${id}"]${size ? `[data-size="${size}"]` : ''}`).click();
const none = () => host('customCards', { items: [] });

test('Custom cards: recipes wait in My cards; +, Undo, the tick and a logged number go to the host', () => {
  host('customCards', { items: RECIPES });
  const group = [...document.querySelectorAll('.catalog-group')].find((g) => g.querySelector('b').textContent === 'My cards');
  eq([...group.querySelectorAll('.catalog-card > button')].map((b) => b.firstChild.textContent), ['+ Reading', '+ Workout', '+ Weight', '+ Holiday'], 'catalog');
  for (const r of RECIPES) add(r.id);

  eq([is('read', 'value'), is('read', 'left'), card('read').querySelector('[data-act="add"]').textContent], ['20 of 30 pages', '10 pages to go', '+10'], 'progress');
  ok(card('read').querySelector('[data-act="undo"]').hidden, 'Undo before anything was added');
  card('read').querySelector('[data-act="add"]').click();
  eq(lastSent('logCustom'), { id: 'read', date: day(), value: 30 }, 'added');
  host('customCards', { items: RECIPES.map((r) => (r.id === 'read' ? { ...r, days: { ...r.days, [day()]: 30 } } : r)) });
  eq(is('read', 'left'), 'Target reached', 'at the goal');
  card('read').querySelector('[data-act="undo"]').click();
  eq(lastSent('logCustom'), { id: 'read', date: day(), value: 20 }, 'undone: back to what it was');

  // Not ticked today yet: the run up to yesterday still stands. The longest run is the four days before it.
  eq([is('gym', 'line'), is('gym', 'best')], [`${[1, 2, 3].filter((n) => n <= (new Date().getDay() + 6) % 7).length} this week · 3 in a row`, '4 days'], 'streak');
  card('gym').querySelector('[data-act="tick"]').click();
  eq(lastSent('logCustom'), { id: 'gym', date: day(), value: 1 }, 'ticked');
  host('customCards', { items: RECIPES.map((r) => (r.id === 'gym' ? { ...r, days: { ...r.days, [day()]: 1 } } : r)) });
  eq(card('gym').querySelector('[data-act="tick"]').getAttribute('aria-pressed'), 'true', 'the tick shows');
  ok(is('gym', 'line').endsWith('4 in a row'), 'run with today');
  card('gym').querySelector('[data-act="tick"]').click();
  eq(lastSent('logCustom'), { id: 'gym', date: day(), value: 0 }, 'unticked');

  eq([is('kg', 'value'), is('kg', 'unit'), is('kg', 'total')], ['78.4', 'kg', 'Lowest 78.4 kg · Highest 80.5 kg'], 'chart');
  ok(is('kg', 'left').startsWith('-0.6 since '), `change since the number before: ${is('kg', 'left')}`);
  eq(card('kg').querySelector('polyline').getAttribute('points').split(' ').length, 3, 'points on the line');
  card('kg').querySelector('[data-act="log"]').click();
  ok($('customLogDialog').open && $('customLogValue').value === '78.4', "today's number in the field");
  const count = sent.length;
  $('customLogValue').value = '-1';
  $('customLogForm').requestSubmit();
  ok(sent.length === count && $('customLogError').textContent, 'a number below 0 was sent');
  $('customLogValue').value = '77.95';
  $('customLogForm').requestSubmit();
  eq(lastSent('logCustom'), { id: 'kg', date: day(), value: 77.95 }, 'logged');
  ok(!$('customLogDialog').open, 'dialog still open');

  eq([is('trip', 'value'), is('trip', 'unit')], ['38', 'days'], 'countdown');
  ok(is('trip', 'left').includes('until '), 'until its date');

  // A recipe that is gone takes its card off the page; the others stay where they are.
  host('customCards', { items: RECIPES.slice(1) });
  ok(!card('read') && card('gym').isConnected, 'the card of a deleted recipe');
  ok(lastSent('saveLayout').pages.flatMap((p) => p.items).every((i) => i.id !== 'custom-read'), 'the layout still has it');
  none();
}, once);

test('Custom cards: the form checks a recipe, sends it, and the new card goes onto the page; the pencil changes or deletes it', async () => {
  none();
  document.querySelector('.catalog-new').click();
  ok($('customDialog').open, 'the form');
  const f = $('customForm');
  const count = sent.length;
  f.requestSubmit();
  ok(sent.length === count && $('customError').textContent === 'Give the card a name.', 'a card without a name');
  f.name.value = '  Reading  ';
  f.goal.value = '0';
  f.requestSubmit();
  ok(sent.length === count && $('customError').textContent.includes('goal'), 'a goal of 0');
  f.goal.value = '30';
  f.step.value = '10';
  f.unit.value = 'pages';
  f.dispatchEvent(new Event('input'));
  eq($('customPreview').querySelector('h2').textContent, 'Reading', 'the preview follows the form');
  f.requestSubmit();
  const made = lastSent('saveCustomCard');
  eq({ ...made, id: '' }, { id: '', name: 'Reading', view: 'progress', goal: 30, step: 10, unit: 'pages' }, 'recipe');
  ok(/^[a-z0-9-]{1,40}$/.test(made.id) && !$('customDialog').open, 'id and closed');
  host('customCards', { items: [{ ...made, date: null, days: {} }] });
  ok(card(made.id)?.isConnected && lastSent('saveLayout').pages.some((p) => p.items.some((i) => i.id === `custom-${made.id}`)), 'the new card is on a page');

  // Each kind sends only what it uses.
  for (const [view, fill, want] of [
    ['streak', () => {}, {}],
    ['chart', () => { f.chartUnit.value = 'kg'; }, { unit: 'kg' }],
    ['countdown', () => { f.date.value = '2027-06-01'; }, { date: '2027-06-01' }],
  ]) {
    document.querySelector('.catalog-new').click();
    $('customViews').querySelector(`[data-view="${view}"]`).click();
    f.name.value = view;
    fill();
    f.requestSubmit();
    eq({ ...lastSent('saveCustomCard'), id: '' }, { id: '', name: view, view, ...want }, view);
  }
  document.querySelector('.catalog-new').click();
  $('customViews').querySelector('[data-view="countdown"]').click();
  f.name.value = 'No date';
  f.requestSubmit();
  ok($('customDialog').open && $('customError').textContent === 'Choose a date.', 'a countdown without a date');
  $('customCancel').click();

  host('mode', { edit: true, attach: '' });
  await wait(50);
  const pencil = card(made.id).querySelector('.card-edit');
  ok(getComputedStyle(pencil).display !== 'none' && pencil.getAttribute('aria-label') === 'Edit Reading', 'the pencil in layout mode');
  pencil.click();
  ok($('customDialog').open && f.name.value === 'Reading' && f.goal.value === '30' && $('customViews').hidden, 'the form with the recipe; its kind stays');
  f.name.value = 'Books';
  f.requestSubmit();
  eq(lastSent('saveCustomCard'), { ...made, name: 'Books' }, 'changed, same id');
  pencil.click();
  const deletes = () => sent.filter((m) => m.type === 'deleteCustomCard').length;
  const before = deletes();
  $('customDelete').click();
  ok(deletes() === before && $('customDelete').textContent.includes('?'), 'the first click only asks');
  $('customDelete').click();
  eq(lastSent('deleteCustomCard'), { id: made.id }, 'deleted');
  host('mode', { edit: false, attach: '' });
  none();
}, once);

test('Custom cards: a recipe is text, never markup', () => {
  host('customCards', { items: [{ ...RECIPES[0], name: '<img src=x onerror=alert(1)>', unit: '<b>x</b>' }] });
  add('read');
  eq(card('read').querySelector('h2').textContent, '<img src=x onerror=alert(1)>', 'name as text');
  ok(!card('read').querySelector('img, .custom-body b') && !document.querySelector('.catalog img'), 'markup from a recipe became an element');
  none();
}, once);

// Every size of every kind, on each screen and in Turkish: nothing leaves the card, nothing is cut, no text below 14 px (portrait, as on
// the other cards),
// and what a card shows reaches its foot.
test('Custom cards: each size is filled, with nothing out of the card or cut off', async () => {
  const long = [
    { ...RECIPES[0], unit: english() ? 'minutes' : 'dakika', goal: 1500, step: 250, days: days([[0, 1250], [-1, 1500]]) },
    RECIPES[1],
    { ...RECIPES[2], days: days([[0, 1078.45], [-3, 1079], [-10, 1080.5]]) },
    { ...RECIPES[3], date: day(-1234) },
  ];
  host('customCards', { items: long });
  const cols = Number(getComputedStyle(document.querySelector('.grid')).getPropertyValue('--cols'));
  const bad = [];
  for (const r of long) {
    for (const b of [...document.querySelectorAll(`.catalog-size[data-widget="custom-${r.id}"]`)].map((s) => s.dataset.size)) {
      host('layout', { saved: { page: 0, grid: gridNow(), pages: [{ items: [{ id: 'clock', x: 0, y: 0, w: 1, h: 6 }] }] } }); // room for any size
      add(r.id, b);
      await wait(60);
      const c = card(r.id);
      const where = `${r.view} ${c.dataset.cols}×${c.dataset.blocks}`;
      eq(`${c.dataset.cols}x${c.dataset.blocks}`, b, `${r.view}: the size it was added at`);
      const box = c.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(c).paddingBottom) * (c.currentCSSZoom ?? 1);
      const shown = [...c.querySelectorAll('.card-head *, .custom-body *')].filter((n) => n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden');
      for (const n of shown) {
        const rect = n.getBoundingClientRect();
        if (rect.right > box.right - 1 || rect.bottom > box.bottom - pad + 1) bad.push(`${where}: ${n.dataset.is || n.className || n.tagName} is out of the card`);
        const text = [...n.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim());
        if (tall() && text && parseFloat(getComputedStyle(n).fontSize) < 14) bad.push(`${where}: ${n.dataset.is || n.className} is ${getComputedStyle(n).fontSize}`);
        if (text && n.tagName !== 'H2' && n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX !== 'visible') bad.push(`${where}: "${n.textContent}" is cut off`);
      }
      // Filled: the last thing drawn ends at the card's padding (a countdown stands in the middle instead).
      const foot = Math.max(...shown.map((n) => n.getBoundingClientRect().bottom));
      if (r.view !== 'countdown' && box.bottom - pad - foot > 6) bad.push(`${where}: ${Math.round(box.bottom - pad - foot)} px empty at the foot`);
    }
  }
  ok(cols >= 2, 'a grid of two columns or more');
  eq(bad, [], 'cards');
  none();
});
