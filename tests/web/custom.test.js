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
const TERM = { id: 'log', name: 'Server log', view: 'terminal', goal: null, unit: '', step: null, date: null, command: 'ping -t 10.0.0.2', every: 0, fit: 'log', cols: 2, blocks: 2, allowed: false, days: {} };
const ANIM = { id: 'rain', name: 'Rain', view: 'animation', goal: null, unit: '', step: null, date: null, command: '', every: 0, fit: 'rain', cols: 2, blocks: 2, allowed: false, days: {} };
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

  // Not ticked today yet: the run up to yesterday still stands. The longest run is the four days before it. On a Sunday the tick six days back is this week's Monday.
  eq([is('gym', 'line'), is('gym', 'best')], [`${[1, 2, 3, 6].filter((n) => n <= (new Date().getDay() + 6) % 7).length} this week · 3 in a row`, '4 days'], 'streak');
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
    { ...TERM, allowed: true }, // a log longer than any card
    ANIM,
    { id: 'timer', name: 'Focus timer', view: 'app', cols: 2, blocks: 2, version: '1', data: null, days: {} }, // its box fills the card; what is in it is its own
  ];
  host('customCards', { items: long });
  const cols = Number(getComputedStyle(document.querySelector('.grid')).getPropertyValue('--cols'));
  const bad = [];
  for (const r of long) {
    for (const b of [...document.querySelectorAll(`.catalog-size[data-widget="custom-${r.id}"]`)].map((s) => s.dataset.size)) {
      host('layout', { saved: { page: 0, grid: gridNow(), pages: [{ items: [{ id: 'clock', x: 0, y: 0, w: 1, h: 6 }] }] } }); // room for any size
      add(r.id, b);
      if (r.view === 'terminal') host('commandOutput', { id: r.id, running: true, exit: null, text: Array.from({ length: 60 }, (_, i) => `Dec 22 14:${10 + i}:07 home systemd[1]: Started backup.service, run number ${i}`).join('\n') });
      await wait(60);
      const c = card(r.id);
      for (let i = 0; r.view === 'app' && i < 100 && !c.querySelector('.box.on'); i++) await wait(50); // until the card has started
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

// ---------- Command cards ----------

const room = () => host('layout', { saved: { page: 0, grid: gridNow(), pages: [{ items: [{ id: 'clock', x: 0, y: 0, w: 1, h: 6 }] }] } }); // a page with room for any card

test('Command card: it shows its command and asks; only an allowed one shows output, as text', async () => {
  host('customCards', { items: [TERM] });
  eq([...document.querySelectorAll('.catalog-size[data-widget="custom-log"]')].map((b) => b.dataset.size), ['1x1', '2x1', '1x2', '2x2'], 'every size up to its largest');
  room();
  add('log', '1x1');
  await wait(30);
  eq(lastSent('showCommands'), { ids: ['log'] }, 'the host hears which command cards are on screen');
  const c = card('log');
  ok(!c.querySelector('[data-is="ask"]').hidden && c.querySelector('[data-is="screen"]').hidden, 'not allowed: the question, no output');
  eq(is('log', 'command'), 'ping -t 10.0.0.2', 'the whole command');
  // Output for a card that isn't allowed is not shown as its output.
  host('commandOutput', { id: 'log', text: 'early', running: true, exit: null });
  ok(c.querySelector('[data-is="screen"]').hidden, 'output of a command that is not allowed');
  c.querySelector('[data-act="allow"]').click();
  eq(lastSent('allowCommand'), { id: 'log' }, 'asks the host to ask the owner');

  host('customCards', { items: [{ ...TERM, allowed: true }] });
  ok(c.querySelector('[data-is="ask"]').hidden && !c.querySelector('[data-is="screen"]').hidden, 'allowed');
  host('commandOutput', { id: 'log', text: 'one\n<img src=x onerror=alert(1)>\n', running: true, exit: null });
  eq(is('log', 'out'), 'one\n<img src=x onerror=alert(1)>', 'output as text');
  ok(!c.querySelector('img') && c.querySelector('[data-act="rerun"]').hidden, 'no markup from output; no Run again while it runs');
  host('commandOutput', { id: 'log', text: 'one', running: false, exit: 1 });
  eq(is('log', 'left'), 'Ended with code 1', 'how it ended');
  c.querySelector('[data-act="rerun"]').click();
  eq(lastSent('runCommand'), { id: 'log' }, 'Run again');

  // Off the page: the host is told, so the command stops.
  c.querySelector('.card-hide').click();
  await wait(30);
  eq(lastSent('showCommands'), { ids: [] }, 'off the page');
  none();
}, once);

test('Command card: a picture made of text is scaled to fit its card', async () => {
  host('customCards', { items: [{ ...TERM, fit: 'art', allowed: true }] });
  room();
  add('log', '1x1');
  const pre = card('log').querySelector('.term pre');
  const fits = () => pre.scrollWidth <= pre.parentElement.clientWidth + 1 && pre.scrollHeight <= pre.parentElement.clientHeight + 1;
  host('commandOutput', { id: 'log', text: Array.from({ length: 40 }, () => '#'.repeat(120)).join('\n'), running: true, exit: null });
  await wait(30);
  ok(fits() && parseFloat(pre.style.fontSize) < 6, `a large picture shrinks: ${pre.style.fontSize}`);
  host('commandOutput', { id: 'log', text: ' /\\_/\\\n( o.o )', running: true, exit: null });
  await wait(30);
  ok(fits() && parseFloat(pre.style.fontSize) > 14, `a small one grows: ${pre.style.fontSize}`);
  none();
}, once);

test('Command card: the form sends the command recipe; the assistant can only fill the form in', async () => {
  none();
  const { runTool } = await import('/js/tools.js');
  const f = $('customForm');
  const count = sent.length;
  const made = await runTool('my_card_make', { name: 'Cat', kind: 'command', command: 'type cat.txt', every_seconds: 0, show_as: 'art' });
  ok(!made.result.error && $('customDialog').open, 'the form opens');
  eq([f.name.value, f.command.value, f.every.value, f.fit.value], ['Cat', 'type cat.txt', '0', 'art'], 'filled in');
  ok(!sent.slice(count).some((m) => ['saveCustomCard', 'allowCommand'].includes(m.type)), 'the assistant saved or allowed a card by itself');
  f.command.value = ' ';
  f.requestSubmit();
  ok($('customDialog').open && $('customError').textContent === 'Type the command.', 'a card without a command');
  f.command.value = 'type cat.txt';
  f.cols.value = '3';
  f.requestSubmit(); // the owner's press
  eq({ ...lastSent('saveCustomCard'), id: '' }, { id: '', name: 'Cat', view: 'terminal', command: 'type cat.txt', every: 0, fit: 'art', cols: 3, blocks: 2 }, 'recipe');

  host('customCards', { items: RECIPES.slice(0, 1) });
  const changed = await runTool('my_card_make', { change: 'reading', goal: 50 });
  ok(!changed.result.error && $('customDialog').open && f.goal.value === '50' && f.name.value === 'Reading', 'a change opens the card with the new value');
  $('customCancel').click();
  ok((await runTool('my_card_make', { change: 'nope', goal: 1 })).result.error, 'a card that is not there');
  ok((await runTool('my_card_make', { name: 'X' })).result.error && !$('customDialog').open, 'a new card without a kind');
  none();
}, once);

// ---------- Animation cards ----------

test('Animation card: braille dots fill the card and move; no command is involved, and it stands still with animations off', async () => {
  host('customCards', { items: [ANIM] });
  room();
  const count = sent.length;
  add('rain', '2x2');
  await wait(150);
  const pre = card('rain').querySelector('.term pre');
  const lines = pre.textContent.split('\n');
  ok(lines.length >= 4 && lines[0].length >= 10 && lines.every((l) => l.length === lines[0].length && /^[\u2800-\u28ff]+$/.test(l)), `a field of braille characters: ${lines.length} × ${lines[0].length}`);
  ok(/[\u2801-\u28ff]/.test(pre.textContent), 'some dots are lit');
  const box = pre.parentElement.getBoundingClientRect();
  const drawn = pre.getBoundingClientRect();
  ok(Math.abs(drawn.height - box.height) < 2 && Math.abs(drawn.width - box.width) < 2, `it fills its room: ${Math.round(drawn.width)}×${Math.round(drawn.height)} of ${Math.round(box.width)}×${Math.round(box.height)}`);
  ok(card('rain').querySelector('.term').getAttribute('aria-label') === (english() ? 'Rain animation' : 'Yağmur animasyonu'), 'named for a screen reader');
  ok(!sent.slice(count).some((m) => ['allowCommand', 'runCommand'].includes(m.type)) && !(lastSent('showCommands')?.ids ?? []).includes('rain'), 'a command was asked for');

  const before = pre.textContent;
  await wait(350);
  ok(pre.textContent !== before, 'it moves');
  document.body.classList.add('no-anim');
  await wait(150);
  const held = pre.textContent;
  await wait(350);
  eq(pre.textContent, held, 'still while animations are off');
  document.body.classList.remove('no-anim');
  document.body.classList.add('paused');
  await wait(150);
  const paused = pre.textContent;
  await wait(350);
  eq(pre.textContent, paused, 'still while a fullscreen app runs');
  document.body.classList.remove('paused');
  none();
});

test('Animation card: every style draws, the form sends its recipe, and the assistant fills the form in', async () => {
  none();
  const { BRAILLE, brailleFrame } = await import('/js/braille.js');
  eq(BRAILLE.length, 18, 'styles');
  for (const style of BRAILLE) {
    const frames = [0, 7, 23].map((tick) => brailleFrame(style, 40 + tick, 24, 8));
    ok(frames.every((f) => f.split('\n').length === 8 && /[\u2801-\u28ff]/.test(f)), `${style}: dots in every picture`);
    ok(new Set(frames).size > 1, `${style}: it moves`);
  }
  const { runTool } = await import('/js/tools.js');
  const f = $('customForm');
  const count = sent.length;
  const made = await runTool('my_card_make', { name: 'Helix', kind: 'animation', animation: 'helix' });
  ok(!made.result.error && $('customDialog').open, 'the form opens');
  eq([f.name.value, f.anim.value, f.anim.options.length], ['Helix', 'helix', 18], 'filled in');
  ok(f.command.closest('[data-for]').hidden && !f.cols.closest('[data-for]').hidden, 'the animation and size fields, not the command');
  await wait(150);
  ok(/[\u2801-\u28ff]/.test($('customPreview').textContent), 'the preview shows it');
  ok(!sent.slice(count).some((m) => m.type === 'saveCustomCard'), 'the assistant saved a card by itself');
  f.cols.value = '4';
  f.blocks.value = '3';
  f.requestSubmit(); // the owner's press
  eq({ ...lastSent('saveCustomCard'), id: '' }, { id: '', name: 'Helix', view: 'animation', fit: 'helix', cols: 4, blocks: 3 }, 'recipe');
  none();
}, once);

// ---------- Left out of 2.0 (js/features.js): the other runs have no custom cards ----------

test('Without custom cards: cards made before are not shown or asked for, and keep their places in the saved layout', async () => {
  const from = sent.length;
  host('customCards', { items: RECIPES });
  ok(!document.querySelector('.card[data-widget^="custom-"]'), 'a custom card was built');
  ok(!sent.slice(from).some((m) => /custom|command|card/i.test(m.type) && m.type !== 'saveLayout'), 'the host was asked about custom cards');
  const g = gridNow();
  const mine = { id: 'custom-read', x: 0, y: g.rows - 6, w: 1, h: 6 };
  host('layout', { saved: { page: 0, grid: g, pages: [{ items: [{ id: 'clock', x: 0, y: 0, w: 1, h: 6 }, { id: 'todo', x: 1, y: 0, w: 1, h: 6 }, mine] }] } });
  host('mode', { edit: true, attach: '' });
  await wait(50);
  ok(!$('catalog').textContent.includes('My cards') && !$('catalog').querySelector('.catalog-new'), 'the catalog offers custom cards');
  document.querySelector('.card[data-widget="todo"] .card-hide').click(); // any change saves the layout
  const saved = lastSent('saveLayout');
  ok(saved && !saved.pages[0].items.some((i) => i.id === 'todo'), 'the change was not saved');
  eq(saved.pages[0].items.find((i) => i.id === 'custom-read'), mine, 'the custom card in the saved layout');
  host('layout', { saved }); // the next start reads what was saved
  document.querySelector('.card[data-widget="clock"] .card-hide').click();
  eq(lastSent('saveLayout').pages.flatMap((p) => p.items).filter((i) => i.id === 'custom-read'), [mine], 'kept through a second save, once');
}, once);
