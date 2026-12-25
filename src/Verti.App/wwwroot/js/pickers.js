// In-page dropdowns, date pickers and time pickers. They stand in for <select>, <input type="date"> and
// <input type="time">, whose popups Chromium opens in a window of its own: while Verti is wallpaper that window sits
// behind the desktop icons' layer (presses on it reach the page underneath), and it looks nothing like Verti's themes.
// The native control stays in the page, hidden, and keeps the value: code and forms read and set it as before, its
// 'input' and 'change' events fire as before, and a button next to it shows the value and opens the popup.
import { t, locale, time as clockTime } from './i18n.js';
import { isHosted } from './bridge.js';

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = (key) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key ?? '');
  return m ? new Date(+m[1], m[2] - 1, +m[3]) : null;
};
const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const CHEVRON = '<svg class="vp-chev" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_DATE = '<svg class="vp-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const ICON_TIME = '<svg class="vp-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const ARROW = (d) => `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const LEFT = ARROW('M10 3.5L5.5 8l4.5 4.5');
const RIGHT = ARROW('M6 3.5l4.5 4.5L6 12.5');

const syncs = new Set(); // every control's "show the value again"
const done = new WeakSet();
let current = null; // the open popup: { pop, trigger, close }

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/** Setting `value` (or `selectedIndex`) from code shows the new value on the button too. */
function watch(native, proto, props, sync) {
  for (const p of props) {
    const d = Object.getOwnPropertyDescriptor(proto, p);
    Object.defineProperty(native, p, {
      configurable: true,
      get() { return d.get.call(this); },
      set(v) { d.set.call(this, v); sync(); },
    });
  }
}

/** The control's name, from its aria-label or its label's own words (not the options a wrapping label holds). */
function nameOf(native) {
  if (native.getAttribute('aria-label')) return native.getAttribute('aria-label');
  const label = native.labels?.[0];
  if (!label) return '';
  const copy = label.cloneNode(true);
  for (const x of copy.querySelectorAll('select, input, button, .vp-trigger')) x.remove();
  return copy.textContent.replace(/\s+/g, ' ').trim();
}

function emit(native) {
  native.dispatchEvent(new Event('input', { bubbles: true }));
  native.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Hides the native control and puts the trigger button after it; returns the button. */
function makeTrigger(native, kind, inner) {
  const btn = el('button', `${native.className} vp-trigger vp-${kind}`.trim());
  btn.type = 'button';
  btn.innerHTML = inner;
  btn.setAttribute('aria-haspopup', kind === 'select' ? 'listbox' : 'dialog');
  btn.setAttribute('aria-expanded', 'false');
  native.after(btn);
  native.classList.add('vp-native');
  native.tabIndex = -1;
  native.setAttribute('aria-hidden', 'true');
  // A click on its label focuses the native control; the button takes over.
  native.addEventListener('focus', () => btn.focus());
  new MutationObserver(() => { btn.hidden = native.hidden; btn.disabled = native.disabled; })
    .observe(native, { attributes: true, attributeFilter: ['hidden', 'disabled'] });
  btn.hidden = native.hidden;
  btn.disabled = native.disabled;
  return btn;
}

// ---------- The popup ----------

function closeNow() {
  if (!current) return;
  const { pop, trigger, onClose } = current;
  current = null;
  trigger.setAttribute('aria-expanded', 'false');
  trigger.classList.remove('vp-open');
  onClose?.();
  pop.classList.remove('open');
  // Wait for the fade; with motion off (no-anim, reduced motion) there is none.
  const ms = Math.max(...getComputedStyle(pop).transitionDuration.split(',').map((s) => parseFloat(s) * (s.includes('ms') ? 1 : 1000)));
  const gone = () => { try { pop.hidePopover?.(); } catch { /* already gone */ } pop.remove(); };
  if (ms > 0) setTimeout(gone, ms); else gone();
}

/** Closes the open dropdown or picker, if any. `refocus` puts the focus back on its button. */
export function closePickers(refocus = false) {
  const trigger = current?.trigger;
  closeNow();
  if (refocus) trigger?.focus({ preventScroll: true });
}

/** Is a dropdown or picker open? (On the wallpaper a press anywhere then closes it.) */
export const pickerOpen = () => Boolean(current);

function place(pop, trigger) {
  const r = trigger.getBoundingClientRect();
  const margin = 8;
  pop.style.minWidth = `${Math.round(r.width)}px`;
  pop.style.maxHeight = '';
  const below = innerHeight - r.bottom - margin - 6;
  const above = r.top - margin - 6;
  const h = pop.offsetHeight;
  const up = h > below && above > below;
  const room = up ? above : below;
  if (h > room) pop.style.maxHeight = `${Math.max(120, room)}px`;
  const w = pop.offsetWidth;
  pop.style.left = `${Math.round(Math.min(Math.max(margin, r.left), innerWidth - w - margin))}px`;
  pop.style.top = `${Math.round(up ? r.top - 6 - Math.min(h, room) : r.bottom + 6)}px`;
  pop.classList.toggle('up', up);
}

/** Opens a popup under (or over) `trigger`; `build(pop)` fills it. Returns the popup. */
function openPop(trigger, kind, build, onClose) {
  closeNow();
  const pop = el('div', `vp-pop vp-pop-${kind}`);
  pop.setAttribute('popover', 'manual'); // the top layer: over cards, the Settings drawer and dialogs alike
  // Inside an open modal dialog only the dialog's own content can be used.
  (trigger.closest('dialog') ?? document.body).append(pop);
  build(pop);
  try { pop.showPopover?.(); } catch { /* no popover support: it is position: fixed anyway */ }
  place(pop, trigger);
  current = { pop, trigger, onClose };
  trigger.setAttribute('aria-expanded', 'true');
  trigger.classList.add('vp-open');
  void pop.offsetWidth; // start from the closed state, so the opening is animated
  pop.classList.add('open');
  return pop;
}

// A press outside, Escape, a scroll elsewhere, the window resizing or a dialog closing: the popup closes.
document.addEventListener('pointerdown', (e) => {
  if (current && !current.pop.contains(e.target) && !current.trigger.contains(e.target)) closeNow();
}, true);
document.addEventListener('keydown', (e) => {
  if (current && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePickers(true); }
}, true);
document.addEventListener('scroll', (e) => { if (current && !current.pop.contains(e.target)) closeNow(); }, true);
document.addEventListener('close', () => closeNow(), true);
document.addEventListener('focusin', (e) => {
  if (current && !current.pop.contains(e.target) && e.target !== current.trigger) closeNow();
});
addEventListener('resize', () => closeNow());
// Not on the wallpaper: there every press on the desktop takes the focus (Explorer's), the one on an option too, and
// the host passes the press on 60 ms later; a press elsewhere still closes it (pointerdown above).
addEventListener('blur', () => { if (!isHosted || document.body.classList.contains('editing')) closeNow(); });
// form.reset() changes values without the setters.
document.addEventListener('reset', () => setTimeout(() => syncs.forEach((s) => s())), true);

/** Arrow keys move the focus through `items` (inside `box`); Home and End jump to the ends. */
function arrowKeys(box, items, cols = 1) {
  box.addEventListener('keydown', (e) => {
    const list = items().filter((x) => !x.getAttribute('aria-disabled'));
    const i = list.indexOf(document.activeElement);
    const step = { ArrowDown: cols, ArrowUp: -cols, ArrowRight: cols > 1 ? 1 : 0, ArrowLeft: cols > 1 ? -1 : 0 }[e.key];
    let next = null;
    if (step) next = list[Math.min(list.length - 1, Math.max(0, i < 0 ? 0 : i + step))];
    else if (e.key === 'Home') next = list[0];
    else if (e.key === 'End') next = list.at(-1);
    if (!next) return;
    e.preventDefault();
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest' });
  });
}

/** Enter or Space on a role="option" or a grid cell picks it, as a click does. */
function pickKeys(box) {
  box.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="option"], [role="gridcell"]')) {
      e.preventDefault();
      e.target.click();
    }
  });
}

/** Scrolls `item` to the middle of its column, without animating. */
function centre(col, item) {
  if (item) col.scrollTop = item.offsetTop - col.clientHeight / 2 + item.offsetHeight / 2;
}

// ---------- Dropdown (select) ----------

function enhanceSelect(sel) {
  const btn = makeTrigger(sel, 'select', `<span class="vp-value"></span>${CHEVRON}`);
  const value = btn.querySelector('.vp-value');
  const fonts = sel.classList.contains('font-select');
  const sync = () => {
    // Every option sits in the button, invisibly, so the button is as wide as the longest (as a native select is).
    const opts = [...sel.options];
    value.replaceChildren(...opts.map((o) => {
      const s = el('span', o.selected ? 'on' : '', o.textContent);
      if (fonts) s.style.fontFamily = `"${o.value}"`;
      return s;
    }));
    if (!opts.length || sel.selectedIndex < 0) value.append(el('span', 'on', ''));
    const name = nameOf(sel);
    const shown = sel.selectedOptions[0]?.textContent ?? '';
    btn.setAttribute('aria-label', name ? `${name}: ${shown}` : shown);
  };
  watch(sel, HTMLSelectElement.prototype, ['value', 'selectedIndex'], sync);
  new MutationObserver(sync).observe(sel, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['selected', 'label'] });
  sel.addEventListener('change', sync);
  syncs.add(sync);
  sync();

  function open() {
    sync();
    let chosen = null;
    openPop(btn, 'select', (pop) => {
      const list = el('div', 'vp-list');
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', nameOf(sel));
      const add = (o, i) => {
        const item = el('div', 'vp-opt');
        item.setAttribute('role', 'option');
        item.tabIndex = -1;
        item.append(el('span', 'vp-opt-text', o.textContent));
        item.insertAdjacentHTML('beforeend', '<svg class="vp-check" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>');
        if (fonts) item.style.fontFamily = `"${o.value}"`;
        if (o.lang) item.lang = o.lang;
        item.setAttribute('aria-selected', String(i === sel.selectedIndex));
        if (o.disabled) item.setAttribute('aria-disabled', 'true');
        if (i === sel.selectedIndex) chosen = item;
        item.style.setProperty('--i', Math.min(i, 12));
        item.addEventListener('click', () => {
          if (o.disabled) return;
          const changed = sel.selectedIndex !== i;
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex').set.call(sel, i);
          sync();
          closePickers(true);
          if (changed) emit(sel);
        });
        return item;
      };
      let i = 0;
      for (const child of sel.children) {
        if (child.tagName === 'OPTGROUP') {
          list.append(el('div', 'vp-group', child.label));
          for (const o of child.children) list.append(add(o, i++));
        } else list.append(add(child, i++));
      }
      arrowKeys(list, () => [...list.querySelectorAll('.vp-opt')]);
      pickKeys(list);
      pop.append(list);
    });
    const list = current.pop.querySelector('.vp-list');
    centre(current.pop, chosen);
    (chosen ?? list.querySelector('.vp-opt'))?.focus({ preventScroll: true });
  }
  btn.addEventListener('click', () => (current?.trigger === btn ? closePickers(true) : open()));
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); }
  });
}

// ---------- Date picker ----------

function enhanceDate(input) {
  const btn = makeTrigger(input, 'date', `${ICON_DATE}<span class="vp-value"></span>${CHEVRON}`);
  const value = btn.querySelector('.vp-value');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const sync = () => {
    const d = fromKey(input.value);
    value.textContent = d ? d.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }) : t('Pick a date');
    value.classList.toggle('vp-empty', !d);
    const name = nameOf(input);
    btn.setAttribute('aria-label', name ? `${name}: ${value.textContent}` : value.textContent);
  };
  watch(input, HTMLInputElement.prototype, ['value', 'valueAsDate', 'valueAsNumber'], sync);
  input.addEventListener('change', sync);
  syncs.add(sync);
  sync();

  function pick(key) {
    const changed = input.value !== key;
    set.call(input, key);
    sync();
    closePickers(true);
    if (changed) emit(input);
  }

  function open() {
    const min = fromKey(input.min);
    const max = fromKey(input.max);
    const today = new Date();
    const picked = fromKey(input.value);
    let view = 'days';
    let month = new Date((picked ?? today).getFullYear(), (picked ?? today).getMonth(), 1);
    let pop;

    const head = el('div', 'vp-cal-head');
    const prev = el('button', 'vp-nav');
    const next = el('button', 'vp-nav');
    const title = el('button', 'vp-cal-title');
    for (const b of [prev, next, title]) b.type = 'button';
    prev.innerHTML = LEFT;
    next.innerHTML = RIGHT;
    head.append(prev, title, next);
    const body = el('div', 'vp-cal-body');
    const foot = el('div', 'vp-cal-foot');
    const clear = el('button', 'btn small quiet', t('Clear'));
    const todayBtn = el('button', 'btn small', t('Today'));
    for (const b of [clear, todayBtn]) b.type = 'button';
    foot.append(clear, todayBtn);
    const outOfRange = (d) => (min && d < min) || (max && d > max);
    todayBtn.disabled = Boolean(outOfRange(new Date(today.getFullYear(), today.getMonth(), today.getDate())));
    clear.hidden = input.required;

    function cell(text, cls, onPick, label) {
      const c = el('div', `vp-cell ${cls}`.trim(), text);
      c.setAttribute('role', 'gridcell');
      c.tabIndex = -1;
      if (label) c.setAttribute('aria-label', label);
      if (cls.includes('disabled')) c.setAttribute('aria-disabled', 'true');
      else c.addEventListener('click', onPick);
      return c;
    }

    // dir: -1 or 1 slides the new page in from that side; 0 zooms (a view change).
    function render(dir = 0) {
      const grid = el('div', `vp-cal-grid vp-${view}`);
      grid.setAttribute('role', 'grid');
      let focus = null;
      if (view === 'days') {
        title.textContent = month.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
        title.setAttribute('aria-label', `${title.textContent}. ${t('Choose month and year')}`);
        prev.setAttribute('aria-label', t('Previous month'));
        next.setAttribute('aria-label', t('Next month'));
        for (const d of DOW) grid.append(el('div', 'vp-dow', t(d)));
        const start = new Date(month.getFullYear(), month.getMonth(), 1 - ((month.getDay() + 6) % 7));
        for (let i = 0; i < 42; i++) {
          const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
          const key = dayKey(d);
          const cls = [
            d.getMonth() !== month.getMonth() && 'out',
            key === dayKey(today) && 'today',
            key === input.value && 'picked',
            outOfRange(d) && 'disabled',
          ].filter(Boolean).join(' ');
          const c = cell(d.getDate(), cls, () => pick(key), d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
          if (key === input.value) c.setAttribute('aria-selected', 'true');
          if (!focus && (key === input.value || (!input.value && key === dayKey(today)))) focus = c;
          grid.append(c);
        }
      } else if (view === 'months') {
        title.textContent = String(month.getFullYear());
        title.setAttribute('aria-label', `${title.textContent}. ${t('Choose month and year')}`);
        prev.setAttribute('aria-label', t('Previous year'));
        next.setAttribute('aria-label', t('Next year'));
        for (let m = 0; m < 12; m++) {
          const first = new Date(month.getFullYear(), m, 1);
          const last = new Date(month.getFullYear(), m + 1, 0);
          const off = (min && last < min) || (max && first > max);
          const here = picked && picked.getFullYear() === month.getFullYear() && picked.getMonth() === m;
          const c = cell(first.toLocaleDateString(locale, { month: 'short' }), [here && 'picked', off && 'disabled'].filter(Boolean).join(' '), () => {
            month = first;
            view = 'days';
            render();
          }, first.toLocaleDateString(locale, { month: 'long', year: 'numeric' }));
          if (here || (!focus && m === month.getMonth())) focus = c;
          grid.append(c);
        }
      } else {
        const from = month.getFullYear() - (month.getFullYear() % 12);
        title.textContent = `${from} – ${from + 11}`;
        title.removeAttribute('aria-label');
        prev.setAttribute('aria-label', t('Earlier years'));
        next.setAttribute('aria-label', t('Later years'));
        for (let y = from; y < from + 12; y++) {
          const off = (min && y < min.getFullYear()) || (max && y > max.getFullYear());
          const c = cell(y, [y === today.getFullYear() && 'today', picked?.getFullYear() === y && 'picked', off && 'disabled'].filter(Boolean).join(' '), () => {
            month = new Date(y, month.getMonth(), 1);
            view = 'months';
            render();
          });
          if (y === month.getFullYear()) focus = c;
          grid.append(c);
        }
      }
      title.disabled = view === 'years';
      grid.classList.add(dir < 0 ? 'from-left' : dir > 0 ? 'from-right' : 'zoom');
      arrowKeys(grid, () => [...grid.querySelectorAll('.vp-cell')], view === 'days' ? 7 : 4);
      pickKeys(grid);
      body.replaceChildren(grid);
      if (pop) (focus ?? grid.querySelector('.vp-cell:not(.disabled)'))?.focus({ preventScroll: true });
    }

    const turn = (dir) => {
      if (view === 'days') month = new Date(month.getFullYear(), month.getMonth() + dir, 1);
      else month = new Date(month.getFullYear() + dir * (view === 'months' ? 1 : 12), month.getMonth(), 1);
      render(dir);
    };
    prev.addEventListener('click', () => turn(-1));
    next.addEventListener('click', () => turn(1));
    title.addEventListener('click', () => { view = view === 'days' ? 'months' : 'years'; render(); });
    clear.addEventListener('click', () => pick(''));
    todayBtn.addEventListener('click', () => pick(dayKey(today)));

    render();
    pop = openPop(btn, 'date', (p) => {
      p.setAttribute('role', 'dialog');
      p.setAttribute('aria-label', nameOf(input) || t('Pick a date'));
      p.append(head, body, foot);
    });
    (body.querySelector('.picked, .today:not(.out)') ?? body.querySelector('.vp-cell:not(.disabled)'))?.focus({ preventScroll: true });
  }
  btn.addEventListener('click', () => (current?.trigger === btn ? closePickers(true) : open()));
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); open(); }
  });
}

// ---------- Time picker ----------

function enhanceTime(input) {
  const btn = makeTrigger(input, 'time', `${ICON_TIME}<span class="vp-value"></span>${CHEVRON}`);
  const value = btn.querySelector('.vp-value');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const sync = () => {
    const ok = /^\d{2}:\d{2}/.test(input.value);
    value.textContent = ok ? clockTime(input.value.slice(0, 5)) : t('Pick a time');
    value.classList.toggle('vp-empty', !ok);
    const name = nameOf(input);
    btn.setAttribute('aria-label', name ? `${name}: ${value.textContent}` : value.textContent);
  };
  watch(input, HTMLInputElement.prototype, ['value', 'valueAsDate', 'valueAsNumber'], sync);
  input.addEventListener('change', sync);
  document.addEventListener('clock24', sync); // 12 or 24 hours changed
  syncs.add(sync);
  sync();

  function put(v, close) {
    const changed = input.value !== v;
    set.call(input, v);
    sync();
    if (close) closePickers(true);
    if (changed) emit(input);
  }

  function open() {
    const [h, m] = /^\d{2}:\d{2}/.test(input.value) ? input.value.split(':').map(Number) : [null, null];
    // Minutes in steps of the input's step (in seconds; 5 minutes when it has none), plus the minute it is on.
    const step = Math.max(1, Math.round((Number(input.getAttribute('step')) || 300) / 60));
    const minutes = [];
    for (let i = 0; i < 60; i += step) minutes.push(i);
    if (m != null && !minutes.includes(m)) minutes.push(m), minutes.sort((a, b) => a - b);
    const hourCol = el('div', 'vp-col');
    const minCol = el('div', 'vp-col');
    hourCol.setAttribute('role', 'listbox');
    hourCol.setAttribute('aria-label', t('Hour'));
    minCol.setAttribute('role', 'listbox');
    minCol.setAttribute('aria-label', t('Minute'));
    const opt = (n, on, onPick) => {
      const o = el('div', 'vp-opt vp-num', pad(n));
      o.setAttribute('role', 'option');
      o.setAttribute('aria-selected', String(on));
      o.tabIndex = -1;
      o.addEventListener('click', onPick);
      return o;
    };
    const mark = (col, item) => {
      for (const o of col.children) o.setAttribute('aria-selected', String(o === item));
    };
    let hour = h;
    for (let i = 0; i < 24; i++) {
      const o = opt(i, i === h, () => {
        hour = i;
        mark(hourCol, o);
        put(`${pad(i)}:${pad(m ?? 0)}`, false); // the hour first; the popup stays for the minutes
        minCol.querySelector('[aria-selected="true"]') ?? mark(minCol, minCol.firstChild);
        (minCol.querySelector('[aria-selected="true"]') ?? minCol.firstChild).focus({ preventScroll: true });
      });
      hourCol.append(o);
    }
    for (const n of minutes) minCol.append(opt(n, n === m, () => put(`${pad(hour ?? 9)}:${pad(n)}`, true)));
    for (const col of [hourCol, minCol]) {
      arrowKeys(col, () => [...col.children]);
      pickKeys(col);
    }
    const cols = el('div', 'vp-cols');
    cols.append(hourCol, el('span', 'vp-colon', ':'), minCol);
    const foot = el('div', 'vp-cal-foot');
    const clear = el('button', 'btn small quiet', t('Clear'));
    const now = el('button', 'btn small', t('Now'));
    for (const b of [clear, now]) b.type = 'button';
    clear.hidden = input.required;
    clear.addEventListener('click', () => put('', true));
    now.addEventListener('click', () => {
      const d = new Date();
      put(`${pad(d.getHours())}:${pad(d.getMinutes())}`, true);
    });
    foot.append(clear, now);
    openPop(btn, 'time', (p) => {
      p.setAttribute('role', 'dialog');
      p.setAttribute('aria-label', nameOf(input) || t('Pick a time'));
      p.append(cols, foot);
    });
    const hSel = hourCol.querySelector('[aria-selected="true"]');
    centre(hourCol, hSel ?? hourCol.children[9]);
    centre(minCol, minCol.querySelector('[aria-selected="true"]'));
    (hSel ?? hourCol.children[9]).focus({ preventScroll: true });
  }
  btn.addEventListener('click', () => (current?.trigger === btn ? closePickers(true) : open()));
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); open(); }
  });
}

/** Replaces every <select>, date and time input under `root` that hasn't been yet. */
export function initPickers(root = document) {
  for (const native of root.querySelectorAll('select, input[type="date"], input[type="time"]')) {
    if (done.has(native)) continue;
    done.add(native);
    if (native.tagName === 'SELECT') enhanceSelect(native);
    else if (native.type === 'date') enhanceDate(native);
    else enhanceTime(native);
  }
}
