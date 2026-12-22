import { themes, applyTheme, setCustomThemes } from './themes.js';
import { initThemeEditor, showThemeEditor } from './theme-editor.js';
import * as bridge from './bridge.js';
import { t, lang, translatePage, setClock24 } from './i18n.js';
import { startClock, dateSamples } from './widgets/clock.js';
import { initCalendar, setEvents, showToday, dayKey } from './widgets/calendar.js';
import { initEvents, loadEvents, deleteEvent } from './events.js';
import { openEventEditor } from './event-editor.js';
import { initTodo } from './widgets/todo.js';
import { setNextEvents, setNextTodos } from './widgets/next.js';
import { initPlans } from './widgets/plans.js';
import { initHydration, refreshHydration } from './widgets/hydration.js';
import { initCustom, refreshCustom } from './widgets/custom.js';
import { initSubscriptions, refreshSubscriptions } from './widgets/subscriptions.js';
import { initFinance } from './widgets/finance.js';
import { initAstrology, setAstrologySettings } from './widgets/astrology.js';
import { initDiet, refreshDiet } from './widgets/diet.js';
import { initMusic } from './widgets/music.js';
import { renderStats, startMockStats } from './widgets/stats.js';
import { initServer } from './widgets/server.js';
import { initPhotos, pausePhotos } from './widgets/photos.js';
import { initLayout, setLayout, resetLayout, endDrag, setSnap, turnPage, fitEditing, poppedCard } from './layout.js';
import { initAccounts } from './accounts.js';
import { initSetup, setSetupSettings, openSetup } from './setup.js';
import { initAssistant, setAssistantSettings } from './assistant.js';
import { initPickers, closePickers, pickerOpen } from './pickers.js';
import { initLists } from './lists.js';
import { initScrollbars } from './scrollbars.js';
import { boxPointer, boxWheel } from './box.js';

const state = {
  theme: 'cream', animations: true, userName: '', followReducedMotion: true, pauseWhenFullscreen: true, hotkeyModifiers: 12, hotkeyKey: 0x44,
  headingFont: 'Space Grotesk', textFont: 'Inter', clockFont: 'Space Grotesk', dateFont: 'Inter', clock24: true, dateFormat: 'long', snapCards: false, eventRemind: 10, birthDate: '', customThemes: [], backgroundTransparency: 100, cardTransparency: 15,
};
// What the browser preview keeps in localStorage; hosted, the host keeps everything.
const LOCAL = ['theme', 'animations', 'userName', 'customThemes', 'emberAtNight', 'followReducedMotion', 'headingFont', 'textFont', 'clockFont', 'dateFont', 'clock24', 'dateFormat', 'snapCards', 'eventRemind', 'birthDate', 'setupDone'];
// Page, clock and date fonts: the two bundled ones, then fonts every Windows PC has (nothing to download).
const FONTS = ['Space Grotesk', 'Inter', 'Segoe UI', 'Bahnschrift', 'Cascadia Mono', 'Consolas', 'Georgia', 'Arial'];
// How a background picture is fitted, as Windows fits the wallpaper (the host sends the keyword).
const FITS = { cover: 'cover', contain: 'contain', stretch: '100% 100%', center: 'auto', tile: 'auto' };
const $ = (id) => document.getElementById(id);
let hotkeyRefusedShown = false; // Settings shows that Windows refused the layout hotkey
let tickClock = null;
translatePage(); // before any widget draws
initPickers(); // in-page dropdowns, date and time pickers in place of the native ones

// ---------- Settings ----------

function applySettings(settings) {
  Object.assign(state, settings);
  setCustomThemes(state.customThemes);
  applyTheme(state.emberAtNight && state.night ? 'ember' : state.theme);
  document.body.classList.toggle('no-anim', !state.animations);
  document.body.classList.toggle('follow-rm', state.followReducedMotion);
  setSnap(state.snapCards === true);
  // The taskbar's room on Verti's monitor (window pixels): app.css keeps the cards and buttons clear of it.
  for (const side of ['top', 'right', 'bottom', 'left']) {
    document.body.style.setProperty(`--inset-${side}`, `${(state.insets?.[side] ?? 0) / devicePixelRatio}px`);
  }
  const bg = state.backgroundOn && state.background; // { key, fit } from the host: the chosen picture or the Windows wallpaper
  document.body.classList.toggle('has-bg', Boolean(bg));
  const style = document.body.style;
  // The query changes with the file, so a new picture (or wallpaper) isn't taken from the cache.
  style.setProperty('--bg-image', bg ? `url("https://photos.verti.local/background?v=${encodeURIComponent(bg.key)}")` : 'none');
  style.setProperty('--bg-size', FITS[bg?.fit] ?? 'cover');
  style.setProperty('--bg-repeat', bg?.fit === 'tile' ? 'repeat' : 'no-repeat');
  style.setProperty('--bg-t', `${state.backgroundTransparency}%`);
  style.setProperty('--card-t', `${state.cardTransparency}%`);
  const root = document.documentElement.style; // every font rule reads these two (app.css :root)
  root.setProperty('--font-display', `"${state.headingFont}", Inter, system-ui, sans-serif`);
  root.setProperty('--font-body', `"${state.textFont}", system-ui, sans-serif`);
  style.setProperty('--clock-font', `"${state.clockFont}", var(--font-display)`);
  style.setProperty('--date-font', `"${state.dateFont}", var(--font-body)`);
  if (setClock24(state.clock24)) document.dispatchEvent(new Event('clock24')); // event and reminder times redraw
  syncSettingsUi();
  setAstrologySettings(state);
  setSetupSettings(state);
  setAssistantSettings(state.assistant);
  tickClock?.();
}

/** Applies a change and stores it: hosted, the host saves (and validates) it; in a browser, localStorage. */
function saveSettings(patch) {
  applySettings(patch);
  if (bridge.isHosted) bridge.send('saveSettings', patch);
  else localStorage.setItem('verti.settings', JSON.stringify(Object.fromEntries(LOCAL.map((k) => [k, state[k]]))));
}

function syncSettingsUi() {
  // Cream and Ember are in index.html; the owner's own themes, and "+ New theme", come after them.
  const pills = $('themePills');
  // Rebuilt only when the list changes, so a pill keeps keyboard focus when picked.
  const ownKey = JSON.stringify(state.customThemes.map((c) => [c.id, c.name]));
  if (pills.dataset.own !== ownKey) {
    pills.dataset.own = ownKey;
    for (const pill of pills.querySelectorAll('.own')) pill.remove();
    pills.append(...state.customThemes.map((c) => Object.assign(document.createElement('button'), { type: 'button', className: 'pill own', textContent: c.name })),
      Object.assign(document.createElement('button'), { type: 'button', className: 'pill own new', textContent: t('+ New theme'), hidden: state.customThemes.length >= 50 }));
    state.customThemes.forEach((c, i) => { pills.querySelectorAll('.own')[i].dataset.theme = c.id; });
  }
  for (const pill of pills.querySelectorAll('.pill:not(.new)')) {
    pill.setAttribute('aria-pressed', String(pill.dataset.theme === state.theme));
    // Its colors, so a theme can be seen before it is picked (and an own theme's follow its editor).
    const dots = pill.querySelector('.pill-dots') ?? pill.insertAdjacentElement('afterbegin', Object.assign(document.createElement('span'), { className: 'pill-dots', ariaHidden: 'true', innerHTML: '<span></span><span></span><span></span>' }));
    const c = themes[pill.dataset.theme];
    if (c) ['bg', 'card', 'accent'].forEach((k, i) => { dots.children[i].style.background = c[k]; });
  }
  const own = currentCustom();
  $('themeEditor').hidden = !own;
  if (own) {
    if (document.activeElement !== $('themeName')) $('themeName').value = own.name;
    showThemeEditor(themes[own.id], own.id); // with the clock color filled in
  }
  $('emberAtNight').checked = Boolean(state.emberAtNight);
  $('sunNote').hidden = !state.emberAtNight || !state.sun;
  if (state.sun) {
    $('sunNote').textContent = t(state.sun.located ? 'Ember from {0} to {1} (sunset and sunrise here).' : 'Ember from {0} to {1}. Turn on Windows location for real sunset times.', state.sun.set, state.sun.rise);
  }
  $('backgroundOn').checked = Boolean(state.backgroundOn);
  $('backgroundOn').disabled = !state.backgroundWallpaper && !state.backgroundImage;
  $('backgroundSource').value = state.backgroundWallpaper ? 'wallpaper' : 'picture';
  $('backgroundPick').hidden = !bridge.isHosted || Boolean(state.backgroundWallpaper);
  for (const id of ['bgTransparency', 'cardTransparency']) $(id).disabled = !state.backgroundOn;
  $('bgTransparency').value = state.backgroundTransparency;
  $('cardTransparency').value = state.cardTransparency;
  $('headingFont').value = state.headingFont;
  $('textFont').value = state.textFont;
  $('clockFont').value = state.clockFont;
  $('dateFont').value = state.dateFont;
  $('clock24').checked = state.clock24;
  $('snapCards').checked = state.snapCards === true;
  $('dateFormat').value = state.dateFormat;
  $('eventRemind').value = String(state.eventRemind);
  $('birthDate').value = state.birthDate;
  $('birthDate').max = dayKey(new Date());
  $('backgroundName').textContent = state.backgroundImage || t('No image chosen');
  $('backgroundName').title = state.backgroundImage ?? '';
  $('removeBackground').hidden = !state.backgroundImage;
  $('animToggle').checked = state.animations;
  $('followRm').checked = state.followReducedMotion;
  $('pauseFullscreen').checked = state.pauseWhenFullscreen;
  const hotkey = state.hotkey ?? 'Win + Shift + D';
  $('hotkeyText').textContent = hotkey;
  $('bannerHotkey').textContent = hotkey;
  if (state.hotkeyRefused) { // Windows refused it (another program holds it)
    $('hotkeyError').textContent = t('{0} is taken by Windows or another app.', hotkey);
    $('hotkeyEditor').open = true;
  } else if (hotkeyRefusedShown) $('hotkeyError').textContent = ''; // only the line put there above: a form's own error stays
  hotkeyRefusedShown = !!state.hotkeyRefused;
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
  renderFolders('photoFolders', state.photoFolders ?? [], 'removePhotoFolder', 'Remove {0} from the photo album');
  renderFolders('musicFolders', state.musicFolders ?? [], 'removeMusicFolder', 'Remove {0} from My music');
  $('serverPassword').placeholder = t(state.serverPassword ? 'Saved. Type a new one to change it' : 'Only if the server asks for one');
  $('forgetServerPassword').hidden = !state.serverPassword;
}

// Open, the drawer is the only thing reachable: the rest is inert, Esc closes it, and focus goes back to the gear.
const behindDrawer = '#editBanner, #openSettings, main, .page-edge, #pageDots, #assistantMic, #assistant';
function openSettings(open) {
  if (open === !$('settings').hidden) return;
  $('settings').hidden = !open;
  $('scrim').hidden = !open;
  for (const node of document.querySelectorAll(behindDrawer)) node.inert = open;
  if (open) {
    bridge.send('getGoogle'); // e.g. google-client.json was added since start-up
    bridge.send('getDeviceSync');
    $('closeSettings').focus();
  } else $('openSettings').focus({ preventScroll: true });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('settings').hidden && !document.querySelector('dialog[open]')) openSettings(false);
});

$('openSettings').addEventListener('click', () => openSettings(true));
$('closeSettings').addEventListener('click', () => openSettings(false));
$('scrim').addEventListener('click', () => openSettings(false));

const currentCustom = () => state.customThemes.find((c) => c.id === state.theme);
const saveCustom = (change) => saveSettings({ customThemes: state.customThemes.map((c) => (c.id === state.theme ? { ...c, ...change } : c)) });

$('themePills').addEventListener('click', (e) => {
  const pill = e.target.closest('.pill');
  if (!pill) return;
  if (!pill.classList.contains('new')) return saveSettings({ theme: pill.dataset.theme });
  // A new theme starts as a copy of the one on screen.
  const id = crypto.randomUUID();
  const colors = { ...themes[state.theme in themes ? state.theme : 'cream'] };
  const name = t('Theme {0}', state.customThemes.length + 1);
  saveSettings({ customThemes: [...state.customThemes, { id, name, colors }], theme: id });
  $('themeName').value = name; // ready to be renamed
  $('themeName').focus();
  $('themeName').select();
});
initThemeEditor({ onSave: (colors) => saveCustom({ colors }), current: () => state.theme });
$('themeName').addEventListener('change', (e) => {
  const name = e.target.value.trim();
  if (name) saveCustom({ name });
  else e.target.value = currentCustom().name; // a theme always keeps a name
});
// Two clicks, so a stray click can't remove a theme; it goes back to Cream.
$('deleteTheme').addEventListener('click', (e) => {
  const del = e.currentTarget;
  if (!del.dataset.armed) {
    Object.assign(del, { textContent: t('Delete?') }).dataset.armed = '1';
    return;
  }
  Object.assign(del, { textContent: t('Delete theme') });
  delete del.dataset.armed;
  saveSettings({ customThemes: state.customThemes.filter((c) => c.id !== state.theme), theme: 'cream' });
});
$('deleteTheme').addEventListener('blur', (e) => {
  if (!e.relatedTarget) return; // on the wallpaper the page loses focus between the two clicks
  delete e.currentTarget.dataset.armed;
  e.currentTarget.textContent = t('Delete theme');
});

$('animToggle').addEventListener('change', (e) => saveSettings({ animations: e.target.checked }));
$('followRm').addEventListener('change', (e) => saveSettings({ followReducedMotion: e.target.checked }));
$('pauseFullscreen').addEventListener('change', (e) => saveSettings({ pauseWhenFullscreen: e.target.checked }));
$('emberAtNight').addEventListener('change', (e) => saveSettings({ emberAtNight: e.target.checked }));
$('backgroundOn').addEventListener('change', (e) => saveSettings({ backgroundOn: e.target.checked }));
$('backgroundSource').addEventListener('change', (e) => saveSettings({ backgroundWallpaper: e.target.value === 'wallpaper' }));
// Sliders preview while dragged and save when let go.
for (const [id, key] of [['bgTransparency', 'backgroundTransparency'], ['cardTransparency', 'cardTransparency']]) {
  $(id).addEventListener('input', (e) => applySettings({ [key]: Number(e.target.value) }));
  $(id).addEventListener('change', (e) => saveSettings({ [key]: Number(e.target.value) }));
}
for (const id of ['headingFont', 'textFont', 'clockFont', 'dateFont']) {
  $(id).append(...FONTS.map((f) => Object.assign(new Option(f, f), { style: `font-family: "${f}"` })));
  $(id).addEventListener('change', (e) => saveSettings({ [id]: e.target.value }));
}
$('clock24').addEventListener('change', (e) => saveSettings({ clock24: e.target.checked }));
// Settings tabs: one page at a time; arrow keys move between tabs.
const settingsTabs = [...document.querySelectorAll('.settings-tabs [role="tab"]')];
function showSettingsTab(tab) {
  for (const t of settingsTabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  }
}
showSettingsTab(settingsTabs[0]);
for (const tab of settingsTabs) {
  tab.addEventListener('click', () => showSettingsTab(tab));
  tab.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const next = settingsTabs[(settingsTabs.indexOf(tab) + step + settingsTabs.length) % settingsTabs.length];
    showSettingsTab(next);
    next.focus();
  });
}
$('snapCards').addEventListener('change', (e) => saveSettings({ snapCards: e.target.checked }));
for (const [k, sample] of Object.entries(dateSamples())) $('dateFormat').querySelector(`[value="${k}"]`).textContent = sample;
$('dateFormat').addEventListener('change', (e) => saveSettings({ dateFormat: e.target.value }));
$('eventRemind').addEventListener('change', (e) => saveSettings({ eventRemind: Number(e.target.value) }));
$('birthDate').addEventListener('change', (e) => {
  if (e.target.checkValidity()) saveSettings({ birthDate: e.target.value }); // empty or 1900 to today, as the host checks
});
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
for (const id of ['backgroundPick', 'backgroundSourceRow', 'bgTransparencyRow', 'cardTransparencyRow']) $(id).hidden = !bridge.isHosted;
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
function renderFolders(listId, folders, removeType, removeLabel) {
  $(listId).replaceChildren(...folders.map((folder) => {
    const li = document.createElement('li');
    li.className = 'folder-item';
    const path = Object.assign(document.createElement('span'), { className: 'setting-path', textContent: folder, title: folder });
    const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'todo-remove', textContent: '×' });
    remove.setAttribute('aria-label', t(removeLabel, folder));
    remove.addEventListener('click', () => bridge.send(removeType, { folder }));
    li.append(path, remove);
    return li;
  }));
}
$('addPhotoFolder').addEventListener('click', () => bridge.send('addPhotoFolder'));
$('addMusicFolder').addEventListener('click', () => bridge.send('addMusicFolder'));
$('startupToggle').addEventListener('change', (e) => bridge.send('saveSettings', { startWithWindows: e.target.checked }));
// A new language reloads the page: hosted, the host does it once it has the new language (MainWindow.ChangeLanguage).
$('languageSelect').addEventListener('change', (e) => {
  localStorage.setItem('verti.lang', e.target.value);
  if (bridge.isHosted) bridge.send('saveSettings', { language: e.target.value });
  else location.reload();
});
bridge.on('openSettings', () => openSettings(true));

initAccounts();
initAssistant();

initSetup(saveSettings);
// Its last step says the pages will be replaced, and can be closed before.
$('runSetup').addEventListener('click', () => {
  openSettings(false);
  openSetup();
});

$('quitApp').hidden = !bridge.isHosted;
$('quitApp').addEventListener('click', () => bridge.send('quit'));

// ---------- Edit mode ----------

// The banner grows with the catalog, the alignment row and notes; the grid is drawn smaller to stay below it.
const fitBanner = () => fitEditing(Math.ceil($('editBanner').getBoundingClientRect().height));
new ResizeObserver(fitBanner).observe($('editBanner'));

function setMode({ edit, attach }) {
  // Back to wallpaper (or into layout mode): a field left focused would not ask for the keys again when clicked.
  document.activeElement?.blur();
  if (!edit) endDrag();
  $('editBanner').hidden = !edit;
  $('attachInfo').hidden = !attach;
  $('attachInfo').textContent = attach ? `attach: ${attach}` : '';
  document.body.classList.toggle('editing', edit);
  fitBanner();
  for (const card of document.querySelectorAll('main .card')) card.tabIndex = edit ? 0 : -1; // arrow keys move a focused card (layout.js)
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
bridge.on('blurField', () => { closePickers(); document.activeElement?.blur(); }); // a click outside Verti ends the typing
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
  boxPointer(now[0], p ? p.x / devicePixelRatio : 0, p ? p.y / devicePixelRatio : 0); // a card the assistant built has its own page
  for (const el of hovered) if (!now.includes(el)) el.classList.remove('hovered');
  for (const el of now) el.classList.add('hovered');
  hovered = now;
});
// A press on Verti as wallpaper reaches the page only on something it can use; anywhere else the desktop keeps it,
// so a held press can draw Explorer's selection box. The host asks here first (window pixels, as `pointer`).
window.vertiClickable = (x, y) => {
  if (!$('settings').hidden || document.querySelector('dialog[open]') || pickerOpen() || poppedCard()) return true; // a click outside closes them
  const el = document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio);
  return Boolean(el && (getComputedStyle(el).cursor === 'pointer' || el.closest('button, a, label, summary, input, select, textarea, iframe')));
};
// Pages turn with the wheel over empty space or the background, or sideways anywhere (a touchpad's two-finger swipe);
// over a card the wheel scrolls the card. One gesture turns one page: after a turn, the wheel must rest a moment.
let swept = 0;
let wheeledAt = 0;
let turned = false;
function wheelPages(notches) { // + = next page
  const now = performance.now();
  if (now - wheeledAt > 300) [swept, turned] = [0, false];
  wheeledAt = now;
  if (turned || Math.abs(swept += notches) < 1) return;
  turned = true;
  turnPage(Math.sign(swept));
}
const canTurn = (el, sideways) => $('settings').hidden && !document.querySelector('dialog[open]')
  && !el?.closest(sideways ? '.edit-banner, .vp-pop' : '.card:not(.clock-card), .edit-banner, .vp-pop');
// Layout mode and a plain browser get the wheel themselves.
addEventListener('wheel', (e) => {
  const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
  if (canTurn(e.target, sideways)) wheelPages((sideways ? e.deltaX : e.deltaY) / 100);
}, { passive: true });
// The wheel over Verti as wallpaper: x, y in window pixels, delta as Windows gives it (120 a notch; + = up, or right
// when `horizontal`).
bridge.on('wheel', ({ x, y, delta, horizontal }) => {
  let el = document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio);
  if (canTurn(el, horizontal)) return wheelPages((horizontal ? delta : -delta) / 120);
  if (horizontal || boxWheel(el, x / devicePixelRatio, y / devicePixelRatio, -delta / 120 * 100)) return;
  while (el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
  if (el) scrollFor(el, -delta / 120 * 100, Math.abs(delta) < 120);
});
// Where each scrolled element is heading. A touchpad sends many small deltas (a few pixels each, rounded away at
// Windows scaling) and a new smooth scroll cuts the last one short, so the deltas add up here: small ones jump there
// at once, a mouse wheel's notches glide.
const heading = new WeakMap();
function scrollFor(el, dy, small) {
  const now = performance.now();
  const last = heading.get(el);
  const from = last && now - last.at < 500 && Math.abs(last.top - el.scrollTop) < el.clientHeight ? last.top : el.scrollTop;
  const top = Math.min(Math.max(0, from + dy), el.scrollHeight - el.clientHeight);
  heading.set(el, { top, at: now });
  const glide = !small && !document.body.classList.contains('no-anim');
  el.scrollTo({ top, behavior: glide ? 'smooth' : 'instant' });
}

$('doneEditing').addEventListener('click', () => {
  if (bridge.isHosted) bridge.send('setEditMode', { edit: false });
  else setMode({ edit: false });
});

initLayout((layout) => {
  if (bridge.isHosted) bridge.send('saveLayout', layout);
  else localStorage.setItem('verti.layout', JSON.stringify(layout));
});
initLists();
initScrollbars();
$('addCard').addEventListener('click', () => {
  $('catalog').hidden = !$('catalog').hidden;
  $('addCard').setAttribute('aria-expanded', String(!$('catalog').hidden));
});
// Two clicks: it wipes every page.
$('resetLayout').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  if (!btn.dataset.armed) {
    Object.assign(btn, { textContent: t('Reset all pages?') }).dataset.armed = '1';
    return;
  }
  delete btn.dataset.armed;
  btn.textContent = t('Reset layout');
  resetLayout();
});
$('resetLayout').addEventListener('blur', (e) => {
  if (!e.relatedTarget) return; // on the wallpaper the page loses focus between the two clicks
  delete e.currentTarget.dataset.armed;
  e.currentTarget.textContent = t('Reset layout');
});

// ---------- Widgets ----------

document.querySelectorAll('.card').forEach((card, i) => card.style.setProperty('--i', i));

initEvents((items) => {
  setEvents(items);
  setNextEvents(items);
});
initCalendar({ onRangeChange: loadEvents, onEdit: openEventEditor, onDay: (key) => openEventEditor(null, key), onDelete: deleteEvent });

tickClock = startClock({
  getName: () => state.userName,
  getFormat: () => state,
  onDayChange: (now) => {
    showToday(now);
    refreshHydration();
    refreshSubscriptions();
    refreshDiet();
    refreshCustom();
  },
});

initTodo({ onChange: setNextTodos });
initPlans();
initHydration();
initCustom();
initDiet();
initSubscriptions();
initFinance();
initAstrology({ onBirthDate: (birthDate) => saveSettings({ birthDate }), onPlace: (place) => saveSettings({ place }) });
initMusic();
initServer();
initPhotos();

// ---------- Start ----------

if (bridge.isHosted) {
  bridge.on('settings', applySettings);
  bridge.on('stats', renderStats);
  bridge.on('layout', ({ saved }) => setLayout(saved));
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
if (window.vertiCustom) setCustomThemes(window.vertiCustom);
if (window.vertiTheme) applyTheme(window.vertiTheme);
getComputedStyle(document.body).color; // settle the themed colors now, so turning transitions back on animates nothing
document.documentElement.dataset.ready = '';
