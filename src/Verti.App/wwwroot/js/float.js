// The assistant's panel in a small window above other windows (float.html; `AssistantFloat` in the host). It only
// shows what the page's own panel shows (the host passes `assistantPanel` on as `panel`) and sends back what is
// pressed or typed here (`floatAction`), which the page runs through its own buttons: nothing is decided here.
import * as bridge from './bridge.js';
import { translatePage } from './i18n.js';
import { renderMarkdown } from './markdown.js';

/** Draws the panel as the page's is. Every text is set as text; the reply goes through the same Markdown as there. */
export function showPanel(doc, p) {
  const $ = (id) => doc.getElementById(id);
  const root = doc.documentElement;
  for (const [name, value] of Object.entries(p.look?.theme ?? {})) root.style.setProperty(`--${name}`, String(value));
  root.style.colorScheme = p.look?.scheme === 'dark' ? 'dark' : 'light';
  doc.body.classList.toggle('no-anim', !!p.look?.still);
  $('assistant').dataset.state = String(p.state ?? 'idle');
  $('assistantStatus').textContent = String(p.status ?? '');
  $('assistantStatus').classList.toggle('form-error', !!p.error);
  $('assistantHeard').hidden = !p.heard;
  $('assistantHeard').textContent = String(p.heard ?? '');
  if ($('assistantReply').dataset.text !== String(p.reply ?? '')) { // not drawn anew for other news: a selection or scroll in it stays
    $('assistantReply').dataset.text = String(p.reply ?? '');
    $('assistantReply').replaceChildren(p.reply ? renderMarkdown(String(p.reply)) : '');
  }
  $('assistantReply').hidden = !p.reply;
  $('assistantDone').replaceChildren(...(Array.isArray(p.done) ? p.done : []).map((d) => {
    const li = Object.assign(doc.createElement('li'), { textContent: String(d.text ?? '') });
    li.classList.toggle('undone', !!d.undone);
    return li;
  }));
  $('assistantUndo').hidden = !p.undo;
  $('assistantNewChat').hidden = !p.newChat;
  if (p.state !== 'listening') $('assistantWave').style.setProperty('--level', 0);
}

if (document.body.classList.contains('float')) {
  const $ = (id) => document.getElementById(id);
  const act = (name, text) => bridge.send('floatAction', text === undefined ? { name } : { name, text });
  translatePage();
  bridge.on('panel', (p) => showPanel(document, p));
  bridge.on('assistantLevel', ({ level }) => {
    if ($('assistant').dataset.state === 'listening') $('assistantWave').style.setProperty('--level', Math.max(0, Math.min(1, Number(level) || 0)));
  });
  $('assistantClose').addEventListener('click', () => act('close'));
  $('assistantUndo').addEventListener('click', () => act('undo'));
  $('assistantNewChat').addEventListener('click', () => { act('newChat'); $('assistantInput').focus(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') act('close'); });
  // The page's panel closes by itself after a while; typing here keeps it open (told at most every 5 s).
  let told = 0;
  $('assistantInput').addEventListener('input', () => {
    if (Date.now() - told < 5000) return;
    told = Date.now();
    act('typing');
  });
  $('assistantForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('assistantInput').value.trim().slice(0, 1000);
    if (!text) return;
    $('assistantInput').value = '';
    act('ask', text);
  });
  document.documentElement.dataset.ready = '';
  bridge.send('floatReady');
}
