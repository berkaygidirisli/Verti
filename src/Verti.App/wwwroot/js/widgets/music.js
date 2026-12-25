// Now playing: whatever Windows' media session reports (MediaService.cs), with shuffle / previous / play-pause /
// next / repeat and the player's volume.
import * as bridge from '../bridge.js';
import { fitMarquee, setMarqueeText } from '../marquee.js';
import { initYoutube, setYoutubeVisible } from './youtube.js';
import { initLocalMusic, refreshLocalMusic, clock } from './local-music.js';
import { t } from '../i18n.js';
import { defineTools } from '../tools.js';

const $ = (id) => document.getElementById(id);
const PLAY = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="7 4 20 12 7 20 7 4"/></svg>';
const PAUSE = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="8" y1="5" x2="8" y2="19"/><line x1="16" y1="5" x2="16" y2="19"/></svg>';

const REPEAT_LABEL = { none: t('Repeat: off'), list: t('Repeat: all'), track: t('Repeat: this song') };
const NOT_SUPPORTED = t("This player doesn't let Windows change this");

let state = null;
let receivedAt = 0;
let volumeTouchedAt = 0;

function setText(id, text) {
  setMarqueeText($(id), text);
}

// Now playing = whatever Windows reports; YouTube = YouTube playlists in an embedded player; My music = the music folders.
const TABS = { browser: ['tabBrowser', 'musicBrowser'], youtube: ['tabYoutube', 'musicYoutube'], local: ['tabLocal', 'musicLocal'] };

function selectTab(name) {
  for (const [key, [tab, panel]] of Object.entries(TABS)) {
    $(tab).setAttribute('aria-selected', String(key === name));
    $(tab).tabIndex = key === name ? 0 : -1;
    $(panel).hidden = key !== name;
  }
  localStorage.setItem('verti.musicTab', name);
  setYoutubeVisible(name === 'youtube');
  if (name === 'local') refreshLocalMusic();
  document.querySelectorAll('[data-widget="music"] .marquee').forEach(fitMarquee);
}

function toggle(btn, can, on, label) {
  btn.disabled = !can;
  btn.title = can ? '' : NOT_SUPPORTED;
  btn.classList.toggle('on', can && on);
  btn.setAttribute('aria-label', label);
}

/** Where the track is now: the player's last report, moved on by the time since, while playing. */
function progress() {
  if (!state?.durationMs) return null;
  // Some players never stamp their report (Windows then says year 1): count from when it arrived instead.
  const stamped = Date.parse(state.updatedAt ?? '');
  const since = state.playing ? Date.now() - (stamped > Date.UTC(2000, 0) ? stamped : receivedAt) : 0;
  return Math.min(1, Math.max(0, (state.positionMs + Math.max(0, since)) / state.durationMs));
}

let seeking = false; // the bar is being dragged: don't move it from under the pointer

function tick() {
  const p = progress();
  $('musicSeek').hidden = $('musicTimes').hidden = p === null;
  if (p === null) return;
  if (!seeking) $('musicSeek').value = Math.round(p * 1000);
  const at = (seeking ? Number($('musicSeek').value) / 1000 : p) * state.durationMs / 1000;
  $('musicElapsed').textContent = clock(at);
  $('musicLength').textContent = clock(state.durationMs / 1000);
  $('musicSeek').setAttribute('aria-valuetext', t('{0} of {1}', clock(at), clock(state.durationMs / 1000)));
}

export function renderMusic(s) {
  state = s;
  receivedAt = Date.now();
  const has = Boolean(s && (s.title || s.artist));
  $('music').hidden = !has;
  $('musicEmpty').hidden = has;
  $('musicApp').textContent = s?.app ?? '';
  if (!has) return;

  setText('musicTitle', s.title || t('Unknown title'));
  setText('musicArtist', s.artist);
  const art = $('musicArt');
  if (s.art) {
    if (art.getAttribute('src') !== s.art) art.src = s.art;
    art.hidden = false;
  } else {
    art.hidden = true;
    art.removeAttribute('src');
  }

  const play = $('musicPlay');
  play.innerHTML = s.playing ? PAUSE : PLAY;
  play.setAttribute('aria-label', t(s.playing ? 'Pause' : 'Play'));
  play.disabled = !s.canPlayPause;
  $('musicPrev').disabled = !s.canPrevious;
  $('musicNext').disabled = !s.canNext;

  toggle($('musicShuffle'), s.canShuffle, s.shuffle, t('Shuffle'));
  $('musicShuffle').setAttribute('aria-pressed', String(Boolean(s.canShuffle && s.shuffle)));
  const repeat = s.canRepeat ? (s.repeat ?? 'none') : 'none';
  toggle($('musicRepeat'), s.canRepeat, repeat !== 'none', REPEAT_LABEL[repeat] ?? REPEAT_LABEL.none);
  $('musicRepeat').classList.toggle('track', repeat === 'track');

  // Many players (most browsers' tabs included) don't let Windows move the song: the bar then only shows.
  $('musicSeek').disabled = !s.canSeek;
  $('musicSeek').title = s.canSeek ? '' : NOT_SUPPORTED;
  // No volume while the player has no sound output (e.g. paused for a while).
  $('musicVolumeRow').hidden = s.volume == null;
  if (s.volume != null && Date.now() - volumeTouchedAt > 1500) $('musicVolume').value = Math.round(s.volume * 100);
  tick();
}

export function initMusic() {
  $('musicPrev').addEventListener('click', () => bridge.send('mediaControl', { action: 'previous' }));
  $('musicPlay').addEventListener('click', () => bridge.send('mediaControl', { action: 'playPause' }));
  $('musicNext').addEventListener('click', () => bridge.send('mediaControl', { action: 'next' }));
  $('musicShuffle').addEventListener('click', () => bridge.send('mediaControl', { action: 'shuffle' }));
  $('musicRepeat').addEventListener('click', () => bridge.send('mediaControl', { action: 'repeat' }));
  $('musicVolume').addEventListener('input', (e) => {
    volumeTouchedAt = Date.now(); // don't let a report from the host snap the slider back mid-drag
    bridge.send('mediaVolume', { level: Number(e.target.value) / 100 });
  });
  $('musicSeek').addEventListener('input', () => { seeking = true; tick(); });
  $('musicSeek').addEventListener('change', (e) => {
    seeking = false;
    if (!state?.durationMs) return;
    const positionMs = Math.round((Number(e.target.value) / 1000) * state.durationMs);
    bridge.send('mediaSeek', { positionMs });
    // Shown there at once; the player's own report follows.
    state = { ...state, positionMs, updatedAt: null };
    receivedAt = Date.now();
    tick();
  });
  const card = document.querySelector('[data-widget="music"]');
  const youtubeFits = () => card.dataset.blocks !== '1'; // its player needs 200 x 200: no YouTube tab at 1 block (app.css)
  new ResizeObserver(() => {
    if (!youtubeFits() && $('tabYoutube').getAttribute('aria-selected') === 'true') selectTab('browser');
    document.querySelectorAll('[data-widget="music"] .marquee').forEach(fitMarquee);
  }).observe(card);
  for (const [key, [tab]] of Object.entries(TABS)) $(tab).addEventListener('click', () => selectTab(key));
  // Arrow keys move between the tabs, as for any tab list.
  document.querySelector('[data-widget="music"] .tabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const keys = Object.keys(TABS).filter((k) => k !== 'youtube' || youtubeFits());
    const at = keys.findIndex((k) => $(TABS[k][0]).getAttribute('aria-selected') === 'true');
    const to = keys[(at + (e.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length];
    selectTab(to);
    $(TABS[to][0]).focus();
  });
  initYoutube();
  initLocalMusic();
  selectTab(TABS[localStorage.getItem('verti.musicTab')] ? localStorage.getItem('verti.musicTab') : 'browser');
  setInterval(() => state?.playing && tick(), 1000);

  if (bridge.isHosted) {
    bridge.on('media', renderMusic);
    return;
  }
  // Browser preview: a made-up track so the card can be styled without the host.
  renderMusic({ app: 'Browser preview', title: '[A track title long enough not to fit in the card]', artist: '[Artist]', playing: true,
    canPlayPause: true, canNext: true, canPrevious: true, canRepeat: true, repeat: 'track', canShuffle: false, shuffle: false,
    volume: 0.6, positionMs: 60000, durationMs: 200000, updatedAt: null, art: null, canSeek: true });
}

// ---------- The assistant's actions (js/tools.js) ----------
// The card's buttons: they control the player Windows shows (whichever is playing, Verti's own included).

let nowPlaying = null;
bridge.on('media', (m) => { nowPlaying = m; });
const ACTIONS = { play_pause: 'playPause', next: 'next', previous: 'previous' };
defineTools('music', [
  {
    name: 'music_control',
    description: 'Play or pause the music that plays now (any player Windows shows), or skip to the next or previous song. Also returns what plays.',
    params: { action: { type: 'string', enum: [...Object.keys(ACTIONS), 'status'], required: true, description: '"status" only tells what plays.' } },
    run: ({ action }) => {
      const playing = nowPlaying && { app: nowPlaying.app, title: nowPlaying.title, artist: nowPlaying.artist, playing: nowPlaying.playing };
      if (action === 'status') return { result: { nowPlaying: playing ?? null } };
      if (!nowPlaying) return { error: 'Nothing is playing.' };
      bridge.send('mediaControl', { action: ACTIONS[action] });
      return { result: { before: playing }, done: t({ play_pause: nowPlaying.playing ? 'Paused the music' : 'Playing the music', next: 'Next song', previous: 'Previous song' }[action]) };
    },
  },
]);
