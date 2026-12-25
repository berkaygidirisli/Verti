// In-page dropdowns, date and time pickers (js/pickers.js) in place of the native popups.
import { test, eq, ok, tall, english, $, wait } from './harness.js';

const once = () => tall() && english();
const trigger = (native) => native.nextElementSibling;
const pop = () => document.querySelector('.vp-pop');
const press = (el) => {
  el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  el.click();
};

test('Pickers: every select, date and time input has a button, and the native one is out of sight', () => {
  for (const native of document.querySelectorAll('select, input[type="date"], input[type="time"]')) {
    const btn = trigger(native);
    ok(btn?.classList.contains('vp-trigger'), `no button after ${native.id || native.name}`);
    ok(native.classList.contains('vp-native') && native.tabIndex === -1, `${native.id || native.name} still shown`);
  }
}, once);

test('Pickers: a dropdown shows the value, opens, picks with change events, and closes', async () => {
  const sel = $('dateFormat');
  sel.value = 'short';
  eq(trigger(sel).querySelector('.on').textContent, sel.selectedOptions[0].textContent, 'value set from code not shown');
  let changes = 0;
  const count = () => changes++;
  sel.addEventListener('change', count);
  trigger(sel).click();
  ok(pop()?.classList.contains('open'), 'popup not open');
  eq(trigger(sel).getAttribute('aria-expanded'), 'true', 'aria-expanded');
  ok(window.vertiClickable(0, 0), 'a press anywhere should reach the page while a popup is open');
  const items = [...pop().querySelectorAll('[role="option"]')];
  eq(items.map((o) => o.textContent), [...sel.options].map((o) => o.textContent), 'options');
  eq(items.findIndex((o) => o.getAttribute('aria-selected') === 'true'), 2, 'selected option');
  items[0].click();
  eq([sel.value, changes], ['long', 1], 'picked');
  await wait(300);
  ok(!pop(), 'popup left open');
  sel.removeEventListener('change', count);
  // Options added later show up; a press outside closes.
  const opt = new Option('Extra', 'extra');
  sel.append(opt);
  trigger(sel).click();
  ok([...pop().querySelectorAll('[role="option"]')].some((o) => o.textContent === 'Extra'), 'new option missing');
  // On the wallpaper the desktop takes the focus at every press, the one on an option too: the popup stays open.
  window.dispatchEvent(new Event('blur'));
  ok(pop()?.classList.contains('open'), 'closed when the window lost the focus on the wallpaper');
  press(document.body);
  await wait(300);
  ok(!pop(), 'press outside did not close');
  opt.remove();
  sel.dispatchEvent(new Event('change'));
}, once);

test('Pickers: the date picker shows the month, turns pages, picks a day, clears, keeps min', async () => {
  const input = $('birthDate');
  input.value = '2000-02-10';
  ok(trigger(input).textContent.includes('2000'), 'date not shown on the button');
  trigger(input).click();
  const title = () => pop().querySelector('.vp-cal-title').textContent;
  eq(title(), 'February 2000', 'month');
  eq(pop().querySelector('.picked').textContent, '10', 'picked day');
  eq(pop().querySelectorAll('.vp-dow')[0].textContent, 'Mo', 'week starts Monday');
  pop().querySelector('.vp-nav:last-child').click();
  eq(title(), 'March 2000', 'next month');
  pop().querySelector('.vp-cal-title').click();
  eq(title(), '2000', 'month view');
  pop().querySelector('.vp-cal-title').click();
  eq(title(), '1992 – 2003', 'year view');
  [...pop().querySelectorAll('.vp-cell')].find((c) => c.textContent === '1995').click();
  [...pop().querySelectorAll('.vp-cell')][5].click(); // June
  eq(title(), 'June 1995', 'year and month picked');
  let changed = 0;
  input.addEventListener('change', () => changed++, { once: true });
  [...pop().querySelectorAll('.vp-cell:not(.out)')].find((c) => c.textContent === '21').click();
  eq([input.value, changed], ['1995-06-21', 1], 'day picked');
  await wait(300);
  // min="1900-01-01": the days before are off.
  input.value = '1900-01-03';
  trigger(input).click();
  pop().querySelector('.vp-cal-title').click();
  pop().querySelector('.vp-cal-title').click();
  ok([...pop().querySelectorAll('.vp-cell')].find((c) => c.textContent === '1899').classList.contains('disabled'), 'a year before min can be picked');
  pop().querySelector('.vp-cal-foot .btn.quiet').click();
  eq(input.value, '', 'cleared');
  eq(trigger(input).querySelector('.vp-value').textContent, 'Pick a date', 'empty text');
  await wait(300);
}, once);

test('Pickers: the time picker picks the hour, then the minute', async () => {
  const input = document.querySelector('#remindDialog [name="time"]');
  input.value = '';
  trigger(input).click();
  const [hours, minutes] = pop().querySelectorAll('.vp-col');
  eq([hours.children.length, minutes.children.length], [24, 12], 'columns');
  hours.children[14].click();
  eq(input.value, '14:00', 'hour');
  ok(pop(), 'closed after the hour');
  minutes.children[9].click();
  eq(input.value, '14:45', 'minute');
  eq(trigger(input).querySelector('.vp-value').textContent, '14:45', 'shown');
  await wait(300);
  ok(!pop(), 'left open after the minute');
  input.value = '07:07';
  trigger(input).click();
  ok([...pop().querySelectorAll('.vp-col')[1].children].some((o) => o.textContent === '07' && o.getAttribute('aria-selected') === 'true'), 'an off-step minute is missing');
  pop().querySelector('.btn.quiet').click();
  eq(input.value, '', 'cleared');
  await wait(300);
}, once);
