// Text too long for its box glides to its end and back (CSS: .marquee, .marquee.scroll).

/** Starts or stops the glide of a .marquee box for its current text and width. */
export function fitMarquee(box) {
  const span = box.firstElementChild;
  box.classList.remove('scroll');
  const over = span.scrollWidth - box.clientWidth;
  if (over <= 1) return;
  box.style.setProperty('--shift', `${-over}px`);
  box.style.setProperty('--marquee-time', `${Math.max(6, over / 25 * 1.4)}s`); // ~25 px/s while moving
  box.classList.add('scroll');
}

/** Sets the text of the span inside a .marquee box; unchanged text keeps a running glide going. */
export function setMarqueeText(span, text) {
  if (span.textContent === text) return;
  span.textContent = text;
  fitMarquee(span.parentElement);
}
