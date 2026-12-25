// The clock card: the time, the date and the greeting (which of them shows depends on its size, app.css). Ticks on
// the minute; calls onDayChange at start and at midnight.
// The returned tick() redraws at once, e.g. after the 12/24-hour or date format setting changed.
import { t, locale, timeLocale } from '../i18n.js';

const DATE_FORMATS = {
  long: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, // Friday, December 4, 2026
  medium: { day: 'numeric', month: 'long', year: 'numeric' }, // December 4, 2026
  short: { day: '2-digit', month: '2-digit', year: 'numeric' }, // 12/04/2026, 04.12.2026
};
// 2 × 1 shows the weekday on a line of its own, then the date in the chosen format without it.
const NO_WEEKDAY = { long: DATE_FORMATS.medium, medium: DATE_FORMATS.medium, short: DATE_FORMATS.short };
/** A sample date in each format, for the Settings list. */
export const dateSamples = () => Object.fromEntries(Object.entries(DATE_FORMATS).map(([k, f]) => [k, new Date().toLocaleDateString(locale, f)]));

/**
 * The time as { time, period }: 24-hour "21:00" (period empty), or 12-hour "9:00" and its AM / PM, which the card
 * sets smaller. In Turkish the period comes first ("ÖS 9:00"); it is taken out wherever it is.
 */
export function timeParts(now, clock24) {
  const parts = new Intl.DateTimeFormat(clock24 ? locale : timeLocale, clock24
    ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(now);
  return {
    time: parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim(),
    period: parts.find((p) => p.type === 'dayPeriod')?.value ?? '',
  };
}

export function startClock({ getName, getFormat, onDayChange } = {}) {
  const $ = (id) => document.getElementById(id);
  const card = $('clock').closest('.card');
  let lastDay = null;

  const tick = () => {
    const now = new Date();
    const { clock24 = true, dateFormat = 'long' } = getFormat?.() ?? {};
    const { time, period } = timeParts(now, clock24);
    $('clockTime').textContent = time;
    $('clockAmPm').textContent = period;
    $('clockAmPm').hidden = !period;
    card.classList.toggle('h12', Boolean(period));
    $('date').textContent = now.toLocaleDateString(locale, DATE_FORMATS[dateFormat] ?? DATE_FORMATS.long);
    $('clockWeekday').textContent = now.toLocaleDateString(locale, { weekday: 'long' });
    $('clockDate').textContent = now.toLocaleDateString(locale, NO_WEEKDAY[dateFormat] ?? NO_WEEKDAY.long);

    const h = now.getHours();
    const part = t(h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');
    const name = getName?.();
    $('greeting').textContent = name ? `${part}, ${name}` : part;

    if (now.getDate() !== lastDay) {
      lastDay = now.getDate();
      onDayChange?.(now);
    }
  };

  // Each tick aims at the start of the next minute again: an interval would keep the offset it got after a Windows
  // time correction or months of drift, and show the old minute for part of every minute.
  const everyMinute = () => {
    tick();
    setTimeout(everyMinute, 60_000 - (Date.now() % 60_000));
  };
  everyMinute();

  return tick;
}
