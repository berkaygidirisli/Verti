// Verti's own scrollbar for everything that scrolls inside a card (lists, the forms a card opens, a dialog's lists).
// Chromium's is too thin to catch, and as wallpaper a press on it never arrived: the host only passes on presses on
// something clickable (vertiClickable, app.js). This one is an element: a wide strip to press (.vbar, a pointer
// cursor, so the press is passed on) with the thumb in it. Drag the thumb, or press the strip anywhere: the thumb
// comes under the pointer and follows it. The wheel and the keyboard scroll the list itself, as before.
const SCROLLERS = '.card > .agenda, .card > .todo-list, .card > .plans, .card > .meters, .card > .subs, '
  + '.card > .fin-main > .subs, .fin-detail, .fin-coins, .card > .diet, .diet-food-list, .card > .astro, '
  + '.hydration-goal, .local-list';
const MIN_THUMB = 36; // CSS px: never smaller than this, however long the list
const bars = new Map(); // scroller → { bar, thumb }

function attach(el) {
  const bar = Object.assign(document.createElement('div'), { className: 'vbar', hidden: true });
  bar.setAttribute('aria-hidden', 'true'); // the list itself scrolls with the keyboard and tells its place
  const thumb = bar.appendChild(Object.assign(document.createElement('div'), { className: 'vbar-thumb' }));
  el.classList.add('vbar-on'); // Chromium's own bar goes (app.css)
  bars.set(el, { bar, thumb });
  el.addEventListener('scroll', () => place(el), { passive: true });
  sizes.observe(el);

  let grip = null; // where in the thumb it is held, px from its top
  bar.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection, no focus change
    e.stopPropagation(); // layout mode: not a drag of the card
    const t = thumb.getBoundingClientRect();
    grip = e.target === thumb ? e.clientY - t.top : t.height / 2; // a press on the strip brings the thumb there
    try { bar.setPointerCapture(e.pointerId); } catch { /* a pointer that is already gone */ }
    bar.classList.add('dragging');
    follow(e);
  });
  const follow = (e) => {
    const track = bar.getBoundingClientRect();
    const room = track.height - thumb.getBoundingClientRect().height; // both as drawn: a card's contents can be zoomed (--tile-zoom)
    if (room > 0) el.scrollTop = (e.clientY - track.top - grip) / room * (el.scrollHeight - el.clientHeight);
  };
  const end = () => { grip = null; bar.classList.remove('dragging'); };
  bar.addEventListener('pointermove', (e) => {
    if (grip === null) return;
    if (e.buttons & 1) follow(e); else end(); // the release got lost (outside the screen)
  });
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
  bar.addEventListener('lostpointercapture', end);
  bar.addEventListener('click', (e) => e.stopPropagation());
}

// Puts the bar at the scroller's right edge and the thumb where the list is; no bar when nothing is out of sight.
function place(el) {
  const { bar, thumb } = bars.get(el);
  const scrolls = el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== 'hidden';
  el.classList.toggle('has-vbar', scrolls); // room for the thumb beside the rows (app.css)
  if (!scrolls) { bar.hidden = true; return; }
  const host = el.parentElement;
  if (bar.parentElement !== host) { // first time, or the card rebuilt its content
    if (getComputedStyle(host).position === 'static') host.classList.add('vbar-host');
    host.append(bar);
  }
  bar.hidden = false;
  const height = el.offsetHeight;
  bar.style.top = `${el.offsetTop}px`;
  bar.style.left = `${el.offsetLeft + el.offsetWidth}px`; // app.css pulls it back over the edge
  bar.style.height = `${height}px`;
  const size = Math.min(height, Math.max(MIN_THUMB, height * el.clientHeight / el.scrollHeight));
  thumb.style.height = `${size}px`;
  thumb.style.transform = `translateY(${(height - size) * el.scrollTop / (el.scrollHeight - el.clientHeight)}px)`;
}

const sizes = new ResizeObserver((entries) => { for (const e of entries) place(e.target); });
let queued = false;
function scan() {
  queued = false;
  for (const el of document.querySelectorAll(SCROLLERS)) if (!bars.has(el)) attach(el);
  for (const [el, { bar }] of bars) {
    if (el.isConnected) place(el);
    else { bar.remove(); sizes.unobserve(el); bars.delete(el); }
  }
}

export function initScrollbars() {
  scan();
  // Rows come and go, and cards build lists and forms later.
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(scan); } })
    .observe(document.body, { childList: true, subtree: true, characterData: true });
}
