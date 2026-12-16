// The first-run setup: a few questions, one screen each, that set the language, name, theme and place, and build
// the first pages from the cards picked (layout.js buildLayout). It opens by itself on a new install (the host's
// `setupDone` is false), in layout mode's window so it shows above other windows, and from Settings → General
// ("Run setup again"), where it only adds the cards ticked and takes off the ones unticked (layout.js updateCards). Its progress is kept in localStorage, so a new language (which reloads the page) carries on.
import * as bridge from './bridge.js';
import { t, lang } from './i18n.js';
import { themes } from './themes.js';
import { CATALOG, NAMES, ABOUT, buildLayout, updateCards, currentCards, bestScale } from './layout.js';
import { placeSearch } from './places.js';
import { dayKey } from './widgets/calendar.js';

const $ = (id) => document.getElementById(id);
const STEPS = ['language', 'name', 'theme', 'interests', 'cards', 'place', 'extras'];
const TITLES = {
  language: 'Welcome to Verti', name: 'What should Verti call you?', theme: 'Pick a look', interests: 'What do you want on this screen?',
  cards: 'Your cards', place: 'Where are you?', extras: 'Folders and accounts', done: "You're set",
};
const INTERESTS = Object.keys(CATALOG).filter((k) => k !== 'Basics');
const DEFAULT_INTERESTS = ['Planning', 'Media', 'Devices']; // the cards of the default layout
const GOOGLE = ['calendar', 'today', 'week', 'todo', 'music']; // cards that use a Google account (calendar, tasks, YouTube)
const KEY = 'verti.setup';

let progress = null; // { step, first, interests: [], unticked: [], pages?, added?, removed? } while open; pages = done
let state = {};
let save = () => {};
let checked = false; // looked once for a setup to open or carry on
let google = { configured: false, accounts: [], active: null, signingIn: false };
let picked = ''; // the place picked here, in full ("İzmir, İzmir, Türkiye")

const chosen = () => INTERESTS.filter((g) => progress.interests.includes(g)).flatMap((g) => CATALOG[g]).filter((id) => !progress.unticked.includes(id));
const keep = () => localStorage.setItem(KEY, JSON.stringify(progress));
const hotkey = () => state.hotkey ?? 'Win + Shift + D';
const names = (ids) => ids.map((id) => NAMES[id]).join(', ');
/** What a setup run again changes (`added` and `removed` card ids): before Finish, or `done` after. */
function changes(added, removed, done = false) {
  if (!added.length && !removed.length) return t(done ? 'Your cards stay as they were.' : 'No changes to your cards.');
  return [
    added.length && t(done ? 'Added: {0}.' : 'Adds: {0}.', names(added)),
    removed.length && t(done ? 'Taken off: {0}. They wait in Add card, and their data stays.' : 'Takes off: {0}. They wait in Add card, and their data stays.', names(removed)),
  ].filter(Boolean).join(' ');
}

/** The folder and account rows the cards picked need, and the host can do. */
const extras = (cards) => ({
  setupPhotoRow: bridge.isHosted && cards.includes('photos'),
  setupMusicRow: bridge.isHosted && cards.includes('music'),
  setupGoogleRow: bridge.isHosted && google.configured && cards.some((id) => GOOGLE.includes(id)),
  setupServerRow: cards.includes('server'),
});
/** The questions this time: the folders and accounts only when one is needed. */
const steps = () => STEPS.filter((s) => s !== 'extras' || Object.values(extras(chosen())).some(Boolean));
const stepName = () => (progress.pages ? 'done' : steps()[progress.step]);

/** Draws the screen for the step; `focus` moves the focus to its first control (after Next or Back). */
function show(focus = false) {
  progress.step = Math.min(progress.step, steps().length - 1);
  const step = stepName();
  const last = progress.step === steps().length - 1;
  $('setupDialog').dataset.step = step;
  for (const s of document.querySelectorAll('.setup-step')) s.hidden = s.dataset.step !== step;
  $('setupTitle').textContent = t(step === 'place' && chosen().includes('astrology') ? 'A little about you' : TITLES[step]);
  $('setupCount').textContent = t('Step {0} of {1}', progress.step + 1, steps().length);
  $('setupCount').hidden = step === 'done';
  $('setupBack').hidden = progress.step === 0 || step === 'done';
  $('setupSkip').hidden = step === 'done';
  $('setupSkip').textContent = t(!progress.first ? 'Close' : progress.step ? 'Keep the default pages' : 'Skip setup');
  $('setupNext').textContent = t(step === 'done' ? 'Done' : !last ? 'Next' : progress.first ? 'Finish' : 'Update my pages');
  $('setupChanges').hidden = !last || progress.first || step === 'done';
  draw();
  if (focus) {
    const first = [...$('setupDialog').querySelector(`.setup-step[data-step="${step}"]`).querySelectorAll('input, button')].find((el) => el.offsetParent);
    (first ?? $('setupNext')).focus();
  }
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
  $('setupCardsNote').textContent = t("The clock, date and greeting come first. Untick any card you don't want; to add it later, press {0} and choose Add card.", hotkey());
  $('setupPlaceNow').textContent = state.place ? t('Chosen: {0}', picked || state.place.name) : t('No place chosen yet.');
  $('setupPlaceNow').classList.toggle('chosen', Boolean(state.place));
  $('setupBirthRow').hidden = !cards.includes('astrology');
  if (document.activeElement !== $('setupBirth')) $('setupBirth').value = state.birthDate ?? '';
  for (const [id, on] of Object.entries(extras(cards))) $(id).hidden = !on;
  const folders = (list) => (list?.length ? t('{0} chosen', list.length) : t('None yet'));
  $('setupPhotoNote').textContent = folders(state.photoFolders);
  $('setupMusicNote').textContent = folders(state.musicFolders);
  const account = google.accounts.find((a) => a.key === google.active);
  $('setupGoogleNote').textContent = google.signingIn ? t('Finish signing in in your browser.') : account ? account.email : t('Not signed in');
  if (document.activeElement !== $('setupServer')) $('setupServer').value = state.serverAddress ?? '';
  if (!progress.first && !progress.pages) {
    const now = currentCards();
    $('setupChanges').textContent = changes(cards.filter((id) => !now.includes(id)), now.filter((id) => !cards.includes(id)));
  }
  if (progress.pages) {
    $('setupDone').textContent = !progress.first ? changes(progress.added, progress.removed, true)
      : progress.pages > 1 ? t('{0} pages are ready.', progress.pages) : t('Your page is ready.');
    $('setupDoneMove').textContent = t('To move, add or remove cards, press {0}.', hotkey());
  }
}

/**
 * Opens the setup at the language. A new install (`first`) starts with the default layout's interests ticked; a setup
 * run again with the cards on the pages now.
 */
export function openSetup(first = false) {
  if (first) {
    progress = { step: 0, first, interests: [...DEFAULT_INTERESTS], unticked: [] };
    // A new install's Size fits this screen: the default cards on one page, text not tiny on a big screen.
    const now = state.scale ?? 1;
    const size = bestScale(now, [...$('scaleSelect').options].map((o) => Number(o.value)));
    if (bridge.isHosted && size !== now) save({ scale: size });
  }
  else {
    const now = currentCards();
    const interests = INTERESTS.filter((g) => CATALOG[g].some((id) => now.includes(id)));
    progress = { step: 0, first, interests, unticked: interests.flatMap((g) => CATALOG[g]).filter((id) => !now.includes(id)) };
  }
  keep();
  open();
}

function open() {
  picked = '';
  // A new install's questions show above other windows (layout mode's window), not behind them on the wallpaper.
  if (progress.first && bridge.isHosted) bridge.send('setEditMode', { edit: true });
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
      progress = { ...saved, step: Math.max(saved.step, 0), pages: 0 };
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
  $('setupName').addEventListener('change', (e) => save({ userName: e.target.value.trim() }));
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
    onPick: (place, where) => {
      picked = where;
      save({ place });
      resetSearch();
      $('setupPlaceQuery').focus();
    },
  });
  $('setupBirth').max = dayKey(new Date());
  $('setupBirth').addEventListener('change', (e) => {
    const valid = e.target.checkValidity(); // empty or 1900 to today, as the host checks
    $('setupBirthError').textContent = valid ? '' : t('Pick a date between 1900 and today.');
    if (valid) save({ birthDate: e.target.value });
  });
  $('setupPhotoAdd').addEventListener('click', () => bridge.send('addPhotoFolder'));
  $('setupMusicAdd').addEventListener('click', () => bridge.send('addMusicFolder'));
  $('setupGoogleAdd').addEventListener('click', () => bridge.send('googleAddAccount'));
  $('setupServer').addEventListener('change', (e) => save({ serverAddress: e.target.value.trim() }));
  bridge.on('google', (g) => {
    google = g;
    if (progress) show(); // the Google row can bring the folders and accounts step in or out
  });
  // A new install's setup borrows layout mode's window only to stand above other windows: no banner or card handles
  // behind it. The window comes up with nothing focused, so the focus goes back to the question.
  bridge.on('mode', () => setTimeout(() => {
    if (!progress?.first) return;
    document.body.classList.remove('editing');
    $('editBanner').hidden = true;
    show(true);
  }));

  $('setupBack').addEventListener('click', () => {
    progress.step--;
    keep();
    show(true);
  });
  $('setupForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (progress.pages) return $('setupDialog').close();
    if (progress.step < steps().length - 1) {
      progress.step++;
      keep();
      return show(true);
    }
    if (progress.first) progress.pages = buildLayout(chosen());
    else Object.assign(progress, updateCards(chosen()));
    show(true);
  });
  $('setupSkip').addEventListener('click', () => $('setupDialog').close());
  // Esc closes a setup run again; a new install's has to be finished or skipped. Chromium lets a page refuse only
  // one Esc in a row, so a second one closes it anyway: that counts as Skip.
  $('setupDialog').addEventListener('cancel', (e) => {
    if (progress?.first) e.preventDefault();
  });
  // However it closes (Done, Skip, Close, Esc), the setup is over: a new install's counts as done.
  $('setupDialog').addEventListener('close', () => {
    if (progress?.first) {
      save({ setupDone: true });
      if (bridge.isHosted) bridge.send('setEditMode', { edit: false });
    }
    progress = null;
    localStorage.removeItem(KEY);
  });
}
