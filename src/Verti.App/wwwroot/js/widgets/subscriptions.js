// Subscriptions: what's paid every week, month or year, the monthly total per currency, and what renews next.
// No payment log: the next renewal comes from the first payment date and the period (the host has the same rule, for
// the reminder the day before: SubscriptionStore.Next). Hosted: SQLite. In a plain browser: localStorage.
import * as bridge from '../bridge.js';
import { t, locale } from '../i18n.js';
import { dayKey } from './calendar.js';

const KEY = 'verti.subscriptions';
const $ = (id) => document.getElementById(id);
const dialog = $('subDialog');
const f = $('subForm').elements;
const PER = { week: t('/ week'), month: t('/ month'), year: t('/ year') };
const PER_MONTH = { week: 52 / 12, month: 1, year: 1 / 12 };

let items = [];
let editing = null;

const noon = (key) => new Date(`${key}T12:00`);
const addMonths = (d, n) => {
  const r = new Date(d.getFullYear(), d.getMonth() + n, 1, 12);
  r.setDate(Math.min(d.getDate(), new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate()));
  return r;
};

/** The first payment on or after `todayKey` (both 'YYYY-MM-DD'): the start plus whole periods, as a Date at noon. */
export function nextRenewal(startKey, period, todayKey) {
  const start = noon(startKey);
  const today = noon(todayKey);
  if (start >= today) return start;
  if (period === 'week') {
    const days = Math.round((today - start) / 864e5); // rounded: a DST change makes a day 23 or 25 hours
    const d = new Date(start);
    d.setDate(d.getDate() + Math.ceil(days / 7) * 7);
    return d;
  }
  const step = period === 'year' ? 12 : 1;
  // From the start each time, so the 31st comes back after a short month.
  for (let n = Math.floor(((today.getFullYear() - start.getFullYear()) * 12 + today.getMonth() - start.getMonth()) / step); ; n++) {
    const d = addMonths(start, n * step);
    if (d >= today) return d;
  }
}

const money = (amount, currency) =>
  new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(amount);

function whenText(next, today) {
  const days = Math.round((next - noon(today)) / 864e5);
  if (days === 0) return t('Renews today');
  if (days === 1) return t('Renews tomorrow');
  return t('Renews {0} · in {1} days', next.toLocaleDateString(locale, { day: 'numeric', month: 'short' }), days);
}

function render() {
  const today = dayKey(new Date());
  const rows = items.map((s) => ({ s, next: nextRenewal(s.start, s.period, today) })).sort((a, b) => a.next - b.next);

  const totals = {};
  for (const s of items) totals[s.currency] = (totals[s.currency] ?? 0) + s.price * PER_MONTH[s.period];
  $('subsTotal').textContent = items.length
    ? t('Per month: {0}', Object.entries(totals).map(([c, v]) => money(v, c)).join(' + ')) : '';
  $('subsEmpty').hidden = items.length > 0;

  $('subsList').replaceChildren(...rows.map(({ s, next }) => {
    const li = document.createElement('li');
    const open = Object.assign(document.createElement('button'), { type: 'button', className: 'sub-open' });
    open.innerHTML = '<span class="sub-name"></span><span class="sub-price"></span><span class="sub-when"></span>';
    open.querySelector('.sub-name').textContent = s.name;
    open.querySelector('.sub-price').textContent = `${money(s.price, s.currency)} ${PER[s.period]}`;
    const when = open.querySelector('.sub-when');
    when.textContent = whenText(next, today);
    when.classList.toggle('soon', next - noon(today) <= 3 * 864e5);
    open.addEventListener('click', () => openEditor(s));
    li.append(open);
    return li;
  }));
}

function store(list) {
  items = list;
  if (!bridge.isHosted) localStorage.setItem(KEY, JSON.stringify(items));
  render();
}

function openEditor(s) {
  editing = s ?? null;
  $('subDialogTitle').textContent = t(s ? 'Edit subscription' : 'New subscription');
  f.name.value = s?.name ?? '';
  f.price.value = s?.price ?? '';
  f.currency.value = s?.currency ?? 'TRY';
  f.period.value = s?.period ?? 'month';
  f.start.value = s?.start ?? dayKey(new Date());
  $('subError').textContent = '';
  const del = $('deleteSub');
  del.hidden = !s;
  del.textContent = t('Delete');
  delete del.dataset.armed;
  dialog.showModal();
}

$('subForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = f.name.value.trim();
  const price = Math.round(Number(f.price.value) * 100) / 100;
  const error =
    !name ? t('Give it a name.') :
    !(price > 0 && price <= 1e7) ? t('Enter a price above zero.') :
    !f.start.value ? t('Pick the first payment date.') : '';
  $('subError').textContent = error;
  if (error) return;
  const sub = { id: editing?.id ?? crypto.randomUUID(), name, price, currency: f.currency.value, period: f.period.value, start: f.start.value };
  if (bridge.isHosted) bridge.send('saveSubscription', sub);
  else store(editing ? items.map((x) => (x.id === sub.id ? sub : x)) : [...items, sub]);
  dialog.close();
});

// Two clicks to delete, so a stray click can't remove one.
$('deleteSub').addEventListener('click', (e) => {
  const del = e.currentTarget;
  if (!del.dataset.armed) {
    Object.assign(del, { textContent: t('Sure? Delete') }).dataset.armed = '1';
    return;
  }
  if (bridge.isHosted) bridge.send('deleteSubscription', { id: editing.id });
  else store(items.filter((x) => x.id !== editing.id));
  dialog.close();
});
$('cancelSub').addEventListener('click', () => dialog.close());
$('addSubscription').addEventListener('click', () => openEditor(null));

/** Draws again (a new day moves the renewal dates on). */
export const refreshSubscriptions = () => render();

export function initSubscriptions() {
  if (!bridge.isHosted) {
    try { items = JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { items = []; }
    if (!Array.isArray(items)) items = [];
    render();
    return;
  }
  bridge.on('subscriptions', ({ items: list }) => store(list));
  bridge.send('getSubscriptions');
}
