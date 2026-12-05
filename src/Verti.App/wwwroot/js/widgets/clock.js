// Clock, date and greeting. Ticks on the minute; calls onDayChange at start and at midnight.
// The returned tick() redraws at once, e.g. after the 12/24-hour or date format setting changed.
import { t, locale } from '../i18n.js';

const DATE_FORMATS = {
  long: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, // Friday, December 4, 2026
  medium: { day: 'numeric', month: 'long', year: 'numeric' }, // December 4, 2026
  short: { day: '2-digit', month: '2-digit', year: 'numeric' }, // 12/04/2026, 04.12.2026
};
/** A sample date in each format, for the Settings list. */
export const dateSamples = () => Object.fromEntries(Object.entries(DATE_FORMATS).map(([k, f]) => [k, new Date().toLocaleDateString(locale, f)]));

export function startClock({ getName, getFormat, onDayChange } = {}) {
  const clock = document.getElementById('clock');
  const date = document.getElementById('date');
  const greeting = document.getElementById('greeting');
  let lastDay = null;

  const tick = () => {
    const now = new Date();
    const { clock24 = true, dateFormat = 'long' } = getFormat?.() ?? {};
    clock.textContent = now.toLocaleTimeString(locale, clock24 ? { hour: '2-digit', minute: '2-digit', hour12: false } : { hour: 'numeric', minute: '2-digit', hour12: true });
    date.textContent = now.toLocaleDateString(locale, DATE_FORMATS[dateFormat] ?? DATE_FORMATS.long);

    const h = now.getHours();
    const part = t(h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');
    const name = getName?.();
    greeting.textContent = name ? `${part}, ${name}` : part;

    if (now.getDate() !== lastDay) {
      lastDay = now.getDate();
      onDayChange?.(now);
    }
  };

  tick();
  // Align to the start of the next minute, then tick every minute.
  setTimeout(() => {
    tick();
    setInterval(tick, 60_000);
  }, (60 - new Date().getSeconds()) * 1000);

  return tick;
}
