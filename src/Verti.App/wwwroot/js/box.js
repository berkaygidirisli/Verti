// The box: where a card the assistant built runs (a custom card with view `app`). The card is code, so it gets no
// part of this page: it runs in a sandboxed frame (no origin, storage or way to this page; kit/box.html's policy
// stops everything it could load or send), from the host's own address for cards. All it has is the card kit
// (kit/kit.js), which talks to this file in messages. What a card says is checked here like anything from outside:
// only its own frame is listened to, and it can ask for exactly what is below.
import * as bridge from './bridge.js';
import { t } from './i18n.js';

/** Where the box and the cards' files are served: the host's address for them (the page tests serve them themselves). */
const BASE = window.vertiCards ?? 'https://cards.verti.local/';
const THEME = ['bg', 'card', 'line', 'text', 'muted', 'accent', 'on-accent', 'track', 'soft', 'meter', 'font-body', 'font-display'];
export const MAX_DATA = 100_000;
const START_MS = 8000;

const boxes = new Set(); // { id, card, frame, fail, version, data, onSave, sent, width, timer, saving, started }
const stillNow = () => document.hidden || ['no-anim', 'paused'].some((c) => document.body.classList.contains(c))
  || (document.body.classList.contains('follow-rm') && matchMedia('(prefers-reduced-motion: reduce)').matches);

/** Tells a box how things are now (theme, language, its card's size, whether animations rest), if that changed. */
function tell(box) {
  if (!box.hello) return;
  const style = getComputedStyle(document.documentElement);
  const show = {
    verti: 'page', type: 'show', lang: document.documentElement.lang === 'tr' ? 'tr' : 'en',
    theme: Object.fromEntries(THEME.map((name) => [name, style.getPropertyValue(`--${name}`).trim()])),
    cols: Number(box.card.dataset.cols) || 1, blocks: Number(box.card.dataset.blocks) || 1,
    still: stillNow() || box.card.hidden,
    scheme: style.colorScheme === 'dark' ? 'dark' : 'light', // a frame is see-through only where it has the page's
  };
  const text = JSON.stringify(show);
  if (text === box.sent) return;
  const first = !box.sent;
  box.sent = text;
  box.frame.contentWindow?.postMessage(first ? { ...show, data: box.data } : show, '*');
}
const tellAll = () => boxes.forEach(tell);

function stop(box, text, detail = '') {
  clearTimeout(box.timer);
  box.frame.hidden = true;
  box.fail.hidden = false;
  box.fail.querySelector('p').textContent = text;
  box.fail.querySelector('small').textContent = detail;
  box.onState?.('failed', detail || text);
}

/** Starts a box's card, or puts it away: a card runs while it is on a page (any page), never from the catalog. */
function load(box) {
  clearTimeout(box.timer);
  box.loaded = box.wanted();
  if (!box.loaded) {
    box.frame.classList.remove('on');
    box.frame.removeAttribute('src');
    box.frame.replaceWith(box.frame); // out and in again: the frame's page ends
    return;
  }
  Object.assign(box, { hello: false, started: false, sent: '' });
  box.fail.hidden = true;
  box.frame.hidden = false;
  box.frame.classList.remove('on');
  box.frame.src = `${BASE}kit/box.html?card=${encodeURIComponent(box.id)}&at=${Date.now()}#${encodeURIComponent(box.version)}`;
  box.timer = setTimeout(() => stop(box, t("This card didn't start.")), START_MS);
}

/**
 * Puts a card's box into `body` (the card's room under its name). `item`: the recipe (id, name, version, data).
 * `onSave(text)`: the card keeps its data (JSON text, already checked). `wanted()`: whether the card is on a page now.
 */
export function mountBox(card, body, item, onSave, wanted) {
  const frame = document.createElement('iframe');
  frame.className = 'box';
  frame.setAttribute('sandbox', 'allow-scripts'); // scripts, and nothing else: no origin, forms, popups or downloads
  frame.title = item.name;
  const fail = document.createElement('div');
  fail.className = 'box-fail';
  fail.hidden = true;
  fail.innerHTML = '<p class="muted"></p><small class="muted"></small><button type="button" class="btn small"></button>';
  fail.querySelector('button').textContent = t('Try again');
  const box = { id: item.id, card, frame, fail, version: item.version ?? '', data: item.data ?? null, onSave, wanted };
  fail.querySelector('button').addEventListener('click', () => load(box));
  body.replaceChildren(frame, fail);
  boxes.add(box);
  new MutationObserver(() => tell(box)).observe(card, { attributes: true, attributeFilter: ['hidden', 'data-cols', 'data-blocks'] });
  load(box);
  return box;
}

/** The recipe changed: a new name, and new code starts the card afresh. */
export function updateBox(box, item) {
  box.frame.title = item.name;
  box.data = item.data ?? box.data;
  if ((item.version ?? '') === box.version) return;
  box.version = item.version ?? '';
  load(box);
}

export function unmountBox(box) {
  clearTimeout(box.timer);
  clearTimeout(box.saving);
  boxes.delete(box);
  box.frame.remove();
}

// What a card says. `e.source` is its frame's window, which nothing else can be: a card can't speak as another.
addEventListener('message', (e) => {
  const box = [...boxes].find((b) => b.frame.contentWindow === e.source);
  const m = e.data;
  if (!box || m?.verti !== 'card') return;
  if (m.type === 'hello' || m.type === 'width') box.width = Number(m.width) > 0 ? Number(m.width) : 0;
  if (m.type === 'hello') { box.hello = true; box.sent = ''; tell(box); }
  if (m.type === 'started') { box.started = true; clearTimeout(box.timer); box.frame.classList.add('on'); box.onState?.('started'); }
  if (m.type === 'failed') stop(box, t('This card stopped.'), typeof m.message === 'string' ? m.message.slice(0, 200) : '');
  if (m.type === 'typing' && bridge.isHosted) bridge.send('keyboard', { active: m.on === true && document.activeElement === box.frame });
  // Its data: JSON text within the limit, and at most one save a second reaches the host (the last one wins).
  if (m.type === 'save' && box.onSave && typeof m.data === 'string' && m.data.length <= MAX_DATA) {
    try { box.data = JSON.parse(m.data); } catch { return; }
    box.pending = m.data;
    box.saving ??= setTimeout(() => { box.saving = null; box.onSave(box.pending); }, 1000);
  }
});

// A card put on a page starts; one taken off (back to the catalog) ends.
document.addEventListener('verti-layout', () => boxes.forEach((box) => box.wanted() !== box.loaded && load(box)));

// The page's own changes a card follows: the theme and fonts (set on <html>), animations and the pause (on <body>).
new MutationObserver(tellAll).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme', 'lang'] });
new MutationObserver(tellAll).observe(document.body, { attributes: true, attributeFilter: ['class'] });
document.addEventListener('visibilitychange', tellAll);

/** A point of the page (CSS px) in a box's own px: the card is zoomed, and the frame's contents with it. */
function inside(box, x, y) {
  const r = box.frame.getBoundingClientRect();
  const k = box.width ? box.width / r.width : 1;
  return { x: (x - r.left) * k, y: (y - r.top) * k, k };
}
const boxOf = (el) => [...boxes].find((b) => b.frame === el);
let over = null;
/** As wallpaper: where the pointer is (page px; null = gone). The box under it gets it, the one it left is told so. */
export function boxPointer(el, x, y) {
  const box = boxOf(el);
  if (over && over !== box) over.frame.contentWindow?.postMessage({ verti: 'page', type: 'pointer', at: null }, '*');
  over = box ?? null;
  if (!box) return;
  const at = inside(box, x, y);
  box.frame.contentWindow?.postMessage({ verti: 'page', type: 'pointer', at: { x: at.x, y: at.y } }, '*');
}
/** As wallpaper: the wheel over a box scrolls the list under it. True when `el` is a box. */
export function boxWheel(el, x, y, dy) {
  const box = boxOf(el);
  if (!box) return false;
  const at = inside(box, x, y);
  box.frame.contentWindow?.postMessage({ verti: 'page', type: 'wheel', x: at.x, y: at.y, dy }, '*');
  return true;
}
