import { applyTheme } from './themes.js';
import * as bridge from './bridge.js';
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
import { initPhotos } from './widgets/photos.js';
import { initLayout, setLayout, resetLayout } from './layout.js';
import { initAccounts } from './accounts.js';

const state = { theme: 'cream', animations: true, userName: '' };
const $ = (id) => document.getElementById(id);
let tickClock = null;

// ---------- Settings ----------

function applySettings(settings) {
  Object.assign(state, settings);
  state.theme = applyTheme(state.theme);
  document.body.classList.toggle('no-anim', !state.animations);
  syncSettingsUi();
  tickClock?.();
}

function saveSettings() {
  const { theme, animations, userName } = state;
  if (bridge.isHosted) bridge.send('saveSettings', { theme, animations, userName });
  else localStorage.setItem('verti.settings', JSON.stringify({ theme, animations, userName }));
}

function syncSettingsUi() {
  for (const pill of document.querySelectorAll('#themePills .pill')) {
    pill.setAttribute('aria-pressed', String(pill.dataset.theme === state.theme));
  }
  $('animToggle').checked = state.animations;
  $('startupToggle').checked = Boolean(state.startWithWindows);
  $('userName').value = state.userName ?? '';
  $('serverAddress').value = state.serverAddress ?? '';
  renderPhotoFolders(state.photoFolders ?? []);
  $('serverPassword').placeholder = state.serverPassword ? 'Saved. Type a new one to change it' : 'Only if Glances asks for one';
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
  applySettings({ theme: pill.dataset.theme });
  saveSettings();
});

$('animToggle').addEventListener('change', (e) => {
  applySettings({ animations: e.target.checked });
  saveSettings();
});

$('userName').addEventListener('change', (e) => {
  state.userName = e.target.value.trim();
  saveSettings();
  tickClock?.();
});

// Start with Windows is the host's registry entry, so it only exists when hosted.
$('startupRow').hidden = !bridge.isHosted;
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
    remove.setAttribute('aria-label', `Remove ${folder} from the photo album`);
    remove.addEventListener('click', () => bridge.send('removePhotoFolder', { folder }));
    li.append(path, remove);
    return li;
  }));
}
$('addPhotoFolder').addEventListener('click', () => bridge.send('addPhotoFolder'));
$('startupToggle').addEventListener('change', (e) => bridge.send('saveSettings', { startWithWindows: e.target.checked }));
bridge.on('openSettings', () => openSettings(true));

initAccounts();

$('quitApp').hidden = !bridge.isHosted;
$('quitApp').addEventListener('click', () => bridge.send('quit'));

// ---------- Edit mode ----------

bridge.on('mode', ({ edit, attach }) => {
  $('editBanner').hidden = !edit;
  $('attachInfo').hidden = !attach;
  $('attachInfo').textContent = attach ? `attach: ${attach}` : '';
  document.body.classList.toggle('editing', edit);
});

$('doneEditing').addEventListener('click', () => bridge.send('setEditMode', { edit: false }));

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
  bridge.send('ready');
} else {
  const saved = JSON.parse(localStorage.getItem('verti.settings') ?? '{}');
  applySettings(saved);
  setLayout(JSON.parse(localStorage.getItem('verti.layout') ?? 'null'));
  startMockStats();
}

// The page stays hidden, without transitions, until here (app.css, html:not([data-ready])), so it never shows
// the default Cream first. The host puts the saved theme in window.vertiTheme before the page loads.
if (window.vertiTheme) applyTheme(window.vertiTheme);
getComputedStyle(document.body).color; // settle the themed colors now, so turning transitions back on animates nothing
document.documentElement.dataset.ready = '';
