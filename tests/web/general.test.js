// The page as a whole: themes, clock formats, Settings tabs, what counts as clickable on the wallpaper, language.
import { test, host, sent, eq, ok, tall, english, $, lastSent } from './harness.js';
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
  eq([token('bg'), token('accent')], ['#F4EFE4', '#7A5E37'], 'Cream');
}, once);

test('Themes: Vice, and any number of own themes: new, colour, rename, delete', () => {
  host('settings', { theme: 'vice', customThemes: [] });
  eq([token('bg'), token('accent'), token('clock')], ['#1B1035', '#FF5FA8', '#FF5FA8'], 'Vice');
  eq(getComputedStyle(document.querySelector('.clock')).getPropertyValue('color') !== '', true, 'clock colour');
  ok($('themeEditor').hidden, 'editor shown for a built-in theme');

  const pill = (text) => [...$('themePills').querySelectorAll('.pill')].find((p) => p.textContent === text);
  pill('+ New theme').click();
  let saved = lastSent('saveSettings');
  eq([saved.customThemes.length, saved.customThemes[0].name, saved.customThemes[0].colors.bg, saved.customThemes[0].colors.clock, saved.theme], [1, 'Theme 1', '#1B1035', '#FF5FA8', saved.customThemes[0].id], 'first new theme copies the one on screen');
  host('settings', { customThemes: [{ id: 'old', name: 'Old', colors: { ...saved.customThemes[0].colors, clock: undefined, text: '#ABCDEF' } }], theme: 'old' });
  eq(token('clock'), '#ABCDEF', 'a theme from before the clock colour uses its text colour');
  host('settings', saved);
  pill('Cream').click();
  host('settings', lastSent('saveSettings'));
  pill('+ New theme').click();
  saved = lastSent('saveSettings');
  eq(saved.customThemes.map((c) => c.name), ['Theme 1', 'Theme 2'], 'second new theme');
  eq(saved.customThemes[1].colors.bg, '#F4EFE4', 'copied from Cream');
  host('settings', saved);
  ok(!$('themeEditor').hidden, 'editor hidden for an own theme');

  $('themeName').value = '  Night drive ';
  $('themeName').dispatchEvent(new Event('change'));
  eq(lastSent('saveSettings').customThemes[1].name, 'Night drive', 'renamed');
  host('settings', lastSent('saveSettings'));
  const accent = $('swatches').querySelector('[data-token="accent"]');
  accent.value = '#123456';
  accent.dispatchEvent(new Event('input'));
  accent.dispatchEvent(new Event('change'));
  eq([lastSent('saveSettings').customThemes[1].colors.accent, token('accent')], ['#123456', '#123456'], 'colour');
  host('settings', lastSent('saveSettings'));

  $('deleteTheme').click();
  $('deleteTheme').click();
  saved = lastSent('saveSettings');
  eq([saved.customThemes.map((c) => c.name), saved.theme], [['Theme 1'], 'cream'], 'deleted');
  host('settings', { ...saved, customThemes: [] });
  eq([...$('themePills').querySelectorAll('.pill')].map((p) => p.textContent), ['Cream', 'Ember', 'Vice', '+ New theme'], 'pills');
  eq([...document.querySelectorAll('[data-theme="ember"] .pill-dots span')].map((d) => getComputedStyle(d).backgroundColor), ['rgb(28, 28, 28)', 'rgb(38, 38, 38)', 'rgb(255, 122, 26)'], 'Ember pill colors');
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

test('Settings drawer: Esc closes it, the page behind is inert, focus goes back to the gear', () => {
  $('openSettings').click();
  eq([$('settings').hidden, document.querySelector('main').inert, document.activeElement.id], [false, true, 'closeSettings'], 'opened');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  eq([$('settings').hidden, document.querySelector('main').inert, document.activeElement.id], [true, false, 'openSettings'], 'closed');
}, once);

test('Reset layout takes two clicks, even when the page loses focus between them', () => {
  const saves = () => sent.filter((m) => m.type === 'saveLayout').length;
  const before = saves();
  $('resetLayout').click();
  eq([$('resetLayout').textContent, saves()], ['Reset all pages?', before], 'first click only asks');
  $('resetLayout').dispatchEvent(new FocusEvent('blur', { relatedTarget: null })); // the desktop took the focus (wallpaper)
  $('resetLayout').click();
  eq([$('resetLayout').textContent, saves()], ['Reset layout', before + 1], 'reset');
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

test('Clear names: each "+ Add" says what it adds, Edit layout says what it does, an error has its own mark', () => {
  eq([$('addPlan').getAttribute('aria-label'), $('addSubscription').getAttribute('aria-label')], ['Add a plan', 'Add a subscription'], 'add buttons');
  eq($('editLayout').textContent, 'Edit layout', 'layout button');
  const error = $('planError');
  eq(getComputedStyle(error, '::before').content, 'none', 'mark with no error');
  error.textContent = 'Something went wrong';
  eq(getComputedStyle(error, '::before').content, '"!"', 'error mark');
  error.textContent = '';
}, () => english() && tall());
