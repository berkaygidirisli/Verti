// Custom theme editor (Settings → Appearance, a theme of the owner's): a color per theme token, previewed live, with a note
// when a text color falls under the 4.5:1 contrast the themes keep.
import { themes, applyTheme } from './themes.js';
import { t, num } from './i18n.js';
import { createColorPicker } from './color-picker.js';

const LABELS = Object.fromEntries(Object.entries({
  bg: 'Background', card: 'Cards', line: 'Lines', text: 'Text', muted: 'Muted text', accent: 'Accent',
  'on-accent': 'On accent', track: 'Bar track', soft: 'Soft fill', clock: 'Clock',
}).map(([k, v]) => [k, t(v)]));
// [foreground, background, what it is]
const PAIRS = [
  ['text', 'bg', 'Text on background'], ['text', 'card', 'Text on cards'],
  ['muted', 'bg', 'Muted text on background'], ['muted', 'card', 'Muted text on cards'],
  ['on-accent', 'accent', 'Text on accent'], ['accent', 'card', 'Accent on cards'], ['clock', 'bg', 'Clock on background'],
].map(([fg, bg, what]) => [fg, bg, t(what)]);

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Builds a swatch per token and the colour picker below them (js/color-picker.js; Chromium's own picker can't be used on
 * the wallpaper). A swatch opens the picker for its token; pressing it again closes it. `onSave(tokens)` runs when a
 * colour is picked (press released, hex confirmed), not while dragging.
 */
export function initThemeEditor({ onSave, current }) {
  const box = document.getElementById('swatches');
  const pickerBox = document.getElementById('colorPicker');
  let open = null; // the swatch the picker is editing
  const picker = createColorPicker(pickerBox, {
    onInput: (hex) => {
      if (!open) return;
      show(open, hex);
      themes[current()] = read();
      applyTheme(current());
      note(themes[current()]);
    },
    onChange: () => onSave(read()),
  });
  for (const token of Object.keys(LABELS)) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'swatch';
    swatch.dataset.token = token;
    swatch.setAttribute('aria-expanded', 'false');
    swatch.append(Object.assign(document.createElement('span'), { className: 'swatch-color' }), LABELS[token]);
    swatch.addEventListener('click', () => (open === swatch ? closePicker() : openPicker(swatch)));
    box.append(swatch);
  }
  function openPicker(swatch) {
    open?.setAttribute('aria-expanded', 'false');
    open = swatch;
    swatch.setAttribute('aria-expanded', 'true');
    pickerBox.setAttribute('aria-label', t('Color: {0}', LABELS[swatch.dataset.token]));
    picker.set(swatch.value);
    pickerBox.hidden = false;
  }
  function closePicker() {
    open?.setAttribute('aria-expanded', 'false');
    open = null;
    pickerBox.hidden = true;
  }
  pickerBox.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !open) return;
    e.stopPropagation(); // closes the picker, not Settings
    const swatch = open;
    closePicker();
    swatch.focus();
  });
  hideThemePicker = closePicker;
}

let hideThemePicker = () => {};

function show(swatch, hex) {
  swatch.value = hex;
  swatch.style.setProperty('--swatch', hex);
}

function read() {
  const tokens = {};
  for (const swatch of document.querySelectorAll('#swatches .swatch')) tokens[swatch.dataset.token] = swatch.value.toUpperCase();
  return tokens;
}

function note(tokens) {
  const low = PAIRS.map(([fg, bg, what]) => [what, contrast(tokens[fg], tokens[bg])]).filter(([, r]) => r < 4.5);
  document.getElementById('contrastNote').textContent = low.length
    ? t('Hard to read (under 4.5:1): {0}.', low.map(([what, r]) => `${what} ${num(r)}:1`).join(', '))
    : t('All text colors are easy to read.');
}

/**
 * Fills the editor with the custom theme `id`'s colors. The picker stays open while it is the same theme (settings come
 * back after each save) and closes for another one.
 */
let shownId = null;
export function showThemeEditor(tokens, id) {
  if (id !== shownId) hideThemePicker();
  shownId = id;
  for (const swatch of document.querySelectorAll('#swatches .swatch')) show(swatch, tokens[swatch.dataset.token].toUpperCase());
  note(tokens);
}
