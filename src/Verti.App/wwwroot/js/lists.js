// Lists that scroll inside a card (agenda, to-dos, plans, the device meters, subscriptions, prices, the sky, meals).
// While more is below, the list fades out at its bottom edge, so a row the card cuts through reads as "more below",
// not as broken (.more-below, app.css); at the end there is no fade.
// A 1-block card has no room to scroll in: there the agenda and the plans show whole rows only, then a line that
// says how many more there are (.list-more), as the week's days do.
// The lists made of rows (ROWS) end on a whole row in a taller card too: the list is as tall as the rows that fit,
// and the line under it counts the rest. It still scrolls (wheel, scrollbar); the fade shows only once it has.
import { t } from './i18n.js';

const LISTS = '.card > .agenda, .card > .todo-list, .card > .plans, .card > .meters, .card > .subs, .card > .fin-main > .subs, .card > .astro, .card > .diet';
const WHOLE = '.card[data-blocks="1"] > :is(.agenda, .plans)';
const ROWS = '.card > .agenda, .card > .todo-list, .card > .plans, .card > .subs, .card > .fin-main > .subs';

/** The line under `list` that counts what is out of sight, made on first use. */
function moreLine(list) {
  if (list.nextElementSibling?.classList.contains('list-more')) return list.nextElementSibling;
  const more = Object.assign(document.createElement('p'), { className: 'list-more muted' });
  list.after(more);
  return more;
}

/** A scrolling list of rows: as tall as the rows that fit whole, with "+N more" under it. False = everything fits. */
function trim(list, rows) {
  // Measuring needs the list at its full height for a moment. Taller, it can't be scrolled as far, so the browser
  // would pull a list scrolled to its end back up: where it was is put back once it is trimmed again.
  const at = list.scrollTop;
  list.style.maxHeight = '';
  if (getComputedStyle(list).overflowY === 'hidden' || list.scrollHeight <= list.clientHeight + 1) return false;
  const more = moreLine(list);
  more.hidden = false; // takes its line from the list
  more.classList.remove('none');
  const room = list.clientHeight;
  // Rows are measured where the list's content has them (offsets), so a scrolled list trims the same.
  const bottom = (r) => r.offsetTop - list.offsetTop + r.offsetHeight;
  const fit = rows.filter((r) => r.offsetHeight > 0 && bottom(r) <= room + 1);
  if (!fit.length) { more.hidden = true; return true; } // one row taller than the list: it scrolls, cut
  list.style.maxHeight = `${bottom(fit.at(-1))}px`;
  if (list.scrollTop !== at) list.scrollTop = at; // only when it was pulled back: setting it would stop a wheel's glide
  count(list, rows, more);
  return true;
}
/** The "+N more" line of a trimmed list, for where it is scrolled to. */
function count(list, rows, more) {
  const below = rows.filter((r) => r.offsetHeight > 0 && r.offsetTop - list.offsetTop - list.scrollTop >= list.clientHeight - 1).length;
  more.textContent = t('+{0} more', Math.max(1, below));
  more.classList.toggle('none', below === 0); // scrolled to the end: the line keeps its room, empty
}
/** After a scroll: a trimmed list keeps its height (measuring it again would pull it back from its end); only the count and the fade follow. */
function scrolled(list) {
  const more = list.nextElementSibling;
  if (!list.style.maxHeight || !more?.classList.contains('list-more') || more.hidden) return check(list);
  count(list, [...list.children], more);
  list.classList.toggle('more-below', list.scrollHeight - list.scrollTop - list.clientHeight > 4 && list.scrollTop >= 2);
}

function check(list) {
  const rows = [...list.children];
  let more = list.nextElementSibling?.classList.contains('list-more') ? list.nextElementSibling : null;
  for (const r of rows) r.classList.remove('past-end');
  if (more) more.hidden = true;
  list.style.maxHeight = '';
  const trimmed = !list.matches(WHOLE) && list.matches(ROWS) && trim(list, rows);
  if (list.matches(WHOLE) && list.scrollHeight > list.clientHeight + 1) {
    more = moreLine(list);
    more.hidden = false; // takes its line from the list
    // The agenda has the Next line above it, so it may show no row at all; a plan always shows.
    const keep = list.matches('.agenda') && list.clientHeight < 30 ? 0 : 1;
    let left = rows.length;
    while (left > keep && list.scrollHeight > list.clientHeight + 1) rows[--left].classList.add('past-end');
    more.textContent = left ? t('+{0} more', rows.length - left) : (rows.length > 1 ? t('{0} events', rows.length) : t('1 event'));
    if (left === rows.length) more.hidden = true;
  }
  // Only a list that scrolls: one a small card simply clips (overflow hidden) has nothing below to reach.
  const scrolls = getComputedStyle(list).overflowY !== 'hidden';
  // A trimmed list ends on a whole row while it is at its top: nothing to fade there.
  list.classList.toggle('more-below', scrolls && list.scrollHeight - list.scrollTop - list.clientHeight > 4 && !(trimmed && list.scrollTop < 2));
}

export function initLists() {
  const sizes = new ResizeObserver((entries) => { for (const e of entries) check(e.target); });
  for (const list of document.querySelectorAll(LISTS)) {
    sizes.observe(list);
    list.addEventListener('scroll', () => scrolled(list), { passive: true });
    new MutationObserver(() => check(list)).observe(list, { childList: true, subtree: true, characterData: true });
  }
}
