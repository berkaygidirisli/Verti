// A realistic day without the host: open index.html?demo in a browser (a static server on wwwroot) and every card has
// something to show. For design work, reviews and screenshots, where empty cards hide the problems.
// It stands where WebView2 puts window.chrome.webview and answers the page's messages as MainWindow does, so the page
// runs exactly as it does in Verti. Inside Verti (a real host) and without ?demo it does nothing.
// ?demo&theme=ember&lang=tr&name=Berkay pick the theme, language and name; &still turns the animations off.
const query = new URLSearchParams(location.search);

if (query.has('demo') && !window.chrome?.webview) {
  if (query.get('lang')) window.vertiLang = query.get('lang');
  const tr = window.vertiLang === 'tr';
  const say = (en, turkish) => (tr ? turkish : en);
  const listeners = [];
  const post = (type, data) => setTimeout(() => listeners.forEach((fn) => fn({ data: { type, data } })));

  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = key(day(0));
  const monday = day(-((new Date().getDay() + 6) % 7));
  const weekday = (new Date().getDay() + 6) % 7;
  // Today's events sit around now, so one is always next.
  const clock = (minutes) => {
    const m = Math.min(23 * 60 + 45, Math.max(0, new Date().getHours() * 60 + Math.round(new Date().getMinutes() / 15) * 15 + minutes));
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  };
  const ev = (n, title, start = null, end = null) => ({ id: `demo-${n}-${title}`, title, date: key(day(n)), start, end, note: '', early: [] });
  const events = [
    ev(0, say('Stand-up with the team', 'Ekip toplantısı'), clock(-120), clock(-105)),
    ev(0, say('Dentist appointment', 'Diş hekimi randevusu'), clock(45), clock(105)),
    ev(0, say('Call the accountant about the invoices', 'Faturalar için muhasebeciyi ara'), clock(150), clock(165)),
    ev(0, say('Dinner at Selin’s', 'Selin’lerde akşam yemeği'), clock(300), null),
    ev(0, say('Rent is due', 'Kira günü')),
    ev(1, say('Gym', 'Spor salonu'), '07:00', '08:00'), ev(1, say('Design review', 'Tasarım değerlendirmesi'), '14:00', '15:00'),
    ev(2, say('Flight to İzmir', 'İzmir uçuşu'), '18:45', '20:00'), ev(3, say('Car service', 'Araba servisi'), '10:00', null),
    ev(4, say('Mum’s birthday', 'Annemin doğum günü')), ev(4, say('Cinema', 'Sinema'), '20:30', '22:45'),
    ev(-1, say('Haircut', 'Berber'), '17:00', '17:30'), ev(9, say('Server maintenance', 'Sunucu bakımı'), '22:00', '23:00'),
    ev(16, say('New Year’s dinner', 'Yılbaşı yemeği'), '19:30', null),
  ];
  const todos = [
    { id: 't1', text: say('Buy milk and eggs', 'Süt ve yumurta al'), done: false },
    { id: 't2', text: say('Renew the car insurance before the end of the month', 'Ay sonundan önce araba sigortasını yenile'), done: false, remind: `${key(day(-1))}T09:00`, repeat: 'none', snooze: null },
    { id: 't3', text: say('Take the vitamins', 'Vitaminleri al'), done: false, remind: `${key(day(1))}T08:00`, repeat: 'day', snooze: null },
    { id: 't4', text: say('Reply to Deniz', 'Deniz’e cevap yaz'), done: false },
    { id: 't5', text: say('Back up the photos to the server', 'Fotoğrafları sunucuya yedekle'), done: false },
    { id: 't6', text: say('Book the hotel in İzmir', 'İzmir’de otel ayırt'), done: false },
    { id: 't7', text: say('Water the plants', 'Çiçekleri sula'), done: true },
    { id: 't8', text: say('Pay the electricity bill', 'Elektrik faturasını öde'), done: true },
  ].map((x) => ({ remind: null, repeat: 'none', snooze: null, ...x }));
  const ms = (id, text, done) => ({ id, text, done });
  const plans = [
    { id: 'p1', title: say('Learn German to B1', 'Almancayı B1 seviyesine getir'), milestones: [ms('m1', say('Finish A2 course', 'A2 kursunu bitir'), true), ms('m2', say('500 new words', '500 yeni kelime'), true), ms('m3', say('Book the B1 exam', 'B1 sınavına kaydol'), false), ms('m4', say('Pass the exam', 'Sınavı geç'), false)] },
    { id: 'p2', title: say('Run a half marathon', 'Yarı maraton koş'), milestones: [ms('m5', '5 km', true), ms('m6', '10 km', false), ms('m7', '21 km', false)] },
    { id: 'p3', title: say('Ship Verti 2.0', 'Verti 2.0’ı yayınla'), milestones: [ms('m8', say('Cards', 'Kartlar'), true), ms('m9', say('Assistant', 'Asistan'), true), ms('m10', say('Polish', 'Son rötuşlar'), false)] },
  ];
  const sub = (id, name, price, currency, period, inDays) => ({ id, name, price, currency, period, start: key(day(inDays)) });
  const subscriptions = [
    sub('s1', 'iCloud 2 TB', 199.99, 'TRY', 'month', 1), sub('s2', 'YouTube Premium', 79.99, 'TRY', 'month', 6), sub('s3', 'Netflix', 229.99, 'TRY', 'month', 12),
    sub('s4', say('Domain name', 'Alan adı'), 14, 'USD', 'year', 40), sub('s5', say('Gym membership', 'Spor salonu üyeliği'), 1500, 'TRY', 'month', 19),
  ];
  const at = `${today}T14:05`;
  const item = (kind, code, name, price, change) => ({ id: `${kind}:${code}`, kind, code, name, price, change, date: today, at });
  const finance = {
    items: [
      item('currency', 'USD', say('USD · US Dollar', 'USD · ABD Doları'), 43.12, 0.4), item('currency', 'EUR', 'EUR · Euro', 50.61, -0.2),
      item('gold', 'gram-altin', say('Gram gold', 'Gram altın'), 6012.5, 1.3), item('crypto', 'bitcoin', 'Bitcoin', 3912450, 2.4),
      item('crypto', 'ethereum', 'Ethereum', 131200, -1.1),
    ],
    holdings: [
      { id: 'h1', item: 'gold:gram-altin', amount: 12, cost: 61000, date: '2026-01-02' },
      { id: 'h2', item: 'currency:USD', amount: 1500, cost: 58500, date: '2026-03-04' },
      { id: 'h3', item: 'crypto:bitcoin', amount: 0.015, cost: 41000, date: '2026-06-11' },
    ],
    error: null,
  };
  const food = (id, name, kcal, protein, carbs, fat) => ({ id, name, unit: 'portion', kcal, protein, carbs, fat, portion: null });
  const foods = [
    food('f1', say('Menemen', 'Menemen'), 310, 16, 12, 22), food('f2', say('Chicken with rice', 'Tavuklu pilav'), 640, 42, 70, 18),
    food('f3', say('Yoghurt with fruit', 'Meyveli yoğurt'), 180, 9, 24, 5), food('f4', say('Lentil soup', 'Mercimek çorbası'), 210, 12, 30, 5),
  ];
  const entry = (id, meal, f) => ({ id, date: today, meal, food: f.id, name: f.name, amount: 1, unit: 'portion', kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat });
  const diet = {
    goal: { kcal: 2200, protein: 120, carbs: 250, fat: 70 }, date: today, weekStart: key(monday), foods,
    week: [0, 1, 2, 3, 4, 5, 6].map((i) => (i < weekday ? [2050, 2310, 1890, 2140, 2420, 1980][i] : i === weekday ? 1340 : 0)),
    entries: [entry('e1', 'breakfast', foods[0]), entry('e2', 'lunch', foods[1]), entry('e3', 'lunch', foods[3]), entry('e4', 'snack', foods[2])],
  };
  const hydration = {
    target: 2500, sizes: [250, 500], remind: 60, today: 1500, canUndo: true, weekStart: key(monday),
    week: [0, 1, 2, 3, 4, 5, 6].map((i) => (i < weekday ? [2500, 2250, 2750, 1750, 2500, 2000][i] : i === weekday ? 1500 : 0)),
  };
  // The owner's own cards (custom.js): in the catalog's "My cards" until added to a page.
  const ago = (n) => key(day(-n));
  const custom = [
    { id: 'demo-reading', name: say('Reading', 'Kitap'), view: 'progress', goal: 30, unit: say('pages', 'sayfa'), step: 10, days: Object.fromEntries([[0, 20], [1, 30], [2, 15], [3, 35], [5, 30]].map(([n, v]) => [ago(n), v])) },
    { id: 'demo-workout', name: say('Workout', 'Spor'), view: 'streak', days: Object.fromEntries([0, 1, 2, 4, 5, 6, 8, 9, 11, 12, 13, 15].map((n) => [ago(n), 1])) },
    { id: 'demo-weight', name: say('Weight', 'Kilo'), view: 'chart', unit: 'kg', days: Object.fromEntries([[0, 78.4], [2, 78.9], [5, 79.1], [8, 79.6], [12, 79.4], [16, 80.2], [21, 80.5], [27, 81]].map(([n, v]) => [ago(n), v])) },
    { id: 'demo-holiday', name: say('Holiday', 'Tatil'), view: 'countdown', date: ago(-38), days: {} },
    { id: 'demo-cat', name: say('Cat', 'Kedi'), view: 'terminal', command: 'type cat.txt', every: 0, fit: 'art', cols: 2, blocks: 2, allowed: true, days: {} },
    { id: 'demo-rain', name: say('Rain', 'Yağmur'), view: 'animation', fit: 'rain', cols: 2, blocks: 2, days: {} },
    { id: 'demo-log', name: say('Server log', 'Sunucu günlüğü'), view: 'terminal', command: 'ssh home tail -f /var/log/syslog', every: 0, fit: 'log', cols: 2, blocks: 2, allowed: false, days: {} },
  ];
  // A card the assistant built runs from the host's address for cards; the demo has one only where something
  // serves its files (the page tests' server and the pictures: window.vertiCards).
  if (window.vertiCards) custom.push({ id: 'timer', name: say('Focus timer', 'Odak sayacı'), view: 'app', cols: 2, blocks: 2, version: '1', data: { day: new Date().toDateString(), count: 3 }, days: {} });
  const customCards = () => post('customCards', { items: custom });
  const stats = () => ({
    machine: 'DESKTOP', cpu: 12 + Math.round(Math.random() * 10), cpuTemp: null, gpu: { name: 'RTX 4070 Ti', load: 8 + Math.round(Math.random() * 6), temp: 47 },
    ram: { usedGb: 14.2, totalGb: 31.8 },
    disks: [{ name: 'C:', usedGb: 312, totalGb: 466 }, { name: 'D:', usedGb: 845, totalGb: 932 }],
    processes: [{ name: 'brave', cpu: 4.2 }, { name: 'Code', cpu: 2.9 }, { name: 'Verti', cpu: 0.6 }, { name: 'explorer', cpu: 0.4 }, { name: 'Spotify', cpu: 0.3 }, { name: 'Discord', cpu: 0.2 }, { name: 'steam', cpu: 0.1 }, { name: 'dwm', cpu: 0.1 }],
  });
  const server = {
    address: '192.168.1.20', online: true, error: null, machine: 'homeserver', uptime: '25 days, 3:22:11', cpu: 6, cpuTemp: 48,
    ram: { usedGb: 3.1, totalGb: 8 }, disks: [{ name: '/', usedGb: 41, totalGb: 120 }, { name: '/media', usedGb: 2100, totalGb: 3700 }],
    containers: [{ name: 'jellyfin', status: 'running', cpu: 2.1 }, { name: 'immich', status: 'running', cpu: 1.2 }, { name: 'pihole', status: 'running', cpu: 0.3 }, { name: 'nextcloud', status: 'running', cpu: 0.3 }, { name: 'home-assistant', status: 'running', cpu: 0.2 }, { name: 'vaultwarden', status: 'running', cpu: 0.1 }, { name: 'syncthing', status: 'running', cpu: 0.1 }, { name: 'backup', status: 'exited', cpu: 0 }],
  };
  const media = {
    app: 'YouTube Music', title: 'Weightless', artist: 'Marconi Union', playing: true, canPlayPause: true, canSeek: true, canNext: true, canPrevious: true,
    canRepeat: true, repeat: 'none', canShuffle: true, shuffle: false, volume: 0.6, positionMs: 95_000, durationMs: 480_000, updatedAt: new Date().toISOString(), art: null,
  };
  const hour = new Date().getHours();
  const settings = {
    language: tr ? 'tr' : 'en', theme: query.get('theme') ?? 'cream', customThemes: [], emberAtNight: false, night: hour < 7 || hour >= 19,
    sun: { rise: '07:00', set: '19:00', located: false }, followReducedMotion: true, pauseWhenFullscreen: true, scale: 1,
    backgroundImage: '', backgroundOn: false, backgroundWallpaper: false, background: null, backgroundTransparency: 100, cardTransparency: 15,
    headingFont: 'Space Grotesk', textFont: 'Inter', clockFont: 'Space Grotesk', dateFont: 'Inter', clock24: true, dateFormat: 'long',
    snapCards: false, eventRemind: 10, birthDate: '1999-05-14', place: null, setupDone: true, hotkey: 'Win + Shift + D', hotkeyModifiers: 12, hotkeyKey: 0x44,
    monitor: 'demo', monitors: [{ device: 'demo', text: `${innerWidth}×${innerHeight}` }], insets: { top: 0, right: 0, bottom: 0, left: 0 },
    animations: !query.has('still'), userName: query.get('name') ?? 'Berkay', monitorDevice: 'demo', serverAddress: server.address, serverPassword: false,
    photoFolders: [], musicFolders: [], startWithWindows: false,
  };
  let layout = null;

  const answers = {
    ready: () => { customCards(); post('settings', settings); post('mode', { edit: false, attach: 'demo' }); post('layout', { saved: layout }); post('stats', stats()); post('media', media); post('server', server); },
    saveSettings: (patch) => { Object.assign(settings, patch); post('settings', settings); },
    setEditMode: ({ edit }) => post('mode', { edit, attach: 'demo' }),
    saveLayout: (saved) => { layout = saved; },
    getEvents: ({ from, to }) => post('events', { from, to, items: events.filter((e) => e.date >= from && e.date <= to) }),
    findEvents: ({ id, from, to }) => post('foundEvents', { id, items: events.filter((e) => e.date >= from && e.date <= to) }),
    getTodos: () => post('todos', { items: todos }),
    getPlans: () => post('plans', { items: plans }),
    getHydration: () => post('hydration', hydration),
    getCustomCards: customCards,
    // No command runs in the demo: an allowed card gets a sample of what one would write.
    showCommands: ({ ids }) => ids.filter((id) => custom.find((c) => c.id === id)?.allowed).forEach((id) => post('commandOutput', {
      id, running: true, exit: null,
      text: id === 'demo-cat' ? ' /\\_/\\\n( o.o )\n > ^ <' : Array.from({ length: 12 }, (_, i) => `Dec 22 14:${String(10 + i).padStart(2, '0')}:07 home systemd[1]: Started backup.service ${i + 1}`).join('\n'),
    })),
    allowCommand: ({ id }) => { custom.find((c) => c.id === id).allowed = true; customCards(); answers.showCommands({ ids: custom.map((c) => c.id) }); },
    saveCustomCard: (card) => {
      const old = custom.find((c) => c.id === card.id);
      if (old) Object.assign(old, card);
      else custom.push({ ...card, days: {} });
      customCards();
    },
    deleteCustomCard: ({ id }) => { custom.splice(custom.findIndex((c) => c.id === id) >>> 0, 1); customCards(); },
    logCustom: ({ id, date, value }) => {
      const card = custom.find((c) => c.id === id);
      if (card && value) card.days[date] = value;
      else if (card) delete card.days[date];
      customCards();
    },
    getSubscriptions: () => post('subscriptions', { items: subscriptions }),
    getFinance: () => post('finance', finance),
    getFinanceHistory: ({ id, days }) => {
      const price = finance.items.find((i) => i.id === id)?.price ?? 1;
      post('financeHistory', { id, days, points: Array.from({ length: days }, (_, n) => ({ date: key(day(n - days + 1)), price: price * (0.9 + 0.1 * (n / days) + 0.02 * Math.sin(n / 3)) })) });
    },
    getDiet: () => post('diet', diet),
    getPhotos: () => post('photos', { folders: [], items: [] }),
    getMusic: () => post('music', { folders: [], scanning: false, tracks: [] }),
    getYoutube: () => post('youtube', { configured: false, account: null, connected: false, connecting: false, busy: false, error: null, playlists: [] }),
    getGoogle: () => post('google', { configured: false, accounts: [], active: null, busy: false, signingIn: false, status: '', lastSync: null }),
  };
  window.chrome = {
    webview: {
      addEventListener: (type, fn) => type === 'message' && listeners.push(fn),
      postMessage: ({ type, data }) => answers[type]?.(data ?? {}),
    },
  };
  setInterval(() => post('stats', stats()), 2000);
  // From the console or a capture script: any host message, e.g. vertiDemo.post('layout', { saved: … }).
  window.vertiDemo = { post };
}
