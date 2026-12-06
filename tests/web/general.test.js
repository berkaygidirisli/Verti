// The page as a whole: themes, clock formats, Settings tabs, what counts as clickable on the wallpaper, language.
import { test, host, eq, ok, tall, english, $ } from './harness.js';
import { t, pct, num } from '/js/i18n.js';

const once = () => tall() && english();
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim().toUpperCase();

test('Themes: Ember and Cream colour the page, Ember after sunset only at night', () => {
  host('settings', { theme: 'ember' });
  eq([token('bg'), token('accent'), document.documentElement.dataset.theme], ['#1C1C1C', '#FF7A1A', 'ember'], 'Ember');
  host('settings', { theme: 'cream', emberAtNight: true, night: false });
  eq(document.documentElement.dataset.theme, 'cream', 'theme by day');
  host('settings', { night: true });
  eq(document.documentElement.dataset.theme, 'ember', 'theme at night');
  host('settings', { emberAtNight: false, night: false });
  eq([token('bg'), token('accent')], ['#F4EFE4', '#85683F'], 'Cream');
}, once);

test('Clock: 24-hour and 12-hour, and the date formats', () => {
  host('settings', { clock24: true, dateFormat: 'short' });
  ok(/^\d\d:\d\d$/.test($('clock').textContent), `24-hour clock reads "${$('clock').textContent}"`);
  ok(/^\d\d\/\d\d\/\d{4}$/.test($('date').textContent), `short date reads "${$('date').textContent}"`);
  host('settings', { clock24: false, dateFormat: 'long' });
  ok(/(AM|PM)$/.test($('clock').textContent), `12-hour clock reads "${$('clock').textContent}"`);
  ok($('date').textContent.includes(new Date().getFullYear()), `long date reads "${$('date').textContent}"`);
  host('settings', { clock24: true });
}, once);

test('Settings tabs: one page at a time, arrow keys move between tabs', () => {
  $('tab-layout').click();
  const shown = () => [...document.querySelectorAll('.settings-page')].filter((p) => !p.hidden).map((p) => p.id);
  eq(shown(), ['page-layout'], 'pages shown');
  $('tab-layout').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  eq(shown(), ['page-general'], 'pages shown after →');
  eq($('tab-general').getAttribute('aria-selected'), 'true', 'selected tab');
  $('tab-appearance').click();
}, once);

test('On the wallpaper, buttons take a press and empty space leaves it to the desktop', () => {
  const at = (el) => {
    const r = el.getBoundingClientRect();
    return window.vertiClickable((r.left + r.width / 2) * devicePixelRatio, (r.top + r.height / 2) * devicePixelRatio);
  };
  ok(at($('openSettings')), 'the Settings button was not clickable');
  ok(!at($('clock')), 'the clock took the press from the desktop');
}, once);

test('Turkish: page texts, numbers and percentages', () => {
  eq(document.documentElement.lang, 'tr', 'page language');
  eq($('openSettings').getAttribute('aria-label'), 'Ayarlar', 'Settings button');
  eq(t('{0} of {1} done', 1, 2), '2 görevden 1 tamam', 'filled text, places swapped');
  eq([pct(13), num(9.7)], ['%13', '9,7'], 'number formats');
}, () => !english());

test('English: numbers and percentages', () => {
  eq([pct(13), num(9.7)], ['13%', '9.7'], 'number formats');
}, once);

test('Every Turkish text keeps the {0} {1} … places of its English one', async () => {
  const table = await (await fetch('/i18n/tr.json')).json();
  const places = (s) => [...s.matchAll(/\{\d\}/g)].map((m) => m[0]).sort().join();
  const bad = Object.entries(table).filter(([en, tr]) => !tr.trim() || places(en) !== places(tr)).map(([en]) => en);
  eq(bad, [], 'texts with missing or extra places');
}, once);

test("Cards, dots and buttons stay clear of the taskbar's room on the monitor", () => {
  const px = (n) => n * devicePixelRatio; // the host sends window pixels
  host('settings', { insets: { top: 0, right: 0, bottom: px(48), left: 0 } });
  const grid = document.querySelector('.grid').getBoundingClientRect();
  ok(grid.bottom <= innerHeight - 48 - 44 + 1, `cards end at ${grid.bottom} of ${innerHeight}`);
  eq(getComputedStyle($('pageDots')).bottom, '60px', 'page dots');
  host('settings', { insets: null });
  ok(document.querySelector('.grid').getBoundingClientRect().bottom > grid.bottom, 'room kept without a taskbar');
}, () => tall() && english());
