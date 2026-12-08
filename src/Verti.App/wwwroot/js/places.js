// A city search from Open-Meteo's free place search (only the typed text is sent), for the astrology card and the
// first-run setup: a text field, a status line and a list of places to pick.
import { t, lang } from './i18n.js';

/** Up to 8 places matching `query`. */
async function findPlaces(query) {
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=8&language=${lang}&format=json`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const places = ((await res.json()).results ?? []).map((p) => ({
    name: p.name, lat: p.latitude, lon: p.longitude,
    where: [...new Set([p.name, p.admin1, p.country].filter(Boolean))].join(', '),
  }));
  return places.filter((p, i) => places.findIndex((q) => q.where === p.where) === i); // villages of one name in one region read the same
}

/** Searches as `input` is typed; a picked place goes to `onPick({ name, lat, lon })`. Returns `reset()`, which empties it. */
export function placeSearch({ input, list, status, onPick }) {
  let timer = 0;
  let search = 0; // answers to an older query are dropped
  const reset = () => {
    clearTimeout(timer);
    search++;
    input.value = '';
    list.replaceChildren();
    status.textContent = '';
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const query = input.value.trim();
    const mine = ++search;
    list.replaceChildren();
    status.textContent = '';
    if (query.length < 2) return;
    timer = setTimeout(async () => {
      status.textContent = t('Searching…');
      const found = await findPlaces(query).catch(() => null);
      if (mine !== search) return;
      status.textContent = !found ? t("Can't reach {0}.", 'Open-Meteo') : found.length ? '' : t('No places found.');
      list.replaceChildren(...(found ?? []).map((p) => {
        const b = Object.assign(document.createElement('button'), { type: 'button', textContent: p.where });
        b.addEventListener('click', () => onPick({ name: p.name, lat: p.lat, lon: p.lon }));
        const li = document.createElement('li');
        li.append(b);
        return li;
      }));
    }, 400);
  });
  return reset;
}
