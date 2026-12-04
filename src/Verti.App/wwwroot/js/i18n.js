// Language. English is written in the code and index.html; Turkish comes from i18n/tr.json (English text → Turkish),
// which the host reads too (Services/Strings.cs). The host sets window.vertiLang before the page loads; a new
// language reloads the page, so everything here is fixed for the page's life.
import tr from '../i18n/tr.json' with { type: 'json' };

export const lang = (window.vertiLang ?? localStorage.getItem('verti.lang')) === 'tr' ? 'tr' : 'en';
/** For toLocaleDateString and friends; undefined = the browser's own (English). */
export const locale = lang === 'tr' ? 'tr-TR' : undefined;
const table = lang === 'tr' ? tr : {};

/** The text in the current language, with {0}, {1}… filled from `args`. Missing → English. */
export function t(en, ...args) {
  const text = table[en] ?? en;
  return args.length ? text.replace(/\{(\d)\}/g, (_, i) => args[i]) : text;
}

/** A number as the language writes it: 9.7 / 9,7. */
export const num = (n, digits = 1) => Number(n).toLocaleString(locale, { maximumFractionDigits: digits });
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
