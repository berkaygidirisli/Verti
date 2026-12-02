// Messaging with the C# host. Every message is { type, data }.
// Opened in a normal browser (no host), isHosted is false and send() is a no-op,
// so the UI can be developed with a plain static server.
const webview = window.chrome?.webview;

export const isHosted = Boolean(webview);

const handlers = new Map();

export function on(type, handler) {
  if (!handlers.has(type)) handlers.set(type, []);
  handlers.get(type).push(handler);
}

export function send(type, data = {}) {
  webview?.postMessage({ type, data });
}

webview?.addEventListener('message', (event) => {
  const { type, data } = event.data ?? {};
  for (const handler of handlers.get(type) ?? []) handler(data);
});
