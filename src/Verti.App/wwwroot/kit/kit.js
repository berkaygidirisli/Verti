// The card kit: what a card the assistant built gets instead of the page. It runs inside the box (box.html, in a
// sandboxed frame), loads the card's own files and gives the card one object, `verti`. Everything a card knows of
// the outside comes through it, as messages from Verti's page (js/box.js), and everything it wants goes the same
// way, as a request the page checks.
//
// A card is a module, card.js, with an optional card.css beside it:
//   export default function start(verti) { verti.root.textContent = 'Hello'; }
// verti.root   the card's room, under its name (an element; kit.css has the classes that look like Verti)
// verti.lang   'en' or 'tr';  verti.size  { cols, blocks, width, height } now;  verti.still  true while animations rest
// verti.data   what the card saved before (any JSON, null at first);  verti.save(data) keeps it (up to 100,000 chars)
// verti.on(what, fn)  'size', 'still', 'theme' or 'lang' changed
// verti.frame(fn)     calls fn(ms since the last call) before each picture, and rests while `still` or off screen
const id = new URLSearchParams(location.search).get('card') ?? '';
const say = (type, more = {}) => parent.postMessage({ verti: 'card', type, ...more }, '*');
const listeners = { size: [], still: [], theme: [], lang: [] };
const tell = (what) => listeners[what].forEach((fn) => { try { fn(verti[what]); } catch (e) { failed(e); } });
let stopped = false;
function failed(e) {
  if (stopped) return;
  stopped = true;
  say('failed', { message: String(e?.message ?? e).slice(0, 200) });
}
addEventListener('error', (e) => failed(e.error ?? e.message));
addEventListener('unhandledrejection', (e) => failed(e.reason));

const loops = new Set();
let last = 0;
function loop(now) {
  const ms = last ? Math.min(now - last, 100) : 16;
  last = now;
  if (!verti.still) for (const fn of loops) { try { fn(ms); } catch (e) { loops.delete(fn); failed(e); } }
  if (loops.size && !stopped) requestAnimationFrame(loop); else last = 0;
}

const verti = {
  root: document.getElementById('card'),
  lang: 'en',
  size: { cols: 1, blocks: 1, width: innerWidth, height: innerHeight },
  still: false,
  theme: {},
  data: null,
  save(data) {
    const text = JSON.stringify(data ?? null);
    if (text.length > 100_000) throw new Error('A card can keep up to 100,000 characters.');
    verti.data = JSON.parse(text);
    say('save', { data: text });
  },
  on(what, fn) {
    if (!listeners[what]) throw new Error(`verti.on: there is no "${what}".`);
    listeners[what].push(fn);
  },
  frame(fn) {
    loops.add(fn);
    if (loops.size === 1) requestAnimationFrame(loop);
    return () => loops.delete(fn);
  },
};

// A list fades at its foot while more is below.
function fades() {
  for (const el of document.querySelectorAll('.list')) el.classList.toggle('more-below', el.scrollHeight - el.scrollTop - el.clientHeight > 2);
}
addEventListener('scroll', fades, true);
new MutationObserver(fades).observe(verti.root, { childList: true, subtree: true, characterData: true });

let hovered = [];
let started = false;
/** What the page says: the first `show` starts the card. Only the page (the frame's parent) is listened to. */
addEventListener('message', (e) => {
  if (e.source !== parent || e.data?.verti !== 'page') return;
  const m = e.data;
  if (m.type === 'show') {
    for (const [name, value] of Object.entries(m.theme ?? {})) document.documentElement.style.setProperty(`--${name}`, value);
    const changed = { theme: started && JSON.stringify(m.theme) !== JSON.stringify(verti.theme), lang: started && m.lang !== verti.lang,
      size: started && (m.cols !== verti.size.cols || m.blocks !== verti.size.blocks), still: started && m.still !== verti.still };
    Object.assign(verti, { theme: m.theme ?? {}, lang: m.lang === 'tr' ? 'tr' : 'en', still: m.still === true });
    Object.assign(verti.size, { cols: m.cols, blocks: m.blocks, width: innerWidth, height: innerHeight });
    document.documentElement.lang = verti.lang;
    document.documentElement.style.colorScheme = m.scheme === 'dark' ? 'dark' : 'light';
    document.documentElement.classList.toggle('still', verti.still);
    Object.assign(document.documentElement.dataset, { cols: m.cols, blocks: m.blocks });
    if (!started) { started = true; verti.data = m.data ?? null; start(); }
    for (const what of Object.keys(changed)) if (changed[what]) tell(what);
  }
  // As wallpaper the cursor is really over the desktop's icons, so the page passes on where it is and the wheel:
  // .hovered stands in for :hover, and the list under the wheel scrolls.
  if (m.type === 'pointer') {
    const now = [];
    for (let el = m.at && document.elementFromPoint(m.at.x, m.at.y); el; el = el.parentElement) now.push(el);
    for (const el of hovered) if (!now.includes(el)) el.classList.remove('hovered');
    for (const el of now) el.classList.add('hovered');
    hovered = now;
  }
  if (m.type === 'wheel') {
    let el = document.elementFromPoint(m.x, m.y);
    while (el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    el?.scrollBy({ top: m.dy, behavior: 'instant' });
  }
});
addEventListener('resize', () => {
  Object.assign(verti.size, { width: innerWidth, height: innerHeight });
  say('width', { width: innerWidth });
  if (started) tell('size');
  fades();
});
// The host passes the keys on while a text field has the focus (the wallpaper never has the keyboard).
const typing = (el) => el?.matches?.('input:not([type=button], [type=checkbox], [type=radio], [type=range]), textarea, [contenteditable]') ?? false;
addEventListener('focusin', (e) => typing(e.target) && say('typing', { on: true }));
addEventListener('focusout', (e) => typing(e.target) && say('typing', { on: false }));

async function start() {
  try {
    if (!/^[a-z0-9-]{1,40}$/.test(id)) throw new Error('No card.');
    const style = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `../card/${id}/card.css${location.hash.replace('#', '?v=')}` });
    document.head.append(style);
    const card = await import(`../card/${id}/card.js${location.hash.replace('#', '?v=')}`);
    if (typeof card.default !== 'function') throw new Error('card.js has no default function.');
    await card.default(verti);
    fades();
    say('started');
  } catch (e) { failed(e); }
}
say('hello', { width: innerWidth });
