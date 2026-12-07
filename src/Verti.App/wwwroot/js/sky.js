// The sky for the astrology card, worked out on this PC (Astronomy Engine, MIT, in js/vendor): signs of the Sun, Moon
// and planets, the Moon's phase, retrogrades, and the coming new and full moons and eclipses. Tropical zodiac.
import * as A from './vendor/astronomy.js';

export const SIGNS = ['aries', 'taurus', 'gemini', 'cancer', 'leo', 'virgo', 'libra', 'scorpio', 'sagittarius', 'capricorn', 'aquarius', 'pisces'];
export const BODIES = ['Sun', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn'];

/** Where a body is along the ecliptic as seen from Earth, 0–360°. */
const longitude = (body, when) => (body === 'Moon' ? A.EclipticGeoMoon(when).lon : A.Ecliptic(A.GeoVector(body, when, true)).elon);
const signOf = (deg) => SIGNS[Math.floor((((deg % 360) + 360) % 360) / 30)];

/** The sun sign of a birth date (`YYYY-MM-DD`): where the Sun was at noon that day, so a sign's first or last day is right too. */
export function sunSign(date) {
  const [y, m, d] = date.split('-').map(Number);
  return signOf(longitude('Sun', new Date(y, m - 1, d, 12)));
}

/** The sky now: the Moon's phase (0° new, 90° first quarter, 180° full, 270° last quarter) and how much of it is lit,
 *  and each body's sign; a planet is retrograde while it moves backwards along the ecliptic, as seen from here. */
export function sky(when = new Date()) {
  const later = new Date(+when + 3600e3);
  return {
    phase: A.MoonPhase(when),
    lit: A.Illumination('Moon', when).phase_fraction,
    bodies: BODIES.map((name) => {
      const now = longitude(name, when);
      const moved = ((longitude(name, later) - now + 540) % 360) - 180;
      return { name, sign: signOf(now), retrograde: name !== 'Sun' && name !== 'Moon' && moved < 0 };
    }),
  };
}

/** The next `count` new and full moons, and the next lunar and solar eclipse (`kind` its type: penumbral, partial,
 *  total, annular), in date order. Solar eclipses are the next anywhere on Earth, not only ones seen from here. */
export function upcoming(when = new Date(), count = 4) {
  const out = [];
  for (let q = A.SearchMoonQuarter(when); out.length < count; q = A.NextMoonQuarter(q)) {
    if (q.quarter % 2 === 0) out.push({ event: q.quarter === 0 ? 'new' : 'full', date: q.time.date });
  }
  const lunar = A.SearchLunarEclipse(when);
  const solar = A.SearchGlobalSolarEclipse(when);
  out.push({ event: 'lunarEclipse', kind: lunar.kind, date: lunar.peak.date }, { event: 'solarEclipse', kind: solar.kind, date: solar.peak.date });
  return out.sort((a, b) => a.date - b.date);
}
