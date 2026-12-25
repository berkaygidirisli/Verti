// Finance: the prices the owner follows (currencies, Turkish gold, crypto, funds), all in TRY, what he owns of them and
// its worth, and a graph per item. The host fetches prices every 5 minutes and keeps one per day (FinanceStore.cs);
// funds have no source, so their prices are typed here.
import * as bridge from '../bridge.js';
import { t, lang, locale, time } from '../i18n.js';
import { dayKey } from './calendar.js';
import { defineTools, findOne } from '../tools.js';

const $ = (id) => document.getElementById(id);
const CURRENCIES = ['USD', 'EUR', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'SAR', 'AED', 'RUB', 'CNY', 'SEK', 'NOK', 'DKK', 'KWD', 'QAR', 'AZN'];
const GOLDS = { 'gram-altin': t('Gram gold'), 'ceyrek-altin': t('Quarter gold (çeyrek)'), 'yarim-altin': t('Half gold (yarım)'),
  'tam-altin': t('Full gold (tam)'), 'cumhuriyet-altini': t('Republic gold (Cumhuriyet)') };
const SOURCES = { currency: 'Truncgil', gold: 'Truncgil', crypto: 'CoinGecko' };
const currencyName = new Intl.DisplayNames(locale ? [locale] : undefined, { type: 'currency' });

let state = { items: [], holdings: [], error: null };
let open = null;        // the item whose graph is shown, by id
let days = 30;
let history = null;     // last `financeHistory` for the open item
let editing = null;     // the holding in the dialog
let searchSent = '';

/** Prices: whole lira when large, two decimals, four under 10 (a currency or a fund's unit). */
export function money(n, digits) {
  const d = digits ?? (Math.abs(n) >= 1000 ? 0 : Math.abs(n) >= 10 ? 2 : 4);
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'TRY', currencyDisplay: 'narrowSymbol', minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d }).format(n);
}
const amount = (n) => n.toLocaleString(locale, { maximumFractionDigits: 8 });
// Always `digits` decimals, so the rows line up (0.00%, not 0%).
const signed = (n, digits = 1) => {
  const s = Math.abs(n).toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return (n > 0 ? '+' : n < 0 ? '−' : '') + (lang === 'tr' ? `%${s}` : `${s}%`);
};
const arrow = (n) => (n > 0 ? '▲ ' : n < 0 ? '▼ ' : '');
const item = (id) => state.items.find((i) => i.id === id);
const owned = (id) => state.holdings.filter((h) => h.item === id);

/** What the owner's holdings are worth now, what they cost, and how much of the worth moved today. */
export function totals(s) {
  let worth = 0, cost = 0, today = 0, priced = 0;
  for (const h of s.holdings) {
    const it = s.items.find((i) => i.id === h.item);
    if (it?.price == null) continue;
    const value = h.amount * it.price;
    priced++;
    worth += value;
    cost += h.cost;
    if (it.change != null) today += value - value / (1 + it.change / 100);
  }
  return { worth, cost, today, priced };
}

function updated(it) {
  if (!it?.at) return '';
  const at = new Date(it.at);
  return it.date === dayKey(new Date()) ? time(at) : at.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

function render() {
  const { items, holdings } = state;
  $('finEmpty').hidden = items.length > 0;
  const sum = totals(state);
  $('finTotal').hidden = !sum.priced;
  if (sum.priced) {
    $('finWorth').textContent = money(sum.worth, 0);
    const gain = sum.worth - sum.cost;
    const parts = [];
    if (sum.cost > 0) parts.push(t('{0} ({1}) since bought', (gain >= 0 ? '+' : '−') + money(Math.abs(gain), 0), signed((gain / sum.cost) * 100)));
    if (sum.today) parts.push(t('{0} today', (sum.today >= 0 ? '+' : '−') + money(Math.abs(sum.today), 0)));
    $('finGain').textContent = parts.join(' · ');
  }

  $('finList').replaceChildren(...items.map((it) => {
    const li = document.createElement('li');
    const btn = Object.assign(document.createElement('button'), { type: 'button', className: 'sub-open fin-row' });
    btn.innerHTML = '<span class="sub-name"></span><span class="sub-price"></span><span class="sub-when"></span><span class="fin-change"></span>';
    btn.querySelector('.sub-name').textContent = it.name;
    btn.querySelector('.sub-price').textContent = it.price == null ? '—' : money(it.price);
    const mine = owned(it.id);
    const units = mine.reduce((n, h) => n + h.amount, 0);
    btn.querySelector('.sub-when').textContent = mine.length && it.price != null
      ? t('You own {0} · {1}', amount(units), money(units * it.price, 0))
      : it.kind === 'fund' && it.price == null ? t('Enter its price') : '';
    btn.querySelector('.fin-change').textContent = it.change == null ? '' : arrow(it.change) + signed(it.change, 2);
    btn.addEventListener('click', () => showDetail(it.id));
    li.append(btn);
    return li;
  }));

  const kinds = [...new Set(items.map((i) => SOURCES[i.kind]).filter(Boolean))];
  const last = items.map((i) => i.at).filter(Boolean).sort().at(-1);
  $('finSource').textContent = [kinds.length ? t('Prices: {0}', kinds.join(', ')) : '', last ? t('updated {0}', updated(items.find((i) => i.at === last))) : '',
    state.error ?? ''].filter(Boolean).join(' · ');
  $('finSource').classList.toggle('form-error', Boolean(state.error));

  if (open && !item(open)) showList(); // stopped following it elsewhere
  else if (open) renderDetail();
}

// ---------- One item: its graph and holdings ----------

/** "Stop following" asks once more first; the question must not wait, answered, for the next item opened. */
function disarmUnfollow() {
  const btn = $('finUnfollow');
  delete btn.dataset.armed;
  btn.textContent = t('Stop following');
}

function showDetail(id) {
  disarmUnfollow();
  open = id;
  history = null;
  $('finMain').hidden = true;
  $('finDetail').hidden = false;
  renderDetail();
  askHistory();
  $('finBack').focus();
}

function showList() {
  disarmUnfollow();
  open = null;
  $('finDetail').hidden = true;
  $('finMain').hidden = false;
}

function askHistory() {
  if (bridge.isHosted) bridge.send('getFinanceHistory', { id: open, days });
  else showHistory({ id: open, days, points: previewHistory(item(open), days) });
}

function showHistory(h) {
  if (h.id !== open || h.days !== days) return; // an answer for a graph no longer shown
  history = h;
  renderDetail();
}

function renderDetail() {
  const it = item(open);
  $('finName').textContent = it.name;
  $('finPrice').textContent = it.price == null ? '—' : money(it.price);
  for (const b of document.querySelectorAll('#finDetail [data-days]')) b.setAttribute('aria-pressed', String(Number(b.dataset.days) === days));
  $('finSetPrice').hidden = it.kind !== 'fund';
  drawChart(history?.points ?? []);

  $('finHoldings').replaceChildren(...owned(open).map((h) => {
    const li = document.createElement('li');
    const btn = Object.assign(document.createElement('button'), { type: 'button', className: 'sub-open' });
    btn.innerHTML = '<span class="sub-name"></span><span class="sub-price"></span><span class="sub-when"></span>';
    const bought = new Date(`${h.date}T12:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
    btn.querySelector('.sub-name').textContent = t('{0} on {1}', amount(h.amount), bought);
    const now = it.price == null ? null : h.amount * it.price;
    btn.querySelector('.sub-price').textContent = now == null ? '—' : money(now, 0);
    btn.querySelector('.sub-when').textContent = h.cost > 0 && now != null
      ? t('Paid {0} · {1}', money(h.cost, 0), signed(((now - h.cost) / h.cost) * 100)) : t('Paid {0}', money(h.cost, 0));
    btn.addEventListener('click', () => openHolding(h));
    li.append(btn);
    return li;
  }));
}

/** The price line for the range, scaled to its own low and high, with the area under it. */
function drawChart(points) {
  const svg = $('finChart');
  const note = $('finChartNote');
  $('finRangeChange').textContent = '';
  if (points.length < 2) {
    svg.replaceChildren();
    note.textContent = history ? t('Not enough days yet: Verti keeps one price a day from when you add an item.') : '';
    return;
  }
  const prices = points.map((p) => p.price);
  const lo = Math.min(...prices), hi = Math.max(...prices);
  const first = new Date(`${points[0].date}T12:00`).getTime(), span = new Date(`${points.at(-1).date}T12:00`).getTime() - first || 1;
  const xy = points.map((p) => [((new Date(`${p.date}T12:00`).getTime() - first) / span) * 100, 38 - ((p.price - lo) / (hi - lo || 1)) * 36]);
  const line = xy.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  svg.innerHTML = `<polygon class="fin-area" points="0,40 ${line} 100,40"/><polyline class="fin-line" points="${line}"/>`;
  const change = (prices.at(-1) / prices[0] - 1) * 100;
  $('finRangeChange').textContent = t('{0} in this range', arrow(change) + signed(change));
  note.textContent = t('Low {0} · high {1}', money(lo), money(hi));
  svg.setAttribute('aria-label', t('Price graph: from {0} to {1}', money(prices[0]), money(prices.at(-1))));
}

// ---------- Follow a price ----------

const ff = $('finFollowForm').elements;

function showKind() {
  for (const el of $('finFollowForm').querySelectorAll('[data-for]')) el.hidden = el.dataset.for !== ff.kind.value;
  $('finFollowError').textContent = '';
}

function openFollow() {
  const followed = new Set(state.items.map((i) => i.id));
  const options = (list) => list.filter(([code]) => !followed.has(code[0])).map(([[, value], text]) => new Option(text, value));
  ff.currency.replaceChildren(...options(CURRENCIES.map((c) => [[`currency:${c}`, c], `${c} · ${currencyName.of(c)}`])));
  ff.gold.replaceChildren(...options(Object.entries(GOLDS).map(([code, name]) => [[`gold:${code}`, code], name])));
  ff.query.value = '';
  ff.fund.value = '';
  ff.fundName.value = '';
  $('finCoins').replaceChildren();
  $('finCoinStatus').textContent = '';
  showKind();
  $('finFollowDialog').showModal();
}

let searchTimer = 0;
function searchCoins() {
  clearTimeout(searchTimer);
  const query = ff.query.value.trim();
  if (!query) { $('finCoins').replaceChildren(); $('finCoinStatus').textContent = ''; return; }
  searchTimer = setTimeout(() => {
    searchSent = ff.query.value;
    $('finCoinStatus').textContent = t('Searching…');
    if (bridge.isHosted) bridge.send('searchCrypto', { query: searchSent });
    else showCoins({ query: searchSent, items: [{ id: 'bitcoin', name: 'Bitcoin', symbol: 'BTC' }], error: null });
  }, 400);
}

function showCoins({ query, items, error }) {
  if (query !== searchSent) return; // an answer to an older search
  $('finCoinStatus').textContent = error ?? (items.length ? '' : t('No coins found.'));
  $('finCoins').replaceChildren(...(items ?? []).map((c, i) => {
    const li = document.createElement('li');
    const label = document.createElement('label');
    const radio = Object.assign(document.createElement('input'), { type: 'radio', name: 'coin', value: c.id, checked: i === 0 });
    radio.dataset.name = c.name;
    label.append(radio, ` ${c.name} `, Object.assign(document.createElement('span'), { className: 'muted', textContent: c.symbol.toUpperCase() }));
    li.append(label);
    return li;
  }));
}

$('finFollowForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const kind = ff.kind.value;
  let code = '', name = '';
  if (kind === 'currency' || kind === 'gold') {
    code = ff[kind].value;
    name = kind === 'gold' ? GOLDS[code] : code ? `${code} · ${currencyName.of(code)}` : '';
  } else if (kind === 'crypto') {
    const picked = $('finCoins').querySelector('input:checked');
    code = picked?.value ?? '';
    name = picked?.dataset.name ?? '';
  } else {
    code = ff.fund.value.trim().toUpperCase();
    name = ff.fundName.value.trim() || code;
  }
  const error = !code ? t(kind === 'crypto' ? 'Search for a coin and pick it.' : kind === 'fund' ? 'Enter the fund code.' : 'You already follow all of these.')
    : kind === 'fund' && !/^[A-Z0-9]{2,6}$/.test(code) ? t('A fund code is 2 to 6 letters or digits, like TTE.') : '';
  $('finFollowError').textContent = error;
  if (error) return;
  if (bridge.isHosted) bridge.send('saveFinanceItem', { kind, code, name });
  else setState({ ...state, items: [...state.items, { id: `${kind}:${code}`, kind, code, name, price: null, change: null, date: null, at: null }] });
  $('finFollowDialog').close();
});

// ---------- A holding ----------

const hf = $('finHoldingForm').elements;

function openHolding(h) {
  editing = h ?? null;
  $('finHoldingTitle').textContent = t(h ? 'Edit: {0}' : 'I own some: {0}', item(open).name);
  hf.amount.value = h?.amount ?? '';
  hf.cost.value = h?.cost ?? '';
  hf.date.value = h?.date ?? dayKey(new Date());
  hf.date.max = dayKey(new Date());
  $('finHoldingError').textContent = '';
  const del = $('deleteHolding');
  del.hidden = !h;
  del.textContent = t('Delete');
  delete del.dataset.armed;
  $('finHoldingDialog').showModal();
}

/** Why a holding can't be saved, or null: the dialog's checks, which the assistant's go through too. */
function holdingError({ amount: amt, cost, date }) {
  return !(amt > 0 && amt < 1e12) ? t('Enter how much you own.') : !(cost >= 0 && cost < 1e12) ? t('Enter what you paid, or 0.')
    : !date || date > dayKey(new Date()) ? t('Pick the day you bought it.') : null;
}
function saveHolding(h) {
  if (bridge.isHosted) bridge.send('saveHolding', h);
  else setState({ ...state, holdings: [...state.holdings.filter((x) => x.id !== h.id), h] });
}
function deleteHolding(id) {
  if (bridge.isHosted) bridge.send('deleteHolding', { id });
  else setState({ ...state, holdings: state.holdings.filter((x) => x.id !== id) });
}

$('finHoldingForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const h = { id: editing?.id ?? crypto.randomUUID(), item: open, amount: Math.round(Number(hf.amount.value) * 1e8) / 1e8, cost: Math.round(Number(hf.cost.value || 0) * 100) / 100, date: hf.date.value };
  const error = holdingError(h);
  $('finHoldingError').textContent = error ?? '';
  if (error) return;
  saveHolding(h);
  $('finHoldingDialog').close();
});

// Two clicks to delete, so a stray click can't remove one.
$('deleteHolding').addEventListener('click', (e) => {
  const del = e.currentTarget;
  if (!del.dataset.armed) {
    Object.assign(del, { textContent: t('Delete?') }).dataset.armed = '1';
    return;
  }
  deleteHolding(editing.id);
  $('finHoldingDialog').close();
});

// ---------- A fund's price ----------

const pf = $('finPriceForm').elements;

$('finSetPrice').addEventListener('click', () => {
  $('finPriceTitle').textContent = t('Price of {0}', item(open).name);
  pf.price.value = '';
  pf.date.value = dayKey(new Date());
  pf.date.max = dayKey(new Date());
  $('finPriceError').textContent = '';
  $('finPriceDialog').showModal();
});

$('finPriceForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const price = Number(pf.price.value);
  const error = !(price > 0) ? t('Enter a price above zero.') : !pf.date.value || pf.date.value > dayKey(new Date()) ? t('Pick a day up to today.') : '';
  $('finPriceError').textContent = error;
  if (error) return;
  const data = { item: open, date: pf.date.value, price: Math.round(price * 1e6) / 1e6 };
  if (bridge.isHosted) {
    bridge.send('setFundPrice', data);
    bridge.send('getFinanceHistory', { id: open, days });
  } else {
    setState({ ...state, items: state.items.map((i) => (i.id === open ? { ...i, price: data.price, date: data.date, at: `${data.date}T12:00` } : i)) });
  }
  $('finPriceDialog').close();
});

// ---------- Wiring ----------

function setState(s) {
  state = { items: s?.items ?? [], holdings: s?.holdings ?? [], error: s?.error ?? null };
  render();
}

$('addFinance').addEventListener('click', openFollow);
ff.kind.addEventListener('change', showKind);
ff.query.addEventListener('input', searchCoins);
$('cancelFinFollow').addEventListener('click', () => $('finFollowDialog').close());
$('cancelHolding').addEventListener('click', () => $('finHoldingDialog').close());
$('cancelFinPrice').addEventListener('click', () => $('finPriceDialog').close());
$('finBack').addEventListener('click', showList);
$('finAddHolding').addEventListener('click', () => openHolding(null));
$('finUnfollow').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  if (!btn.dataset.armed) { // two clicks: it takes the holdings and prices with it
    Object.assign(btn, { textContent: t('Stop following, and forget what I own?') }).dataset.armed = '1';
    return;
  }
  if (bridge.isHosted) bridge.send('deleteFinanceItem', { id: open });
  else setState({ ...state, items: state.items.filter((i) => i.id !== open), holdings: state.holdings.filter((h) => h.item !== open) });
  showList();
});
for (const b of document.querySelectorAll('#finDetail [data-days]')) {
  b.addEventListener('click', () => {
    days = Number(b.dataset.days);
    history = null;
    renderDetail();
    askHistory();
  });
}

/** Browser preview: made-up daily prices around today's. */
function previewHistory(it, n) {
  const today = new Date();
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(today);
    d.setDate(d.getDate() - (n - 1 - i));
    return { date: dayKey(d), price: (it.price ?? 1) * (1 + Math.sin(i / 3) * 0.03 - (n - i) * 0.001) };
  });
}

export function initFinance() {
  document.addEventListener('clock24', render); // the "updated" time
  if (bridge.isHosted) {
    bridge.on('finance', setState);
    bridge.on('financeHistory', showHistory);
    bridge.on('cryptoResults', showCoins);
    bridge.send('getFinance');
    return;
  }
  const now = `${dayKey(new Date())}T14:05`;
  setState({
    items: [
      { id: 'currency:USD', kind: 'currency', code: 'USD', name: `USD · ${currencyName.of('USD')}`, price: 50.9945, change: 0.12, date: dayKey(new Date()), at: now },
      { id: 'gold:gram-altin', kind: 'gold', code: 'gram-altin', name: GOLDS['gram-altin'], price: 6194.2, change: -0.09, date: dayKey(new Date()), at: now },
      { id: 'crypto:bitcoin', kind: 'crypto', code: 'bitcoin', name: 'Bitcoin', price: 2426505, change: 2.18, date: dayKey(new Date()), at: now },
    ],
    holdings: [{ id: 'h1', item: 'gold:gram-altin', amount: 10, cost: 55000, date: '2026-01-02' }],
    error: null,
  });
}

// ---------- The assistant's actions (js/tools.js) ----------
// Holdings only: following a new item needs the follow dialog's search (a coin's id, a fund's code).

defineTools('finance', [
  {
    name: 'finance_list',
    description: 'The followed items (currencies, gold, crypto, funds) with their latest price in TRY and today\'s change, and what the owner holds of each (with ids), and the total worth.',
    run: () => ({ result: { items: state.items.map(({ id, kind, name, price, change, date }) => ({ id, kind, name, priceTRY: price, changePct: change, date })), holdings: state.holdings, ...totals(state) } }),
  },
  {
    name: 'finance_add_holding',
    description: 'Record that the owner bought some of a followed item.',
    params: {
      item: { type: 'string', required: true, description: 'The item\'s id (from finance_list), or words from its name.' },
      amount: { type: 'number', required: true, min: 0.00000001, description: 'How much: units, grams, pieces of gold, coins.' },
      cost: { type: 'number', min: 0, description: 'What was paid in all, in TRY. Default 0.' },
      date: { type: 'string', format: 'date', description: 'The day bought, not in the future. Default today.' },
    },
    run: ({ item: which, amount: amt, cost = 0, date = dayKey(new Date()) }) => {
      const { item: it, ...miss } = findOne(state.items, which, 'item', (i) => `${i.name} ${i.code}`);
      if (!it) return miss;
      const h = { id: crypto.randomUUID(), item: it.id, amount: Math.round(amt * 1e8) / 1e8, cost: Math.round(cost * 100) / 100, date };
      const bad = holdingError(h);
      if (bad) return { error: bad };
      saveHolding(h);
      return { result: h, done: t('Added {0} {1} to what you own', amount(h.amount), it.name), undo: () => deleteHolding(h.id) };
    },
  },
  {
    name: 'finance_remove_holding',
    description: 'Delete one of the owner\'s holdings, by its id (from finance_list).',
    params: { id: { type: 'string', required: true, maxLength: 100, description: 'The holding\'s id.' } },
    run: ({ id }) => {
      const h = state.holdings.find((x) => x.id === id);
      if (!h) return { error: `No holding has the id ${id}.` };
      deleteHolding(h.id);
      return { result: { removed: h }, done: t('Deleted a holding of {0}', item(h.item)?.name ?? h.item), undo: () => saveHolding(h) };
    },
  },
]);
