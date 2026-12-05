import { themes, applyTheme } from './themes.js';
import { initThemeEditor, showThemeEditor } from './theme-editor.js';
import * as bridge from './bridge.js';
import { t, lang, translatePage } from './i18n.js';
import { startClock } from './widgets/clock.js';
import { initCalendar, setEvents, showToday } from './widgets/calendar.js';
import { initEvents, loadEvents, deleteEvent } from './events.js';
import { openEventEditor } from './event-editor.js';
import { openDay, setDayEvents } from './day-dialog.js';
import { initTodo } from './widgets/todo.js';
import { initPlans } from './widgets/plans.js';
import { initMusic } from './widgets/music.js';
import { renderStats, startMockStats } from './widgets/stats.js';
import { initServer } from './widgets/server.js';
import { initPhotos, pausePhotos } from './widgets/photos.js';
import { initLayout, setLayout, resetLayout, endDrag, setSnap } from './layout.js';
import { initAccounts } from './accounts.js';

const state = { theme: 'cream', animations: true, userName: '', followReducedMotion: true, pauseWhenFullscreen: true, hotkeyModifiers: 12, hotkeyKey: 0x44 };
// What the browser preview keeps in localStorage; hosted, the host keeps everything.
const LOCAL = ['theme', 'animations', 'userName', 'customTheme', 'emberAtNight', 'followReducedMotion'];
const $ = (id) => document.getElementById(id);
let tickClock = null;
translatePage(); // before any widget draws

// ---------- Settings ----------

function applySettings(settings) {
  Object.assign(state, settings);
  if (state.customTheme) themes.custom = state.customTheme;
  applyTheme(state.emberAtNight && state.night ? 'ember' : state.theme);
  document.body.classList.toggle('no-anim', !state.animations);
  document.body.classList.toggle('follow-rm', state.followReducedMotion);
  const bg = state.backgroundOn && state.backgroundImage;
  document.body.classList.toggle('has-bg', Boolean(bg));
  // The query changes with the file, so a newly chosen picture isn't taken from the cache.
  document.body.style.setProperty('--bg-image', bg ? `url("https://photos.verti.local/background?v=${encodeURIComponent(bg)}")` : 'none');
  syncSettingsUi();
  tickClock?.();
}

/** Applies a change and stores it: hosted, the host saves (and validates) it; in a browser, localStorage. */
function saveSettings(patch) {
  applySettings(patch);
  if (bridge.isHosted) bridge.send('saveSettings', patch);
  else localStorage.setItem('verti.settings', JSON.stringify(Object.fromEntries(LOCAL.map((k) => [k, state[k]]))));
}

function syncSettingsUi() {
  for (const pill of document.querySelectorAll('#themePills .pill')) {
    pill.setAttribute('aria-pressed', String(pill.dataset.theme === state.theme));
  }
  $('themeEditor').hidden = state.theme !== 'custom';
  if (state.theme === 'custom' && state.customTheme) showThemeEditor(state.customTheme);
  $('emberAtNight').checked = Boolean(state.emberAtNight);
  $('sunNote').hidden = !state.emberAtNight || !state.sun;
  if (state.sun) {
    $('sunNote').textContent = t(state.sun.located ? 'Ember from {0} to {1} (sunset and sunrise here).' : 'Ember from {0} to {1}. Turn on Windows location for real sunset times.', state.sun.set, state.sun.rise);
  }
  $('backgroundOn').checked = Boolean(state.backgroundOn);
  $('backgroundOn').disabled = !state.backgroundImage;
  $('backgroundName').textContent = state.backgroundImage || t('No image chosen');
  $('backgroundName').title = state.backgroundImage ?? '';
  $('removeBackground').hidden = !state.backgroundImage;
  $('animToggle').checked = state.animations;
  $('followRm').checked = state.followReducedMotion;
  $('pauseFullscreen').checked = state.pauseWhenFullscreen;
  const hotkey = state.hotkey ?? 'Win + Shift + D';
  $('hotkeyText').textContent = hotkey;
  $('bannerHotkey').textContent = hotkey;
  for (const box of document.querySelectorAll('[data-mod]')) box.checked = (state.hotkeyModifiers & Number(box.dataset.mod)) !== 0;
  $('hotkeyKey').value = String(state.hotkeyKey);
  const monitors = state.monitors ?? [];
  $('monitorRow').hidden = !monitors.length;
  $('monitorSelect').replaceChildren(...monitors.map((m) => new Option(m.text, m.device)));
  $('monitorSelect').value = state.monitor ?? '';
  $('monitorSelect').disabled = monitors.length < 2;
  $('startupToggle').checked = Boolean(state.startWithWindows);
  $('languageSelect').value = lang;
  $('scaleRow').hidden = !bridge.isHosted; // the host zooms; in a browser use Ctrl + / -
  $('scaleSelect').value = String(state.scale ?? 1);
  $('userName').value = state.userName ?? '';
  $('serverAddress').value = state.serverAddress ?? '';
  renderPhotoFolders(state.photoFolders ?? []);
  $('serverPassword').placeholder = t(state.serverPassword ? 'Saved. Type a new one to change it' : 'Only if Glances asks for one');
  $('forgetServerPassword').hidden = !state.serverPassword;
}

function openSettings(open) {
  $('settings').hidden = !open;
  $('scrim').hidden = !open;
  if (open) bridge.send('getGoogle'); // e.g. google-client.json was added since start-up
}

$('openSettings').addEventListener('click', () => openSettings(true));
$('closeSettings').addEventListener('click', () => openSettings(false));
$('scrim').addEventListener('click', () => openSettings(false));

$('themePills').addEventListener('click', (e) => {
  const pill = e.target.closest('.pill');
  if (!pill) return;
  const theme = pill.dataset.theme;
  if (theme !== 'custom') return saveSettings({ theme });
  // The first custom theme starts as a copy of the one on screen.
  const customTheme = state.customTheme ?? { ...themes[state.theme in themes ? state.theme : 'cream'] };
  saveSettings({ theme, customTheme });
});
initThemeEditor({ onSave: (customTheme) => saveSettings({ theme: 'custom', customTheme }) });

$('animToggle').addEventListener('change', (e) => saveSettings({ animations: e.target.checked }));
$('followRm').addEventListener('change', (e) => saveSettings({ followReducedMotion: e.target.checked }));
$('pauseFullscreen').addEventListener('change', (e) => saveSettings({ pauseWhenFullscreen: e.target.checked }));
$('emberAtNight').addEventListener('change', (e) => saveSettings({ emberAtNight: e.target.checked }));
$('backgroundOn').addEventListener('change', (e) => saveSettings({ backgroundOn: e.target.checked }));
$('monitorSelect').addEventListener('change', (e) => bridge.send('setMonitor', { device: e.target.value }));
$('chooseBackground').addEventListener('click', () => bridge.send('pickBackground'));
$('removeBackground').addEventListener('click', () => saveSettings({ backgroundImage: '', backgroundOn: false }));
$('scaleSelect').addEventListener('change', (e) => saveSettings({ scale: Number(e.target.value) }));
$('userName').addEventListener('change', (e) => saveSettings({ userName: e.target.value.trim() }));

// Layout shortcut: modifiers + a letter, digit or F-key; the host registers it or says why it can't.
$('hotkeyKey').append(...[
  ...Array.from({ length: 26 }, (_, i) => [0x41 + i, String.fromCharCode(0x41 + i)]),
  ...Array.from({ length: 10 }, (_, i) => [0x30 + i, String(i)]),
  ...Array.from({ length: 12 }, (_, i) => [0x70 + i, `F${i + 1}`]),
].map(([vk, name]) => new Option(name, String(vk))));
$('saveHotkey').addEventListener('click', () => {
  const modifiers = [...document.querySelectorAll('[data-mod]')].reduce((m, box) => (box.checked ? m | Number(box.dataset.mod) : m), 0);
  $('hotkeyError').textContent = modifiers ? '' : t('Pick at least one of Win, Ctrl, Alt or Shift.');
  if (modifiers) bridge.send('setHotkey', { modifiers, key: Number($('hotkeyKey').value) });
});
bridge.on('hotkey', ({ error }) => {
  $('hotkeyError').textContent = error ?? '';
  if (!error) $('hotkeyEditor').open = false;
});
$('editLayout').addEventListener('click', () => {
  openSettings(false);
  if (bridge.isHosted) bridge.send('setEditMode', { edit: true });
  else setMode({ edit: true });
});

// Start with Windows, the background picker and the fullscreen pause are the host's, so they only exist when hosted.
$('startupRow').hidden = !bridge.isHosted;
$('backgroundRow').hidden = !bridge.isHosted;
$('backgroundPick').hidden = !bridge.isHosted;
$('pauseRow').hidden = !bridge.isHosted;
$('serverAddress').addEventListener('change', (e) => {
  state.serverAddress = e.target.value.trim();
  e.target.value = state.serverAddress;
  if (bridge.isHosted) bridge.send('saveSettings', { serverAddress: state.serverAddress });
});
// The password goes to the host only; it comes back as "one is saved" (state.serverPassword = true).
$('serverPassword').addEventListener('change', (e) => {
  const password = e.target.value;
  e.target.value = '';
  if (!password || !bridge.isHosted) return;
  bridge.send('saveSettings', { serverPassword: password });
  applySettings({ serverPassword: true });
});
$('forgetServerPassword').addEventListener('click', () => {
  if (bridge.isHosted) bridge.send('saveSettings', { serverPassword: '' });
  applySettings({ serverPassword: false });
});
function renderPhotoFolders(folders) {
  $('photoFolders').replaceChildren(...folders.map((folder) => {
    const li = document.createElement('li');
    li.className = 'folder-item';
    const path = Object.assign(document.createElement('span'), { className: 'setting-path', textContent: folder, title: folder });
    const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'todo-remove', textContent: '×' });
    remove.setAttribute('aria-label', t('Remove {0} from the photo album', folder));
    remove.addEventListener('click', () => bridge.send('removePhotoFolder', { folder }));
    li.append(path, remove);
    return li;
  }));
}
$('addPhotoFolder').addEventListener('click', () => bridge.send('addPhotoFolder'));
$('startupToggle').addEventListener('change', (e) => bridge.send('saveSettings', { startWithWindows: e.target.checked }));
// A new language reloads the page: hosted, the host does it once it has the new language (MainWindow.ChangeLanguage).
$('languageSelect').addEventListener('change', (e) => {
  localStorage.setItem('verti.lang', e.target.value);
  if (bridge.isHosted) bridge.send('saveSettings', { language: e.target.value });
  else location.reload();
});
bridge.on('openSettings', () => openSettings(true));

initAccounts();

$('quitApp').hidden = !bridge.isHosted;
$('quitApp').addEventListener('click', () => bridge.send('quit'));

// ---------- Edit mode ----------

function setMode({ edit, attach }) {
  // Back to wallpaper (or into layout mode): a field left focused would not ask for the keys again when clicked.
  document.activeElement?.blur();
  if (!edit) endDrag();
  $('editBanner').hidden = !edit;
  $('attachInfo').hidden = !attach;
  $('attachInfo').textContent = attach ? `attach: ${attach}` : '';
  document.body.classList.toggle('editing', edit);
}
bridge.on('mode', setMode);

// As wallpaper, Verti sits below the desktop icons; while a text field has focus the host hands it the keys
// (Desktop/DesktopKeyboard.cs). Ctrl shortcuts arrive as keyCommand, since Chromium can't see Ctrl held for them.
const TYPING = 'textarea, select, [contenteditable], input:not([type="checkbox"], [type="radio"], [type="button"], [type="range"], [type="color"])';
document.addEventListener('focusin', (e) => {
  if (e.target.matches(TYPING)) bridge.send('keyboard', { active: true });
});
document.addEventListener('focusout', (e) => {
  if (e.target.matches(TYPING)) bridge.send('keyboard', { active: false });
});
bridge.on('blurField', () => document.activeElement?.blur()); // a click outside Verti ends the typing
bridge.on('keyCommand', ({ name, text }) => {
  const el = document.activeElement;
  if (!el?.matches(TYPING)) return;
  const selected = () => (typeof el.selectionStart === 'number' ? el.value.slice(el.selectionStart, el.selectionEnd) : getSelection().toString());
  if (name === 'paste') document.execCommand('insertText', false, text);
  else if (name === 'copy' || name === 'cut') {
    const t = selected();
    if (t) bridge.send('setClipboard', { text: t });
    if (t && name === 'cut') document.execCommand('delete');
  } else document.execCommand(name); // selectAll, undo, redo
});
// Hover over Verti as wallpaper: Windows ends Chromium's own hover at once (the cursor is really over the icon
// layer), so the host sends the pointer position (null = gone) and .hovered stands in for :hover (app.css).
let hovered = [];
bridge.on('pointer', (p) => {
  const now = [];
  for (let el = p && document.elementFromPoint(p.x / devicePixelRatio, p.y / devicePixelRatio); el; el = el.parentElement) now.push(el);
  for (const el of hovered) if (!now.includes(el)) el.classList.remove('hovered');
  for (const el of now) el.classList.add('hovered');
  hovered = now;
});
// A press on Verti as wallpaper reaches the page only on something it can use; anywhere else the desktop keeps it,
// so a held press can draw Explorer's selection box. The host asks here first (window pixels, as `pointer`).
window.vertiClickable = (x, y) => {
  if (!$('settings').hidden || document.querySelector('dialog[open]')) return true; // a click outside closes them
  const el = document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio);
  return Boolean(el && (getComputedStyle(el).cursor === 'pointer' || el.closest('button, a, label, summary, input, select, textarea, iframe')));
};
// The wheel over Verti as wallpaper: x, y in window pixels, delta as Windows gives it (120 a notch, + = up).
bridge.on('wheel', ({ x, y, delta }) => {
  let el = document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio);
  while (el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
  el?.scrollBy({ top: -delta / 120 * 100, behavior: document.body.classList.contains('no-anim') ? 'instant' : 'smooth' });
});

$('doneEditing').addEventListener('click', () => {
  if (bridge.isHosted) bridge.send('setEditMode', { edit: false });
  else setMode({ edit: false });
});

initLayout((items) => {
  if (bridge.isHosted) bridge.send('saveLayout', { items });
  else localStorage.setItem('verti.layout', JSON.stringify(items));
});
$('resetLayout').addEventListener('click', resetLayout);

// ---------- Widgets ----------

document.querySelectorAll('.card').forEach((card, i) => card.style.setProperty('--i', i));

initEvents((items) => {
  setEvents(items);
  setDayEvents(items);
});
initCalendar({ onRangeChange: loadEvents, onEdit: openEventEditor, onDay: openDay, onDelete: deleteEvent });

tickClock = startClock({
  getName: () => state.userName,
  onDayChange: (now) => showToday(now),
});

initTodo();
initPlans();
initMusic();
initServer();
initPhotos();

// ---------- Start ----------

if (bridge.isHosted) {
  bridge.on('settings', applySettings);
  bridge.on('stats', renderStats);
  bridge.on('layout', ({ items }) => setLayout(items));
  bridge.on('paused', ({ active }) => {
    document.body.classList.toggle('paused', active);
    pausePhotos(active);
  });
  bridge.send('ready');
} else {
  const saved = JSON.parse(localStorage.getItem('verti.settings') ?? '{}');
  const hour = new Date().getHours();
  applySettings({ ...saved, night: hour < 7 || hour >= 19, sun: { rise: '07:00', set: '19:00', located: false } });
  setLayout(JSON.parse(localStorage.getItem('verti.layout') ?? 'null'));
  startMockStats();
}

// The page stays hidden, without transitions, until here (app.css, html:not([data-ready])), so it never shows
// the default Cream first. The host puts the saved theme in window.vertiTheme before the page loads.
if (window.vertiCustom) themes.custom = window.vertiCustom;
if (window.vertiTheme) applyTheme(window.vertiTheme);
getComputedStyle(document.body).color; // settle the themed colors now, so turning transitions back on animates nothing
document.documentElement.dataset.ready = '';
