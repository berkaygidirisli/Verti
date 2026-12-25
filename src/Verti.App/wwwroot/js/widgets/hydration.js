// Hydration: water drunk today against the daily target, this week's days (Monday first), two quick-add buttons, Undo,
// and the goal (target, the buttons' sizes, a reminder) set on the card. Hosted: drinks in SQLite, the goal in
// settings, the reminder a Windows notification (host). In a plain browser: localStorage, no reminder.
import * as bridge from '../bridge.js';
import { setFill } from '../fill.js';
import { t, num, locale } from '../i18n.js';
import { dayKey } from './calendar.js';
import { defineTools } from '../tools.js';

const KEY = 'verti.hydration';
const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => t(d));
const $ = (id) => document.getElementById(id);
const ml = (n) => t('{0} ml', num(n, 0));

let last = null; // the state on the card

function render(s) {
  last = s;
  $('hydrationToday').textContent = t('{0} of {1}', ml(s.today), ml(s.target));
  setFill($('hydrationFill'), (s.today / s.target) * 100);
  $('hydrationLeft').textContent = s.today >= s.target ? t('Target reached') : t('{0} to go', ml(s.target - s.today));
  s.sizes.forEach((size, i) => {
    const b = $(`hydrationAdd${i + 1}`);
    b.textContent = `+${ml(size)}`;
    b.dataset.ml = size;
  });
  $('hydrationUndo').hidden = !s.canUndo; // nothing to undo: not shown, rather than a button that looks like text

  const top = Math.max(s.target, ...s.week);
  const today = dayKey(new Date());
  $('hydrationWeek').replaceChildren(...s.week.map((v, i) => {
    const day = new Date(`${s.weekStart}T12:00`);
    day.setDate(day.getDate() + i);
    const col = Object.assign(document.createElement('div'), { className: 'hydration-day' });
    col.classList.toggle('today', dayKey(day) === today);
    col.classList.toggle('reached', v >= s.target);
    col.setAttribute('role', 'img');
    col.setAttribute('aria-label', `${day.toLocaleDateString(locale, { weekday: 'long' })}: ${ml(v)}`);
    col.title = ml(v);
    col.innerHTML = '<span class="hydration-bar"><span></span></span><span class="hydration-dow"></span>';
    col.querySelector('.hydration-bar > span').style.transform = `scaleY(${v / top})`;
    col.querySelector('.hydration-dow').textContent = DOW[i];
    return col;
  }));
  $('hydrationWeekTotal').textContent = t('This week: {0}', ml(s.week.reduce((a, b) => a + b, 0)));

  // The goal's fields, unless being edited.
  const form = $('hydrationGoal');
  if (!form.contains(document.activeElement)) {
    $('hydrationTarget').value = s.target;
    $('hydrationSize1').value = s.sizes[0];
    $('hydrationSize2').value = s.sizes[1];
    $('hydrationRemind').value = String(s.remind);
  }
}

// ---------- Plain browser: the same state from localStorage ----------

const stamp = (d) => `${dayKey(d)}T${d.toTimeString().slice(0, 8)}`;
const local = () => ({ target: 2000, sizes: [250, 500], remind: 0, drinks: [], ...JSON.parse(localStorage.getItem(KEY) ?? '{}') });
function localState() {
  const { drinks, ...goal } = local();
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const week = [0, 1, 2, 3, 4, 5, 6].map((i) => {
    const d = new Date(monday);
    d.setDate(d.getDate() + i);
    return drinks.filter((x) => x.at.startsWith(dayKey(d))).reduce((a, x) => a + x.ml, 0);
  });
  const today = week[(new Date().getDay() + 6) % 7];
  return { ...goal, today, canUndo: today > 0, weekStart: dayKey(monday), week };
}
function change(fn) {
  const s = local();
  fn(s);
  localStorage.setItem(KEY, JSON.stringify(s));
  render(localState());
}

// ---------- Actions ----------

function send(type, data, local) {
  if (bridge.isHosted) bridge.send(type, data);
  else change(local);
}

/** Asks for the state again (a new day). */
export function refreshHydration() {
  if (bridge.isHosted) bridge.send('getHydration');
  else render(localState());
}

export function initHydration() {
  for (const id of ['hydrationAdd1', 'hydrationAdd2']) {
    $(id).addEventListener('click', (e) => {
      const amount = Number(e.currentTarget.dataset.ml);
      send('drink', { ml: amount }, (s) => s.drinks.push({ at: stamp(new Date()), ml: amount }));
    });
  }
  $('hydrationUndo').addEventListener('click', () => send('undoDrink', {}, (s) => {
    if (s.drinks.at(-1)?.at.startsWith(dayKey(new Date()))) s.drinks.pop();
  }));
  // A 1-block card has no room for the goal's form: it opens in a dialog there, and goes back into the card after.
  const dialog = $('hydrationDialog');
  const card = $('hydrationEdit').closest('.card');
  $('hydrationDialogDone').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    $('hydrationGoal').hidden = true;
    $('hydrationEdit').closest('header').after($('hydrationGoal'));
  });
  $('hydrationEdit').addEventListener('click', () => {
    if (card.dataset.blocks === '1') {
      $('hydrationDialogTitle').after($('hydrationGoal'));
      $('hydrationGoal').hidden = false;
      dialog.showModal();
      return;
    }
    $('hydrationGoal').hidden = !$('hydrationGoal').hidden;
    $('hydrationEdit').setAttribute('aria-expanded', String(!$('hydrationGoal').hidden));
    $('hydrationEdit').querySelector('span').textContent = t($('hydrationGoal').hidden ? 'Set goal' : 'Done'); // the icon stays (one column shows only it)
  });
  // Each field saves on its own; out of range values are put back.
  $('hydrationGoal').addEventListener('change', (e) => {
    const f = e.target;
    const v = Number(f.value);
    if (f.type === 'number' && !(Number.isInteger(v) && v >= Number(f.min) && v <= Number(f.max))) return refreshHydration();
    const goal = f.id === 'hydrationTarget' ? { target: v }
      : f.id === 'hydrationRemind' ? { remind: v }
        : { sizes: [Number($('hydrationSize1').value), Number($('hydrationSize2').value)] };
    send('saveHydration', goal, (s) => Object.assign(s, goal));
  });
  $('hydrationGoal').addEventListener('submit', (e) => e.preventDefault());
  if (bridge.isHosted) bridge.on('hydration', render);
  refreshHydration();
}

// ---------- The assistant's actions (js/tools.js) ----------
// The card's own messages: drink (the + buttons), undoDrink (Undo), saveHydration (Set goal), with its limits.

defineTools('hydration', [
  {
    name: 'water_status',
    description: 'Water drunk today and this week (ml, Monday first), the daily target and the reminder.',
    run: () => ({ result: last ? { today: last.today, target: last.target, week: last.week, weekStart: last.weekStart, remindEveryMinutes: last.remind } : { error: 'Not loaded yet.' } }),
  },
  {
    name: 'water_drink',
    description: 'Log water drunk now.',
    params: { ml: { type: 'integer', required: true, min: 1, max: 5000, description: 'How much, in ml (a glass is about 250).' } },
    run: ({ ml: amount }) => {
      send('drink', { ml: amount }, (s) => s.drinks.push({ at: stamp(new Date()), ml: amount }));
      return { done: t('Logged {0} of water', ml(amount)), undo: () => send('undoDrink', {}, (s) => s.drinks.pop()) };
    },
  },
  {
    name: 'water_goal',
    description: 'Change the daily water target or the reminder.',
    params: {
      target: { type: 'integer', min: 100, max: 10000, description: 'Daily target in ml.' },
      remind: { type: 'integer', enum: [0, 30, 45, 60, 90, 120], description: 'Remind after this many minutes without a drink (09:00–22:00); 0 = off.' },
    },
    run: ({ target, remind }) => {
      const goal = { ...(target != null && { target }), ...(remind != null && { remind }) };
      if (!Object.keys(goal).length) return { error: 'Give a target or a reminder.' };
      const before = { target: last?.target ?? 2000, remind: last?.remind ?? 0 };
      send('saveHydration', goal, (s) => Object.assign(s, goal));
      return { done: t('Water goal changed'), undo: () => send('saveHydration', before, (s) => Object.assign(s, before)) };
    },
  },
]);
