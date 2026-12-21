// Music card, YouTube tab: the Google account's YouTube playlists (listed by the host, YouTubeLibrary.cs),
// played in YouTube's embedded player (IFrame API), which handles the playlist, shuffle, loop and volume itself.
import * as bridge from '../bridge.js';
import { setMarqueeText } from '../marquee.js';
import { clock } from './local-music.js';
import { t } from '../i18n.js';

const $ = (id) => document.getElementById(id);
const PLAY = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="7 4 20 12 7 20 7 4"/></svg>';
const PAUSE = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="8" y1="5" x2="8" y2="19"/><line x1="16" y1="5" x2="16" y2="19"/></svg>';
const REPEAT_LABEL = { none: t('Repeat: off'), list: t('Repeat: all'), track: t('Repeat: this song') };
const PLAYLIST_KEY = 'verti.ytPlaylist';

let state = null;      // last `youtube` message from the host
let visible = false;
let player = null;
let playerReady = false;
let repeat = 'none';
let shuffle = false;
let lastIndex = -1;    // playlist position of the song playing, for "repeat this song"
let userSkip = false;  // next / previous was pressed, so a change of song is wanted
let failures = 0;      // songs skipped in a row because they can't play
let endTimer = 0;      // the check that the player went on after a song ended
let api = null;

function loadApi() {
  api ??= new Promise((resolve) => {
    window.onYouTubeIframeAPIReady = resolve;
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    document.head.append(script);
  });
  return api;
}

function setStatus(text, button) {
  $('ytStatus').textContent = text;
  $('ytConnect').hidden = !button;
  if (button) $('ytConnect').textContent = button;
}

function renderState(s) {
  state = s;
  const ready = Boolean(s?.connected && s.playlists?.length);
  $('ytSetup').hidden = ready;
  $('ytMain').hidden = !ready;
  if (!s?.configured || !s.account) setStatus(t('Sign in with Google in Settings first.'));
  else if (s.connecting) setStatus(t('Finish in your browser…'), t('Cancel'));
  else if (s.busy) setStatus(t('Loading playlists…'));
  else if (s.error) setStatus(s.error, t('Try again'));
  else if (!s.connected) setStatus(t('Let Verti read the YouTube playlists of {0}.', s.account), t('Connect YouTube'));
  else if (!s.playlists.length) setStatus(t('This account has no YouTube playlists.'));
  if (!ready) return;

  const select = $('ytPlaylist');
  const keep = select.value || localStorage.getItem(PLAYLIST_KEY);
  select.replaceChildren(...s.playlists.map((p) => {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.count == null ? p.title : `${p.title} (${p.count})`;
    return o;
  }));
  if (s.playlists.some((p) => p.id === keep)) select.value = keep;
  if (visible) ensurePlayer();
}

async function ensurePlayer() {
  if (player) return;
  await loadApi();
  if (player) return;
  player = new window.YT.Player('ytPlayer', {
    width: 200,
    height: 200,
    playerVars: { origin: location.origin, playsinline: 1, rel: 0 },
    events: {
      onReady: () => {
        playerReady = true;
        player.setVolume(Number($('ytVolume').value));
        requestVideos(false); // ready to play, without starting: the owner presses play
        render();
      },
      onStateChange: onPlayerState,
      onError: (e) => {
        $('ytArtist').textContent = t("YouTube won't play this video here.");
        // Skip it (e.g. its owner blocked playing it outside YouTube), but don't spin through a list where none plays.
        if (++failures < 10) { userSkip = true; player.nextVideo(); }
      },
    },
  });
}

// The player gets the playlist's video ids from the host, not the playlist id: it can't open a private playlist
// (Liked videos always is one), and ignores a new playlist id once one has loaded.
let playOnLoad = false;
function requestVideos(play) {
  const id = $('ytPlaylist').value;
  if (!id) return;
  playOnLoad = play;
  if (play) setText('ytArtist', t('Loading playlist…')); // a long one takes a few seconds (50 songs per request)
  bridge.send('getYoutubeVideos', { id });
}

function showVideos({ id, items, error }) {
  if (!playerReady || id !== $('ytPlaylist').value) return; // another playlist was picked meanwhile
  if (!items.length) {
    setText('ytArtist', error ?? t('This playlist has nothing to play.'));
    return;
  }
  lastIndex = -1;
  // The player keeps only the first 200 songs it is given: from a longer playlist, 200 in a row from a random place.
  const start = items.length > 200 ? Math.floor(Math.random() * items.length) : 0;
  const list = items.length > 200 ? [...items, ...items].slice(start, start + 200) : items;
  if (playOnLoad) player.loadPlaylist(list); else player.cuePlaylist(list);
}

function onPlayerState(e) {
  if (e.data === window.YT.PlayerState.PLAYING) {
    const index = player.getPlaylistIndex();
    // "Repeat this song": the player moved on by itself, so go back to the song that just ended.
    if (repeat === 'track' && !userSkip && lastIndex >= 0 && index !== lastIndex) {
      player.playVideoAt(lastIndex);
      return;
    }
    lastIndex = index;
    userSkip = false;
    failures = 0;
    document.dispatchEvent(new CustomEvent('verti-playing', { detail: 'youtube' })); // My music pauses (local-music.js)
  }
  // The player should go on to the next song by itself when one ends, and sometimes doesn't (owner, 2026-12-21):
  // if it is still at the end a moment later, send it on. Not after the list's last song, where it rightly stops
  // unless it repeats (nextVideo would start that song again).
  clearTimeout(endTimer);
  if (e.data === window.YT.PlayerState.ENDED) {
    endTimer = setTimeout(() => {
      if (player.getPlayerState() !== window.YT.PlayerState.ENDED) return;
      if (repeat === 'track' && lastIndex >= 0) player.playVideoAt(lastIndex);
      else if (repeat !== 'none' || player.getPlaylistIndex() < (player.getPlaylist()?.length ?? 0) - 1) { userSkip = true; player.nextVideo(); }
    }, 1500);
  }
  render();
}

const playing = () => playerReady && player.getPlayerState() === window.YT.PlayerState.PLAYING;

function setText(id, text) {
  setMarqueeText($(id), text);
}

function render() {
  if (!playerReady) return;
  const data = player.getVideoData?.() ?? {};
  setText('ytTitle', data.title || '—');
  setText('ytArtist', data.author || '');
  const isPlaying = playing();
  $('ytPlay').innerHTML = isPlaying ? PAUSE : PLAY;
  $('ytPlay').setAttribute('aria-label', t(isPlaying ? 'Pause' : 'Play'));
  $('ytShuffle').classList.toggle('on', shuffle);
  $('ytShuffle').setAttribute('aria-pressed', String(shuffle));
  $('ytRepeat').classList.toggle('on', repeat !== 'none');
  $('ytRepeat').classList.toggle('track', repeat === 'track');
  $('ytRepeat').setAttribute('aria-label', REPEAT_LABEL[repeat]);
  tick();
}

let seeking = false; // the bar is being dragged

function tick() {
  if (!playerReady) return;
  const duration = player.getDuration?.() || 0;
  const now = seeking ? (Number($('ytSeek').value) / 1000) * duration : player.getCurrentTime?.() || 0;
  $('ytSeek').disabled = !duration;
  if (!seeking) $('ytSeek').value = duration ? Math.round((now / duration) * 1000) : 0;
  $('ytElapsed').textContent = duration ? clock(now) : '';
  $('ytLength').textContent = duration ? clock(duration) : '';
  $('ytSeek').setAttribute('aria-valuetext', t('{0} of {1}', clock(now), clock(duration)));
}

/** Called by the card when this tab is shown or hidden. Leaving the tab pauses: YouTube's player must stay visible. */
export function setYoutubeVisible(show) {
  visible = show;
  if (!show) {
    if (playing()) player.pauseVideo();
    return;
  }
  if (!state) bridge.send('getYoutube');
  else if (state.connected && state.playlists?.length) ensurePlayer();
}

export function initYoutube() {
  // The card on another page (or off the pages) hides the player, which must stay visible: pause it.
  new IntersectionObserver(([e]) => { if (!e.isIntersecting && playerReady && playing()) player.pauseVideo(); }).observe($('musicYoutube'));
  document.addEventListener('verti-playing', (e) => { if (e.detail !== 'youtube' && playing()) player.pauseVideo(); });
  // Connecting again after an error is fine: with the permission already saved, no browser opens.
  $('ytConnect').addEventListener('click', () => bridge.send(state?.connecting ? 'youtubeCancelConnect' : 'youtubeConnect'));
  $('ytPlaylist').addEventListener('change', (e) => {
    localStorage.setItem(PLAYLIST_KEY, e.target.value);
    if (playerReady) requestVideos(true); // starts playing
  });
  $('ytPlay').addEventListener('click', () => {
    if (!playerReady) return;
    if (playing()) player.pauseVideo(); else player.playVideo();
  });
  $('ytSeek').addEventListener('input', () => { seeking = true; tick(); });
  $('ytSeek').addEventListener('change', (e) => {
    seeking = false;
    const duration = playerReady ? player.getDuration?.() || 0 : 0;
    if (duration) player.seekTo((Number(e.target.value) / 1000) * duration, true);
  });
  $('ytNext').addEventListener('click', () => { if (playerReady) { userSkip = true; player.nextVideo(); } });
  $('ytPrev').addEventListener('click', () => { if (playerReady) { userSkip = true; player.previousVideo(); } });
  $('ytShuffle').addEventListener('click', () => {
    if (!playerReady) return;
    shuffle = !shuffle;
    player.setShuffle(shuffle);
    render();
  });
  $('ytRepeat').addEventListener('click', () => {
    if (!playerReady) return;
    repeat = { none: 'list', list: 'track', track: 'none' }[repeat];
    player.setLoop(repeat !== 'none'); // also for one song, so the last song of the list doesn't stop it
    render();
  });
  $('ytVolume').addEventListener('input', (e) => {
    if (!playerReady) return;
    player.unMute();
    player.setVolume(Number(e.target.value));
  });
  setInterval(() => playing() && tick(), 1000);

  if (bridge.isHosted) {
    bridge.on('youtube', renderState);
    bridge.on('youtubeVideos', showVideos);
    // Account added, switched or signed out. Not on every `google` message: each sync run sends two, and loading the
    // playlists again empties the tab meanwhile.
    let accounts = null;
    bridge.on('google', (g) => {
      const now = `${g.active}|${g.accounts.map((a) => a.key).join()}`;
      if (accounts !== null && now !== accounts) {
        if (visible) bridge.send('getYoutube');
        else state = null; // asked for when the tab is shown
      }
      accounts = now;
    });
    return;
  }
  // Browser preview: no host, so show the connect step.
  renderState({ configured: true, account: '[account]', connected: false, connecting: false, busy: false, error: null, playlists: [] });
}
