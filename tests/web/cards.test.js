// The cards, fed the messages the host sends (CLAUDE.md, "Host ↔ UI message protocol"), and what they send back.
import { test, host, sent, lastSent, eq, ok, wait, tall, english, $, gridNow } from './harness.js';

const once = () => tall() && english(); // cards look the same on every screen: run them once
const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.trim());
const pad = (n) => String(n).padStart(2, '0');
const todayKey = (d = new Date()) => { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

test('To-do: open items first, the count, and check, add, remove', () => {
  host('todos', { items: [{ id: 'a', text: 'Milk', done: true }, { id: 'b', text: 'Bread', done: false }] });
  eq(texts('#todoList .todo-item label'), ['Bread', 'Milk'], 'order');
  eq([...$('todoCount').children].map((c) => c.textContent), ['1 of 2 done', '1/2'], 'count, and its short form for one column');

  $('todoList').querySelector('.todo-item:not(.done) input').click();
  eq(lastSent('saveTodo'), { id: 'b', text: 'Bread', done: true, remind: null, repeat: 'none', snooze: null }, 'checked');

  $('todoInput').value = '  Eggs  ';
  $('todoForm').requestSubmit();
  const added = lastSent('saveTodo');
  eq([added.text, added.done], ['Eggs', false], 'added');
  eq($('todoInput').value, '', 'input after adding');

  const count = sent.length;
  $('todoInput').value = '   ';
  $('todoForm').requestSubmit();
  eq(sent.length, count, 'messages after adding only spaces');

  const remove = [...$('todoList').querySelectorAll('.todo-item')].find((li) => li.textContent.includes('Milk')).querySelector('.todo-remove');
  const deletes = sent.filter((m) => m.type === 'deleteTodo').length;
  remove.click();
  eq([remove.textContent, sent.filter((m) => m.type === 'deleteTodo').length], ['Delete?', deletes], 'first click only asks');
  remove.dispatchEvent(new FocusEvent('blur', { relatedTarget: null })); // the desktop took the focus (wallpaper)
  remove.click();
  eq(lastSent('deleteTodo'), { id: 'a' }, 'removed');
}, once);

test('Plans: progress, next milestone and active count', () => {
  host('plans', { items: [
    { id: 'p', title: 'Learn', milestones: [{ id: 'm1', text: 'Basics', done: true }, { id: 'm2', text: 'Project', done: false }] },
    { id: 'q', title: 'Move', milestones: [{ id: 'm3', text: 'Pack', done: true }] },
  ] });
  eq($('plansCount').textContent, '1 active', 'count');
  eq(texts('#plansList .meter-value'), ['50%', '100%'], 'progress');
  eq(texts('#plansList .plan-next'), ['Next: Project', 'All milestones done'], 'next');
}, once);

// Audit 2026-12-22, finding 6: the dialog kept its own copy of the plan, and its next save sent that old copy.
test('Plans: a list that arrives while the dialog is open is not overwritten by the dialog', async () => {
  const plan = () => ({ id: 'dp', title: 'Trip', milestones: [{ id: 'd1', text: 'Tickets', done: false }] });
  host('plans', { items: [plan()] });
  document.querySelector('#plansList .plan-open').click();
  ok($('planDialog').open, 'the dialog did not open');
  // The other device adds a milestone; sync delivers the new list.
  host('plans', { items: [{ ...plan(), milestones: [...plan().milestones, { id: 'd2', text: 'Hotel', done: false }] }] });
  eq(texts('#planMilestones label'), ['Tickets', 'Hotel'], 'the dialog shows the new milestone');
  document.querySelector('#planMilestones input[type=checkbox]').click();
  eq(lastSent('savePlan').milestones.map((m) => [m.id, m.done]), [['d1', true], ['d2', false]], 'the save keeps the other device\'s milestone');
  $('closePlan').click();
  host('plans', { items: [] });
}, once);

test('This PC: meters, temperatures, GPU and top processes', () => {
  host('stats', {
    machine: 'DESK', cpu: 24, cpuTemp: 34.4, gpu: { name: 'GPU', load: 50, temp: null },
    ram: { usedGb: 14.2, totalGb: 32 }, disks: [{ name: 'C:', usedGb: 400, totalGb: 466 }],
    processes: [{ name: 'game', cpu: 8.44 }, { name: 'browser', cpu: 5.1 }],
  });
  eq($('pcName').textContent, 'DESK', 'name');
  eq(texts('#pcStats .meter-label'), ['CPU', 'RAM', 'C:', 'GPU'], 'meters');
  eq(texts('#pcStats .meter .meter-value'), ['24% · 34°C', '14.2 / 32 GB', '400 / 466 GB', '50%'], 'values');
  eq(texts('#pcStats .item-name'), ['game', 'browser'], 'processes');
  // A drive that is unplugged takes its bar with it.
  host('stats', {
    machine: 'DESK', cpu: 24, cpuTemp: 34.4, gpu: { name: 'GPU', load: 50, temp: null },
    ram: { usedGb: 14.2, totalGb: 32 }, disks: [{ name: 'D:', usedGb: 1, totalGb: 2 }], processes: [],
  });
  eq(texts('#pcStats .meter-label'), ['CPU', 'RAM', 'D:', 'GPU'], 'the drive that is gone still has its bar');
}, once);

test('Home server: no address, offline, online with containers', () => {
  host('server', null);
  eq($('serverStatus').textContent, 'No server yet. Add its address in Settings → Cards.', 'no address');
  host('server', { address: '192.168.1.20', online: false, error: 'No answer' });
  eq([$('serverName').textContent, $('serverStatus').textContent, $('serverStats').hidden], ['192.168.1.20', 'No answer', true], 'offline');
  host('server', {
    address: '192.168.1.20', online: true, machine: 'casa', uptime: '5 days, 3:22:11', cpu: 3, cpuTemp: null,
    ram: { usedGb: 2, totalGb: 8 }, disks: [], containers: [{ name: 'jellyfin', status: 'running', cpu: 2 }, { name: 'old', status: 'exited', cpu: 0 }],
  });
  eq($('serverName').textContent, 'casa · up 5 days, 3:22', 'name and uptime');
  ok($('serverStats').textContent.includes('1 of 2 running'), 'container count missing');
}, once);

test('Music: nothing playing, a track, disabled controls, buttons send controls', () => {
  host('media', null);
  ok(!$('musicEmpty').hidden && $('music').hidden, 'empty state not shown');
  host('media', {
    app: 'Spotify', title: 'Song', artist: 'Band', playing: true, canPlayPause: true, canNext: true, canPrevious: false,
    canRepeat: true, repeat: 'track', canShuffle: false, shuffle: false, volume: null, positionMs: 0, durationMs: 1000,
    updatedAt: null, art: null,
  });
  ok($('musicEmpty').hidden && !$('music').hidden, 'track not shown');
  eq($('musicTitle').textContent, 'Song', 'title');
  eq($('musicPlay').getAttribute('aria-label'), 'Pause', 'play button while playing');
  ok($('musicPrev').disabled && $('musicShuffle').disabled && !$('musicNext').disabled, 'button states');
  eq($('musicRepeat').getAttribute('aria-label'), 'Repeat: this song', 'repeat');
  ok($('musicVolumeRow').hidden, 'volume shown without sound output');
  $('musicNext').click();
  eq(lastSent('mediaControl'), { action: 'next' }, 'next');
  // The progress bar moves the song where the player lets Windows do that (owner, 2026-12-21).
  ok($('musicSeek').disabled, 'the bar can be dragged though the player has no seeking');
  host('media', {
    app: 'Spotify', title: 'Song', artist: 'Band', playing: false, canPlayPause: true, canNext: true, canPrevious: false, canSeek: true,
    canRepeat: false, repeat: 'none', canShuffle: false, shuffle: false, volume: null, positionMs: 50000, durationMs: 200000,
    updatedAt: null, art: null,
  });
  eq([$('musicSeek').disabled, $('musicSeek').value, $('musicElapsed').textContent, $('musicLength').textContent], [false, '250', '0:50', '3:20'], 'the bar and its times');
  $('musicSeek').value = 500;
  $('musicSeek').dispatchEvent(new Event('input', { bubbles: true }));
  eq($('musicElapsed').textContent, '1:40', 'the time while dragging');
  $('musicSeek').dispatchEvent(new Event('change', { bubbles: true }));
  eq(lastSent('mediaSeek'), { positionMs: 100000 }, 'seek sent');
  eq($('musicSeek').value, '500', 'the bar after letting go');
  // Buttons stay round however narrow their row is.
  for (const b of $('musicPlay').parentElement.children) {
    const r = b.getBoundingClientRect();
    ok(Math.abs(r.width - r.height) < 1, `${b.id} is ${Math.round(r.width)} × ${Math.round(r.height)}, not round`);
  }
}, once);

/** A short silent WAV, as a URL the audio element can play. */
function silence(seconds) {
  const rate = 8000, n = rate * seconds, view = new DataView(new ArrayBuffer(44 + n));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + n, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate, true);
  view.setUint16(32, 1, true); view.setUint16(34, 8, true); text(36, 'data'); view.setUint32(40, n, true);
  for (let i = 0; i < n; i++) view.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([view], { type: 'audio/wav' }));
}
const song = (title, artist, album, number, albumArtist = '', more = {}) =>
  ({ url: silence(1), title, artist, albumArtist, album, number, durationMs: 1000, genre: '', year: 0, added: 0, ...more });
const LIBRARY = [song('Second', 'A', 'Album1', 2), song('Elsewhere', 'Guest', 'Album1', 3, 'A'), song('First', 'A', 'Album1', 1),
  song('Alone', 'B', 'Album2', 0), song('track 07', '', 'Misc', 0)];
const rows = () => texts('#localList .local-name');
const pick = (name) => [...document.querySelectorAll('#localList .local-row')].find((b) => b.querySelector('.local-name').textContent === name).click();
const until = async (check, what) => {
  for (let i = 0; i < 150 && !check(); i++) await wait(20);
  ok(check(), what);
};

test('My music: after a restart the last song waits, paused, where it was, with its queue', async () => {
  const [second, , first] = LIBRARY;
  localStorage.setItem('verti.localMusic', JSON.stringify({ url: first.url, time: 0.5, urls: [first.url, second.url], shuffle: false, repeat: 'none' }));
  $('tabLocal').click();
  ok(lastSent('getMusic'), 'songs not asked for when the tab opened');
  host('music', { folders: ['C:\\Music'], scanning: true, tracks: [] }); // the host's first answer after a start
  host('music', { folders: ['C:\\Music'], scanning: false, tracks: LIBRARY });
  ok(!$('localPlayer').hidden, 'player not shown');
  eq([$('localTitle').textContent, $('localPlay').getAttribute('aria-label')], ['First', 'Play'], 'song, paused');
  // The first song a browser loads can take seconds on a busy machine (GitHub's, twice in December 2026: 3 s was
  // not enough), so this waits longer, and says whether the song's length ever arrived if the place still isn't there.
  for (let i = 0; i < 750 && Number($('localSeek').value) !== 500; i++) await wait(20);
  eq(Number($('localSeek').value), 500, `position of 1000 after 15 s (the song's length ${$('localTime').textContent ? 'was known' : 'never arrived'})`);
  eq(JSON.parse(localStorage.getItem('verti.localMusic')).time, 0.5, 'position lost before the song loaded');
  $('localNext').click();
  eq($('localTitle').textContent, 'Second', 'next in the saved queue');
  eq(JSON.parse(localStorage.getItem('verti.localMusic')).url, second.url, 'new song not remembered');
  $('localNext').click();
  eq($('localTitle').textContent, 'First', 'the saved queue has two songs, not the whole album');
  await until(() => $('localPlay').getAttribute('aria-label') === 'Pause', 'not playing');
  document.dispatchEvent(new CustomEvent('verti-playing', { detail: 'youtube' })); // YouTube started
  await until(() => $('localPlay').getAttribute('aria-label') === 'Play', 'YouTube starting did not pause My music');
  let told = null;
  document.addEventListener('verti-playing', (e) => { told = e.detail; }, { once: true });
  $('localPlay').click();
  await until(() => told === 'local', 'My music starting did not tell YouTube');
  $('localPlay').click();
  $('tabBrowser').click();
}, once);

const choose = (id, value) => {
  $(id).value = value;
  $(id).dispatchEvent(new Event('change'));
};

test('My music: add a folder, browse artist → album → songs, play, next, search', async () => {
  $('tabLocal').click();
  host('music', { folders: [], scanning: false, tracks: [] });
  ok(!$('localSetup').hidden && $('localPlayer').hidden && $('localLibrary').hidden, 'no add-a-folder step');
  $('localAddFolder').click();
  ok(sent.at(-1).type === 'addMusicFolder', 'folder picker not asked for');
  host('music', { folders: ['C:\\Music'], scanning: true, tracks: [] });
  ok(!$('localPlayer').hidden, 'the song from before not shown');
  $('localBrowse').click();
  eq(texts('#localList li'), ['Reading your music…'], 'while the first scan runs');

  host('music', { folders: ['C:\\Music'], scanning: false, tracks: LIBRARY });
  eq([$('localMode').value, $('localWhere').textContent, rows()], ['songs', '5 songs', ['Alone', 'Elsewhere', 'First', 'Second', 'track 07']],
    'all songs in one list at first (no dates: by title)');
  ok(!$('localSort').hidden, 'no sort for the song list');
  choose('localMode', 'artists');
  ok($('localWhere').hidden && $('localSort').hidden, 'a count or sort over the artists');
  eq(rows(), ['A', 'B', 'Unknown artist'], 'artists (album artist first)');
  pick('A');
  eq([$('localWhere').textContent, rows(), texts('#localList .local-detail')], ['A', ['Album1'], ['3 songs']], "the artist's albums");
  pick('Album1');
  eq(rows(), ['First', 'Second', 'Elsewhere'], 'songs by track number');
  pick('Second');
  ok(!$('localPlayer').hidden && $('localLibrary').hidden, 'player not shown after picking a song');
  eq([$('localTitle').textContent, $('localArtist').textContent], ['Second', 'A · Album1'], 'song shown');
  await until(() => $('localPlay').getAttribute('aria-label') === 'Pause', 'not playing');
  eq(navigator.mediaSession.metadata?.title, 'Second', "Windows' media session not told");

  $('localNext').click();
  eq($('localTitle').textContent, 'Elsewhere', 'next song of the album');
  $('localNext').click();
  eq($('localTitle').textContent, 'First', 'next at the end starts the album again');
  $('localBrowse').click();
  eq(texts('#localList [aria-current] .local-name'), ['First'], 'the song playing not marked in the list');

  $('localSearch').value = 'MISC';
  $('localSearch').dispatchEvent(new Event('input'));
  eq([$('localWhere').textContent, rows()], ['1 song', ['track 07']], 'search by album, any case');
  $('localBack').click();
  eq([$('localSearch').value, rows()], ['', ['First', 'Second', 'Elsewhere']], 'back from a search');
  $('localBack').click();
  $('localBack').click();
  $('localBack').click();
  ok(!$('localPlayer').hidden, 'back from the artists goes to the player');
  $('localPlay').click();
  await until(() => $('localPlay').getAttribute('aria-label') === 'Play', 'not paused');
  $('tabBrowser').click();
}, once);

test('My music: like a playlist, sorted, or grouped by album, genre or folder', async () => {
  const at = (file) => `https://music.verti.local/${file}`;
  const tracks = [
    song('Old', 'X', 'Hits', 2, '', { url: at('0/Rock/old.mp3'), genre: 'Rock', year: 1990, added: 100 }),
    song('New', 'Y', 'Hits', 1, '', { url: at('0/Pop/new.mp3'), genre: 'Pop; Rock', year: 2020, added: 300 }),
    song('Middle', 'X', 'Other', 0, '', { url: at('1/middle.mp3'), year: 0, added: 200 }),
  ];
  $('tabLocal').click();
  host('music', { folders: ['C:\\Music', 'D:\\Songs'], scanning: false, tracks });
  $('localBrowse').click();
  choose('localMode', 'songs');
  eq(JSON.parse(localStorage.getItem('verti.localMusicView')), { mode: 'songs', sort: 'added' }, 'view not remembered');
  eq(rows(), ['New', 'Middle', 'Old'], 'newest added first');
  choose('localSort', 'title');
  eq(rows(), ['Middle', 'New', 'Old'], 'by title');
  choose('localSort', 'year');
  eq(rows(), ['New', 'Old', 'Middle'], 'by year, none last');
  choose('localSort', 'album');
  eq([rows(), texts('#localList .local-detail')], [['Old', 'New', 'Middle'], ['X · Hits', 'Y · Hits', 'X · Other']], 'by album, then artist');
  $('localPlayAll').click();
  eq($('localTitle').textContent, 'Old', 'Play all plays the list in its order');
  $('localBrowse').click();

  choose('localMode', 'albums');
  eq([rows(), texts('#localList .local-detail')], [['Hits', 'Hits', 'Other'], ['X · 1 song', 'Y · 1 song', 'X · 1 song']],
    'an album is its artist\'s');
  pick('Other');
  eq([$('localWhere').textContent, rows()], ['X · Other', ['Middle']], "an album's songs");
  $('localBack').click();

  choose('localMode', 'genres');
  eq([rows(), texts('#localList .local-detail')], [['Pop', 'Rock', 'Unknown genre'], ['1 song', '2 songs', '1 song']], 'a song in each of its genres');
  pick('Rock');
  eq([$('localWhere').textContent, rows()], ['Rock', ['Old', 'New']], "the genre's songs, in the chosen order");
  ok(!$('localSort').hidden, 'no sort inside a genre');
  $('localBack').click();

  choose('localMode', 'folders');
  eq(rows(), ['Music / Pop', 'Music / Rock', 'Songs'], 'folders, named from the chosen folder down');
  pick('Songs');
  eq(rows(), ['Middle'], "the folder's songs");
  $('localSearch').value = 'pop';
  $('localSearch').dispatchEvent(new Event('input'));
  eq(rows(), ['New'], 'search finds genres too');
  $('localBack').click(); // the search
  $('localBack').click(); // the folder
  ok(!$('localMode').hidden, 'back from a folder to the folders');
  choose('localMode', 'songs');
  choose('localSort', 'added');
  $('localBack').click();
  await until(() => $('localPlay').getAttribute('aria-label') === 'Pause', 'Play all not playing');
  $('localPlay').click();
  await until(() => $('localPlay').getAttribute('aria-label') === 'Play', 'not paused');
  $('tabBrowser').click();
}, once);

test('My music: repeat cycles, shuffle keeps the song, the end of the album stops', async () => {
  $('tabLocal').click();
  host('music', { folders: ['C:\\Music'], scanning: false, tracks: LIBRARY });
  eq($('localRepeat').getAttribute('aria-label'), 'Repeat: off', 'repeat starts off');
  $('localBrowse').click();
  choose('localMode', 'artists');
  pick('A');
  pick('Album1');
  $('localPlayAll').click();
  eq($('localTitle').textContent, 'First', 'play all starts at the first song');
  $('localShuffle').click();
  eq([$('localShuffle').getAttribute('aria-pressed'), $('localTitle').textContent], ['true', 'First'], 'shuffle changed the song');
  $('localShuffle').click();
  $('localNext').click();
  $('localNext').click();
  eq($('localTitle').textContent, 'Elsewhere', 'last song');
  await until(() => $('localPlay').getAttribute('aria-label') === 'Play' && $('localTitle').textContent === 'Elsewhere', 'did not stop after the last song');
  $('localRepeat').click();
  eq($('localRepeat').getAttribute('aria-label'), 'Repeat: all', 'second press');
  $('localRepeat').click();
  ok($('localRepeat').classList.contains('track'), 'third press is not this song');
  $('localRepeat').click();
  $('tabBrowser').click();
}, once);

test('My music: when no song can play (the drive is unplugged) it stops instead of skipping forever', async () => {
  $('tabLocal').click();
  const gone = Array.from({ length: 30 }, (_, i) => song(`Gone ${pad(i)}`, 'Z', 'Unplugged', i + 1, '', { url: `/tests/no-such-song-${i}.wav` }));
  host('music', { folders: ['C:\\Music'], scanning: false, tracks: gone });
  $('localRepeat').click(); // repeat all: without a limit this never ends
  $('localBrowse').click();
  choose('localMode', 'albums');
  pick('Unplugged');
  $('localPlayAll').click();
  await wait(1500);
  const title = $('localTitle').textContent;
  await wait(500);
  eq($('localTitle').textContent, title, 'still skipping');
  ok(Number(title.slice(5)) <= 10, `skipped past ten songs: ${title}`);
  eq($('localPlay').getAttribute('aria-label'), 'Play', 'not stopped');
  $('localRepeat').click();
  $('localRepeat').click();
  host('music', { folders: ['C:\\Music'], scanning: false, tracks: LIBRARY });
  $('tabBrowser').click();
}, once);

// The check of 2026-12-21: at 1 × 1 "Tümünü çal" was pushed out of the card by the two lists beside it.
test('One column: My music keeps "Play all" and its two lists inside the card', async () => {
  const grid = document.querySelector('.grid');
  const g = gridNow();
  host('layout', { saved: { page: 0, grid: g, pages: [{ items: [{ id: 'music', x: 0, y: 0, w: 1, h: 6 }] }] } });
  host('music', { folders: ['C:\\Music'], scanning: false, tracks: LIBRARY });
  $('tabLocal').click();
  if ($('localLibrary').hidden) $('localBrowse').click();
  choose('localMode', 'songs');
  await wait(50);
  const card = $('localPlayAll').closest('.card');
  const edge = card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).paddingRight);
  const shown = [...$('localPlayAll').parentElement.children].filter((c) => c.getBoundingClientRect().width > 1);
  ok(shown.includes($('localPlayAll')) && shown.length >= 3, 'the lists and "Play all" are shown');
  for (const c of shown) ok(c.getBoundingClientRect().right <= edge + 0.5, `${c.id || c.className} runs past the card's edge`);
  ok($('localPlayAll').textContent.trim().length > 0, '"Play all" lost its name');
  host('music', { folders: [], scanning: false, tracks: [] });
  $('tabBrowser').click();
  host('layout', { saved: null });
});

test('Settings: music folders are listed and can be removed', () => {
  host('settings', { musicFolders: ['C:\\Music', 'D:\\More music'] });
  eq(texts('#musicFolders .setting-path'), ['C:\\Music', 'D:\\More music'], 'folders');
  $('musicFolders').querySelector('button').click();
  eq(lastSent('removeMusicFolder'), { folder: 'C:\\Music' }, 'remove');
  $('addMusicFolder').click();
  ok(sent.at(-1).type === 'addMusicFolder', 'add');
  host('settings', { musicFolders: [] });
}, once);

const FINANCE = {
  items: [
    { id: 'currency:USD', kind: 'currency', code: 'USD', name: 'USD · US Dollar', price: 50, change: 1, date: todayKey(), at: `${todayKey()}T14:05` },
    { id: 'gold:gram-altin', kind: 'gold', code: 'gram-altin', name: 'Gram gold', price: 6000, change: -0.5, date: todayKey(), at: `${todayKey()}T14:05` },
    { id: 'crypto:bitcoin', kind: 'crypto', code: 'bitcoin', name: 'Bitcoin', price: null, change: null, date: null, at: null },
    { id: 'fund:TTE', kind: 'fund', code: 'TTE', name: 'TTE', price: null, change: null, date: null, at: null },
  ],
  holdings: [
    { id: 'h1', item: 'gold:gram-altin', amount: 10, cost: 50000, date: '2026-01-02' },
    { id: 'h2', item: 'currency:USD', amount: 100, cost: 4000, date: '2026-03-04' },
  ],
  error: null,
};
const finRow = (name) => [...document.querySelectorAll('#finList .fin-row')].find((b) => b.querySelector('.sub-name').textContent === name);

test('Finance: prices, what I own and its worth, today and since bought', () => {
  host('finance', FINANCE);
  ok($('finEmpty').hidden && !$('finTotal').hidden, 'total not shown');
  eq($('finWorth').textContent, '₺65,000', 'worth: 10 × 6,000 + 100 × 50');
  eq($('finGain').textContent, '+₺11,000 (+20.4%) since bought · −₺252 today', 'gain and today');
  eq(texts('#finList .sub-name'), ['USD · US Dollar', 'Gram gold', 'Bitcoin', 'TTE'], 'in the order added');
  eq([...finRow('USD · US Dollar').children].map((n) => n.textContent), ['USD · US Dollar', '₺50.00', 'You own 100 · ₺5,000', '▲ +1.00%'], 'a row');
  eq(finRow('Bitcoin').querySelector('.sub-price').textContent, '—', 'no price yet');
  eq(finRow('TTE').querySelector('.sub-when').textContent, 'Enter its price', 'a fund without a price');
  ok($('finSource').textContent.startsWith('Prices: Truncgil, CoinGecko · updated '), `source line: ${$('finSource').textContent}`);
  host('finance', { ...FINANCE, error: "Can't reach CoinGecko. Showing the last prices." });
  ok($('finSource').textContent.endsWith("Can't reach CoinGecko. Showing the last prices."), 'error not shown');
  host('finance', { items: [], holdings: [], error: null });
  ok(!$('finEmpty').hidden && $('finTotal').hidden, 'empty state');
}, once);

test('Finance: an item\'s graph by range, its holdings, add one, stop following', async () => {
  host('finance', FINANCE);
  finRow('Gram gold').click();
  ok($('finMain').hidden && !$('finDetail').hidden, 'graph not shown');
  eq(lastSent('getFinanceHistory'), { id: 'gold:gram-altin', days: 30 }, 'a month first');
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return todayKey(d); };
  host('financeHistory', { id: 'gold:gram-altin', days: 30, points: [{ date: day(20), price: 5000 }, { date: day(10), price: 6500 }, { date: day(0), price: 6000 }] });
  eq($('finChart').querySelectorAll('polyline').length, 1, 'no line');
  eq([$('finRangeChange').textContent, $('finChartNote').textContent], ['▲ +20.0% in this range', 'Low ₺5,000 · high ₺6,500'], 'range texts');
  eq(texts('#finHoldings .sub-price'), ['₺60,000'], 'holding worth');
  ok($('finSetPrice').hidden, 'a price button on gold');

  document.querySelector('#finDetail [data-days="7"]').click();
  eq(lastSent('getFinanceHistory'), { id: 'gold:gram-altin', days: 7 }, 'week');
  host('financeHistory', { id: 'gold:gram-altin', days: 30, points: [{ date: day(1), price: 1 }, { date: day(0), price: 2 }] }); // late answer
  eq($('finChart').children.length, 0, 'a late answer for the month was drawn');
  host('financeHistory', { id: 'gold:gram-altin', days: 7, points: [{ date: day(0), price: 6000 }] });
  eq($('finChartNote').textContent, 'Not enough days yet: Verti keeps one price a day from when you add an item.', 'one day only');

  $('finAddHolding').click();
  const hf = $('finHoldingForm').elements;
  hf.amount.value = '2.5';
  hf.cost.value = '15000.555';
  $('finHoldingForm').requestSubmit();
  const saved = lastSent('saveHolding');
  eq([saved.item, saved.amount, saved.cost, saved.date], ['gold:gram-altin', 2.5, 15000.56, todayKey()], 'holding sent');

  $('finUnfollow').click();
  ok(!sent.some((m) => m.type === 'deleteFinanceItem'), 'stopped following on one click');
  // Asked, not answered, and on to another item: its one click must not stop following that one.
  $('finBack').click();
  finRow('USD · US Dollar').click();
  eq([$('finUnfollow').textContent, $('finUnfollow').dataset.armed], ['Stop following', undefined], 'the question was still open on the next item');
  $('finUnfollow').click();
  ok(!sent.some((m) => m.type === 'deleteFinanceItem'), 'the next item was stopped on one click');
  $('finBack').click();
  finRow('Gram gold').click();
  $('finUnfollow').click();
  $('finUnfollow').click();
  eq(lastSent('deleteFinanceItem'), { id: 'gold:gram-altin' }, 'stop following');
  ok(!$('finMain').hidden, 'list not shown again');
}, once);

test('Finance: follow a currency, gold, a coin found by search, or a fund', async () => {
  host('finance', FINANCE);
  $('addFinance').click();
  const ff = $('finFollowForm').elements;
  ok(![...ff.currency.options].some((o) => o.value === 'USD'), 'USD offered though followed');
  ff.kind.value = 'gold';
  ff.kind.dispatchEvent(new Event('change'));
  ok(![...ff.gold.options].some((o) => o.value === 'gram-altin'), 'gram gold offered though followed');
  ff.gold.value = 'ceyrek-altin';
  $('finFollowForm').requestSubmit();
  eq(lastSent('saveFinanceItem'), { kind: 'gold', code: 'ceyrek-altin', name: 'Quarter gold (çeyrek)' }, 'gold');

  $('addFinance').click();
  ff.kind.value = 'crypto';
  ff.kind.dispatchEvent(new Event('change'));
  $('finFollowForm').requestSubmit();
  eq($('finFollowError').textContent, 'Search for a coin and pick it.', 'nothing picked');
  ff.query.value = 'sol';
  ff.query.dispatchEvent(new Event('input'));
  await wait(450);
  eq(lastSent('searchCrypto'), { query: 'sol' }, 'search');
  host('cryptoResults', { query: 'so', items: [{ id: 'old', name: 'Old', symbol: 'old' }], error: null }); // an older search
  eq($('finCoins').children.length, 0, 'an older search shown');
  host('cryptoResults', { query: 'sol', items: [{ id: 'solana', name: 'Solana', symbol: 'sol' }, { id: 'solv', name: 'Solv', symbol: 'solv' }], error: null });
  $('finFollowForm').requestSubmit();
  eq(lastSent('saveFinanceItem'), { kind: 'crypto', code: 'solana', name: 'Solana' }, 'first match picked');

  $('addFinance').click();
  ff.kind.value = 'fund';
  ff.kind.dispatchEvent(new Event('change'));
  ff.fund.value = 'x';
  $('finFollowForm').requestSubmit();
  eq($('finFollowError').textContent, 'A fund code is 2 to 6 letters or digits, like TTE.', 'bad code');
  ff.fund.value = 'afa';
  $('finFollowForm').requestSubmit();
  eq(lastSent('saveFinanceItem'), { kind: 'fund', code: 'AFA', name: 'AFA' }, 'fund, its code as its name');

  finRow('TTE').click();
  ok(!$('finSetPrice').hidden, 'no price button on a fund');
  $('finSetPrice').click();
  $('finPriceForm').elements.price.value = '2.125';
  $('finPriceForm').requestSubmit();
  eq(lastSent('setFundPrice'), { item: 'fund:TTE', date: todayKey(), price: 2.125 }, 'fund price');
  $('finBack').click();
}, once);

// The check of 2026-12-21: in one column "Week Month Year" ran out of the card beside Back, and the name had no room.
test("One column: an item's graph range stays in the finance card, under its name", async () => {
  const grid = document.querySelector('.grid');
  const g = gridNow();
  host('finance', FINANCE);
  for (const h of [6, 12]) {
    host('layout', { saved: { page: 0, grid: g, pages: [{ items: [{ id: 'finance', x: 0, y: 0, w: 1, h }] }] } });
    await wait(50);
    if ($('finDetail').hidden) $('finList').querySelector('.fin-row').click();
    const box = $('finDetail').getBoundingClientRect();
    for (const pill of $('finDetail').querySelectorAll('.pill-group .pill')) {
      ok(pill.getBoundingClientRect().right <= box.right + 0.5, `"${pill.textContent}" runs out of the card at ${h} rows`);
    }
    ok($('finName').getBoundingClientRect().width > 60, `the item's name has no room at ${h} rows`);
    ok($('finPrice').getBoundingClientRect().bottom <= box.bottom + 0.5, `the price is cut at ${h} rows`);
  }
  $('finBack').click();
  host('finance', { items: [], holdings: [], error: null });
  host('layout', { saved: null });
});

test('Astrology: a birth date to set, then the sign and reading; the sky, coming moons, sunrise and sunset', () => {
  host('settings', { birthDate: '', clock24: true, sun: { rise: '07:12', set: '17:45', located: true } });
  ok(!$('astroSetup').hidden && $('astroReading').hidden, 'birth date not asked for');
  eq([$('astroSign').textContent, $('astroSun').textContent, $('astroLocate').hidden], ['', 'Sunrise 07:12 · sunset 17:45', true], 'no sign, located times');
  eq([$('astroBodies').children.length, $('astroEvents').children.length], [6, 4], 'Sun and five planets; two moons and two eclipses');
  $('astroBirth').value = '1999-08-10';
  $('astroBirth').dispatchEvent(new Event('change'));
  eq(lastSent('saveSettings').birthDate, '1999-08-10', 'typed on the card');
  host('settings', { birthDate: '1999-08-10', sun: { rise: '07:00', set: '19:00', located: false } });
  ok($('astroSetup').hidden && !$('astroReading').hidden, 'reading not shown');
  eq($('astroSign').textContent, 'Leo', 'sign');
  ok($('astroReadingText').textContent.startsWith('The Moon '), `reading: ${$('astroReadingText').textContent}`);
  ok(!$('astroLocate').hidden && $('astroLocateText').textContent.startsWith('Rough times.'), 'rough times not marked');
  host('settings', { birthDate: '' });
}, once);

test('Astrology: "Use my location" asks the host, says so while it looks, and says when Windows gave none', () => {
  const rough = { rise: '07:00', set: '19:00', located: false };
  host('settings', { sun: rough });
  const button = $('astroLocateBtn');
  button.click();
  ok(sent.some((m) => m.type === 'locate'), 'locate not sent');
  eq([button.disabled, button.textContent], [true, 'Finding your location…'], 'while it looks');
  host('settings', { sun: rough });
  eq([button.disabled, button.textContent], [false, 'Use my location'], 'after');
  ok($('astroLocateText').textContent.startsWith("Windows didn't give a location."), 'no location not said');
  host('settings', { sun: { rise: '07:48', set: '16:39', located: true } });
  eq([$('astroLocate').hidden, $('astroSun').textContent], [true, 'Sunrise 07:48 · sunset 16:39'], 'located');
}, once);

test('Astrology: choose a place by searching, change it, remove it; a failed search says so', async () => {
  host('settings', { sun: { rise: '07:00', set: '19:00', located: false }, place: null });
  const button = $('astroPlaceBtn');
  eq([button.hidden, button.textContent], [false, 'Choose a place'], 'button');
  button.click();
  ok(!$('astroPlace').hidden && button.hidden && $('astroPlaceClear').hidden, 'picker not open');
  const realFetch = window.fetch;
  let asked = '';
  window.fetch = async (url) => {
    asked = url;
    const twin = { name: 'Ankara', admin1: 'Androy', country: 'Madagascar', latitude: -25, longitude: 46 };
    return { ok: true, json: async () => ({ results: [{ name: 'İstanbul', admin1: 'İstanbul', country: 'Türkiye', latitude: 41.01, longitude: 28.95 }, twin, { ...twin, latitude: -25.1 }] }) };
  };
  try {
    const type = async (text) => { $('astroPlaceQuery').value = text; $('astroPlaceQuery').dispatchEvent(new Event('input')); await wait(500); };
    await type('Ist');
    ok(asked.startsWith('https://geocoding-api.open-meteo.com/v1/search?name=Ist&') && asked.includes('language=en'), `asked ${asked}`);
    eq(texts('#astroPlaces button'), ['İstanbul, Türkiye', 'Ankara, Androy, Madagascar'], 'results, the same name in one region once');
    $('astroPlaces').querySelector('button').click();
    eq(lastSent('saveSettings').place, { name: 'İstanbul', lat: 41.01, lon: 28.95 }, 'saved');
    ok($('astroPlace').hidden, 'picker still open');
    host('settings', { sun: { rise: '07:48', set: '16:39', located: true }, place: { name: 'İstanbul', lat: 41.01, lon: 28.95 } });
    eq([$('astroSun').textContent, button.textContent, $('astroLocate').hidden], ['Sunrise 07:48 · sunset 16:39 · İstanbul', 'Change place', true], 'with a place');
    button.click();
    window.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await type('Ankara');
    eq($('astroPlaceStatus').textContent, "Can't reach Open-Meteo. Check the connection and type again.", 'offline');
    $('astroPlaceClear').click();
    eq(lastSent('saveSettings').place, null, 'removed');
  } finally {
    window.fetch = realFetch;
  }
  host('settings', { place: null, sun: { rise: '07:00', set: '19:00', located: false } });
}, once);

test('Astrology: the reading follows the Moon from your sign, its phase, then a planet in your sign before a retrograde', async () => {
  const { reading, phaseIndex } = await import('/js/widgets/astrology.js');
  const sky = (moon, phase, planets = {}) => ({ phase, bodies: ['Sun', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn'].map((name) => ({ name, sign: name === 'Moon' ? moon : planets[name]?.sign ?? 'cancer', retrograde: planets[name]?.retrograde ?? false })) });
  eq(reading('aries', sky('aries', 2)), ['The Moon is in Aries, your own sign. Feelings run close to the surface; put your own needs first today.', 'A new moon: a fresh start. Set an intention for the weeks ahead.'], 'same sign, new moon');
  eq(reading('pisces', sky('aries', 181, { Mars: { retrograde: true } })).slice(1), ['A full moon: things come to a head. See clearly what has grown.', 'Mars is retrograde: energy runs low. Finish things rather than starting new fights.'], 'full moon, a retrograde');
  ok(reading('pisces', sky('aries', 90)).at(0).startsWith('The Moon in Aries turns your mind to money'), 'the sign after yours');
  eq(reading('leo', sky('aries', 90, { Venus: { sign: 'leo' }, Mercury: { retrograde: true } })).at(2), 'Venus is in your sign: charm comes easily, and so does treating yourself.', 'a planet in your sign first');
  eq([0, 22, 23, 90, 180, 337, 338, 359].map(phaseIndex), [0, 0, 1, 2, 4, 7, 0, 0], 'phase names');
}, once);

// The check of 2026-12-21: two planets a line ran into each other in one column ("Jüpiter Aslan RSatürn Koç").
test('One column: the astrology card lists each planet and its sign without running into the next', async () => {
  const grid = document.querySelector('.grid');
  const g = gridNow();
  host('layout', { saved: { page: 0, grid: g, pages: [{ items: [{ id: 'astrology', x: 0, y: 0, w: 1, h: 12 }] }] } });
  await wait(50);
  const planets = [...$('astroBodies').children];
  eq(planets.length, 6, 'the Sun and five planets');
  for (const li of planets) {
    const box = li.getBoundingClientRect();
    ok([...li.children].every((c) => c.getBoundingClientRect().right <= box.right + 1), `"${li.textContent}" runs out of its place`);
    ok(planets.every((o) => o === li || o.getBoundingClientRect().left >= box.right - 1 || o.getBoundingClientRect().right <= box.left + 1
      || o.getBoundingClientRect().top >= box.bottom - 1 || o.getBoundingClientRect().bottom <= box.top + 1), `"${li.textContent}" overlaps another planet`);
  }
  host('layout', { saved: null });
});

const BREAD = { id: 'bread', name: 'Bread', unit: 'g', kcal: 250, protein: 9, carbs: 49, fat: 3.2, portion: 30 };
const SOUP = { id: 'soup', name: 'Lentil soup', unit: 'portion', kcal: 180, protein: 10, carbs: null, fat: 4, portion: null };
const dietDay = (over = {}) => {
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const today = (new Date().getDay() + 6) % 7;
  return {
    goal: { kcal: 2000, protein: 100, carbs: 0, fat: 0 }, date: todayKey(), weekStart: todayKey(monday),
    week: [0, 1, 2, 3, 4, 5, 6].map((i) => (i < today ? 1800 + i * 100 : i === today ? 420 : 0)), foods: [BREAD, SOUP],
    entries: [
      { id: 'e1', date: todayKey(), meal: 'breakfast', food: 'bread', name: 'Bread', amount: 60, unit: 'g', kcal: 150, protein: 5.4, carbs: 29.4, fat: 1.9 },
      { id: 'e2', date: todayKey(), meal: 'lunch', food: 'soup', name: 'Lentil soup', amount: 1.5, unit: 'portion', kcal: 270, protein: 15, carbs: null, fat: 6 },
    ],
    ...over,
  };
};
const mealOf = (i) => document.querySelectorAll('#dietMeals .diet-meal')[i];

test('Diet: today against the goal, protein against its goal, the meals, and the week before today', () => {
  host('diet', dietDay());
  eq([$('dietKcal').textContent, $('dietLeft').textContent], ['420 of 2,000 kcal', '1,580 kcal left'], 'today');
  eq(texts('#dietMacros .meter-value'), ['20 of 100 g', '29 g', '8 g'], 'macros');
  eq([...document.querySelectorAll('#dietMacros .meter-track')].map((t) => t.hidden), [false, true, true], 'bars only with a goal');
  eq(texts('#dietMeals h3'), ['Breakfast', 'Lunch', 'Dinner', 'Snacks'], 'meals');
  eq([...mealOf(1).querySelectorAll('.diet-entry span')].map((s) => s.textContent), ['Lentil soup', '1.5 portions', '270'], 'an entry');
  eq(mealOf(2).querySelector('.diet-meal-head .muted').textContent, '', 'an empty meal has no total');
  const today = (new Date().getDay() + 6) % 7;
  eq($('dietAverage').textContent, today ? `This week before today: ${(1800 + ((today - 1) * 100) / 2).toLocaleString('en')} kcal a day on average.` : '', 'average');
  host('diet', dietDay({ entries: [{ ...dietDay().entries[0], kcal: 2150.4 }] }));
  eq($('dietLeft').textContent, '150 kcal over', 'over the goal');
}, once);

test('Diet: add one of my foods by amount; add an Open Food Facts product, which becomes my food', async () => {
  host('diet', dietDay());
  mealOf(2).querySelector('.diet-meal-head button').click();
  ok($('dietDialog').open, 'dialog closed');
  eq($('dietTitle').textContent, 'Add to Dinner', 'title');
  $('dietFind').value = 'len';
  $('dietFind').dispatchEvent(new Event('input'));
  eq(texts('#dietFoods .diet-food > :first-child'), ['Lentil soup'], 'my foods, filtered');
  $('dietFoods').querySelector('button').click();
  const amount = $('dietAmountForm').elements.amount;
  eq([amount.value, $('dietAmountLabel').textContent, $('dietSave').textContent], ['1', 'Portions', 'Add'], 'amount step');
  amount.value = '2';
  amount.dispatchEvent(new Event('input'));
  eq($('dietPreview').textContent, '360 kcal · Protein 20 g · Fat 8 g', 'preview');
  amount.value = '101';
  $('dietAmountForm').requestSubmit();
  eq($('dietAmountError').textContent, 'Portions: more than 0, at most 100.', 'too many');
  amount.value = '2';
  $('dietAmountForm').requestSubmit();
  const added = lastSent('saveEntry');
  eq([added.meal, added.food, added.amount, $('dietDialog').open], ['dinner', 'soup', 2, false], 'added');

  mealOf(3).querySelector('.diet-meal-head button').click();
  $('dietFind').value = 'gofret';
  $('dietFind').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  eq(lastSent('searchFoods'), { query: 'gofret' }, 'searched');
  host('foodResults', { query: 'old', items: [{ code: '1111111111111', name: 'Old', brand: null }], error: null });
  eq(texts('#dietOffList button'), [], 'an older answer shown');
  host('foodResults', { query: 'gofret', items: [{ code: '8690504020509', name: 'Gofret', brand: 'Ülker' }], error: null });
  $('dietOffList').querySelector('button').click();
  eq(lastSent('getFoodProduct'), { code: '8690504020509' }, 'product asked');
  host('foodProduct', { code: '8690504020509', item: { code: '8690504020509', name: 'Gofret', brand: 'Ülker', kcal: 543, protein: 6.5, carbs: 58, fat: 31, portion: 36 }, error: null });
  eq(lastSent('saveFood'), { id: 'off:8690504020509', name: 'Gofret (Ülker)', unit: 'g', kcal: 543, protein: 6.5, carbs: 58, fat: 31, portion: 36 }, 'saved as my food');
  eq([amount.value, $('dietAmountLabel').textContent], ['36', 'Grams'], 'its serving size');
  $('dietAmountForm').requestSubmit();
  eq([lastSent('saveEntry').food, lastSent('saveEntry').meal], ['off:8690504020509', 'snack'], 'added');

  mealOf(3).querySelector('.diet-meal-head button').click();
  $('dietFind').value = 'nothing';
  $('dietFind').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  host('foodResults', { query: 'nothing', items: null, error: "Can't reach Open Food Facts." });
  eq($('dietOffStatus').textContent, "Can't reach Open Food Facts.", 'offline');
  $('dietDialog').close();
}, once);

test('Diet: a new food, then change or remove an entry, and set the goal', () => {
  host('diet', dietDay());
  mealOf(0).querySelector('.diet-meal-head button').click();
  $('dietFind').value = 'Mantı';
  $('dietNewFood').click();
  const f = $('dietFoodForm').elements;
  eq(f.name.value, 'Mantı', 'name from the search');
  $('dietFoodForm').requestSubmit();
  eq($('dietFoodError').textContent, 'kcal: from 0 to 5,000.', 'no kcal');
  f.kcal.value = '220';
  f.protein.value = '9';
  f.portion.value = '250';
  $('dietFoodForm').requestSubmit();
  const food = lastSent('saveFood');
  eq([food.name, food.unit, food.kcal, food.protein, food.carbs, food.portion], ['Mantı', 'g', 220, 9, null, 250], 'saved');
  eq($('dietAmountForm').elements.amount.value, '250', 'its usual portion');
  $('dietDialog').close();

  mealOf(1).querySelector('.diet-entry').click();
  eq([$('dietTitle').textContent, $('dietSave').textContent, $('dietDeleteEntry').hidden, $('dietAmountForm').elements.amount.value], ['Lentil soup', 'Save', false, '1.5'], 'editing');
  $('dietAmountForm').elements.amount.value = '1';
  $('dietAmountForm').requestSubmit();
  eq(lastSent('saveEntry'), { id: 'e2', meal: 'lunch', food: 'soup', amount: 1 }, 'changed');
  host('diet', dietDay({ foods: [BREAD] }));
  mealOf(1).querySelector('.diet-entry').click();
  ok($('dietSave').hidden && !$('dietDeleteEntry').hidden, 'a deleted food\'s entry can be changed');
  $('dietDeleteEntry').click();
  eq(lastSent('deleteEntry'), { id: 'e2' }, 'removed');

  $('dietGoalBtn').click();
  const g = $('dietGoalForm').elements;
  eq([g.kcal.value, g.protein.value, g.carbs.value], ['2000', '100', ''], 'goal fields');
  g.kcal.value = '300';
  $('dietGoalForm').requestSubmit();
  eq($('dietGoalError').textContent, 'Calories: a whole number from 500 to 10,000.', 'too low');
  g.kcal.value = '2200';
  g.carbs.value = '250';
  $('dietGoalForm').requestSubmit();
  eq(lastSent('saveDietGoal'), { kcal: 2200, protein: 100, carbs: 250, fat: 0 }, 'goal saved');
}, once);

// The check of 2026-12-21: in a one-column card a meal's calories broke in two ("150" over "kcal") beside its name.
test("One column: a meal's calories stay on one line in the diet card", async () => {
  const grid = document.querySelector('.grid');
  const g = gridNow();
  host('layout', { saved: { page: 0, grid: g, pages: [{ items: [{ id: 'diet', x: 0, y: 0, w: 1, h: 12 }] }] } });
  host('diet', dietDay({ entries: ['breakfast', 'lunch', 'dinner', 'snack'].map((meal, i) => ({ id: `e${i}`, date: todayKey(), meal, food: 'bread', name: 'Bread', amount: 400, unit: 'g', kcal: 1070, protein: 36, carbs: 196, fat: 12.8 })) }));
  await wait(50);
  const heads = [...$('dietMeals').querySelectorAll('.diet-meal-head')];
  ok(heads.length >= 3, 'the meals are listed');
  for (const head of heads) {
    const [name, kcal, add] = head.children;
    ok(kcal.textContent.length > 0 && kcal.getClientRects().length === 1, `"${kcal.textContent}" takes more than one line beside "${name.textContent}"`);
    ok(add.getBoundingClientRect().right <= head.getBoundingClientRect().right + 0.5 && name.getBoundingClientRect().right <= kcal.getBoundingClientRect().left + 1, `"${name.textContent}": the line's parts run into each other`);
  }
  host('diet', dietDay({ entries: [] }));
  host('layout', { saved: null });
});

test('Calendar: weeks start on Monday, events show in the day list', () => {
  const first = $('calGrid').querySelector('[data-date]').dataset.date;
  eq(new Date(`${first}T12:00`).getDay(), 1, 'weekday of the first cell');
  const asked = lastSent('getEvents');
  ok(asked && asked.from <= todayKey() && asked.to >= todayKey(), 'events not asked for this month');
  // Tomorrow's events are loaded on any day, also a Sunday that ends the month (the grid and the week both end today).
  ok(asked.to >= todayKey(new Date(Date.now() + 7 * 86_400_000)), `the days after the grid and the week not asked for: ${asked.to}`);
  host('events', { ...asked, items: [{ id: 'e1', title: 'Dentist', date: todayKey(), start: '09:00', end: '10:00', note: '' }] });
  ok($('agenda').textContent.includes('09:00–10:00') && $('agenda').textContent.includes('Dentist'), 'event not in the day list');
}, once);

test("Photos: a photo shaped like the card fills it; one that isn't is shown whole", async () => {
  const frame = $('photoFrame');
  const photo = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }).toDataURL();
  host('photos', { folders: ['x'], items: [photo(10, 10)] }); // shows the frame, so it can be measured
  const shown = async (url) => {
    host('photos', { folders: ['x'], items: [url] });
    for (let i = 0; i < 50 && !document.querySelector(`.photo-layer.on img[src="${url}"]`); i++) await wait(20);
    return document.querySelector('.photo-layer.on');
  };
  ok(!(await shown(photo(frame.clientWidth, frame.clientHeight))).classList.contains('whole'), 'a photo the shape of the card was shown whole');
  ok((await shown(photo(frame.clientWidth * 4, frame.clientHeight))).classList.contains('whole'), 'a much wider photo was cropped');
  host('photos', { folders: [], items: [] });
  eq($('photoEmpty').textContent, 'No photos yet. Add a folder in Settings → Cards.', 'no folders');
}, once);

test('YouTube tab: connect step, then the playlists', () => {
  host('youtube', { configured: true, account: 'me@example.com', connected: false, connecting: false, busy: false, error: null, playlists: [] });
  ok(!$('ytConnect').hidden && $('ytConnect').textContent === 'Connect YouTube', 'no connect button');
  host('youtube', { configured: true, account: 'me@example.com', connected: true, connecting: false, busy: false, error: null,
    playlists: [{ id: 'LL', title: 'Liked videos', count: null }, { id: 'PL1', title: 'Mix', count: 12 }] });
  eq(texts('#ytPlaylist option'), ['Liked videos', 'Mix (12)'], 'playlists');
  ok($('ytSetup').hidden, 'connect step still shown');
  const google = (active) => ({ configured: true, accounts: [{ key: 'k1', email: 'me@example.com' }, { key: 'k2', email: 'b@example.com' }], active, busy: false, signingIn: false, status: '', lastSync: null });
  $('tabYoutube').click();
  host('google', google('k1'));
  const count = sent.length;
  host('google', { ...google('k1'), busy: true }); // a sync run
  ok(!sent.slice(count).some((m) => m.type === 'getYoutube'), 'playlists asked for again on a sync');
  host('google', google('k2'));
  ok(sent.slice(count).some((m) => m.type === 'getYoutube'), 'playlists not asked for after switching account');
  $('tabBrowser').click();
}, once);

// Audit 2026-12-22, finding 4: YouTube's own script no longer runs in the page; the page talks to the player's frame.
test('YouTube player: commands wait for the frame, and only the frame at YouTube is heard', async () => {
  const { YoutubeFrame, State } = await import('/js/youtube-frame.js');
  ok(!document.querySelector('script[src*="youtube"]'), "a script of YouTube's is in the page");
  const holder = Object.assign(document.createElement('div'), { id: 'ytTest', hidden: true });
  document.body.append(holder);
  const heard = [];
  const player = new YoutubeFrame(holder, { width: 200, height: 200, vars: { rel: 0 }, events: { onReady: () => heard.push('ready'), onStateChange: (s) => heard.push(s) } });
  try {
    const out = [];
    player.post = (m) => out.push(m);
    const url = new URL(player.frame.src);
    eq([url.origin, url.pathname, url.searchParams.get('enablejsapi'), url.searchParams.get('origin'), url.searchParams.get('widgetid')],
      ['https://www.youtube.com', '/embed/', '1', location.origin, String(player.id)], 'the frame\'s address');
    player.setVolume(40);
    eq(out.filter((m) => m.event === 'command'), [], 'a command went out before the frame answered');
    const from = (origin, source, message) => dispatchEvent(new MessageEvent('message', { origin, source, data: JSON.stringify({ channel: 'widget', id: player.id, ...message }) }));
    const frame = player.frame.contentWindow;
    // Someone else's message with the frame's words: another address, or another window.
    from('https://evil.example', frame, { event: 'onReady', info: null });
    from('https://www.youtube.com', window, { event: 'onReady', info: null });
    from('https://www.youtube.com', frame, { event: 'onReady', info: null, id: player.id + 1 });
    eq([heard, out.filter((m) => m.event === 'command')], [[], []], 'a stranger was heard');
    from('https://www.youtube.com', frame, { event: 'initialDelivery', info: { playerState: State.CUED, playlist: ['a', 'b'], playlistIndex: 1, duration: 90, currentTime: 12, videoData: { title: 'Song', author: 'Band' } } });
    eq(out.filter((m) => m.event === 'command').map((m) => [m.func, ...m.args]),
      [['addEventListener', 'onReady'], ['addEventListener', 'onStateChange'], ['addEventListener', 'onError'], ['setVolume', 40]], 'the waiting commands');
    eq([player.getPlayerState(), player.getPlaylist(), player.getPlaylistIndex(), player.getDuration(), player.getCurrentTime(), player.getVideoData()],
      [State.CUED, ['a', 'b'], 1, 90, 12, { title: 'Song', author: 'Band' }], 'what the frame told');
    from('https://www.youtube.com', frame, { event: 'onReady', info: null });
    from('https://www.youtube.com', frame, { event: 'infoDelivery', info: { playerState: State.PLAYING } });
    from('https://www.youtube.com', frame, { event: 'onStateChange', info: State.PLAYING });
    from('https://www.youtube.com', frame, { event: 'toString', info: null }); // not an event we asked for
    eq([heard, player.getPlayerState(), player.getPlaylistIndex()], [['ready', State.PLAYING], State.PLAYING, 1], 'events and news');
    player.loadPlaylist(['c']);
    eq([out.at(-1).func, out.at(-1).args, player.getPlaylist()], ['loadPlaylist', [['c']], null], 'a new playlist');
  } finally {
    player.destroy();
  }
}, once);

// The music card has no 2 × 3 since 2026-12-21 (owner): one saved at it comes back at 2 × 2, its YouTube tab inside it.
test('A music card saved at 2 × 3 takes 2 × 2, the YouTube tab inside the card', async () => {
  const g = gridNow();
  if (g.cols < 2 || g.rows < 18) return;
  host('layout', { saved: { page: 0, grid: g, pages: [{ items: [{ id: 'music', x: 0, y: 0, w: 2, h: 18 }] }] } });
  host('youtube', { configured: true, account: 'me@example.com', connected: true, connecting: false, busy: false, error: null,
    playlists: [{ id: 'a', title: 'Liked videos', count: null }, { id: 'b', title: 'A playlist with a rather long name that goes on', count: 120 }] });
  $('tabYoutube').click();
  await wait(80);
  const card = $('tabYoutube').closest('.card');
  eq([card.dataset.cols, card.dataset.blocks], ['2', '2'], 'size');
  const box = card.getBoundingClientRect();
  const player = card.querySelector('.yt-player').getBoundingClientRect();
  ok(player.width >= 200 && player.height >= 200, `the player is ${player.width} × ${player.height}`);
  for (const el of $('musicYoutube').querySelectorAll('button, .yt-playlist, .music-controls, .music-volume')) {
    if (!el.getClientRects().length) continue;
    const r = el.getBoundingClientRect();
    ok(r.right <= box.right - 1 && r.bottom <= box.bottom - 1, `${el.id || el.className} is out of the card`);
  }
  $('tabBrowser').click();
  host('layout', { saved: null });
});

test('Hydration: today against the target, this week, quick add, undo and the goal', () => {
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const week = [2000, 1500, 0, 0, 0, 0, 0];
  const today = (new Date().getDay() + 6) % 7;
  week[today] = 750;
  host('hydration', { target: 2000, sizes: [250, 500], remind: 0, today: 750, canUndo: true, weekStart: todayKey(monday), week });
  eq([$('hydrationToday').textContent, $('hydrationLeft').textContent], ['750 ml of 2,000 ml', '1,250 ml to go'], 'today');
  eq([$('hydrationAdd1').textContent, $('hydrationAdd2').textContent], ['+250 ml', '+500 ml'], 'buttons');
  const days = [...$('hydrationWeek').children];
  eq(days.length, 7, 'days in the week');
  ok(days[today].classList.contains('today') && days[0].classList.contains('reached') === (today !== 0), 'day marks');
  const total = week.reduce((x, y) => x + y).toLocaleString('en');
  eq($('hydrationWeekTotal').textContent, `This week: ${total} ml`, 'week total (one unit: ml)');

  $('hydrationAdd2').click();
  eq(lastSent('drink'), { ml: 500 }, 'drink');
  $('hydrationUndo').click();
  ok(sent.at(-1).type === 'undoDrink', 'undo not sent');

  $('hydrationEdit').click();
  ok(!$('hydrationGoal').hidden, 'goal not open');
  eq($('hydrationTarget').value, '2000', 'target field');
  $('hydrationTarget').value = '2500';
  $('hydrationTarget').dispatchEvent(new Event('change', { bubbles: true }));
  eq(lastSent('saveHydration'), { target: 2500 }, 'target saved');
  const count = sent.length;
  $('hydrationSize1').value = '5'; // under the smallest
  $('hydrationSize1').dispatchEvent(new Event('change', { bubbles: true }));
  ok(!sent.slice(count).some((m) => m.type === 'saveHydration'), 'a size out of range was saved');
  $('hydrationRemind').value = '60';
  $('hydrationRemind').dispatchEvent(new Event('change', { bubbles: true }));
  eq(lastSent('saveHydration'), { remind: 60 }, 'reminder saved');
  $('hydrationEdit').click();
}, once);

// The owner, 2026-12-19: in Turkish "Hedef belirle" ran past the edge of the one-column water card. One column shows
// the button's icon instead; runs in every language and on both screens.
test('One column: the water and diet cards keep "Set goal" inside the card, the quick buttons on one line', async () => {
  const grid = document.querySelector('.grid');
  const g = gridNow();
  for (const h of [6, 12]) {
    host('layout', { saved: { page: 0, grid: g, pages: [{ items: [{ id: 'hydration', x: 0, y: 0, w: 1, h }, { id: 'diet', x: 1, y: 0, w: 1, h }] }] } });
    host('hydration', { target: 2500, sizes: [250, 500], remind: 0, today: 0, canUndo: false, weekStart: todayKey(), week: [0, 0, 0, 0, 0, 0, 0] });
    await wait(50);
    for (const id of ['hydrationEdit', 'dietGoalBtn']) {
      const card = $(id).closest('.card');
      const edge = card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).paddingRight);
      eq(card.dataset.cols, '1', `${id}: columns`);
      ok($(id).getBoundingClientRect().right <= edge + 0.5, `${id} runs past the card's edge at ${h} rows`);
      ok($(id).textContent.trim().length > 0, `${id} lost its name`);
    }
    const [a, b, undo] = ['hydrationAdd1', 'hydrationAdd2', 'hydrationUndo'].map((id) => $(id).getBoundingClientRect());
    ok(Math.abs(a.top - b.top) < 1 && a.height < 50 && a.height === b.height, `quick buttons not on one line at ${h} rows`);
    const add = $('hydrationAdd1').parentElement.getBoundingClientRect();
    ok(undo.width > 0 && undo.right <= add.right + 0.5, `Undo's place isn't kept at ${h} rows`);
    eq(getComputedStyle($('hydrationUndo')).visibility, 'hidden', 'Undo with nothing to undo');
    for (const id of ['hydrationAdd1', 'hydrationAdd2']) ok($(id).scrollWidth <= $(id).clientWidth, `${id}'s text is cut at ${h} rows`);
  }
  host('layout', { saved: null });
});

// The owner, 2026-12-21: in Turkish the agenda on another day ("2 Ocak Cumartesi") pushed "Bugün" and "+ Ekle" out of
// the one-column card. The date takes the longest form that fits, and one column shows the buttons' icons; runs in every language, on both screens.
test('One column: the agenda on another day keeps its date and both buttons inside the card', async () => {
  const grid = document.querySelector('.grid');
  const g = gridNow();
  const card = $('agendaTitle').closest('.card');
  const days = [...$('calGrid').querySelectorAll('[data-date]')].filter((c) => c.dataset.date !== todayKey());
  for (const [w, h, x] of [[1, 6, 0], [1, 12, 0], [1, 6, g.cols - 1], [2, 12, 0]]) { // the last 1 × 1 is by the Settings button
    if (w > g.cols) continue;
    host('layout', { saved: { page: 0, grid: g, pages: [{ items: [{ id: 'today', x, y: 0, w, h }] }] } });
    await wait(50);
    eq(card.dataset.cols, String(w), 'columns');
    const edge = card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).paddingRight);
    for (const day of days.slice(0, 14)) { // two weeks: every weekday, short and long day numbers
      day.click();
      const title = $('agendaTitle');
      const where = `${day.dataset.date} at ${w} × ${h / 6}${x ? ' by the Settings button' : ''}`;
      ok(!$('agendaToday').hidden && title.textContent.trim().length > 0, `${where}: no way back or no date`);
      ok(title.scrollWidth <= title.clientWidth + 1, `${where}: the date "${title.textContent}" is cut`);
      for (const id of ['agendaToday', 'addEvent']) {
        const b = $(id).getBoundingClientRect();
        const a = title.getBoundingClientRect();
        ok(b.width > 0 && b.right <= edge + 0.5, `${where}: ${id} runs past the card's edge`);
        ok(!(a.right > b.left + 1 && b.right > a.left && a.bottom > b.top && b.bottom > a.top), `${where}: the date runs into ${id}`);
        ok($(id).textContent.trim().length > 0 && $(id).scrollWidth <= $(id).clientWidth + 1, `${where}: ${id} lost its name or is cut`);
      }
    }
  }
  $('agendaToday').click();
  ok($('agendaToday').hidden && !$('addEvent').classList.contains('compact'), 'back on today: "+ Add" with its text');
  host('layout', { saved: null });
});

// The card check of 2026-12-19: what each small size shows, so nothing is cut through or printed over something else.
test('Small sizes: whole rows and "+N more" at 1 block, short forms in one column, counts in the two-column week', async () => {
  const grid = document.querySelector('.grid');
  const g = gridNow();
  const card = (id) => grid.querySelector(`.card[data-widget="${id}"]`);
  const show = async (...items) => { host('layout', { saved: { page: 0, grid: g, pages: [{ items }] } }); await wait(80); };
  const shown = (el) => el.getClientRects().length > 0;
  const asked = lastSent('getEvents');
  const events = ['09:00', '10:00', '11:00', '12:00', '13:00'].map((start, i) => ({ id: `e${i}`, title: `Event number ${i} with a long name`, date: todayKey(), start, end: null, note: '' }));
  host('events', { ...asked, items: events });
  host('plans', { items: [1, 2, 3].map((n) => ({ id: `p${n}`, title: `Plan ${n}`, milestones: [{ id: `m${n}`, text: 'Step', done: false }] })) });
  host('todos', { items: [{ id: 'a', text: 'One', done: true }, { id: 'b', text: 'Two', done: false }] });

  // 1 block: the agenda and the plans show whole rows, then how many more.
  await show({ id: 'today', x: 0, y: 0, w: 1, h: 6 }, { id: 'plans', x: 1, y: 0, w: 1, h: 6 }, { id: 'todo', x: 0, y: 6, w: 1, h: 12 }, { id: 'week', x: 0, y: 18, w: 2, h: 6 });
  for (const id of ['agenda', 'plansList']) {
    const list = $(id);
    const box = list.getBoundingClientRect();
    const seen = [...list.children].filter(shown);
    ok(seen.every((r) => r.getBoundingClientRect().bottom <= box.bottom + 1), `${id}: a row is cut through`);
    const more = list.nextElementSibling;
    ok(more?.classList.contains('list-more') && shown(more) && /\d/.test(more.textContent), `${id}: no line for the rows left out`);
    ok(more.getBoundingClientRect().bottom <= list.closest('.card').getBoundingClientRect().bottom, `${id}: that line is cut`);
    ok(seen.length < list.children.length, `${id}: rows left out`);
  }
  ok($('plansList').children[0].getClientRects().length > 0, 'the first plan always shows');

  // One column: the to-do count as "1/2"; the agenda's titles have the row's width.
  eq([...$('todoCount').children].filter(shown).map((c) => c.textContent), ['1/2'], 'to-do count in one column');
  await show({ id: 'today', x: 0, y: 0, w: 1, h: 12 });
  const row = $('agenda').querySelector('.agenda-item');
  ok(row.querySelector('.event-title').getBoundingClientRect().top >= row.querySelector('.event-time').getBoundingClientRect().bottom - 1, 'agenda: the title is not under the time');
  ok(row.querySelector('.event-title').getBoundingClientRect().width > 100, 'agenda: the title has no room');

  // Two columns: the week counts each day's events and lists today's.
  if (g.cols >= 2) {
    await show({ id: 'week', x: 0, y: 0, w: 2, h: 6 });
    const today = $('week').querySelector('.week-day.today');
    eq(today.querySelector('.week-count').textContent, '5', 'events counted on today');
    ok(shown(today.querySelector('.week-count')) && !shown(today.querySelector('.event-chip')), 'a narrow day shows the count, not chips');
    const list = $('week').querySelector('.week-today');
    ok(shown(list) && list.querySelector('.event-chip .event-title').getBoundingClientRect().width > 80, "today's events are not listed");
    await show({ id: 'week', x: 0, y: 0, w: Math.min(4, g.cols), h: 6 });
    if (g.cols >= 4) ok(!shown($('week').querySelector('.week-today')) && shown($('week').querySelector('.week-day.today .event-chip')), 'four columns: chips, no list');
  }

  // The diet's three amounts side by side don't run into each other.
  await show({ id: 'diet', x: 0, y: 0, w: Math.min(2, g.cols), h: 12 }, { id: 'subscriptions', x: 0, y: 12, w: 1, h: 6 }, { id: 'server', x: 1, y: 12, w: 1, h: 6 });
  const macros = [...$('dietMacros').children].map((m) => m.getBoundingClientRect());
  for (const m of $('dietMacros').children) {
    for (const part of m.querySelectorAll('.meter-label, .meter-value')) ok(part.getBoundingClientRect().right <= m.getBoundingClientRect().right + 1, `diet: "${part.textContent}" runs into the next amount`);
  }
  ok(macros.length === 3, 'diet: three amounts');

  // 1 block: subscriptions name the next renewal, the server shows its fullest drive without its uptime in one column.
  const soon = new Date(); soon.setDate(soon.getDate() + 1);
  host('subscriptions', { items: [{ id: 's', name: 'Music', price: 10, currency: 'TRY', period: 'month', start: todayKey(soon) }] });
  ok(shown($('subsNext')) && $('subsNext').textContent.startsWith('Music · '), `subscriptions: next renewal, got "${$('subsNext').textContent}"`);
  host('subscriptions', { items: [] });
  host('server', { address: 'x', online: true, error: null, machine: 'casa', uptime: '5 days, 3:22:11', cpu: 5, cpuTemp: null, ram: { usedGb: 1, totalGb: 8 },
    disks: [{ name: '/', usedGb: 10, totalGb: 100 }, { name: '/big', usedGb: 90, totalGb: 100 }], containers: null });
  const drives = [...$('serverStats').querySelectorAll('.meter-grid .meter')].filter(shown).map((m) => m.querySelector('.meter-label').textContent);
  eq(drives, ['/big'], 'server at 1 block: the fullest drive');
  ok(!shown($('serverName').querySelector('.wide-only')), 'server in one column: the uptime is left out');

  host('server', null);
  host('events', { ...asked, items: [] });
  host('plans', { items: [] });
  host('todos', { items: [] });
  host('layout', { saved: null });
}, once);

test('Subscriptions: next renewal first, the monthly total per currency, add, edit, delete', () => {
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
  // Started a week ago: the weekly one renews today. Started in a few days: the monthly ones renew then.
  host('subscriptions', { items: [
    { id: 'a', name: 'Netflix', price: 200, currency: 'TRY', period: 'month', start: todayKey(day(5)) },
    { id: 'b', name: 'Gym', price: 30, currency: 'TRY', period: 'week', start: todayKey(day(-7)) },
    { id: 'c', name: 'iCloud', price: 12, currency: 'USD', period: 'year', start: todayKey(day(1)) },
  ] });
  eq(texts('#subsList .sub-name'), ['Gym', 'iCloud', 'Netflix'], 'order');
  eq(texts('#subsList .sub-when').slice(0, 2), ['Renews today', 'Renews tomorrow'], 'when');
  ok(document.querySelectorAll('#subsList .sub-when.soon').length === 2, 'soon marks');
  eq($('subsTotal').textContent, 'Per month: ₺330.00 + $1.00', 'total'); // 200 + 30 × 52 / 12, 12 / 12
  ok($('subsEmpty').hidden, 'empty text shown');

  $('addSubscription').click();
  ok($('subDialog').open, 'dialog not open');
  const f = $('subForm').elements;
  f.name.value = ' Spotify ';
  f.price.value = '0';
  $('subForm').requestSubmit();
  eq($('subError').textContent, 'Enter a price above zero.', 'price error');
  f.price.value = '59.99';
  f.period.value = 'month';
  $('subForm').requestSubmit();
  const added = lastSent('saveSubscription');
  eq([added.name, added.price, added.currency, added.start], ['Spotify', 59.99, 'TRY', todayKey()], 'added');
  ok(!$('subDialog').open, 'dialog still open');

  $('subsList').querySelector('.sub-open').click();
  eq(f.name.value, 'Gym', 'edit fills the form');
  $('deleteSub').click();
  $('deleteSub').click();
  eq(lastSent('deleteSubscription'), { id: 'b' }, 'deleted');
  host('subscriptions', { items: [] });
  ok(!$('subsEmpty').hidden, 'empty text hidden');
}, once);

// The check of 2026-12-21: in English "+ Add" ran past the one-column card's edge beside "Subscriptions", and
// beside the Settings button the next renewal was cut at the bottom of the 1 × 1 card.
test('One column: subscriptions keep "+ Add" in the card, and the next renewal beside the Settings button', async () => {
  const grid = document.querySelector('.grid');
  const g = gridNow();
  host('subscriptions', { items: [
    { id: 's1', name: 'iCloud 2 TB storage', price: 200, currency: 'TRY', period: 'month', start: todayKey() },
    { id: 's2', name: 'Domain', price: 20, currency: 'USD', period: 'year', start: todayKey() },
  ] });
  const card = $('addSubscription').closest('.card');
  for (const [h, x] of [[6, 0], [12, 0], [6, g.cols - 1]]) {
    host('layout', { saved: { page: 0, grid: g, pages: [{ items: [{ id: 'subscriptions', x, y: 0, w: 1, h }] }] } });
    await wait(50);
    const box = card.getBoundingClientRect();
    const where = `at ${h} rows${x ? ' by the Settings button' : ''}`;
    const add = $('addSubscription').getBoundingClientRect();
    const title = card.querySelector('h2').getBoundingClientRect();
    ok(add.right <= box.right - parseFloat(getComputedStyle(card).paddingRight) + 0.5, `"+ Add" runs past the card's edge ${where}`);
    ok(!(title.right > add.left + 1 && title.bottom > add.top && add.bottom > title.top), `the title runs into "+ Add" ${where}`);
    ok($('addSubscription').textContent.trim().length > 0, '"+ Add" lost its name');
    if (h === 6) {
      const next = $('subsNext').getBoundingClientRect();
      ok(next.height > 0 && next.bottom <= box.bottom && next.right <= box.right, `the next renewal is cut ${where}`);
      ok($('subsNext').lastChild.scrollWidth <= $('subsNext').lastChild.clientWidth + 1 || getComputedStyle($('subsNext').lastChild).display === 'inline', `when it renews is cut ${where}`);
    }
  }
  host('subscriptions', { items: [] });
  host('layout', { saved: null });
});

test('To-do reminders: set one, due first with Snooze, a repeating one moves on when checked', () => {
  const at = (minutes) => {
    const d = new Date(Date.now() + minutes * 60_000);
    return `${todayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  host('todos', { items: [
    { id: 'a', text: 'Call mum', done: false },
    { id: 'b', text: 'Pills', done: false, remind: at(-5), repeat: 'day', snooze: null },
    { id: 'c', text: 'Bins', done: false, remind: at(60 * 24 * 3), repeat: 'none', snooze: null },
  ] });
  eq([...document.querySelectorAll('#todoList .todo-text')].map((n) => n.firstChild.textContent), ['Pills', 'Call mum', 'Bins'], 'due first');
  const due = $('todoList').querySelector('.todo-item.due');
  ok(due && due.textContent.includes('every day'), 'due item');
  ok($('todoList').querySelectorAll('.todo-bell.on').length === 2, 'bells on');

  [...due.querySelectorAll('button')].find((b) => b.textContent === 'Snooze').click();
  const snoozed = lastSent('saveTodo');
  ok(snoozed.id === 'b' && snoozed.snooze > snoozed.remind && !snoozed.done, 'snoozed');

  [...$('todoList').querySelectorAll('.todo-item')].find((li) => li.textContent.includes('Pills')).querySelector('input').click(); // snoozed, checked off
  const moved = lastSent('saveTodo');
  ok(moved.id === 'b' && !moved.done && moved.snooze === null && moved.remind > at(0), `moved on: ${JSON.stringify(moved)}`);

  [...$('todoList').querySelectorAll('.todo-item')].find((li) => li.textContent.includes('Call mum')).querySelector('.todo-bell').click();
  ok($('remindDialog').open, 'dialog not open');
  const f = $('remindForm').elements;
  f.date.value = todayKey();
  f.time.value = '23:59';
  f.repeat.value = 'week';
  $('remindForm').requestSubmit();
  eq(lastSent('saveTodo'), { id: 'a', text: 'Call mum', done: false, remind: `${todayKey()}T23:59`, repeat: 'week', snooze: null }, 'set');
  ok(!$('remindDialog').open, 'dialog still open');
}, once);

test('To-do reminders: a repeating one checked off before it rings moves to its next time', async () => {
  const { nextReminder } = await import('/js/widgets/todo.js');
  const now = new Date(2026, 11, 20, 19, 0);
  eq(nextReminder('2026-12-20T20:00', 'day', now), '2026-12-21T20:00', 'the 20:00 pills taken at 19:00');
  eq(nextReminder('2026-12-20T18:00', 'day', now), '2026-12-21T18:00', 'checked off after it rang');
  eq(nextReminder('2026-12-10T18:00', 'day', now), '2026-12-21T18:00', 'days late');
  eq(nextReminder('2026-12-21T09:00', 'week', now), '2026-12-28T09:00', 'a weekly one, a day early');
  eq(nextReminder('2026-01-31T09:00', 'month', new Date(2026, 0, 31, 8, 0)), '2026-02-28T09:00', 'from the 31st: the month\'s last day');
}, once);

test('Event reminders: the setting, and early reminders chosen per event', () => {
  host('settings', { eventRemind: 10 });
  eq($('eventRemind').value, '10', 'setting shown');
  $('eventRemind').value = '30';
  $('eventRemind').dispatchEvent(new Event('change'));
  eq(lastSent('saveSettings'), { eventRemind: 30 }, 'setting saved');

  const today = todayKey();
  host('events', { from: today, to: today, items: [{ id: 'e1', title: 'Dentist', date: today, start: '10:00', end: null, note: '', early: [7] }] });
  [...$('agenda').querySelectorAll('*')].find((n) => n.textContent === 'Dentist').click();
  ok($('eventDialog').open, 'editor not open');
  const boxes = [...$('eventForm').elements.early];
  eq(boxes.filter((b) => b.checked).map((b) => b.value), ['7'], 'early shown');
  boxes.find((b) => b.value === '1').checked = true;
  $('eventForm').requestSubmit();
  eq(lastSent('saveEvent').early, [1, 7], 'early saved');
}, once);

test('Agenda: Delete takes two clicks, even when the page loses focus between them', () => {
  const today = todayKey();
  host('events', { from: today, to: today, items: [{ id: 'e2', title: 'Test', date: today, start: '02:00', end: null, note: '' }] });
  const remove = $('agenda').querySelector('.agenda-remove');
  eq(remove.textContent, '×', 'button text');
  remove.click();
  eq(remove.textContent, 'Delete?', 'armed');
  remove.dispatchEvent(new FocusEvent('blur', { relatedTarget: null })); // the desktop took the focus (wallpaper)
  remove.click();
  eq(lastSent('deleteEvent'), { id: 'e2' }, 'deleted');
}, once);

test('Next line: a due reminder first, then the event on now, the next one today, all day, tomorrow', async () => {
  const { nextLine } = await import('/js/widgets/next.js');
  const now = new Date(2026, 11, 7, 10, 0);
  const ev = (title, date, start = null, end = null) => ({ id: title, title, date, start, end, note: '' });
  const later = ev('Dentist', '2026-12-07', '12:15');
  eq(nextLine(now, [], []), null, 'nothing');
  eq(nextLine(now, [later], [{ id: 'r', text: 'Call', done: false, remind: '2026-12-07T09:30', repeat: 'none', snooze: null }]), 'Due: Call', 'due reminder');
  eq(nextLine(now, [later, ev('Standup', '2026-12-07', '09:45', '10:15')], []), 'Now: Standup, until 10:15', 'on now');
  eq(nextLine(now, [later, ev('Birthday', '2026-12-07')], []), '12:15 Dentist · in 2 h 15 min', 'next today beats all day');
  eq(nextLine(now, [ev('Birthday', '2026-12-07'), ev('Gym', '2026-12-08', '07:00')], []), 'Today: Birthday', 'all day');
  eq(nextLine(now, [ev('Gym', '2026-12-08', '07:00')], []), 'Tomorrow 07:00 Gym', 'tomorrow');
  host('todos', { items: [{ id: 'r', text: 'Call', done: false, remind: '2000-01-01T09:00', repeat: 'none', snooze: null }] });
  eq([$('next').hidden, $('next').textContent], [false, 'Due: Call'], 'shown under the greeting');
  host('todos', { items: [] });
}, once);

// The check of 2026-12-21: beside the Settings button the machine's name went under the title of a one-column card,
// and at 1 block that pushed the last meter out of the card.
test('One column beside the Settings button: This PC and Home server show their meters whole at 1 block', async () => {
  const grid = document.querySelector('.grid');
  const g = gridNow();
  host('stats', { machine: 'GEEDOW11', cpu: 24, cpuTemp: 34.4, gpu: { name: 'GPU', load: 50, temp: 61 }, ram: { usedGb: 14.2, totalGb: 32 }, disks: [{ name: 'C:', usedGb: 400, totalGb: 466 }], processes: [] });
  host('server', { address: 'x', online: true, error: null, machine: 'casaos-home-server', uptime: '5 days, 3:22:11', cpu: 5, cpuTemp: 48, ram: { usedGb: 1, totalGb: 8 },
    disks: [{ name: '/', usedGb: 10, totalGb: 100 }, { name: '/big', usedGb: 90, totalGb: 100 }], containers: null });
  for (const [id, stats] of [['pc', 'pcStats'], ['server', 'serverStats']]) {
    host('layout', { saved: { page: 0, grid: g, pages: [{ items: [{ id, x: g.cols - 1, y: 0, w: 1, h: 6 }] }] } });
    await wait(50);
    const card = $(stats).closest('.card');
    ok(card.classList.contains('by-gear') && card.dataset.cols === '1', `${id}: not beside the Settings button`);
    const bottom = card.getBoundingClientRect().bottom - parseFloat(getComputedStyle(card).paddingBottom);
    const meters = [...$(stats).querySelectorAll('.meter')].filter((m) => m.getClientRects().length);
    ok(meters.length >= 3, `${id}: meters shown`);
    for (const m of meters) ok(m.getBoundingClientRect().bottom <= bottom + 1, `${id}: "${m.querySelector('.meter-label').textContent}" is cut at the bottom`);
  }
  host('server', null);
  host('layout', { saved: null });
});

test('This PC: a meter past 90% stands out', () => {
  host('stats', { machine: 'DESK', cpu: 95, cpuTemp: null, gpu: null, ram: { usedGb: 4, totalGb: 32 }, disks: [], processes: [] });
  const high = [...$('pcStats').querySelectorAll('.meter.high .meter-label')].map((n) => n.textContent);
  eq(high, ['CPU'], 'high meters');
}, once);

test('Empty states: the to-do says how to add one, an empty day shows what comes next', () => {
  host('todos', { items: [] });
  ok(!$('todoEmpty').hidden, 'to-do empty line not shown');
  host('todos', { items: [{ id: 'a', text: 'Milk', done: false }] });
  ok($('todoEmpty').hidden, 'to-do empty line shown with an item');
  host('events', { from: todayKey(), to: '2099-01-02', items: [{ id: 'g', title: 'Gym', date: '2099-01-01', start: '07:00', end: null, note: '' }] });
  ok(!$('agendaEmpty').hidden && !$('agendaNext').hidden, 'empty day without its next event');
  ok($('agendaNext').textContent.startsWith('Next: ') && $('agendaNext').textContent.endsWith(', 07:00 · Gym'), `next event: ${$('agendaNext').textContent}`);
  host('events', { from: todayKey(), to: todayKey(), items: [] });
  ok($('agendaNext').hidden, 'next event shown with none coming');
  host('todos', { items: [] });
}, once);

test('Wrong information: times follow the 24-hour setting, an overdue reminder says so, another day has a way back', () => {
  const asked = lastSent('getEvents');
  host('events', { ...asked, items: [{ id: 'e1', title: 'Dentist', date: todayKey(), start: '14:00', end: '15:00', note: '' }] });
  host('settings', { clock24: false });
  ok(/2:00\s?PM/.test($('agenda').textContent), `12-hour agenda: ${$('agenda').textContent}`);
  host('settings', { clock24: true });
  ok($('agenda').textContent.includes('14:00–15:00'), '24-hour agenda');

  host('todos', { items: [{ id: 'r', text: 'Pills', done: false, remind: `${todayKey()}T00:00`, repeat: 'none', snooze: null }] });
  ok($('todoList').textContent.includes('Due since 00:00'), `overdue: ${$('todoList').textContent}`);
  host('todos', { items: [] });

  ok($('agendaToday').hidden, 'way back shown on today');
  [...$('calGrid').querySelectorAll('[data-date]')].find((c) => c.dataset.date !== todayKey()).click();
  ok(!$('agendaToday').hidden, 'no way back from another day');
  $('agendaToday').click();
  ok($('agendaToday').hidden && $('agendaTitle').textContent === 'Today', 'not back on today');
}, once);

test('Week: a chip shows the start time only, an empty day is only an outline', () => {
  const asked = lastSent('getEvents');
  host('events', { ...asked, items: [{ id: 'e1', title: 'Dentist', date: todayKey(), start: '14:00', end: '15:00', note: '' }] });
  const chip = $('week').querySelector('.event-chip');
  eq(chip.querySelector('.event-time').textContent, '14:00', 'chip time');
  const empty = [...$('week').querySelectorAll('.week-slot')].find((s) => !s.querySelector('.event-chip'));
  eq(getComputedStyle(empty).backgroundColor, 'rgba(0, 0, 0, 0)', 'empty day background');
  host('events', { ...asked, items: [] });
}, once);

test('Portrait: no card text below 14px', () => {
  const small = [...document.querySelectorAll('main .card:not(.bare) :not(.repeat-one)')] // the badge on the repeat icon is part of the icon
    .filter((n) => n.offsetParent && n.childNodes.length && [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()))
    .filter((n) => parseFloat(getComputedStyle(n).fontSize) < 14)
    .map((n) => `${n.className || n.tagName}: ${getComputedStyle(n).fontSize}`);
  eq([...new Set(small)], [], 'small text');
}, () => once());

test('One event form: + Add and a double-clicked day open the event editor on that day; in layout mode the in-card × hides', () => {
  $('addEvent').click();
  ok($('eventDialog').open && $('eventForm').elements.date.value === todayKey(), '+ Add');
  $('cancelEvent').click();
  const other = [...$('calGrid').querySelectorAll('[data-date]')].find((c) => c.dataset.date !== todayKey());
  other.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  ok($('eventDialog').open && $('eventForm').elements.date.value === other.dataset.date, 'double-click');
  $('cancelEvent').click();
  host('todos', { items: [{ id: 'a', text: 'Milk', done: false }] });
  host('mode', { edit: true, attach: '' });
  eq(getComputedStyle($('todoList').querySelector('.todo-remove')).visibility, 'hidden', 'to-do × in layout mode');
  host('mode', { edit: false, attach: '' });
  host('todos', { items: [] });
}, once);

// Asked by the owner 2026-12-20: the scrollbars were too thin to catch, and as wallpaper a press on one never arrived.
test('A long list has Verti\'s own scrollbar: wide enough to press, clickable as wallpaper, the thumb drags, the strip jumps', async () => {
  const grid = document.querySelector('.grid');
  const g = gridNow();
  host('layout', { saved: { page: 0, grid: g, pages: [{ items: [{ id: 'todo', x: 0, y: 0, w: 1, h: 12 }, { id: 'plans', x: 1, y: 0, w: 1, h: 12 }] }] } });
  host('todos', { items: Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, text: `To-do number ${i}`, done: false })) });
  host('plans', { items: [{ id: 'p1', title: 'One plan', milestones: [] }] });
  // No fixed waits here: with them this test failed on and off. The bar is placed, and the thumb moved, when the
  // browser next draws a frame (scrollbars.js: requestAnimationFrame, the scroll event), and after a new layout the
  // cards rise into place (app.css: rise), so a position measured too early is 12 px off by the end. How long
  // either takes depends on the PC and on what else runs: each check waits for its result, up to 3 s.
  const list = $('todoList');
  const shown = () => list.parentElement.querySelector(':scope > .vbar:not([hidden])');
  await until(shown, 'the long list has no scrollbar');
  const bar = shown();
  const top = () => bar.getBoundingClientRect().top;
  for (let i = 0, was = NaN; i < 60 && was !== (was = top()); i++) await wait(50); // until the card stands still
  const thumb = bar.firstElementChild;
  eq(list.offsetWidth - list.clientWidth, 0, "Chromium's own scrollbar still shows");
  const strip = bar.getBoundingClientRect();
  const box = list.getBoundingClientRect();
  ok(strip.width >= 16, `the strip to press is ${strip.width}px wide`);
  ok(Math.abs(strip.top - box.top) < 1 && Math.abs(strip.height - box.height) < 1, 'the strip is as tall as the list');
  ok(strip.right <= list.closest('.card').getBoundingClientRect().right, 'the strip leaves the card');
  ok(thumb.offsetHeight >= 36, `the thumb is ${thumb.offsetHeight}px tall`);
  const mid = (r) => [r.left + r.width / 2, r.top + r.height / 2];
  const [x, y] = mid(thumb.getBoundingClientRect());
  ok(window.vertiClickable(x * devicePixelRatio, y * devicePixelRatio), 'as wallpaper a press on the thumb is not passed on');
  ok(window.vertiClickable(x * devicePixelRatio, (strip.bottom - 4) * devicePixelRatio), 'as wallpaper a press on the strip is not passed on');
  for (const row of list.children) ok(row.getBoundingClientRect().right <= strip.left + 3, 'a row runs under the scrollbar');

  const fire = (el, type, cx, cy, buttons) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, buttons, clientX: cx, clientY: cy }));
  // Drag the thumb down by 50 px: the list moves on by that share of what is out of sight.
  fire(thumb, 'pointerdown', x, y, 1);
  fire(bar, 'pointermove', x, y + 50, 1);
  const room = strip.height - thumb.getBoundingClientRect().height; // as drawn: the card's contents can be zoomed
  const expected = 50 / room * (list.scrollHeight - list.clientHeight);
  ok(Math.abs(list.scrollTop - expected) < 2, `dragged 50px: scrolled ${list.scrollTop}, expected ${expected}`);
  fire(bar, 'pointerup', x, y + 50, 0);
  const held = list.scrollTop;
  fire(bar, 'pointermove', x, y + 120, 0);
  eq(list.scrollTop, held, 'after the release the list still follows the pointer');
  await until(() => Math.abs(thumb.getBoundingClientRect().top - strip.top - 50) < 2, 'the thumb did not move with the list');

  // A press on the strip's end brings the thumb there: the end of the list.
  fire(bar, 'pointerdown', x, strip.bottom - 2, 1);
  fire(bar, 'pointerup', x, strip.bottom - 2, 0);
  ok(list.scrollHeight - list.clientHeight - list.scrollTop < 2, 'a press at the end of the strip does not reach the end of the list');
  // The wheel still scrolls the list (as wallpaper it comes from the host).
  const [lx, ly] = mid(box);
  host('wheel', { x: lx * devicePixelRatio, y: ly * devicePixelRatio, delta: 360, horizontal: false });
  await until(() => list.scrollHeight - list.clientHeight - list.scrollTop > 100, 'the wheel no longer scrolls the list');

  // A list with nothing out of sight has no bar and keeps its whole width.
  const plans = $('plansList');
  ok(!plans.parentElement.querySelector(':scope > .vbar:not([hidden])'), 'a short list has a scrollbar');
  host('todos', { items: [{ id: 'a', text: 'One', done: false }] });
  await until(() => bar.hidden, 'the scrollbar stays when the list got short');
});

// M3 (2026-12-21): a list of rows ends on a whole row, with a line that counts the rest; it still scrolls.
/** Scrolls a list down in steps, as the wheel does: its last row comes into sight whole. */
async function toTheEnd(id, list) {
  for (let n = 0; n < 40; n++) { list.scrollTop += 60; await wait(20); }
  await wait(60);
  const box = list.getBoundingClientRect();
  const last = [...list.children].filter((r) => r.getClientRects().length).at(-1).getBoundingClientRect();
  ok(last.bottom <= box.bottom + 1.5, `${id}: the last row ends ${Math.round(last.bottom - box.bottom)}px below the list at the end of its scroll`);
}

// The owner, 2026-12-21: no unused space at a card's foot. A list longer than its room takes all of it (the row it
// cuts fades, which says there is more), and scrolls to its last row.
test('A long list fills its room in the card and scrolls to its last row', async () => {
  const g = gridNow();
  if (g.rows < 12) return;
  const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
  const today = new Date();
  const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  host('todos', { items: many(12, (i) => ({ id: `w${i}`, text: i % 3 ? `Task ${i}` : `A task with a name long enough to wrap ${i}`, done: false, remind: null, repeat: 'none', snooze: null })) });
  host('events', { from: key, to: key, items: many(9, (i) => ({ id: `we${i}`, title: `Event ${i}`, date: key, start: `${String(8 + i).padStart(2, '0')}:00`, end: null, note: '', early: [] })) });
  host('subscriptions', { items: many(8, (i) => ({ id: `ws${i}`, name: `Service ${i}`, price: 10 + i, currency: 'TRY', period: 'month', start: key })) });
  host('finance', { items: many(7, (i) => ({ id: `crypto:c${i}`, kind: 'crypto', code: `c${i}`, name: `Coin ${i}`, price: 100 + i, change: i - 3, date: key, at: `${key}T10:00` })), holdings: [], error: null });
  host('plans', { items: many(7, (i) => ({ id: `wp${i}`, title: `Plan ${i}`, milestones: [{ id: `wm${i}`, text: 'A step', done: false }] })) });
  for (const w of [1, 2].filter((n) => n <= g.cols)) {
    for (const id of ['today', 'todo', 'plans', 'subscriptions', 'finance']) {
      host('layout', { saved: { page: 0, grid: g, pages: [{ items: [{ id, x: 0, y: 0, w, h: 12 }] }] } });
      const card = document.querySelector(`.card[data-widget="${id}"]`);
      const list = card.querySelector(':scope > :is(.agenda, .todo-list, .plans, .subs), :scope > .fin-main > .subs');
      list.scrollTop = 0;
      await wait(150);
      const name = `${id} ${w} × 2`;
      ok(list.scrollHeight > list.clientHeight + 1, `${name}: the list is not long enough for the test`);
      // What follows the list (the to-do field, the prices' source) is all that may be between it and the card's foot.
      const after = [...(list.closest('.fin-main') ?? list).parentElement.children].filter((e) => e.getClientRects().length && (list.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) && !list.contains(e) && getComputedStyle(e).position !== 'absolute');
      const used = after.reduce((sum, e) => sum + e.getBoundingClientRect().height + parseFloat(getComputedStyle(e).marginTop), 0);
      const foot = card.getBoundingClientRect().bottom - parseFloat(getComputedStyle(card).paddingBottom) * (card.currentCSSZoom ?? 1);
      const spare = foot - list.getBoundingClientRect().bottom - used * (card.currentCSSZoom ?? 1);
      ok(spare < 6, `${name}: ${Math.round(spare)}px unused under the list`);
      // The fade comes with the next drawn frame (lists.js looks when the list's size changes), not at a set time:
      // on a busy machine that frame can be later than the wait above, which made this fail on and off.
      await until(() => list.classList.contains('more-below'), `${name}: no fade while more is below`);
      await toTheEnd(name, list);
      ok(!list.classList.contains('more-below'), `${name}: faded at its end`);
      list.scrollTop = 0;
    }
  }
  await wait(60);
  host('layout', { saved: null });
  host('todos', { items: [] });
  host('events', { from: key, to: key, items: [] });
  host('subscriptions', { items: [] });
  host('finance', { items: [], holdings: [], error: null });
  host('plans', { items: [] });
});
