// The page as a whole: themes, clock formats, Settings tabs, what counts as clickable on the wallpaper, language.
import { test, host, sent, eq, ok, tall, english, $, lastSent, wait, gridNow } from './harness.js';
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

// 2026-12-27: with an account in use the status said "Syncing…" during a sign-in and the button turned into Cancel,
// so a second press ended the sign-in that the first had started: "nothing happened".
test('Google account: an expired sign-in offers Sign in again, and says to look in the browser', async () => {
  const google = { configured: true, accounts: [{ key: 'k1', email: 'me@example.com' }], active: 'k1', busy: false, signingIn: false, needsSignIn: false, status: '', lastSync: null };
  host('google', google);
  ok($('googleAgain').hidden, 'Sign in again shown for a working account');
  host('google', { ...google, needsSignIn: true, status: 'Google sign-in expired. Sign in again.' });
  ok(!$('googleAgain').hidden && $('googleAgain').textContent === 'Sign in again', 'no Sign in again button');
  eq($('googleStatus').textContent, 'Google sign-in expired. Sign in again.', 'status');
  const count = sent.length;
  $('googleAgain').click();
  $('googleAgain').click(); // a double click
  host('google', { ...google, needsSignIn: true, busy: true, signingIn: true, status: 'Finish signing in in your browser…' });
  $('googleAdd').click(); // and one more, on the button that now says Cancel
  eq(sent.slice(count).map((m) => m.type), ['googleAddAccount'], 'presses within a second');
  eq($('googleStatus').textContent, 'Finish signing in in your browser…', 'status while signing in');
  ok($('googleAgain').hidden && $('googleAdd').textContent === 'Cancel sign-in' && !$('googleAdd').disabled, 'buttons while signing in');
  await wait(1050);
  $('googleAdd').click();
  eq(sent.at(-1).type, 'googleCancelSignIn', 'Cancel after a moment');
  host('google', { ...google, lastSync: new Date().toISOString() });
  ok($('googleAgain').hidden, 'Sign in again left after signing in');
  eq($('googleStatus').textContent, 'Calendar and Tasks syncing · last sync just now', 'status after');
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
  // Colours are picked in the page's own picker (Chromium's popup takes no clicks on the wallpaper).
  const accent = $('swatches').querySelector('[data-token="accent"]');
  accent.click();
  ok(!$('colorPicker').hidden && accent.getAttribute('aria-expanded') === 'true', 'a swatch opens the picker');
  const hex = $('colorPicker').querySelector('.cp-hex');
  eq(hex.value, saved.customThemes[1].colors.accent, 'picker starts at the swatch colour');
  const before = sent.length;
  hex.value = '#123456';
  hex.dispatchEvent(new Event('input'));
  eq([token('accent'), sent.length], ['#123456', before], 'typing previews without saving');
  hex.dispatchEvent(new Event('change'));
  eq([lastSent('saveSettings').customThemes[1].colors.accent, token('accent')], ['#123456', '#123456'], 'colour');
  host('settings', lastSent('saveSettings'));
  ok(!$('colorPicker').hidden, 'picker stays open after the save comes back');

  // A drag on the square: to its top-right corner is full saturation and brightness of the hue (#123456, hue 210° → #0080FF).
  const sv = $('colorPicker').querySelector('.cp-sv');
  const r = sv.getBoundingClientRect();
  const at = (type, x, y) => sv.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y }));
  at('pointerdown', r.left + r.width / 2, r.top + r.height / 2);
  at('pointermove', r.right + 50, r.top - 50);
  eq(token('accent'), '#0080FF', 'dragging previews');
  at('pointerup', r.right + 50, r.top - 50);
  eq(lastSent('saveSettings').customThemes[1].colors.accent, '#0080FF', 'released: saved');
  host('settings', lastSent('saveSettings'));
  accent.click();
  ok($('colorPicker').hidden, 'pressing the swatch again closes the picker');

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
  eq(shown(), ['page-assistant'], 'pages shown after →');
  eq($('tab-assistant').getAttribute('aria-selected'), 'true', 'selected tab');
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
  ok(grid.bottom <= innerHeight - 48 - 28 + 1, `cards end at ${grid.bottom} of ${innerHeight}`);
  eq(getComputedStyle($('pageDots')).bottom, '48px', 'page dots');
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

test('Sky: signs, retrogrades, and the coming moons and eclipses, against known dates', async () => {
  const { sunSign, sky, upcoming } = await import('/js/sky.js');
  // The March 1990 equinox was on the 20th at 21:19 UTC: noon that day is still Pisces.
  eq(['1990-03-20', '1990-03-21', '2000-07-04'].map(sunSign), ['pisces', 'aries', 'cancer'], 'sun signs');
  const body = (s, name) => s.bodies.find((b) => b.name === name);
  const april = sky(new Date(Date.UTC(2024, 3, 10, 12)));
  eq([body(april, 'Mercury').sign, body(april, 'Mercury').retrograde, body(april, 'Sun').sign], ['aries', true, 'aries'], 'Mercury retrograde, April 2024');
  eq(body(sky(new Date(Date.UTC(2024, 4, 10, 12))), 'Mercury').retrograde, false, 'Mercury direct, May 2024');
  const full = sky(new Date(Date.UTC(2024, 3, 23, 23, 49)));
  ok(Math.abs(full.phase - 180) < 1 && full.lit > 0.99, `full moon of 23 April 2024: phase ${full.phase}, lit ${full.lit}`);
  const coming = upcoming(new Date(Date.UTC(2024, 3, 1)), 2).map((e) => [e.event, e.kind ?? '', e.date.toISOString().slice(0, 10)]);
  eq(coming, [['solarEclipse', 'total', '2024-04-08'], ['new', '', '2024-04-08'], ['full', '', '2024-04-23'], ['lunarEclipse', 'partial', '2024-09-18']], 'coming events'); // the eclipse peaked at 18:17 UTC, the new moon at 18:21
}, once);

test('Birth date: shown from the host, saved when changed, a future date is not saved', () => {
  host('settings', { birthDate: '1990-03-20' });
  eq($('birthDate').value, '1990-03-20', 'shown');
  const change = (value) => { $('birthDate').value = value; $('birthDate').dispatchEvent(new Event('change')); };
  change('1990-03-21');
  eq(lastSent('saveSettings').birthDate, '1990-03-21', 'saved');
  const count = sent.length;
  change(`${new Date().getFullYear() + 1}-01-01`);
  eq(sent.length, count, 'a future date sent');
  change('');
  eq(lastSent('saveSettings').birthDate, '', 'cleared');
}, once);

test('First-run setup: opens on a new install, one Esc is refused, builds the pages from the cards picked', async () => {
  host('settings', { setupDone: false });
  const dialog = $('setupDialog');
  ok(dialog.open, 'not opened on a new install');
  dialog.dispatchEvent(new Event('cancel', { cancelable: true })); // Esc
  ok(dialog.open, 'Esc closed it');
  const next = () => $('setupNext').click();
  next(); // language
  ok(document.activeElement === $('setupName'), 'focus not on the next question');
  $('setupName').value = ' Ada ';
  $('setupName').dispatchEvent(new Event('change'));
  eq(lastSent('saveSettings').userName, 'Ada', 'name saved');
  next();
  next(); // theme
  const interests = (v) => $('setupInterests').querySelector(`input[value="${v}"]`);
  eq(['Planning', 'Media', 'Devices'].map((v) => interests(v).checked), [true, true, true], 'the default layout ticked');
  for (const v of ['Planning', 'Media', 'Devices', 'Health']) interests(v).click();
  next();
  eq([...$('setupCards').querySelectorAll('input:checked')].map((b) => b.value), ['hydration', 'diet'], 'cards of the interest, all ticked');
  $('setupCards').querySelector('input[value="diet"]').click();
  next();
  eq([$('setupTitle').textContent, $('setupNext').textContent, $('setupCount').textContent], ['Where are you?', 'Finish', 'Step 6 of 6'], 'no folders and accounts step without a card that needs one');
  const layouts = sent.filter((m) => m.type === 'saveLayout').length;
  next();
  eq([dialog.open, $('setupDone').textContent, $('setupNext').textContent], [true, 'Your page is ready.', 'Done'], 'the end says what was made');
  eq(sent.filter((m) => m.type === 'saveLayout').length, layouts + 1, 'layout saved once');
  const { pages } = lastSent('saveLayout');
  eq(pages.flatMap((p) => p.items.map((i) => i.id)).filter((id) => id !== 'clock'), ['hydration'], 'cards on the pages');
  eq(pages[0].items.some((i) => i.id === 'clock'), true, 'clock on page 1');
  next();
  await wait(); // the dialog's close event comes after
  ok(!dialog.open, 'still open after Done');
  eq(lastSent('saveSettings').setupDone, true, 'setupDone');
  eq(localStorage.getItem('verti.setup'), null, 'progress kept');
}, once);

test('Run setup again: starts over with the cards on the pages, adds and takes off only what changed', async () => {
  const layouts = () => sent.filter((m) => m.type === 'saveLayout').length;
  const before = layouts();
  const next = () => $('setupNext').click();
  const toLast = () => { while ($('setupNext').textContent === 'Next') next(); };
  // The cards of v1: the default portrait layout without the v2 cards.
  const grid = document.querySelector('.grid');
  host('layout', { saved: { page: 0, grid: { cols: 4, row: gridNow().row }, pages: [{ items: [
    { id: 'clock', x: 0, y: 0, w: 2, h: 5 }, { id: 'date', x: 0, y: 5, w: 2, h: 2 }, { id: 'greeting', x: 2, y: 5, w: 2, h: 2 },
    { id: 'calendar', x: 0, y: 7, w: 2, h: 12 }, { id: 'today', x: 2, y: 7, w: 1, h: 12 }, { id: 'todo', x: 3, y: 7, w: 1, h: 12 },
    { id: 'week', x: 0, y: 19, w: 4, h: 6 }, { id: 'plans', x: 0, y: 25, w: 1, h: 12 }, { id: 'pc', x: 1, y: 25, w: 1, h: 12 },
    { id: 'music', x: 2, y: 25, w: 2, h: 12 }, { id: 'photos', x: 0, y: 37, w: 2, h: 12 }, { id: 'server', x: 2, y: 37, w: 1, h: 12 },
  ] }] } });
  $('runSetup').click();
  ok($('setupDialog').open, 'not opened');
  eq([$('setupTitle').textContent, $('setupSkip').textContent], ['Welcome to Verti', 'Close'], 'starts at the language');
  next(); next(); next();
  eq([...$('setupInterests').querySelectorAll('input:checked')].map((b) => b.value), ['Planning', 'Media', 'Devices'], 'interests of the cards now');
  next();
  eq([...$('setupCards').querySelectorAll('input:checked')].length, 9, 'the cards now');
  toLast();
  eq([$('setupNext').textContent, $('setupChanges').hidden, $('setupChanges').textContent], ['Update my pages', false, 'No changes to your cards.'], 'the last step says what changes');
  $('setupSkip').click();
  await wait();
  eq([$('setupDialog').open, layouts()], [false, before], 'Close left the layout');

  // Finish with nothing changed, for the places the cards are in now.
  $('runSetup').click();
  toLast();
  next();
  eq($('setupDone').textContent, 'Your cards stay as they were.', 'nothing changed');
  const spots = (pages) => Object.fromEntries(pages.flatMap((p, n) => p.items.map((i) => [i.id, [n, i.x, i.y]])));
  const was = spots(lastSent('saveLayout').pages);
  next();
  await wait();

  // Plans off, Health on with only hydration.
  $('runSetup').click();
  next(); next(); next();
  $('setupInterests').querySelector('input[value="Health"]').click();
  next();
  $('setupCards').querySelector('input[value="plans"]').click();
  $('setupCards').querySelector('input[value="diet"]').click();
  toLast();
  eq($('setupChanges').textContent, 'Adds: Hydration. Takes off: Plans. They wait in Add card, and their data stays.', 'the changes listed');
  next();
  eq($('setupDone').textContent, 'Added: Hydration. Taken off: Plans. They wait in Add card, and their data stays.', 'the changes made');
  const { pages } = lastSent('saveLayout');
  const now = spots(pages.slice(0, 1));
  ok(now.hydration, 'hydration not on the page with room for it');
  ok(!now.plans && !now.diet, 'plans off');
  for (const id of ['clock', 'calendar', 'today', 'week', 'todo', 'music', 'photos', 'pc', 'server']) eq([id, ...now[id]], [id, ...was[id]], 'a card kept its place');
  next();
  await wait();
}, once);

test('First-run setup: every card picked lands on exactly one page, none overlapping', async () => {
  $('runSetup').click();
  for (let n = 0; n < 3; n++) $('setupNext').click(); // language, name, theme
  for (const box of $('setupInterests').querySelectorAll('input:not(:checked)')) box.click();
  $('setupNext').click();
  for (const box of $('setupCards').querySelectorAll('input:not(:checked)')) box.click(); // cards not on the pages now start unticked
  while ($('setupDone').closest('.setup-step').hidden) $('setupNext').click(); // cards, place, folders and accounts
  $('setupNext').click(); // Done
  await wait();
  const { pages } = lastSent('saveLayout');
  const cards = pages.flatMap((p) => p.items.map((i) => i.id)).filter((id) => id !== 'clock');
  eq(cards.toSorted(), ['astrology', 'calendar', 'diet', 'finance', 'hydration', 'music', 'pc', 'photos', 'plans', 'server', 'subscriptions', 'today', 'todo', 'week'], 'each card once');
  const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
  for (const p of pages) ok(p.items.every((a, i) => p.items.slice(i + 1).every((b) => apart(a, b))), 'cards overlap');
}, () => english());

test('Sync between devices: needs an account, asks for Drive, then shows the last sync', () => {
  const state = { on: false, account: null, connected: false, connecting: false, busy: false, error: null, lastSync: null, devices: 0 };
  host('deviceSync', state);
  ok($('deviceSyncToggle').disabled && $('deviceSyncConnect').hidden, 'switch usable without a Google account');
  host('deviceSync', { ...state, account: 'me@example.com' });
  ok(!$('deviceSyncToggle').disabled && !$('deviceSyncToggle').checked, 'switch not usable with an account');
  $('deviceSyncToggle').click();
  eq(lastSent('setDeviceSync'), { on: true }, 'switch turned on');
  host('deviceSync', { ...state, account: 'me@example.com', on: true });
  ok(!$('deviceSyncConnect').hidden && $('deviceSyncConnect').textContent === 'Allow Google Drive', 'no Allow button without Drive');
  $('deviceSyncConnect').click();
  ok(sent.at(-1).type === 'deviceSyncConnect', 'Allow not sent');
  host('deviceSync', { ...state, account: 'me@example.com', on: true, connecting: true });
  $('deviceSyncConnect').click();
  ok(sent.at(-1).type === 'deviceSyncCancelConnect', 'Cancel not sent while waiting');
  host('deviceSync', { ...state, account: 'me@example.com', on: true, connected: true, devices: 2, lastSync: new Date().toISOString() });
  ok($('deviceSyncConnect').hidden, 'Allow button left after Drive was allowed');
  eq($('deviceSyncStatus').textContent, 'Syncing through me@example.com · 2 devices · last sync just now', 'status');
}, once);
