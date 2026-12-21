// Language. English is written in the code and index.html; Turkish comes from i18n/tr.json (English text → Turkish),
// which the host reads too (Services/Strings.cs). The host sets window.vertiLang before the page loads; a new
// language reloads the page, so everything here is fixed for the page's life.
import tr from '../i18n/tr.json' with { type: 'json' };

export const lang = (window.vertiLang ?? localStorage.getItem('verti.lang')) === 'tr' ? 'tr' : 'en';
/** For toLocaleDateString and friends. English is en-GB: the day before the month, "Friday, 18 December 2026" (owner, 2026-12-21). */
export const locale = lang === 'tr' ? 'tr-TR' : 'en-GB';
/** For a 12-hour time: en-GB writes "2:00 pm", and the clock and cards read "2:00 PM". */
export const timeLocale = lang === 'tr' ? 'tr-TR' : 'en-US';
const table = lang === 'tr' ? tr : {};

/** The text in the current language, with {0}, {1}… filled from `args`. Missing → English. */
export function t(en, ...args) {
  const text = table[en] ?? en;
  return args.length ? text.replace(/\{(\d)\}/g, (_, i) => args[i]) : text;
}

/** A number as the language writes it: 9.7 / 9,7. */
export const num = (n, digits = 1) => Number(n).toLocaleString(locale, { maximumFractionDigits: digits });
// Times follow the clock's 12/24-hour setting. app.js sets it, and sends 'clock24' on the document when it changes.
let hour24 = true;
/** Returns true when the setting changed. */
export function setClock24(on) {
  const changed = hour24 !== (on !== false);
  hour24 = on !== false;
  return changed;
}
/** A time ('HH:mm' or a Date) as the clock shows it: 09:30, or 9:30 AM. */
export function time(v) {
  const d = typeof v === 'string' ? new Date(`2000-01-01T${v}`) : v;
  return d.toLocaleTimeString(hour24 ? locale : timeLocale, hour24 ? { hour: '2-digit', minute: '2-digit', hour12: false } : { hour: 'numeric', minute: '2-digit', hour12: true });
}

/** A percentage: 13% / %13. */
export const pct = (n, digits = 0) => (lang === 'tr' ? `%${num(n, digits)}` : `${num(n, digits)}%`);

/** Translates index.html's fixed texts and labels, once, before anything else draws. */
export function translatePage() {
  if (lang === 'en') return;
  document.documentElement.lang = lang;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const key = node.nodeValue.trim();
    if (table[key]) node.nodeValue = node.nodeValue.replace(key, table[key]);
  }
  for (const el of document.querySelectorAll('[aria-label], [placeholder], [title]')) {
    for (const name of ['aria-label', 'placeholder', 'title']) {
      const value = el.getAttribute(name);
      if (value && table[value]) el.setAttribute(name, table[value]);
    }
  }
}
