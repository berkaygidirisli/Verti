// Sets how full a .meter-fill bar is (see .meter-fill in app.css).

/** percent: 0..100, clamped. */
export function setFill(el, percent) {
  el.style.transform = `translateX(${Math.min(100, Math.max(0, percent)) - 100}%)`;
}
