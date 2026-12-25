// Runs the page tests in headless Edge (or Chrome): node tests/web/run.mjs
// Nothing to install: Node's own web server and WebSocket, and the Edge every Windows PC has. It serves the page
// (src/Verti.App/wwwroot) and the tests (tests/web), opens tests/web/index.html once per screen and language, and
// prints what failed. Exit code 1 when anything did. VERTI_TESTS=<text> runs only the tests whose name has it,
// VERTI_RUNS=portrait,landscape only those runs.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { extname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';

const repo = resolve(import.meta.dirname, '../..');
// /card/: the built cards the tests use, where the host serves a card's own files (Services/CardBox.cs).
const ROOTS = [['/tests/', join(repo, 'tests', 'web')], ['/card/', join(repo, 'tests', 'web', 'card')], ['/', join(repo, 'src', 'Verti.App', 'wwwroot')]];
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};
const ALL_RUNS = [
  { name: 'portrait', width: 1080, height: 1920, query: '' },
  { name: 'landscape', width: 1920, height: 1080, query: '' },
  { name: 'Turkish', width: 1080, height: 1920, query: '?lang=tr' },
  { name: 'custom cards', width: 1080, height: 1920, query: '?custom=1' }, // the part left out of 2.0, turned on (harness.js)
];
// The screen matrix (VERTI_SCREENS=1, slow): each resolution at Windows scaling 100–175% × Verti's Size 70% and 100%,
// the page at the CSS size and pixel ratio Verti's window would have (a landscape screen less a 48 px taskbar).
const SCREENS = [[1920, 1080], [2560, 1440], [3840, 2160], [3440, 1440], [1080, 1920]].flatMap(([w, h]) => [1, 1.25, 1.5, 1.75].flatMap((win) => [0.7, 1].map((size) => {
  const ratio = win * size;
  return { name: `${w}×${h} at ${win * 100}% × Size ${size * 100}%`, width: Math.round(w / ratio), height: Math.round((h - (w > h ? 48 * win : 0)) / ratio), ratio, query: '?matrix=1&custom=1' };
})));
const RUNS = (process.env.VERTI_SCREENS ? SCREENS : ALL_RUNS).filter((r) => !process.env.VERTI_RUNS || process.env.VERTI_RUNS.split(',').includes(r.name));
const grep = process.env.VERTI_TESTS ? `grep=${encodeURIComponent(process.env.VERTI_TESTS)}` : '';

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const [prefix, root] = ROOTS.find(([p]) => path.startsWith(p));
  let file = resolve(root, '.' + path.slice(prefix.length - 1));
  if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  if (path.endsWith('/')) file = join(file, 'index.html');
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', 'access-control-allow-origin': '*' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = [
  join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  join(process.env.ProgramFiles ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  join(process.env.ProgramFiles ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
].find(existsSync);
if (!browser) throw new Error('Neither Edge nor Chrome was found.');

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Opens the tests in a fresh browser (fresh profile, so no localStorage) at this size; returns results and page errors. */
async function run({ width, height, query, ratio = 1 }) {
  const profile = mkdtempSync(join(tmpdir(), 'verti-web-test-'));
  const child = spawn(browser, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${width},${height}`,
    `--force-device-scale-factor=${ratio}`, '--lang=en-US', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', '--mute-audio', 'about:blank',
  ], { stdio: 'ignore' });
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
    const port = readFileSync(portFile, 'utf8').split('\n')[0];
    let target;
    for (let i = 0; i < 50 && !target; i++) {
      target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
      if (!target) await sleep(100);
    }

    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done, fail) => { ws.onopen = done; ws.onerror = fail; });
    let next = 0;
    const pending = new Map();
    const waiting = new Map();
    const errors = [];
    ws.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.id) {
        const { done, fail } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) fail(new Error(msg.error.message)); else done(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        errors.push(d.exception?.description ?? d.text);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
      } else {
        waiting.get(msg.method)?.();
      }
    };
    const call = (method, params = {}) => new Promise((done, fail) => {
      pending.set(++next, { done, fail });
      ws.send(JSON.stringify({ id: next, method, params }));
    });

    await call('Runtime.enable');
    await call('Page.enable');
    // The page gets exactly the monitor's size, as Verti's window does (the headless window's frame takes some).
    // The tests look at animations, so the test machine's own "reduce motion" must not reach the page: a Windows
    // server has animations off, and the page follows that by default (Follow reduce motion).
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: ratio, mobile: false });
    const loaded = new Promise((done) => waiting.set('Page.loadEventFired', done));
    await call('Page.navigate', { url: `${origin}/tests/${query}${grep ? (query ? '&' : '?') + grep : ''}` });
    await loaded;
    // The limit's timer is cleared once the tests are done: left running, it kept Node alive for 2 minutes after every run.
    let limit;
    const result = await Promise.race([
      call('Runtime.evaluate', { expression: 'window.vertiTests', awaitPromise: true, returnByValue: true }),
      new Promise((_, fail) => { limit = setTimeout(() => fail(new Error('The tests took over 2 minutes.')), 120_000); }),
    ]).finally(() => clearTimeout(limit));
    ws.close();
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return { results: result.result.value, errors };
  } finally {
    child.kill();
    for (let i = 0; i < 20; i++) {
      try { rmSync(profile, { recursive: true, force: true }); break; } catch { await sleep(250); } // Edge lets go of it a moment after
    }
  }
}

let failed = 0;
for (const r of RUNS) {
  const { results, errors } = await run(r);
  const bad = results.filter((t) => !t.ok);
  failed += bad.length + errors.length;
  console.log(`${r.name}: ${results.length - bad.length} of ${results.length} passed`);
  for (const t of bad) console.log(`  FAIL ${t.name}\n       ${t.error}`);
  for (const e of errors) console.log(`  PAGE ERROR ${e}`);
}
server.close();
process.exitCode = failed ? 1 : 0;
