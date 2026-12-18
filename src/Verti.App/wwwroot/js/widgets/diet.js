// Diet: calories, protein, carbs and fat eaten today against a goal, by meal, and this week's calories (Monday first).
// Foods are the owner's own (per 100 g or per portion) or Open Food Facts products, which become his own when picked,
// so they work offline after. Hosted: verti.db (DietStore). In a plain browser: an in-memory copy, nothing kept.
import * as bridge from '../bridge.js';
import { setFill } from '../fill.js';
import { t, num, locale } from '../i18n.js';
import { dayKey } from './calendar.js';
import { defineTools, findOne } from '../tools.js';

const $ = (id) => document.getElementById(id);
const MEALS = { breakfast: t('Breakfast'), lunch: t('Lunch'), dinner: t('Dinner'), snack: t('Snacks') };
const MACROS = { protein: t('Protein'), carbs: t('Carbs'), fat: t('Fat') };
const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => t(d));
const kcal = (n) => t('{0} kcal', num(n, 0));
const grams = (n) => t('{0} g', num(n, 0));
const el = (tag, className, text) => Object.assign(document.createElement(tag), { className, ...(text != null && { textContent: text }) });
const sum = (list, key) => list.reduce((a, e) => a + (e[key] ?? 0), 0);

let state = { goal: { kcal: 2000, protein: 0, carbs: 0, fat: 0 }, entries: [], weekStart: dayKey(new Date()), week: [0, 0, 0, 0, 0, 0, 0], foods: [] };

/** What `amount` of a food gives: grams of a per-100 g food, portions of a per-portion one (as DietStore.Values). */
export function values(food, amount) {
  const times = food.unit === 'g' ? amount / 100 : amount;
  const of = (v) => (v == null ? null : Math.round(v * times * 10) / 10);
  return { kcal: of(food.kcal), protein: of(food.protein), carbs: of(food.carbs), fat: of(food.fat) };
}

const amountText = (amount, unit) => (unit === 'g' ? grams(amount) : t(amount === 1 ? '{0} portion' : '{0} portions', num(amount, 2)));
const perText = (food) => t(food.unit === 'g' ? '{0} per 100 g' : '{0} per portion', kcal(food.kcal));
const macroText = (v) => Object.keys(MACROS).filter((k) => v[k] != null).map((k) => `${MACROS[k]} ${grams(v[k])}`).join(' · ');

function render() {
  const { goal, entries } = state;
  const eaten = Math.round(sum(entries, 'kcal')) // rounded once, so eaten and left add up to the goal;
  $('dietKcal').textContent = t('{0} of {1}', num(eaten, 0), kcal(goal.kcal));
  setFill($('dietFill'), (eaten / goal.kcal) * 100);
  $('dietLeft').textContent = eaten > goal.kcal ? t('{0} over', kcal(eaten - goal.kcal)) : t('{0} left', kcal(goal.kcal - eaten));
  $('dietMacros').replaceChildren(...Object.entries(MACROS).map(([key, name]) => {
    const had = sum(entries, key);
    const div = el('div', 'diet-macro');
    div.innerHTML = '<div class="meter-row"><span class="meter-label"></span><span class="meter-value"></span></div><div class="meter-track"><div class="meter-fill"></div></div>';
    div.querySelector('.meter-label').textContent = name;
    div.querySelector('.meter-value').textContent = goal[key] ? t('{0} of {1}', num(had, 0), grams(goal[key])) : grams(had);
    div.querySelector('.meter-track').hidden = !goal[key];
    setFill(div.querySelector('.meter-fill'), goal[key] ? (had / goal[key]) * 100 : 0);
    return div;
  }));

  $('dietMeals').replaceChildren(...Object.entries(MEALS).map(([meal, name]) => {
    const mine = entries.filter((e) => e.meal === meal);
    const section = el('section', 'diet-meal');
    const head = el('div', 'diet-meal-head');
    const add = el('button', 'icon-btn small', '+');
    Object.assign(add, { type: 'button' });
    add.setAttribute('aria-label', t('Add to {0}', name));
    add.addEventListener('click', () => openAdd(meal));
    head.append(el('h3', '', name), el('span', 'muted', mine.length ? kcal(sum(mine, 'kcal')) : ''), add);
    const list = el('ul', 'diet-entries');
    list.append(...mine.map((e) => {
      const b = el('button', 'diet-entry');
      b.type = 'button';
      b.append(el('span', 'diet-entry-name', e.name), el('span', 'muted', amountText(e.amount, e.unit)), el('span', 'diet-entry-kcal', num(e.kcal, 0)));
      b.addEventListener('click', () => openEntry(e));
      const li = document.createElement('li');
      li.append(b);
      return li;
    }));
    section.append(head, list);
    return section;
  }));

  const top = Math.max(goal.kcal, ...state.week);
  const today = dayKey(new Date());
  $('dietWeek').replaceChildren(...state.week.map((v, i) => {
    const day = new Date(`${state.weekStart}T12:00`);
    day.setDate(day.getDate() + i);
    const col = el('div', 'hydration-day');
    col.classList.toggle('today', dayKey(day) === today);
    col.classList.toggle('reached', v > 0);
    col.setAttribute('role', 'img');
    col.setAttribute('aria-label', `${day.toLocaleDateString(locale, { weekday: 'long' })}: ${kcal(v)}`);
    col.title = kcal(v);
    col.innerHTML = '<span class="hydration-bar"><span></span></span><span class="hydration-dow"></span>';
    col.querySelector('.hydration-bar > span').style.transform = `scaleY(${v / top})`;
    col.querySelector('.hydration-dow').textContent = DOW[i];
    return col;
  }));
  // Earlier days only: today isn't over yet.
  const days = state.week.filter((v, i) => v > 0 && i < Math.round((new Date(`${today}T12:00`) - new Date(`${state.weekStart}T12:00`)) / 864e5));
  $('dietAverage').textContent = days.length ? t('This week before today: {0} a day on average.', kcal(days.reduce((a, v) => a + v, 0) / days.length)) : '';
  if ($('dietDialog').open && step === 'pick') listFoods();
}

// ---------- Talking to the host (or, in a plain browser, to a copy that acts like it) ----------

function send(type, data) {
  if (bridge.isHosted) return bridge.send(type, data);
  const s = structuredClone(state);
  if (type === 'saveFood') s.foods = [...s.foods.filter((f) => f.id !== data.id), data];
  if (type === 'deleteFood') s.foods = s.foods.filter((f) => f.id !== data.id);
  if (type === 'saveDietGoal') s.goal = { kcal: data.kcal, protein: data.protein ?? 0, carbs: data.carbs ?? 0, fat: data.fat ?? 0 };
  if (type === 'deleteEntry') s.entries = s.entries.filter((e) => e.id !== data.id);
  if (type === 'saveEntry') {
    const food = s.foods.find((f) => f.id === data.food);
    const entry = { ...data, name: food.name, unit: food.unit, ...values(food, data.amount) };
    const at = s.entries.findIndex((e) => e.id === data.id);
    if (at < 0) s.entries.push(entry);
    else s.entries[at] = entry;
  }
  if (type === 'searchFoods') return setTimeout(() => showResults({ query: data.query, items: [{ code: '8690504020509', name: 'Çikolatalı Gofret', brand: 'Ülker' }], error: null }), 300);
  if (type === 'getFoodProduct') return setTimeout(() => showProduct({ code: data.code, item: { code: data.code, name: 'Çikolatalı Gofret', brand: 'Ülker', kcal: 543, protein: 6.5, carbs: 58, fat: 31, portion: 36 }, error: null }), 300);
  s.week[(new Date().getDay() + 6) % 7] = Math.round(sum(s.entries, 'kcal'));
  setState(s);
}

function setState(s) {
  state = s;
  render();
}

/** Asks for the state again (a new day). */
export function refreshDiet() {
  if (bridge.isHosted) bridge.send('getDiet');
  else render();
}

// ---------- The goal ----------

const gf = $('dietGoalForm').elements;

$('dietGoalBtn').addEventListener('click', () => {
  gf.kcal.value = state.goal.kcal;
  for (const k of Object.keys(MACROS)) gf[k].value = state.goal[k] || '';
  $('dietGoalError').textContent = '';
  $('dietGoalDialog').showModal();
});
$('cancelDietGoal').addEventListener('click', () => $('dietGoalDialog').close());
$('dietGoalForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const goal = { kcal: Number(gf.kcal.value) };
  for (const k of Object.keys(MACROS)) goal[k] = Number(gf[k].value || 0);
  const bad = !(Number.isInteger(goal.kcal) && goal.kcal >= 500 && goal.kcal <= 10000) ? t('Calories: a whole number from 500 to 10,000.')
    : Object.keys(MACROS).some((k) => !(Number.isInteger(goal[k]) && goal[k] >= 0 && goal[k] <= 1000)) ? t('Grams: whole numbers from 0 to 1,000, or empty.') : '';
  $('dietGoalError').textContent = bad;
  if (bad) return;
  send('saveDietGoal', goal);
  $('dietGoalDialog').close();
});

// ---------- Adding and changing what was eaten: one dialog, three steps ----------

let step = 'pick';
let meal = 'breakfast';
let chosen = null; // the food being added, or the entry's food
let editing = null; // the entry being changed
let searchSent = ''; // the last Open Food Facts search, so older answers are dropped
let productAsked = '';

function show(next) {
  step = next;
  for (const s of document.querySelectorAll('.diet-step')) s.hidden = s.dataset.step !== step;
  if (step === 'pick') $('dietFind').focus();
}

function openAdd(which) {
  meal = which;
  editing = null;
  $('dietTitle').textContent = t('Add to {0}', MEALS[meal]);
  $('dietFind').value = '';
  $('dietOffList').replaceChildren();
  $('dietOffStatus').textContent = '';
  searchSent = productAsked = '';
  listFoods();
  $('dietDialog').showModal();
  show('pick');
}

function openEntry(entry) {
  meal = entry.meal;
  editing = entry;
  $('dietTitle').textContent = entry.name;
  $('dietDialog').showModal();
  choose(state.foods.find((f) => f.id === entry.food) ?? null, entry.amount);
}

/** The owner's foods matching what is typed (all of them, most eaten first, when nothing is). */
function listFoods() {
  const q = $('dietFind').value.trim().toLocaleLowerCase(locale);
  const found = state.foods.filter((f) => f.name.toLocaleLowerCase(locale).includes(q)).slice(0, 50);
  $('dietFoods').replaceChildren(...found.map((f) => foodButton(f.name, perText(f), () => choose(f))));
}

function foodButton(name, detail, onClick) {
  const b = el('button', 'diet-food');
  b.type = 'button';
  b.append(el('span', '', name), el('span', 'muted', detail));
  b.addEventListener('click', onClick);
  const li = document.createElement('li');
  li.append(b);
  return li;
}

function searchOff() {
  const query = $('dietFind').value.trim();
  if (query.length < 2) return;
  searchSent = query;
  $('dietOffStatus').textContent = t('Searching Open Food Facts…');
  $('dietOffList').replaceChildren();
  send('searchFoods', { query });
}

function showResults({ query, items, error }) {
  if (query !== searchSent) return;
  $('dietOffStatus').textContent = error ?? (items.length ? t('From Open Food Facts:') : t('Nothing found on Open Food Facts.'));
  $('dietOffList').replaceChildren(...(items ?? []).map((p) => foodButton(p.name, p.brand ?? '', () => {
    productAsked = p.code;
    $('dietOffStatus').textContent = t('Getting its values…');
    send('getFoodProduct', { code: p.code });
  })));
}

function showProduct({ code, item, error }) {
  if (code !== productAsked || !$('dietDialog').open) return;
  productAsked = '';
  if (!item) {
    $('dietOffStatus').textContent = error ?? t('Open Food Facts lists no calories for it. Add it as a new food.');
    return;
  }
  const food = {
    id: `off:${code}`, name: item.brand && !item.name.includes(item.brand) ? `${item.name} (${item.brand})`.slice(0, 100) : item.name,
    unit: 'g', kcal: item.kcal, protein: item.protein, carbs: item.carbs, fat: item.fat, portion: item.portion,
  };
  send('saveFood', food);
  choose(food);
}

const af = $('dietAmountForm').elements;

/** The amount step for a food (null: an entry whose food was deleted, which can only be removed). */
function choose(food, amount) {
  chosen = food;
  $('dietChosen').textContent = food ? `${food.name} · ${perText(food)}` : t('This food was deleted; the entry can only be removed.');
  $('dietAmountLabel').textContent = food?.unit === 'portion' ? t('Portions') : t('Grams');
  af.amount.disabled = !food;
  af.amount.step = food?.unit === 'portion' ? '0.25' : '1';
  af.amount.value = amount ?? (food?.unit === 'g' ? food.portion ?? 100 : 1);
  $('dietSave').textContent = editing ? t('Save') : t('Add');
  $('dietSave').hidden = !food;
  $('dietDeleteEntry').hidden = !editing;
  $('dietBack').hidden = Boolean(editing);
  const del = $('dietDeleteFood');
  del.hidden = !food || Boolean(editing);
  del.textContent = t('Delete food');
  delete del.dataset.armed;
  $('dietAmountError').textContent = '';
  preview();
  show('amount');
  af.amount.focus();
}

function preview() {
  const amount = Number(af.amount.value);
  $('dietPreview').textContent = chosen && amount > 0 ? [kcal(values(chosen, amount).kcal), macroText(values(chosen, amount))].filter(Boolean).join(' · ') : '';
}

$('dietFind').addEventListener('input', listFoods);
$('dietFind').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  searchOff();
});
af.amount.addEventListener('input', preview);
$('dietBack').addEventListener('click', () => show('pick'));
$('dietDialog').querySelector('[data-close]').addEventListener('click', () => $('dietDialog').close());

$('dietAmountForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const amount = Math.round(Number(af.amount.value) * 100) / 100;
  const bad = amountError(chosen, amount) ?? '';
  $('dietAmountError').textContent = bad;
  if (bad) return;
  send('saveEntry', { id: editing?.id ?? crypto.randomUUID(), meal, food: chosen.id, amount });
  $('dietDialog').close();
});

$('dietDeleteEntry').addEventListener('click', () => {
  send('deleteEntry', { id: editing.id });
  $('dietDialog').close();
});

// Two clicks, so a stray click can't remove a food (what was eaten keeps its values).
$('dietDeleteFood').addEventListener('click', (e) => {
  const del = e.currentTarget;
  if (!del.dataset.armed) {
    Object.assign(del, { textContent: t('Delete?') }).dataset.armed = '1';
    return;
  }
  send('deleteFood', { id: chosen.id });
  show('pick');
  listFoods();
});

// ---------- A new food ----------

const ff = $('dietFoodForm').elements;
const showPortion = () => { $('dietFoodForm').querySelector('[data-for="g"]').hidden = ff.unit.value !== 'g'; };

$('dietNewFood').addEventListener('click', () => {
  $('dietFoodForm').reset();
  ff.name.value = $('dietFind').value.trim();
  showPortion();
  $('dietFoodError').textContent = '';
  show('food');
  ff.name.focus();
});
ff.unit.addEventListener('change', showPortion);
$('dietFoodBack').addEventListener('click', () => show('pick'));

/** Why a food can't be saved, or null: the new-food form's checks, which the assistant's go through too. */
function foodError(food) {
  return !food.name ? t('Give the food a name.')
    : food.name.length > 100 ? t('The name is too long.')
    : !(food.kcal >= 0 && food.kcal <= 5000) ? t('kcal: from 0 to 5,000.')
      : ['protein', 'carbs', 'fat'].some((k) => food[k] != null && !(food[k] >= 0 && food[k] <= 1000)) ? t('Grams: from 0 to 1,000, or empty.')
        : food.portion != null && !(food.portion >= 1 && food.portion <= 5000) ? t('Usual portion: from 1 to 5,000 g, or empty.') : null;
}
/** Why this amount of a food can't be logged, or null: the amount step's check. */
const amountError = (food, amount) => (!(amount > 0 && amount <= (food.unit === 'g' ? 5000 : 100))
  ? t(food.unit === 'g' ? 'Grams: more than 0, at most 5,000.' : 'Portions: more than 0, at most 100.') : null);

$('dietFoodForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const opt = (input) => (input.value === '' ? null : Number(input.value));
  const food = {
    id: crypto.randomUUID(), name: ff.name.value.trim(), unit: ff.unit.value, kcal: Number(ff.kcal.value),
    protein: opt(ff.protein), carbs: opt(ff.carbs), fat: opt(ff.fat), portion: ff.unit.value === 'g' ? opt(ff.portion) : null,
  };
  const bad = ff.kcal.value === '' ? t('kcal: from 0 to 5,000.') : foodError(food) ?? '';
  $('dietFoodError').textContent = bad;
  if (bad) return;
  send('saveFood', food);
  choose(food);
});

export function initDiet() {
  if (bridge.isHosted) {
    bridge.on('diet', setState);
    bridge.on('foodResults', showResults);
    bridge.on('foodProduct', showProduct);
    bridge.send('getDiet');
    return;
  }
  const foods = [
    { id: 'f-bread', name: t('Bread'), unit: 'g', kcal: 250, protein: 9, carbs: 49, fat: 3.2, portion: 30 },
    { id: 'f-soup', name: t('Lentil soup'), unit: 'portion', kcal: 180, protein: 10, carbs: 27, fat: 4, portion: null },
  ];
  const entries = [{ id: 'e1', meal: 'breakfast', food: 'f-bread', name: foods[0].name, amount: 60, unit: 'g', ...values(foods[0], 60) }];
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const today = (new Date().getDay() + 6) % 7;
  const week = [1850, 2240, 1990, 2100, 1700, 2300, 0].map((v, i) => (i < today ? v : i === today ? 150 : 0));
  setState({ goal: { kcal: 2200, protein: 120, carbs: 0, fat: 0 }, entries, weekStart: dayKey(monday), week, foods });
}

// ---------- The assistant's actions (js/tools.js) ----------

const foodShown = ({ id, name, unit, kcal: k, protein, carbs, fat, portion }) => ({ id, name, per: unit === 'g' ? '100 g' : 'portion', kcal: k, protein, carbs, fat, usualGrams: portion ?? null });
const findFood = (food) => findOne(state.foods, food, 'food', (f) => f.name);
defineTools('diet', [
  {
    name: 'diet_list',
    description: 'Today\'s diet: the goal, what was eaten by meal (with ids and values), and the owner\'s saved foods (with ids, values per 100 g or per portion).',
    run: () => ({ result: { goal: state.goal, eaten: state.entries.map(({ id, meal, name, amount, unit, kcal: k, protein, carbs, fat }) => ({ id, meal, name, amount, unit, kcal: k, protein, carbs, fat })), foods: state.foods.map(foodShown) } }),
  },
  {
    name: 'diet_log',
    description: 'Log something eaten today, from the owner\'s saved foods. If the food isn\'t saved yet, save it first with diet_add_food (ask for its calories if unknown).',
    params: {
      meal: { type: 'string', required: true, enum: Object.keys(MEALS), description: 'Which meal.' },
      food: { type: 'string', required: true, description: 'The food\'s id (from diet_list), or words from its name.' },
      amount: { type: 'number', description: 'Grams for a per-100 g food, portions for a per-portion food. Default: its usual portion, or 1 portion.' },
    },
    run: ({ meal: which, food, amount }) => {
      const { item: f, ...miss } = findFood(food);
      if (!f) return miss;
      const qty = Math.round((amount ?? (f.unit === 'g' ? f.portion ?? 100 : 1)) * 100) / 100;
      const bad = amountError(f, qty);
      if (bad) return { error: bad };
      const entry = { id: crypto.randomUUID(), meal: which, food: f.id, amount: qty };
      send('saveEntry', entry);
      return { result: { ...entry, ...values(f, qty) }, done: t('{0}: {1} ({2})', MEALS[which], f.name, kcal(values(f, qty).kcal)), undo: () => send('deleteEntry', { id: entry.id }) };
    },
  },
  {
    name: 'diet_add_food',
    description: 'Save a new food of the owner\'s, with its values per 100 g (unit g) or per portion (unit portion).',
    params: {
      name: { type: 'string', required: true, maxLength: 100, description: 'Its name.' },
      unit: { type: 'string', required: true, enum: ['g', 'portion'], description: 'Values per 100 g, or per portion.' },
      kcal: { type: 'number', required: true, min: 0, max: 5000, description: 'Calories.' },
      protein: { type: 'number', min: 0, max: 1000, description: 'Grams of protein.' },
      carbs: { type: 'number', min: 0, max: 1000, description: 'Grams of carbs.' },
      fat: { type: 'number', min: 0, max: 1000, description: 'Grams of fat.' },
      portion: { type: 'number', min: 1, max: 5000, description: 'For unit g: grams usually eaten.' },
    },
    run: ({ name, unit, kcal: k, protein = null, carbs = null, fat = null, portion = null }) => {
      const food = { id: crypto.randomUUID(), name, unit, kcal: k, protein, carbs, fat, portion: unit === 'g' ? portion : null };
      const bad = foodError(food);
      if (bad) return { error: bad };
      send('saveFood', food);
      return { result: foodShown(food), done: t('Saved food "{0}"', name), undo: () => send('deleteFood', { id: food.id }) };
    },
  },
  {
    name: 'diet_remove',
    description: 'Delete something logged today, by its id (from diet_list).',
    params: { id: { type: 'string', required: true, maxLength: 100, description: 'The entry\'s id.' } },
    run: ({ id }) => {
      const e = state.entries.find((x) => x.id === id);
      if (!e) return { error: `Nothing logged today has the id ${id}.` };
      send('deleteEntry', { id: e.id });
      const back = { id: e.id, meal: e.meal, food: e.food, amount: e.amount };
      return { result: { removed: e.name }, done: t('Deleted {0} from {1}', e.name, MEALS[e.meal]), undo: () => state.foods.some((f) => f.id === e.food) && send('saveEntry', back) };
    },
  },
]);
