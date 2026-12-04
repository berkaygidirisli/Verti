// Settings › Accounts: Google sign-in, switching and sync status. The host does the work (GoogleSync.cs).
import * as bridge from './bridge.js';
import { t, locale } from './i18n.js';

const $ = (id) => document.getElementById(id);
let state = null;

const ago = (iso) => {
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 1) return t('just now');
  if (min < 60) return t('{0} min ago', min);
  return t('at {0}', new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }));
};

export function renderGoogle(s) {
  state = s;
  const active = s.accounts.find((a) => a.key === s.active);
  const others = s.accounts.filter((a) => a !== active);

  $('googleName').textContent = active ? `Google · ${active.email}` : 'Google';
  $('googleAvatar').textContent = (active?.email ?? 'G')[0].toUpperCase();
  $('googleStatus').textContent =
    s.busy ? (active ? t('Syncing…') : s.status || t('Signing in…')) :
    s.status ? s.status :
    !s.configured ? t('Not set up yet: google-client.json is missing from %AppData%\\Verti.') :
    !active ? t('Not connected. Calendar and to-dos stay on this PC.') :
    t('Calendar and Tasks syncing · last sync {0}', s.lastSync ? ago(s.lastSync) : t('pending'));

  $('googleSwitch').hidden = others.length === 0;
  $('googleSyncNow').hidden = !active;
  $('googleSignOut').hidden = !active;
  for (const id of ['googleSyncNow', 'googleSignOut', 'googleSwitch']) $(id).disabled = s.busy;
  // While the browser sign-in is open, Add becomes Cancel (e.g. the tab was closed).
  $('googleAdd').textContent = s.signingIn ? t('Cancel sign-in') : t('Add account');
  $('googleAdd').disabled = s.busy && !s.signingIn;

  $('googleOthers').replaceChildren(...others.map((a) => {
    const li = document.createElement('li');
    const use = Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: t('Use {0}', a.email) });
    use.disabled = s.busy;
    use.addEventListener('click', () => bridge.send('googleUseAccount', { key: a.key }));
    li.append(use);
    return li;
  }));
  if (!others.length) showOthers(false);
}

function showOthers(show) {
  $('googleOthers').hidden = !show;
  $('googleSwitch').setAttribute('aria-expanded', String(show));
}

export function initAccounts() {
  // Google sign-in needs the host.
  $('accountsGroup').hidden = !bridge.isHosted;
  if (!bridge.isHosted) return;

  bridge.on('google', renderGoogle);
  $('googleAdd').addEventListener('click', () => bridge.send(state?.signingIn ? 'googleCancelSignIn' : 'googleAddAccount'));
  $('googleSyncNow').addEventListener('click', () => bridge.send('googleSync'));
  $('googleSwitch').addEventListener('click', () => showOthers($('googleOthers').hidden));

  // Two clicks, so a stray click doesn't sign out.
  const signOut = $('googleSignOut');
  signOut.addEventListener('click', () => {
    if (!signOut.dataset.armed) {
      Object.assign(signOut, { textContent: t('Sure? Sign out') }).dataset.armed = '1';
      setTimeout(() => { delete signOut.dataset.armed; signOut.textContent = t('Sign out'); }, 4000);
      return;
    }
    bridge.send('googleSignOut', { key: state.active });
  });

  // Keeps "last sync N min ago" current.
  setInterval(() => state && !$('settings').hidden && renderGoogle(state), 30000);
}
