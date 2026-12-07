// Astrology: the owner's sun sign and a short reading built from today's sky, the Moon (phase, sign), the Sun and
// planets with their signs and retrogrades, the coming new and full moons and eclipses, and sunrise and sunset.
// All worked out on this PC (js/sky.js). The reading is fixed texts chosen by the sky, not a written horoscope.
import * as bridge from '../bridge.js';
import { t, lang, locale, pct, time } from '../i18n.js';
import { SIGNS, sunSign, sky, upcoming } from '../sky.js';
import { dayKey } from './calendar.js';

const $ = (id) => document.getElementById(id);
const SIGN = Object.fromEntries(SIGNS.map((s) => [s, t(s[0].toUpperCase() + s.slice(1))]));
const BODY = { Sun: t('Sun'), Moon: t('Moon'), Mercury: t('Mercury'), Venus: t('Venus'), Mars: t('Mars'), Jupiter: t('Jupiter'), Saturn: t('Saturn') };
const PHASES = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
const ECLIPSES = {
  lunarEclipse: { penumbral: 'Penumbral lunar eclipse', partial: 'Partial lunar eclipse', total: 'Total lunar eclipse' },
  solarEclipse: { partial: 'Partial solar eclipse', annular: 'Annular solar eclipse', total: 'Total solar eclipse' },
};
// The reading. The Moon's sign counted from the owner's (0 = the same sign) ...
const MOON_FROM_YOURS = [
  'The Moon is in {0}, your own sign. Feelings run close to the surface; put your own needs first today.',
  'The Moon in {0} turns your mind to money and the things you value. A good day to sort out a budget.',
  "The Moon in {0} favours talking, writing and short trips. Send the message you've been putting off.",
  'The Moon in {0} draws you home. Time with family or a tidy-up pays off today.',
  'The Moon in {0} brings a playful mood. Make room for something creative, or just for fun.',
  'The Moon in {0} is good for routines and health. Clear the small tasks and look after your body.',
  'The Moon in {0} puts others first. Partners and close friends need your attention today.',
  'The Moon in {0} stirs deeper feelings. A good day for honest talks and shared money matters.',
  'The Moon in {0} widens your view. Learn something, plan a trip, or read about something new.',
  "The Moon in {0} lights up work and how others see you. Step forward and show what you've done.",
  'The Moon in {0} is good for friends and groups. Reach out, and think about your hopes for later.',
  'The Moon in {0} asks for rest. Slow down, finish old things, and keep some time to yourself.',
];
// ... its phase ...
const PHASE_READING = [
  'A new moon: a fresh start. Set an intention for the weeks ahead.',
  'The Moon is growing: build on what you started, step by step.',
  'First quarter: a push is needed. Decide, then act.',
  'The Moon is nearly full: refine and adjust rather than start over.',
  'A full moon: things come to a head. See clearly what has grown.',
  'The Moon is waning: share what you learned and say thank you.',
  'Last quarter: let go of what no longer works.',
  'The Moon is almost dark: rest, look back and get ready for a new start.',
];
// ... and one planet: in the owner's sign, else retrograde (the faster planets first).
const PLANETS = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn'];
const IN_YOUR_SIGN = {
  Mercury: 'Mercury is in your sign: your words carry weight, so say what you mean.',
  Venus: 'Venus is in your sign: charm comes easily, and so does treating yourself.',
  Mars: 'Mars is in your sign: plenty of energy. Use it, but watch your temper.',
  Jupiter: 'Jupiter is in your sign: a lucky stretch that lasts about a year. Aim high.',
  Saturn: 'Saturn is in your sign: a serious time for hard work that lasts.',
};
const RETROGRADE = {
  Mercury: 'Mercury is retrograde: check messages twice and back up your files.',
  Venus: 'Venus is retrograde: old feelings return; hold off on big purchases.',
  Mars: 'Mars is retrograde: energy runs low. Finish things rather than starting new fights.',
  Jupiter: 'Jupiter is retrograde: growth turns inward. Review your plans.',
  Saturn: 'Saturn is retrograde: a good time to revisit rules and old duties.',
};

let settings = { birthDate: '', sun: null, place: null };
let locating = ''; // after "Use my location": 'finding', then 'failed' if Windows gave none
let search = 0; // the latest place search; answers to older ones are dropped
let searchTimer = 0;

/** Which of the eight phases: 0 new, 2 first quarter, 4 full, 6 last quarter, the odd ones between. */
export const phaseIndex = (phase) => Math.round(phase / 45) % 8;

/** The reading for a sun sign and a sky (from sky()), as sentences. */
export function reading(sign, now) {
  const at = (name) => now.bodies.find((b) => b.name === name);
  const moon = at('Moon').sign;
  const lines = [
    t(MOON_FROM_YOURS[(SIGNS.indexOf(moon) - SIGNS.indexOf(sign) + 12) % 12], SIGN[moon]),
    t(PHASE_READING[phaseIndex(now.phase)]),
  ];
  const visitor = PLANETS.find((p) => at(p).sign === sign);
  const backwards = PLANETS.find((p) => at(p).retrograde);
  if (visitor) lines.push(t(IN_YOUR_SIGN[visitor]));
  else if (backwards) lines.push(t(RETROGRADE[backwards]));
  return lines;
}

/** The lit part of the Moon in a circle of radius 1: the limb on the lit side, then back along the terminator. */
function moonPath(phase) {
  const waxing = phase < 180;
  const rx = Math.abs(Math.cos((phase * Math.PI) / 180)).toFixed(3);
  const gibbous = Math.cos((phase * Math.PI) / 180) < 0;
  return `M0,-1 A1,1 0 0,${waxing ? 1 : 0} 0,1 A${rx},1 0 0,${waxing === gibbous ? 1 : 0} 0,-1Z`;
}

function day(date) {
  const options = { weekday: 'short', day: 'numeric', month: 'short' };
  if (date.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
  return date.toLocaleDateString(locale, options);
}

function render() {
  const now = new Date();
  const s = sky(now);
  const sign = settings.birthDate ? sunSign(settings.birthDate) : null;
  $('astroSign').textContent = sign ? SIGN[sign] : '';
  $('astroSetup').hidden = Boolean(sign);
  $('astroReading').hidden = !sign;
  if (sign) $('astroReadingText').textContent = reading(sign, s).join(' ');

  const moon = s.bodies.find((b) => b.name === 'Moon');
  $('astroPhase').querySelector('.astro-lit').setAttribute('d', moonPath(s.phase));
  $('astroMoonName').textContent = t(PHASES[phaseIndex(s.phase)]);
  $('astroMoonLine').textContent = t('{0} lit · in {1}', pct(s.lit * 100), SIGN[moon.sign]);

  $('astroBodies').replaceChildren(...s.bodies.filter((b) => b.name !== 'Moon').map((b) => {
    const li = document.createElement('li');
    li.append(Object.assign(document.createElement('span'), { className: 'astro-body', textContent: BODY[b.name] }),
      Object.assign(document.createElement('span'), { className: 'muted', textContent: SIGN[b.sign] }));
    if (b.retrograde) li.append(Object.assign(document.createElement('abbr'), { className: 'astro-retro', title: t('retrograde'), textContent: 'R' }));
    return li;
  }));

  $('astroEvents').replaceChildren(...upcoming(now, 2).map((e) => {
    const li = document.createElement('li');
    const name = e.event === 'new' ? 'New moon' : e.event === 'full' ? 'Full moon' : ECLIPSES[e.event][e.kind];
    li.append(Object.assign(document.createElement('span'), { textContent: t(name) }),
      Object.assign(document.createElement('span'), { className: 'muted', textContent: day(e.date) }));
    return li;
  }));

  const sun = settings.sun;
  $('astroSun').textContent = sun ? t('Sunrise {0} · sunset {1}', time(sun.rise), time(sun.set)) + (settings.place ? ` · ${settings.place.name}` : '') : '';
  $('astroLocate').hidden = !bridge.isHosted || !sun || sun.located;
  $('astroLocateText').textContent = locating === 'failed'
    ? t("Windows didn't give a location. Turn it on in Windows Settings → Privacy & security → Location, then try again.")
    : t('Rough times. Choose your place, or let Verti use Windows location.');
  $('astroLocateBtn').disabled = locating === 'finding';
  $('astroLocateBtn').textContent = locating === 'finding' ? t('Finding your location…') : t('Use my location');
  $('astroPlaceBtn').hidden = !bridge.isHosted || !$('astroPlace').hidden;
  $('astroPlaceBtn').textContent = settings.place ? t('Change place') : t('Choose a place');
}

/** Up to 8 places matching `query`, from Open-Meteo's free place search (only the typed text is sent). */
async function findPlaces(query) {
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=8&language=${lang}&format=json`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const places = ((await res.json()).results ?? []).map((p) => ({
    name: p.name, lat: p.latitude, lon: p.longitude,
    where: [...new Set([p.name, p.admin1, p.country].filter(Boolean))].join(', '),
  }));
  return places.filter((p, i) => places.findIndex((q) => q.where === p.where) === i); // villages of one name in one region read the same
}

function showPicker(open) {
  $('astroPlace').hidden = !open;
  $('astroPlaceBtn').setAttribute('aria-expanded', String(open));
  clearTimeout(searchTimer);
  search++;
  $('astroPlaceQuery').value = '';
  $('astroPlaces').replaceChildren();
  $('astroPlaceStatus').textContent = '';
  $('astroPlaceClear').hidden = !settings.place;
  render();
  (open ? $('astroPlaceQuery') : $('astroPlaceBtn')).focus();
}

/** From the settings: the birth date (for the sign) and today's sunrise and sunset. */
export function setAstrologySettings({ birthDate = '', sun = null, place = null }) {
  const same = birthDate === settings.birthDate && JSON.stringify(sun) === JSON.stringify(settings.sun) && JSON.stringify(place) === JSON.stringify(settings.place);
  if (same && locating !== 'finding') return;
  if (locating === 'finding') locating = sun?.located ? '' : 'failed'; // the host answers "locate" with settings
  settings = { birthDate, sun, place };
  render();
}

/** `onBirthDate` saves a birth date typed on the card, `onPlace` a place chosen on it ({ name, lat, lon }, or null). */
export function initAstrology({ onBirthDate, onPlace }) {
  const input = $('astroBirth');
  input.max = dayKey(new Date());
  input.addEventListener('change', () => {
    if (input.value && input.checkValidity()) onBirthDate(input.value);
  });
  $('astroLocateBtn').addEventListener('click', () => {
    locating = 'finding';
    bridge.send('locate');
    render();
  });
  $('astroPlaceBtn').addEventListener('click', () => showPicker(true));
  $('astroPlaceCancel').addEventListener('click', () => showPicker(false));
  $('astroPlaceClear').addEventListener('click', () => {
    onPlace(null);
    showPicker(false);
  });
  $('astroPlaceQuery').addEventListener('input', () => {
    clearTimeout(searchTimer);
    const query = $('astroPlaceQuery').value.trim();
    const mine = ++search;
    $('astroPlaces').replaceChildren();
    $('astroPlaceStatus').textContent = '';
    if (query.length < 2) return;
    searchTimer = setTimeout(async () => {
      $('astroPlaceStatus').textContent = t('Searching…');
      const found = await findPlaces(query).catch(() => null);
      if (mine !== search) return;
      $('astroPlaceStatus').textContent = !found ? t("Can't reach {0}.", 'Open-Meteo') : found.length ? '' : t('No places found.');
      $('astroPlaces').replaceChildren(...(found ?? []).map((p) => {
        const b = Object.assign(document.createElement('button'), { type: 'button', textContent: p.where });
        b.addEventListener('click', () => {
          onPlace({ name: p.name, lat: p.lat, lon: p.lon });
          showPicker(false);
        });
        const li = document.createElement('li');
        li.append(b);
        return li;
      }));
    }, 400);
  });
  render();
  setInterval(render, 30 * 60e3); // the Moon moves about a degree in two hours
  document.addEventListener('clock24', render);
}
