// An in-page colour picker: a saturation/brightness square, a hue bar and a hex field. It replaces
// <input type="color">, whose picker Chromium opens in a popup window of its own: while Verti is wallpaper that window
// sits behind the desktop icons' layer, so every press on it reached the page underneath and nothing could be picked.
// Everything here is ordinary page content, so the host's forwarded presses and drags work on it.
import { t } from './i18n.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const HEX = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i;

/** '#RRGGBB' (or '#RGB', with or without '#') → [h 0–360, s 0–1, v 0–1]; null when it isn't a colour. */
export function hexToHsv(hex) {
  const m = HEX.exec(hex.trim());
  if (!m) return null;
  const full = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  return [h, max ? d / max : 0, max];
}

/** [h, s, v] → '#RRGGBB'. */
export function hsvToHex([h, s, v]) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * clamp(Math.min(k, 4 - k), 0, 1)));
  };
  return '#' + [f(5), f(3), f(1)].map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/**
 * Builds a picker in `box`. `onInput(hex)` runs while the colour changes (dragging, typing), `onChange(hex)` once it
 * is picked (press released, hex field confirmed, arrow key). Returns { set(hex) } to show a colour without events.
 */
export function createColorPicker(box, { onInput, onChange }) {
  box.classList.add('color-picker');
  box.innerHTML = `
    <div class="cp-sv" role="slider" tabindex="0"><span class="cp-knob"></span></div>
    <div class="cp-hue" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="360"><span class="cp-knob"></span></div>
    <div class="cp-row">
      <span class="cp-preview"></span>
      <label class="cp-hex-label">${t('Hex')} <input class="text-input cp-hex" maxlength="7" spellcheck="false" autocomplete="off"></label>
    </div>`;
  const sv = box.querySelector('.cp-sv');
  const hue = box.querySelector('.cp-hue');
  const hexField = box.querySelector('.cp-hex');
  const preview = box.querySelector('.cp-preview');
  sv.setAttribute('aria-label', t('Saturation and brightness'));
  hue.setAttribute('aria-label', t('Hue'));
  let hsv = [0, 0, 0];
  let picked = '';

  function draw(fromField = false) {
    const hex = hsvToHex(hsv);
    sv.style.setProperty('--hue', hsvToHex([hsv[0], 1, 1]));
    sv.style.setProperty('--x', `${hsv[1] * 100}%`);
    sv.style.setProperty('--y', `${(1 - hsv[2]) * 100}%`);
    sv.setAttribute('aria-valuetext', hex);
    hue.style.setProperty('--x', `${(hsv[0] / 360) * 100}%`);
    hue.setAttribute('aria-valuenow', String(Math.round(hsv[0])));
    preview.style.background = hex;
    if (!fromField) hexField.value = hex;
    return hex;
  }
  const changed = (fromField) => onInput(draw(fromField));
  function done() {
    const hex = hsvToHex(hsv);
    if (hex !== picked) { picked = hex; onChange(hex); }
  }

  // Drags: the pointer is captured, so moving off the square or bar keeps steering it.
  function drag(el, move) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.focus();
      try { el.setPointerCapture(e.pointerId); } catch { /* a pointer that is already gone */ }
      const at = (ev) => {
        const r = el.getBoundingClientRect();
        move(clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1));
        changed();
      };
      at(e);
      const up = () => {
        el.removeEventListener('pointermove', at);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        done();
      };
      el.addEventListener('pointermove', at);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
  }
  drag(sv, (x, y) => { hsv = [hsv[0], x, 1 - y]; });
  drag(hue, (x) => { hsv = [x * 360, hsv[1], hsv[2]]; });

  // Arrow keys: 1% a step (10% with Shift), and the hue by 1° (10°).
  function keys(el, step) {
    el.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (!d) return;
      e.preventDefault();
      step(d.map((n) => n * (e.shiftKey ? 10 : 1)));
      changed();
      done();
    });
  }
  keys(sv, ([dx, dy]) => { hsv = [hsv[0], clamp(hsv[1] + dx / 100, 0, 1), clamp(hsv[2] + dy / 100, 0, 1)]; });
  keys(hue, ([dx, dy]) => { hsv = [(hsv[0] + dx + dy + 360) % 360, hsv[1], hsv[2]]; });

  hexField.addEventListener('input', () => {
    const next = hexToHsv(hexField.value);
    if (!next) return;
    hsv = keepHue(next);
    changed(true);
  });
  hexField.addEventListener('change', () => { draw(); done(); });
  hexField.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); draw(); done(); } });

  // A grey or black has no hue of its own: keep the bar where it was instead of jumping to red.
  const keepHue = (next) => (next[1] === 0 || next[2] === 0 ? [hsv[0], next[1], next[2]] : next);

  return {
    set(hex) {
      const next = hexToHsv(hex);
      if (!next) return;
      hsv = keepHue(next);
      picked = hsvToHex(hsv);
      draw();
    },
  };
}
