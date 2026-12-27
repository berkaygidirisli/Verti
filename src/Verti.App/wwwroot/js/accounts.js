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
    s.signingIn ? s.status || t('Signing in…') : // where to look: the browser
    s.busy ? t('Syncing…') :
    s.status ? s.status :
    !s.configured ? t('Not set up in this build: it was built without google-client.json.') :
    !active ? t('Not connected. Calendar and to-dos stay on this PC.') :
    t('Calendar and Tasks syncing · last sync {0}', s.lastSync ? ago(s.lastSync) : t('pending'));

  $('googleSwitch').hidden = others.length === 0;
  $('googleSyncNow').hidden = !active;
  $('googleSignOut').hidden = !active;
  for (const id of ['googleSyncNow', 'googleSignOut', 'googleSwitch']) $(id).disabled = s.busy;
  // While the browser sign-in is open, Add becomes Cancel (e.g. the tab was closed).
  // An account whose sign-in Google no longer accepts gets the button that puts it right.
  $('googleAgain').hidden = !active || !s.needsSignIn || s.signingIn;
  $('googleAgain').disabled = s.busy;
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

// Sync between devices (DeviceSync.cs): the switch, and Drive's permission when it's missing.
let sync = null;
export function renderDeviceSync(s) {
  sync = s;
  const toggle = $('deviceSyncToggle');
  toggle.checked = s.on;
  toggle.disabled = !s.account;
  const connect = $('deviceSyncConnect');
  connect.hidden = !s.on || !s.account || (s.connected && !s.connecting);
  connect.textContent = s.connecting ? t('Cancel') : t('Allow Google Drive');
  $('deviceSyncStatus').textContent =
    !s.account ? t('Add a Google account above to carry your settings and card data to your other PCs.') :
    !s.on ? t('Settings, plans, subscriptions, water, diet and finance stay on this PC. Layouts always stay with each screen.') :
    s.connecting ? t('Waiting for Google in your browser…') :
    !s.connected ? t('Verti needs your permission to keep its sync file in your Google Drive (a hidden folder only Verti can see).') :
    s.busy ? t('Syncing…') :
    s.error ? s.error :
    t('Syncing through {0} · {1} devices · last sync {2}', s.account, s.devices || 1, s.lastSync ? ago(s.lastSync) : t('pending'));
}

function showOthers(show) {
  $('googleOthers').hidden = !show;
  $('googleSwitch').setAttribute('aria-expanded', String(show));
}

export function initAccounts() {
  // Google sign-in needs the host.
  $('accountsGroup').hidden = !bridge.isHosted;
  $('deviceSyncGroup').hidden = !bridge.isHosted;
  if (!bridge.isHosted) return;

  bridge.on('google', renderGoogle);
  // A second press right after the first is the same press (a double click), not a Cancel of the sign-in it started.
  let pressed = -Infinity;
  const signIn = () => {
    if (performance.now() - pressed < 1000) return;
    pressed = performance.now();
    bridge.send(state?.signingIn ? 'googleCancelSignIn' : 'googleAddAccount');
  };
  $('googleAdd').addEventListener('click', signIn);
  $('googleAgain').addEventListener('click', signIn);
  $('googleSyncNow').addEventListener('click', () => bridge.send('googleSync'));
  $('googleSwitch').addEventListener('click', () => showOthers($('googleOthers').hidden));

  // Two clicks, so a stray click doesn't sign out.
  const signOut = $('googleSignOut');
  signOut.addEventListener('click', () => {
    if (!signOut.dataset.armed) {
      Object.assign(signOut, { textContent: t('Sign out?') }).dataset.armed = '1';
      setTimeout(() => { delete signOut.dataset.armed; signOut.textContent = t('Sign out'); }, 4000);
      return;
    }
    bridge.send('googleSignOut', { key: state.active });
  });

  bridge.on('deviceSync', renderDeviceSync);
  $('deviceSyncToggle').addEventListener('change', (e) => bridge.send('setDeviceSync', { on: e.target.checked }));
  $('deviceSyncConnect').addEventListener('click', () => bridge.send(sync?.connecting ? 'deviceSyncCancelConnect' : 'deviceSyncConnect'));

  // Keeps "last sync N min ago" current.
  setInterval(() => {
    if ($('settings').hidden) return;
    if (state) renderGoogle(state);
    if (sync) renderDeviceSync(sync);
  }, 30000);
}
