// Custom theme editor (Settings → Appearance, a theme of the owner's): a color per theme token, previewed live, with a note
// when a text color falls under the 4.5:1 contrast the themes keep.
import { themes, applyTheme } from './themes.js';
import { t, num } from './i18n.js';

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
 * Builds the color inputs for the custom theme `current()` (its id). `onSave(tokens)` runs when a color is picked
 * (input change), not while dragging.
 */
export function initThemeEditor({ onSave, current }) {
  const box = document.getElementById('swatches');
  for (const token of Object.keys(LABELS)) {
    const label = document.createElement('label');
    label.className = 'swatch';
    const input = Object.assign(document.createElement('input'), { type: 'color' });
    input.dataset.token = token;
    input.addEventListener('input', () => {
      themes[current()] = read();
      applyTheme(current());
      note(themes[current()]);
    });
    input.addEventListener('change', () => onSave(read()));
    label.append(input, LABELS[token]);
    box.append(label);
  }
}

function read() {
  const tokens = {};
  for (const input of document.querySelectorAll('#swatches input')) tokens[input.dataset.token] = input.value.toUpperCase();
  return tokens;
}

function note(tokens) {
  const low = PAIRS.map(([fg, bg, what]) => [what, contrast(tokens[fg], tokens[bg])]).filter(([, r]) => r < 4.5);
  document.getElementById('contrastNote').textContent = low.length
    ? t('Hard to read (under 4.5:1): {0}.', low.map(([what, r]) => `${what} ${num(r)}:1`).join(', '))
    : t('All text colors are easy to read.');
}

/** Fills the editor with the custom theme's colors. */
export function showThemeEditor(tokens) {
  for (const input of document.querySelectorAll('#swatches input')) input.value = tokens[input.dataset.token].toLowerCase();
  note(tokens);
}
