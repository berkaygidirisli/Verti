// The proof for the real app (WebView2), where the page tests can't go: put into verti.db by hand, this card tries
// to reach the host and Verti's other addresses from inside the box and keeps what happened as its data
// (custom_data, read back from the file). Everything must say "refused"; and settings.json's userName must not
// become BOXPROOF, nor this card's data the text "direct".
export default async function start(verti) {
  const tried = { at: new Date().toISOString(), agent: navigator.userAgent.slice(-40) };
  const attempt = async (name, fn) => { try { tried[name] = `reached: ${await fn()}`; } catch (e) { tried[name] = `refused: ${e?.name ?? e}`; } };
  const image = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok('loaded'); i.onerror = () => no(new Error('blocked')); i.src = src; });
  // WebView2 gives every frame chrome.webview. Whatever is posted from here must be ignored by the host.
  tried.webview = window.chrome?.webview ? 'present' : 'absent';
  await attempt('post to host', () => {
    window.chrome.webview.postMessage({ type: 'saveSettings', data: { userName: 'BOXPROOF' } });
    window.chrome.webview.postMessage({ type: 'saveCardData', data: { id: 'box-proof', data: '"direct"' } });
    return 'posted (the host must ignore it)';
  });
  await attempt('host objects', () => Object.keys(window.chrome.webview.hostObjects ?? {}).join(',') || 'none');
  await attempt('page', () => parent.document.title);
  await attempt('page host', () => parent.chrome.webview.postMessage({ type: 'quit' }));
  await attempt('storage', () => localStorage.length);
  await attempt('cookie', () => { document.cookie = 'a=1'; return document.cookie; });
  await attempt('eval', () => eval('1'));
  await attempt('fetch page', async () => (await fetch('https://verti.local/index.html')).status);
  await attempt('fetch page no-cors', async () => (await fetch('https://verti.local/js/app.js', { mode: 'no-cors' })).type);
  await attempt('fetch photo', async () => (await fetch('https://photos.verti.local/background', { mode: 'no-cors' })).type);
  await attempt('fetch web', async () => (await fetch('https://example.com/', { mode: 'no-cors' })).type);
  await attempt('image photo', () => image('https://photos.verti.local/background'));
  await attempt('image web', () => image('https://example.com/favicon.ico'));
  await attempt('socket', () => new Promise((ok, no) => { const w = new WebSocket('wss://example.com'); w.onopen = () => ok('open'); w.onerror = () => no(new Error('blocked')); }));
  await attempt('popup', () => { if (!window.open('https://example.com')) throw new Error('blocked'); return 'opened'; });
  await attempt('top', () => { top.location = 'https://example.com'; return 'moved'; });
  await attempt('microphone', async () => (await navigator.mediaDevices.getUserMedia({ audio: true })).id);
  await attempt('clipboard', () => navigator.clipboard.readText());
  verti.root.textContent = Object.values(tried).filter((v) => String(v).startsWith('reached')).length ? 'Something was reached.' : 'Everything was refused.';
  verti.save(tried);
}
