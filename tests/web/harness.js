// Loads the real page (index.html's markup and js/app.js) behind a fake host, then runs the *.test.js files.
// The fake host stands where WebView2 puts window.chrome.webview, so the page runs as it does in Verti: tests send
// the messages MainWindow sends (host) and read what the page sent back (sent).

const query = new URLSearchParams(location.search);
window.vertiCards = '/'; // built cards' box and files come from this server (run.mjs), not https://cards.verti.local
// Custom cards are left out of 2.0 (js/features.js) but kept, so their tests still run: in a run of their own, with the
// part turned on as the host would turn it on. The other runs test the page as it ships, without them.
if (query.has('custom')) window.vertiCustomCards = true;
if (query.get('lang')) window.vertiLang = query.get('lang'); // the host sets this before the page loads

const listeners = [];
/** Every { type, data } the page sent to the host, oldest first. */
export const sent = [];
window.chrome = {
  webview: {
    addEventListener: (type, fn) => type === 'message' && listeners.push(fn),
    postMessage: (message) => sent.push(structuredClone(message)),
  },
};

/** A message from the host, as MainWindow's Post sends it. */
export const host = (type, data) => listeners.forEach((fn) => fn({ data: { type, data } }));
/** What the page last sent of this type, or undefined. */
export const lastSent = (type) => sent.findLast((m) => m.type === type)?.data;
export const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
export const $ = (id) => document.getElementById(id);
export const tall = () => innerHeight > innerWidth;
/** The grid on screen as saveLayout has it: columns, rows (6 to a block) and a row's height (layout.js sets them on .grid). */
export function gridNow() {
  const style = getComputedStyle(document.querySelector('.grid'));
  return { cols: Number(style.getPropertyValue('--cols')), rows: Number(style.getPropertyValue('--blocks')) * 6, row: parseFloat(style.getPropertyValue('--row')) };
}
export const english = () => document.documentElement.lang !== 'tr';
/** A run of the screen matrix (run.mjs, VERTI_SCREENS=1): another resolution, Windows scaling and Size. */
export const matrix = () => query.has('matrix');
/** Whether this run has custom cards (run.mjs: "custom cards", and the screen matrix). */
export const customCards = () => query.has('custom');
const CUSTOM = ['Custom cards:', 'Command card:', 'Animation card:', 'Built card:', 'Assistant: my_card_build', 'Assistant: a built card'];
// What the screen matrix runs: the tests that hold on any screen.
const MATRIX = ['Default layout:', 'Random layouts:', 'Layout mode draws the grid smaller', 'Custom cards: each size'];

const tests = [];
/** A test; `when` says on which run it applies (portrait, landscape, Turkish). */
export function test(name, fn, when = () => true) {
  tests.push({ name, fn, when });
}

export function eq(actual, expected, what = 'value') {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
}

export function ok(condition, what) {
  if (!condition) throw new Error(what);
}

window.vertiTests = (async () => {
  const page = new DOMParser().parseFromString(await (await fetch('/index.html')).text(), 'text/html');
  for (const script of page.querySelectorAll('script')) script.remove();
  // The page's content security policy, on this document too, so every test also runs under it; what it refuses
  // is collected and fails the run (the last result below).
  const policy = page.querySelector('meta[http-equiv="Content-Security-Policy"]');
  // One addition: the tests play songs they make themselves (a blob) or that aren't there (this server).
  if (policy) policy.content = policy.content.replace('media-src ', "media-src 'self' blob: ");
  // And one more: this server stands in for the host's address for built cards (window.vertiCards below).
  if (policy) policy.content = policy.content.replace('frame-src ', "frame-src 'self' ");
  if (policy) document.head.append(document.importNode(policy));
  const refused = [];
  document.addEventListener('securitypolicyviolation', (e) => refused.push(`${e.violatedDirective}: ${e.blockedURI || 'inline'}`));
  document.body.replaceWith(document.adoptNode(page.body));
  await import('/js/app.js');
  for (const file of ['layout', 'cards', 'custom', 'box', 'general', 'pickers', 'assistant', 'random']) await import(`./${file}.test.js`);

  const results = [];
  const grep = query.get('grep')?.toLowerCase(); // only the tests whose name has this (run.mjs: VERTI_TESTS)
  for (const t of tests) {
    if (!t.when() || (grep && !t.name.toLowerCase().includes(grep))) continue;
    if (matrix() && !MATRIX.some((m) => t.name.startsWith(m))) continue;
    // Custom card tests need the part on; the run that has it on runs those and what else names it ("Without custom cards:" needs it off).
    if (!matrix() && CUSTOM.some((c) => t.name.startsWith(c)) !== customCards()) continue;
    try {
      await t.fn();
      results.push({ name: t.name, ok: true });
    } catch (e) {
      results.push({ name: t.name, ok: false, error: e?.message ?? String(e) });
    }
    // Back to the start state, so a test that failed halfway can't hide the next one's failure.
    host('mode', { edit: false, attach: '' });
    host('layout', { saved: null });
    host('settings', { snapCards: false, animations: true });
  }
  if (!grep) results.push(!policy ? { name: 'Content security policy', ok: false, error: 'index.html has no policy' }
    : refused.length ? { name: 'Content security policy', ok: false, error: `refused: ${[...new Set(refused)].join(', ')}` }
    : { name: 'Content security policy', ok: true });
  return results;
})();
