// Music card, My music tab: the songs of the owner's music folders (listed by the host, MusicLibrary.cs), shown like a
// playlist: every song in one list (sorted by date added, title, artist, album or year), or grouped by artist (→ album),
// album, genre or folder, or searched. They play here in an <audio> element that lives outside the card, so it keeps
// playing on other pages and tabs. Windows sees it as a media session (navigator.mediaSession): media keys work.
import * as bridge from '../bridge.js';
import { setMarqueeText } from '../marquee.js';
import { t, locale } from '../i18n.js';
import { defineTools, findItems } from '../tools.js';

const $ = (id) => document.getElementById(id);
const PLAY = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="7 4 20 12 7 20 7 4"/></svg>';
const PAUSE = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="8" y1="5" x2="8" y2="19"/><line x1="16" y1="5" x2="16" y2="19"/></svg>';
const REPEAT_LABEL = { none: t('Repeat: off'), list: t('Repeat: all'), track: t('Repeat: this song') };
const ORIGIN = 'https://music.verti.local/';
const SAVED_KEY = 'verti.localMusic'; // { url, time, urls, shuffle, repeat }: picked up again after a restart
const VIEW_KEY = 'verti.localMusicView'; // { mode, sort }: how the library is shown
const CHUNK = 300;                    // rows added at a time, the next ones as the list scrolls near its end
const MAX_SAVED = 2000;               // a longer queue comes back as the whole library

const audio = new Audio();
audio.preload = 'metadata';
const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });

let music = { folders: [], scanning: false, tracks: [] }; // last `music` message
let queue = [];        // the songs playing, in their own order
let order = [];        // positions in `queue`, shuffled or not
let pos = -1;          // where in `order` the song playing is
let shuffle = false;
let repeat = 'none';
let mode = 'songs';    // the library shown: songs (one list), or grouped: artists, albums, genres, folders
let sort = 'added';    // the order of song lists (an album keeps its track order)
let view = { group: null, album: null }; // the group open (null = the list of groups); album: inside an artist
let more = [];         // rows not added to the list yet
let seeking = false;
let restored = false;
let wanted = false;    // the owner asked for sound: a song that fails then moves on to the next
let failures = 0;      // songs in a row that couldn't play
let savedAt = 0;
let resumeAt = 0;      // where the restored song goes once its length is known

const current = () => (pos >= 0 ? queue[order[pos]] : null);
const artistOf = (track) => track.albumArtist || track.artist || t('Unknown artist');
const byNumber = (a, b) => (a.number || 1e6) - (b.number || 1e6) || collator.compare(a.title, b.title);
const byAlbum = (a, b) => collator.compare(a.album, b.album) || collator.compare(artistOf(a), artistOf(b)) || byNumber(a, b);
const byArtist = (a, b) => collator.compare(artistOf(a), artistOf(b)) || byAlbum(a, b);
const byTitle = (a, b) => collator.compare(a.title, b.title) || byArtist(a, b);
// Newest first; songs without a date or year last.
const SORTS = {
  added: { label: 'Recently added', compare: (a, b) => (b.added || 0) - (a.added || 0) || byTitle(a, b) },
  title: { label: 'Title', compare: byTitle },
  artist: { label: 'Artist', compare: byArtist },
  album: { label: 'Album', compare: byAlbum },
  year: { label: 'Year', compare: (a, b) => (b.year || 0) - (a.year || 0) || byArtist(a, b) },
};
const ALBUM_SEP = '\u0000';
const albumKey = (tr) => artistOf(tr) + ALBUM_SEP + tr.album;
const genresOf = (tr) => {
  const list = (tr.genre || '').split(';').map((g) => g.trim()).filter(Boolean);
  return list.length ? list : [t('Unknown genre')];
};
/** The folder a song is in, from its URL: the chosen folder's name, then the subfolders. */
function folderOf(tr) {
  if (!tr.url.startsWith(ORIGIN)) return t('Unknown folder');
  const parts = tr.url.slice(ORIGIN.length).split('/').map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  const root = (music.folders[Number(parts[0])] ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';
  return [root, ...parts.slice(1, -1)].filter(Boolean).join(' / ') || t('Unknown folder');
}
// The groups each grouped mode shows: the keys a song is listed under, and how a key is named.
const MODES = {
  songs: { label: 'Songs' },
  artists: { label: 'Artists', keys: (tr) => [artistOf(tr)] },
  albums: { label: 'Albums', keys: (tr) => [albumKey(tr)], name: (k) => k.split(ALBUM_SEP)[1], by: (k) => k.split(ALBUM_SEP)[0] },
  genres: { label: 'Genres', keys: genresOf },
  folders: { label: 'Folders', keys: (tr) => [folderOf(tr)] },
};
const inGroup = (tr) => MODES[mode].keys(tr).includes(view.group);
const artUrl = (url) => (url.startsWith(ORIGIN) ? ORIGIN + 'art/' + url.slice(ORIGIN.length) : null);

export function clock(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const s = Math.floor(seconds % 60), m = Math.floor(seconds / 60) % 60, h = Math.floor(seconds / 3600);
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + ':' + String(s).padStart(2, '0');
}

function shuffled(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Shuffle on: the song playing (or `first`) leads and the rest follow in a random order. Off: the queue's order. */
function arrange(first) {
  const all = queue.map((_, i) => i);
  order = shuffle ? [first, ...shuffled(all.filter((i) => i !== first))] : all;
  pos = order.indexOf(first);
}

/** Plays `list` from its song at `index`. */
export function playList(list, index) {
  if (!list.length) return;
  queue = list;
  arrange(index);
  load(true);
}

function load(play) {
  const track = current();
  if (!track) return;
  resumeAt = 0;
  audio.src = track.url;
  wanted = play;
  if (play) audio.play().catch(() => {}); // a song that can't play reports an error, which moves on
  save();
  render();
  if (!$('localLibrary').hidden) renderList(); // a hidden list is drawn when it is shown; no sort of the whole library per song
  if ('mediaSession' in navigator) {
    const art = artUrl(track.url);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title, artist: track.artist || track.albumArtist, album: track.album, artwork: art ? [{ src: art }] : [],
    });
  }
}

/** The next song; at the end of the queue it starts again with repeat all, else it stops. */
function next(auto) {
  if (!queue.length) return;
  if (auto && repeat === 'track') {
    audio.currentTime = 0;
    audio.play().catch(() => {});
    return;
  }
  if (pos + 1 < order.length) pos++;
  else if (repeat === 'list' || !auto) {
    if (shuffle) order = shuffled(order);
    pos = 0;
  } else {
    audio.pause();
    audio.currentTime = 0;
    return;
  }
  load(true);
}

/** Back to the song's start, or to the song before when it has only just started. */
function previous() {
  if (!queue.length) return;
  if (audio.currentTime > 3 || pos === 0) audio.currentTime = 0;
  else {
    pos--;
    load(!audio.paused);
  }
}

function playPause() {
  if (!current()) {
    if (music.tracks.length) playAll();
    return;
  }
  if (!audio.paused) { audio.pause(); return; }
  wanted = true;
  if (audio.error) next(true); // the song waiting couldn't load: try the next
  else audio.play().catch(() => {});
}

/** All songs, or the artist's or album's shown in the library: shuffled when shuffle is on. */
function playAll() {
  const list = listed();
  playList(list, shuffle ? Math.floor(Math.random() * list.length) : 0);
}

/** Remembers the song, where in it, the queue (in playing order), shuffle and repeat. */
function save() {
  savedAt = Date.now();
  const urls = current() && order.length <= MAX_SAVED ? order.map((i) => queue[i].url) : null;
  localStorage.setItem(SAVED_KEY, JSON.stringify({ url: current()?.url ?? null, time: resumeAt || audio.currentTime || 0, urls, shuffle, repeat }));
}

function saved() {
  try { return JSON.parse(localStorage.getItem(SAVED_KEY)) ?? {}; } catch { return {}; }
}

/** After a restart: the last song waits, paused, where it was left, with its queue. Once, when the songs first arrive. */
function restore() {
  restored = true;
  const { url, time, urls } = saved();
  const byUrl = new Map(music.tracks.map((tr) => [tr.url, tr]));
  if (!byUrl.has(url) || current()) return; // gone from the folders, or something already plays
  queue = urls ? urls.map((u) => byUrl.get(u)).filter(Boolean) : music.tracks;
  order = queue.map((_, i) => i);
  pos = queue.indexOf(byUrl.get(url));
  load(false);
  resumeAt = Number(time) || 0;
  save();
  showPlayer();
}

function toggle(btn, on, label) {
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-label', label);
}

function render() {
  const track = current();
  const hasFolders = music.folders.length > 0;
  $('localSetup').hidden = hasFolders;
  $('localStatus').textContent = hasFolders ? '' : t('Play your own songs here: add a music folder.');
  const library = hasFolders && (!track || !$('localLibrary').hidden);
  $('localLibrary').hidden = !library;
  $('localPlayer').hidden = !hasFolders || library;
  $('localBack').hidden = !track && view.group === null && !$('localSearch').value;

  setMarqueeText($('localTitle'), track?.title ?? '');
  setMarqueeText($('localArtist'), track ? [track.artist || track.albumArtist, track.album].filter(Boolean).join(' · ') : '');
  const art = $('localArt');
  const src = track && artUrl(track.url);
  if (src && art.dataset.src !== src) {
    art.dataset.src = src;
    art.hidden = true; // shown once it loads: a song without a cover gets a 404
    art.src = src;
  } else if (!src) {
    delete art.dataset.src;
    art.hidden = true;
    art.removeAttribute('src');
  }

  const playing = !audio.paused;
  $('localPlay').innerHTML = playing ? PAUSE : PLAY;
  $('localPlay').setAttribute('aria-label', t(playing ? 'Pause' : 'Play'));
  toggle($('localShuffle'), shuffle, t('Shuffle'));
  $('localShuffle').setAttribute('aria-pressed', String(shuffle));
  toggle($('localRepeat'), repeat !== 'none', REPEAT_LABEL[repeat]);
  $('localRepeat').classList.toggle('track', repeat === 'track');
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = track ? (playing ? 'playing' : 'paused') : 'none';
  tick();
}

function tick() {
  const d = audio.duration;
  $('localTime').textContent = current() && Number.isFinite(d) ? `${clock(audio.currentTime)} / ${clock(d)}` : '';
  if (!seeking) $('localSeek').value = Number.isFinite(d) && d ? Math.round((audio.currentTime / d) * 1000) : 0;
  $('localSeek').setAttribute('aria-valuetext', t('{0} of {1}', clock(audio.currentTime), clock(d)));
}

/** True when the list shows songs in the chosen order: all, a search's, a genre's or a folder's (not an album). */
const sorted = () => Boolean($('localSearch').value.trim()) || mode === 'songs'
  || (view.group === null ? false : mode === 'genres' || mode === 'folders');

/** The songs the library shows (and Play all plays): a search's matches, an album's, an artist's, a group's, or all. */
function listed() {
  const query = $('localSearch').value.trim().toLocaleLowerCase(locale);
  const order = SORTS[sort].compare;
  if (query) {
    return music.tracks.filter((tr) => [tr.title, tr.artist, tr.albumArtist, tr.album, tr.genre ?? ''].some((v) => v.toLocaleLowerCase(locale).includes(query)))
      .sort(order);
  }
  if (view.group === null || mode === 'songs') return [...music.tracks].sort(order);
  if (mode === 'artists') {
    const tracks = music.tracks.filter(inGroup);
    return view.album === null ? tracks.sort(byAlbum) : tracks.filter((tr) => tr.album === view.album).sort(byNumber);
  }
  return music.tracks.filter(inGroup).sort(mode === 'albums' ? byNumber : order);
}

function row(name, detail, onClick, currentRow = false) {
  const li = document.createElement('li');
  const btn = Object.assign(document.createElement('button'), { type: 'button', className: 'local-row' });
  btn.append(Object.assign(document.createElement('span'), { className: 'local-name', textContent: name }),
    Object.assign(document.createElement('span'), { className: 'local-detail', textContent: detail }));
  if (currentRow) btn.setAttribute('aria-current', 'true');
  btn.addEventListener('click', onClick);
  li.append(btn);
  return li;
}

/** Groups tracks by their keys (a song can have several), in sorted order: [[key, tracks], …]. */
function groups(tracks, keys, name = (k) => k) {
  const map = new Map();
  for (const tr of tracks) {
    for (const k of keys(tr)) {
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(tr);
    }
  }
  return [...map].sort(([a], [b]) => collator.compare(name(a), name(b)) || collator.compare(a, b));
}

const songs = (n) => t(n === 1 ? '{0} song' : '{0} songs', n);

/** Song rows: the title, and the artist and album (or, inside an album, the length). Picking one plays the list from it. */
function songRows(tracks, inAlbum) {
  const playingUrl = current()?.url;
  return tracks.map((tr, i) => () => row(tr.title,
    inAlbum ? clock(tr.durationMs / 1000) : [tr.artist || tr.albumArtist, tr.album].filter(Boolean).join(' · '),
    () => { playList(tracks, i); showPlayer(); }, tr.url === playingUrl));
}

function openGroup(group, album = null) {
  view = { group, album };
  renderLibrary();
}

function renderList() {
  const list = $('localList');
  const searching = Boolean($('localSearch').value.trim());
  const top = !searching && view.group === null;
  const m = MODES[mode];
  let rows;
  let where = '';
  if (!music.tracks.length) {
    rows = [() => Object.assign(document.createElement('li'), {
      className: 'empty', textContent: t(music.scanning ? 'Reading your music…' : 'No songs found in your music folders.'),
    })];
  } else if (searching || mode === 'songs' || (view.group !== null && (mode !== 'artists' || view.album !== null))) {
    const tracks = listed();
    const inAlbum = !searching && (mode === 'albums' || (mode === 'artists' && view.album !== null));
    if (searching || mode === 'songs') where = songs(tracks.length);
    else if (mode === 'artists') where = `${view.group} · ${view.album}`;
    else if (mode === 'albums') where = `${m.by(view.group)} · ${m.name(view.group)}`;
    else where = view.group;
    rows = songRows(tracks, inAlbum);
    if (!tracks.length) rows = [() => Object.assign(document.createElement('li'), { className: 'empty', textContent: t('No songs match.') })];
  } else if (mode === 'artists' && view.group !== null) {
    where = view.group;
    rows = groups(listed(), (tr) => [tr.album]).map(([album, tracks]) => () => row(album, songs(tracks.length), () => openGroup(view.group, album)));
  } else {
    const name = m.name ?? ((k) => k);
    rows = groups(music.tracks, m.keys, name).map(([key, tracks]) => () =>
      row(name(key), m.by ? `${m.by(key)} · ${songs(tracks.length)}` : songs(tracks.length), () => openGroup(key)));
  }
  $('localWhere').textContent = where;
  $('localWhere').hidden = top && mode !== 'songs';
  $('localMode').hidden = !top;
  $('localSort').hidden = !music.tracks.length || !sorted();
  $('localPlayAll').hidden = !music.tracks.length || (searching && !listed().length);
  more = rows;
  list.replaceChildren();
  addRows();
}

/** Adds the next rows once the list is scrolled near its end (a library of thousands of songs stays quick). */
function addRows() {
  const list = $('localList');
  if (more.length && list.scrollTop + list.clientHeight >= list.scrollHeight - 200) {
    list.append(...more.slice(0, CHUNK).map((make) => make()));
    more = more.slice(CHUNK);
  }
}

function renderLibrary() {
  renderList();
  $('localList').scrollTop = 0;
  render();
}

function showLibrary() {
  $('localLibrary').hidden = false;
  renderLibrary();
}

function showPlayer() {
  $('localLibrary').hidden = true;
  render();
}

/** One step back: from a search, album or group to the level above, from the top to the player. */
function back() {
  if ($('localSearch').value) $('localSearch').value = '';
  else if (view.album !== null) view = { group: view.group, album: null };
  else if (view.group !== null) view = { group: null, album: null };
  else if (current()) { showPlayer(); return; }
  renderLibrary();
}

function saveView() {
  localStorage.setItem(VIEW_KEY, JSON.stringify({ mode, sort }));
}

function setMusic(m) {
  music = { folders: m?.folders ?? [], scanning: Boolean(m?.scanning), tracks: m?.tracks ?? [] };
  // A group whose songs went away (a folder removed) goes back to the list of groups.
  if (view.group !== null && mode !== 'songs' && !music.tracks.some(inGroup)) view = { group: null, album: null };
  if (!restored && music.tracks.length) restore();
  if (!$('localLibrary').hidden || !current()) renderList();
  render();
}

export function initLocalMusic() {
  ({ shuffle = false, repeat = 'none' } = saved());
  if (!REPEAT_LABEL[repeat]) repeat = 'none';
  try { ({ mode = 'songs', sort = 'added' } = JSON.parse(localStorage.getItem(VIEW_KEY)) ?? {}); } catch { /* the defaults */ }
  if (!MODES[mode]) mode = 'songs';
  if (!SORTS[sort]) sort = 'added';
  for (const [select, options, value] of [[$('localMode'), MODES, mode], [$('localSort'), SORTS, sort]]) {
    select.replaceChildren(...Object.entries(options).map(([key, o]) => new Option(t(o.label), key)));
    select.value = value;
  }
  $('localMode').addEventListener('change', (e) => {
    mode = e.target.value;
    view = { group: null, album: null };
    saveView();
    renderLibrary();
  });
  $('localSort').addEventListener('change', (e) => {
    sort = e.target.value;
    saveView();
    renderLibrary();
  });
  $('localList').addEventListener('scroll', addRows, { passive: true });
  audio.volume = Number(localStorage.getItem('verti.localVolume') ?? 100) / 100;
  $('localVolume').value = Math.round(audio.volume * 100);
  audio.addEventListener('loadedmetadata', () => {
    if (resumeAt) audio.currentTime = Math.min(resumeAt, audio.duration || 0);
    resumeAt = 0;
  });
  for (const type of ['play', 'pause', 'loadedmetadata']) audio.addEventListener(type, render);
  audio.addEventListener('timeupdate', () => {
    tick();
    if (Date.now() - savedAt > 5000) save();
  });
  audio.addEventListener('pause', save);
  addEventListener('pagehide', save);
  // One player at a time: YouTube starting pauses this, and this starting pauses YouTube (youtube.js).
  audio.addEventListener('play', () => document.dispatchEvent(new CustomEvent('verti-playing', { detail: 'local' })));
  document.addEventListener('verti-playing', (e) => { if (e.detail !== 'local') audio.pause(); });
  audio.addEventListener('ended', () => next(true));
  // A song that can't play: on to the next. But not through the whole library when none plays (the music drive is
  // unplugged), and a song that only waits, paused, after a restart starts nothing.
  audio.addEventListener('playing', () => { failures = 0; });
  audio.addEventListener('error', () => {
    if (!audio.src || !wanted) return;
    if (++failures < 10) next(true);
    else { failures = 0; wanted = false; audio.pause(); render(); }
  });
  $('localArt').addEventListener('load', (e) => { e.target.hidden = false; });

  $('localAddFolder').addEventListener('click', () => bridge.send('addMusicFolder'));
  $('localPlay').addEventListener('click', playPause);
  $('localNext').addEventListener('click', () => next(false));
  $('localPrev').addEventListener('click', previous);
  $('localShuffle').addEventListener('click', () => {
    shuffle = !shuffle;
    if (current()) arrange(order[pos]);
    save();
    render();
  });
  $('localRepeat').addEventListener('click', () => {
    repeat = { none: 'list', list: 'track', track: 'none' }[repeat];
    save();
    render();
  });
  $('localSeek').addEventListener('input', () => { seeking = true; });
  $('localSeek').addEventListener('change', (e) => {
    seeking = false;
    if (Number.isFinite(audio.duration)) audio.currentTime = (Number(e.target.value) / 1000) * audio.duration;
  });
  $('localVolume').addEventListener('input', (e) => {
    audio.volume = Number(e.target.value) / 100;
    localStorage.setItem('verti.localVolume', e.target.value);
  });
  $('localBrowse').addEventListener('click', showLibrary);
  $('localBack').addEventListener('click', back);
  $('localPlayAll').addEventListener('click', () => { playAll(); showPlayer(); });
  $('localSearch').addEventListener('input', renderLibrary);
  if ('mediaSession' in navigator) {
    const actions = { play: playPause, pause: playPause, nexttrack: () => next(false), previoustrack: previous,
      seekto: (d) => { audio.currentTime = d.seekTime; } };
    for (const [action, fn] of Object.entries(actions)) navigator.mediaSession.setActionHandler(action, fn);
  }

  if (bridge.isHosted) {
    bridge.on('music', setMusic);
    bridge.send('getMusic');
    return;
  }
  // Browser preview: a made-up library (nothing plays).
  setMusic({ folders: ['[Music]'], scanning: false, tracks: ['Song one', 'Song two', 'Song three'].map((title, i) => ({
    url: `preview:${i}`, title, artist: '[Artist]', albumArtist: '', album: '[Album]', number: i + 1, durationMs: 200000,
    genre: '[Genre]', year: 2020, added: Date.now() - i * 86400000,
  })) });
}

/** The tab was opened: read the folders again, for new songs. */
export function refreshLocalMusic() {
  if (bridge.isHosted) bridge.send('getMusic');
}

// ---------- The assistant's actions (js/tools.js) ----------

defineTools('music', [
  {
    name: 'music_play_mine',
    description: 'Play songs from the owner\'s own music folders (My music): those whose artist, album or title has all the words, in album order. Empty words: everything.',
    params: {
      words: { type: 'string', maxLength: 200, description: 'An artist, album or song name, or words from them.' },
      shuffle: { type: 'boolean', description: 'Shuffle them.' },
    },
    run: ({ words = '', shuffle: mix }) => {
      const found = words ? findItems(music.tracks, words, (s) => `${s.artist} ${s.albumArtist} ${s.album} ${s.title}`) : music.tracks;
      if (!found.length) return { error: music.tracks.length ? `No song matches "${words}".` : 'My music has no songs (no music folder chosen).' };
      if (mix != null && mix !== shuffle) $('localShuffle')?.click();
      playList(found.slice(0, 2000), 0);
      return { result: { playing: found.length, first: { title: found[0].title, artist: found[0].artist } }, done: found.length === 1 ? t('Playing "{0}"', found[0].title) : t('Playing {0} songs from My music', found.length) };
    },
  },
]);
