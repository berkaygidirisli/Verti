// Photo album: a slideshow of the chosen folders (listed by the host, Services/PhotoLibrary.cs), shuffled, one photo
// every INTERVAL. The next photo loads and decodes on the hidden layer first, then the layers crossfade.
import * as bridge from '../bridge.js';
import { t as tx } from '../i18n.js';

const INTERVAL = 30_000;
const $ = (id) => document.getElementById(id);

let items = [];
let index = -1;
let timer = null;
let front = 0; // which of the two layers is showing

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function render(folders) {
  const has = items.length > 0;
  $('photoFrame').hidden = !has;
  $('photoEmpty').hidden = has;
  $('photoEmpty').textContent = tx(!folders.length ? 'No photos yet. Add a folder in Settings → Cards.' : 'No photos in these folders.');
  if (!has) $('photoCount').textContent = '';
}

let showing = 0; // bumped per step, so a slow photo can't replace a newer one after fast clicks

/** Moves `dir` photos on (1 next, -1 previous); a file that won't load (deleted, broken) is skipped. */
async function step(dir = 1, tries = 0) {
  if (!items.length || tries >= Math.min(items.length, 5)) return;
  index += dir;
  if (index >= items.length) {
    index = 0;
    bridge.isHosted && bridge.send('getPhotos'); // a full round: pick up photos added or removed meanwhile
  }
  if (index < 0) index = items.length - 1;
  const id = ++showing;
  const layers = document.querySelectorAll('.photo-layer');
  const back = layers[1 - front];
  const img = back.querySelector('img');
  img.src = items[index];
  try {
    await img.decode();
  } catch {
    if (id === showing) step(dir, tries + 1);
    return;
  }
  if (id !== showing) return;
  // A photo fills the card when that crops at most a quarter of it; one shaped unlike the card (a wide photo in a
  // tall card, or the other way round) is shown whole, over a blurred, zoomed copy of itself.
  const frame = back.parentElement;
  const ratio = (img.naturalWidth / img.naturalHeight) / (frame.clientWidth / frame.clientHeight);
  const whole = Math.min(ratio, 1 / ratio) < 0.75;
  back.classList.toggle('whole', whole);
  back.querySelector('.photo-blur').style.backgroundImage = whole ? `url("${img.src}")` : '';
  back.classList.add('on');
  layers[front].classList.remove('on');
  front = 1 - front;
  $('photoCount').textContent = `${index + 1} / ${items.length}`;
}

function restartTimer() {
  clearInterval(timer);
  timer = setInterval(step, INTERVAL);
}

function setPhotos({ folders, items: urls }) {
  const current = items[index];
  const have = new Set(items);
  const same = urls.length === items.length && urls.every((u) => have.has(u));
  if (same && items.length) return; // the re-list after a full round found no change: keep the order and position
  items = shuffle(urls);
  index = items.indexOf(current); // the photo on screen stays, if it's still in the folder
  render(folders);
  clearInterval(timer);
  if (!items.length) return;
  if (index < 0) step();
  else $('photoCount').textContent = `${index + 1} / ${items.length}`;
  restartTimer();
}

/** While a fullscreen app runs (host message "paused"), the slideshow holds; it moves on again after. */
export function pausePhotos(paused) {
  clearInterval(timer);
  if (!paused && items.length) restartTimer();
}

export function initPhotos() {
  // A button press starts the 30 s over, so the chosen photo stays a while.
  $('photoPrev').addEventListener('click', () => { step(-1); restartTimer(); });
  $('photoNext').addEventListener('click', () => { step(1); restartTimer(); });
  if (bridge.isHosted) {
    bridge.on('photos', setPhotos);
    bridge.send('getPhotos');
    return;
  }
  // Browser preview: stand-in pictures in theme colors.
  const svg = (a, b, w = 800, h = 500) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${a}"/><circle cx="${w * 0.6}" cy="${h * 0.4}" r="120" fill="${b}"/></svg>`)}`;
  const css = getComputedStyle(document.documentElement);
  const t = (n) => css.getPropertyValue(`--${n}`).trim();
  setPhotos({ folders: ['[folder]'], items: [svg(t('soft'), t('accent')), svg(t('track'), t('muted')), svg(t('line'), t('accent'), 500, 800)] });
}
