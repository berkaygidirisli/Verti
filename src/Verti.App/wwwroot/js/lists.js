// Lists that scroll inside a card (agenda, to-dos, plans, the device meters, subscriptions, prices, the sky, meals).
// While more is below, the list fades out at its bottom edge, so a row the card cuts through reads as "more below",
// not as broken (.more-below, app.css); at the end there is no fade.
// A 1-block card has no room to scroll in: there the agenda and the plans show whole rows only, then a line that
// says how many more there are (.list-more), as the week's days do. That line is a button: it brings the card
// forward with its whole list (layout.js, popCard).
import { t } from './i18n.js';

const LISTS = '.card > .agenda, .card > .todo-list, .card > .plans, .card > .meters, .card > .subs, .card > .fin-main > .subs, .card > .astro, .card > .diet';
const WHOLE = '.card[data-blocks="1"] > :is(.agenda, .plans)';

function check(list) {
  const rows = [...list.children];
  let more = list.nextElementSibling?.classList.contains('list-more') ? list.nextElementSibling : null;
  for (const r of rows) r.classList.remove('past-end');
  if (more) more.hidden = true;
  if (list.matches(WHOLE) && list.scrollHeight > list.clientHeight + 1) {
    if (!more) {
      more = Object.assign(document.createElement('button'), { type: 'button', className: 'list-more' });
      list.after(more);
    }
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
  list.classList.toggle('more-below', scrolls && list.scrollHeight - list.scrollTop - list.clientHeight > 4);
}

// 1-block cards whose list has no room at all: [the card, its rows, how many of them the card shows anyway]. They
// get the same "+N more" line, which brings the card forward with the whole list (layout.js, popCard).
const COUNTED = [['subscriptions', '#subsList > li', 1], ['finance', '#finList > li', 0], ['diet', '#dietMeals .diet-entry', 0]];

function count(card, rows, shown) {
  let more = card.querySelector(':scope > .list-more.counted');
  const n = card.querySelectorAll(rows).length - shown;
  if (!more) {
    more = Object.assign(document.createElement('button'), { type: 'button', className: 'list-more counted' });
    card.append(more);
  }
  // Only what changed: this runs on every change inside the card, its own included.
  const text = t('+{0} more', n);
  if (more.hidden !== n < 1) more.hidden = n < 1;
  if (more.textContent !== text) more.textContent = text;
}

export function initLists() {
  for (const [id, rows, shown] of COUNTED) {
    const card = document.querySelector(`.card[data-widget="${id}"]`);
    new MutationObserver(() => count(card, rows, shown)).observe(card, { childList: true, subtree: true });
    count(card, rows, shown);
  }
  const sizes = new ResizeObserver((entries) => { for (const e of entries) check(e.target); });
  for (const list of document.querySelectorAll(LISTS)) {
    sizes.observe(list);
    list.addEventListener('scroll', () => check(list), { passive: true });
    new MutationObserver(() => check(list)).observe(list, { childList: true, subtree: true, characterData: true });
  }
}
