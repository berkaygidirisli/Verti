// Clock, date and greeting. Ticks on the minute; calls onDayChange at start and at midnight.
import { t, locale } from '../i18n.js';

export function startClock({ getName, onDayChange } = {}) {
  const clock = document.getElementById('clock');
  const date = document.getElementById('date');
  const greeting = document.getElementById('greeting');
  let lastDay = null;

  const tick = () => {
    const now = new Date();
    clock.textContent = now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false });
    date.textContent = now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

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
