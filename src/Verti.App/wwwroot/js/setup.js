// The first-run setup: a few questions, one screen each, that set the language, name, theme and place, and build
// the first pages from the cards picked (layout.js buildLayout). It opens by itself on a new install (the host's
// `setupDone` is false) and from Settings → General ("Run setup again"). Its progress is kept in localStorage, so a
// new language (which reloads the page) carries on where it was.
import * as bridge from './bridge.js';
import { t, lang } from './i18n.js';
import { themes } from './themes.js';
import { CATALOG, NAMES, ABOUT, buildLayout } from './layout.js';
import { placeSearch } from './places.js';
import { dayKey } from './widgets/calendar.js';

const $ = (id) => document.getElementById(id);
const STEPS = ['language', 'name', 'theme', 'interests', 'cards', 'place', 'extras'];
const TITLES = {
  language: 'Welcome to Verti', name: 'What should Verti call you?', theme: 'Pick a look', interests: 'What do you want on this screen?',
  cards: 'Your cards', place: 'Where are you?', extras: 'Last few things',
};
const INTERESTS = Object.keys(CATALOG).filter((k) => k !== 'Basics');
const GOOGLE = ['calendar', 'today', 'week', 'todo', 'music']; // cards that use a Google account (calendar, tasks, YouTube)
const KEY = 'verti.setup';

let progress = null; // { step, first, interests: [], unticked: [] } while the setup is open
let state = {};
let save = () => {};
let checked = false; // looked once for a setup to open or carry on
let google = { configured: false, accounts: [], active: null };

const chosen = () => INTERESTS.filter((g) => progress.interests.includes(g)).flatMap((g) => CATALOG[g]).filter((id) => !progress.unticked.includes(id));
const keep = () => localStorage.setItem(KEY, JSON.stringify(progress));

function show() {
  const step = STEPS[progress.step];
  for (const s of document.querySelectorAll('.setup-step')) s.hidden = s.dataset.step !== step;
  $('setupTitle').textContent = t(TITLES[step]);
  $('setupCount').textContent = t('Step {0} of {1}', progress.step + 1, STEPS.length);
  $('setupBack').hidden = progress.step === 0;
  $('setupNext').textContent = t(progress.step === STEPS.length - 1 ? 'Finish' : 'Next');
  $('setupSkip').textContent = t(progress.first ? 'Skip setup' : 'Close');
  draw();
}

/** The parts of the screen that follow the settings, the cards picked and the Google accounts. */
function draw() {
  if (!progress) return;
  for (const b of $('setupLanguages').children) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
  if (document.activeElement !== $('setupName')) $('setupName').value = state.userName ?? '';
  const own = state.customThemes ?? [];
  const pills = [['cream', 'Cream'], ['ember', 'Ember'], ['vice', 'Vice'], ...own.map((c) => [c.id, c.name])];
  if ($('setupThemes').dataset.ids !== pills.map(([id]) => id).join()) {
    $('setupThemes').dataset.ids = pills.map(([id]) => id).join();
    $('setupThemes').replaceChildren(...pills.map(([id, name]) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'pill', textContent: name });
      b.dataset.theme = id;
      const dots = Object.assign(document.createElement('span'), { className: 'pill-dots', innerHTML: '<span></span><span></span><span></span>' });
      dots.setAttribute('aria-hidden', 'true');
      ['bg', 'card', 'accent'].forEach((k, i) => { dots.children[i].style.background = themes[id]?.[k] ?? ''; });
      b.prepend(dots);
      return b;
    }));
  }
  for (const b of $('setupThemes').children) b.setAttribute('aria-pressed', String(b.dataset.theme === state.theme));
  for (const box of $('setupInterests').querySelectorAll('input')) box.checked = progress.interests.includes(box.value);
  const cards = chosen();
  for (const group of $('setupCards').children) group.hidden = !progress.interests.includes(group.dataset.group);
  for (const box of $('setupCards').querySelectorAll('input')) box.checked = cards.includes(box.value);
  $('setupNoCards').hidden = progress.interests.length > 0;
  $('setupPlaceNow').textContent = state.place ? t('Chosen: {0}', state.place.name) : t('No place chosen yet.');
  $('setupBirthRow').hidden = !cards.includes('astrology');
  if (document.activeElement !== $('setupBirth')) $('setupBirth').value = state.birthDate ?? '';
  // Folders and accounts: only for the cards picked, and only what the host can do.
  const rows = {
    setupPhotoRow: bridge.isHosted && cards.includes('photos'),
    setupMusicRow: bridge.isHosted && cards.includes('music'),
    setupGoogleRow: bridge.isHosted && google.configured && cards.some((id) => GOOGLE.includes(id)),
    setupServerRow: cards.includes('server'),
  };
  for (const [id, on] of Object.entries(rows)) $(id).hidden = !on;
  $('setupNothing').hidden = Object.values(rows).some(Boolean);
  const folders = (list) => (list?.length ? t('{0} chosen', list.length) : t('None yet'));
  $('setupPhotoNote').textContent = folders(state.photoFolders);
  $('setupMusicNote').textContent = folders(state.musicFolders);
  const account = google.accounts.find((a) => a.key === google.active);
  $('setupGoogleNote').textContent = account ? account.email : t('Not signed in');
  if (document.activeElement !== $('setupServer')) $('setupServer').value = state.serverAddress ?? '';
}

/** Opens the setup at its first screen; `first` = a new install (it can be skipped, not closed). */
export function openSetup(first = false) {
  progress = { step: 0, first, interests: [], unticked: [] };
  keep();
  open();
}

function open() {
  show();
  if (!$('setupDialog').open) $('setupDialog').showModal();
}


/** From the settings: draws them, and opens the setup when it was open before a reload, or is due (a new install). */
export function setSetupSettings(settings) {
  state = settings;
  if (!checked) {
    checked = true;
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved && Number.isInteger(saved.step) && Array.isArray(saved.interests) && Array.isArray(saved.unticked)) {
      progress = { ...saved, step: Math.min(Math.max(saved.step, 0), STEPS.length - 1) };
      return open();
    }
  }
  if (!progress && settings.setupDone === false) return openSetup(true);
  draw();
}

/** `saveSettings` stores a settings change (app.js). */
export function initSetup(saveSettings) {
  save = saveSettings;
  $('setupInterests').append(...INTERESTS.map((g) => {
    const label = Object.assign(document.createElement('label'), { className: 'setup-check' });
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', value: g });
    const text = Object.assign(document.createElement('span'), { textContent: t(g) });
    text.append(Object.assign(document.createElement('small'), { textContent: CATALOG[g].map((id) => NAMES[id]).join(', ') }));
    label.append(box, text);
    return label;
  }));
  $('setupCards').append(...INTERESTS.map((g) => {
    const group = Object.assign(document.createElement('fieldset'), { className: 'setup-group' });
    group.dataset.group = g;
    group.append(Object.assign(document.createElement('legend'), { textContent: t(g) }), ...CATALOG[g].map((id) => {
      const label = Object.assign(document.createElement('label'), { className: 'setup-check' });
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', value: id });
      const text = Object.assign(document.createElement('span'), { textContent: NAMES[id] });
      text.append(Object.assign(document.createElement('small'), { textContent: ABOUT[id] }));
      label.append(box, text);
      return label;
    }));
    return group;
  }));

  $('setupLanguages').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lang]');
    if (!b || b.dataset.lang === lang) return;
    progress.step = 1; // the page reloads in the new language and carries on with the next question
    keep();
    $('languageSelect').value = b.dataset.lang;
    $('languageSelect').dispatchEvent(new Event('change')); // as Settings → General does it
  });
  $('setupThemes').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme]');
    if (b) save({ theme: b.dataset.theme });
  });
  $('setupInterests').addEventListener('change', (e) => {
    const g = e.target.value;
    progress.interests = e.target.checked ? [...progress.interests, g] : progress.interests.filter((i) => i !== g);
    keep();
    draw();
  });
  $('setupCards').addEventListener('change', (e) => {
    const id = e.target.value;
    progress.unticked = e.target.checked ? progress.unticked.filter((i) => i !== id) : [...progress.unticked, id];
    keep();
    draw();
  });
  const resetSearch = placeSearch({
    input: $('setupPlaceQuery'), list: $('setupPlaces'), status: $('setupPlaceStatus'),
    onPick: (place) => {
      save({ place });
      resetSearch();
    },
  });
  $('setupPlaceQuery').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') e.preventDefault(); // it searches as it is typed; Enter would go to the next question
  });
  $('setupBirth').max = dayKey(new Date());
  $('setupBirth').addEventListener('change', (e) => {
    if (e.target.checkValidity()) save({ birthDate: e.target.value }); // empty or 1900 to today, as the host checks
  });
  $('setupPhotoAdd').addEventListener('click', () => bridge.send('addPhotoFolder'));
  $('setupMusicAdd').addEventListener('click', () => bridge.send('addMusicFolder'));
  $('setupGoogleAdd').addEventListener('click', () => bridge.send('googleAddAccount'));
  $('setupName').addEventListener('change', (e) => save({ userName: e.target.value.trim() }));
  $('setupServer').addEventListener('change', (e) => save({ serverAddress: e.target.value.trim() }));
  bridge.on('google', (g) => {
    google = g;
    draw();
  });

  $('setupBack').addEventListener('click', () => {
    progress.step--;
    keep();
    show();
  });
  $('setupForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (progress.step < STEPS.length - 1) {
      progress.step++;
      keep();
      show();
      return;
    }
    buildLayout(chosen());
    $('setupDialog').close();
  });
  $('setupSkip').addEventListener('click', () => $('setupDialog').close());
  // Esc closes a setup run again; a new install's has to be finished or skipped. Chromium lets a page refuse only
  // one Esc in a row, so a second one closes it anyway: that counts as Skip.
  $('setupDialog').addEventListener('cancel', (e) => {
    if (progress?.first) e.preventDefault();
  });
  // However it closes (Finish, Skip, Close, Esc), the setup is over: a new install's counts as done.
  $('setupDialog').addEventListener('close', () => {
    if (progress?.first) save({ setupDone: true });
    progress = null;
    localStorage.removeItem(KEY);
  });
}
