// The voice assistant's page side: the mic button, the reply panel (what was heard, what was done, Undo, a field to
// type a request) and Settings → Assistant. The host listens, turns speech into text and asks the AI model
// (Assistant/AssistantService.cs); the actions the model asks for run here, through the cards' own functions
// (js/tools.js), so they get the same checks as the cards' buttons.
import * as bridge from './bridge.js';
import { t } from './i18n.js';
import { toolSpecs, runTool } from './tools.js';
import { pagesNow, NAMES } from './layout.js';
import { renderMarkdown } from './markdown.js';

const $ = (id) => document.getElementById(id);
const STATUS = {
  listening: 'Listening…', transcribing: 'Getting what you said…', thinking: 'Thinking…', downloading: 'Downloading…',
};
let settings = { on: true };
let refusedShown = false; // Settings shows that Windows refused the hotkey
let models = [];
let undos = [];     // this request's, newest last
let hideTimer = 0;

// ---------- The panel ----------

function show() {
  $('assistant').hidden = false;
  stayOpen();
}
function hide() {
  clearTimeout(hideTimer);
  $('assistant').hidden = true;
}
// It closes by itself a while after the last news, unless the owner is typing in it or it waits for them.
function stayOpen(ms = 20_000) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if ($('assistant').contains(document.activeElement) || $('assistant').dataset.state !== 'idle') stayOpen(ms);
    else hide();
  }, ms);
}
function setStatus(text, error = false) {
  $('assistantStatus').textContent = text;
  $('assistantStatus').classList.toggle('form-error', error);
}
/** A new request: what was asked shows, the last request's actions and Undo go. */
function startRequest(text) {
  $('assistantHeard').hidden = !text;
  $('assistantHeard').textContent = text ? t('“{0}”', text) : '';
  $('assistantReply').hidden = true;
  $('assistantDone').replaceChildren();
  $('assistantUndo').hidden = true;
  undos = [];
}

/** What the page tells the model about itself: the pages and their cards. */
function context() {
  const { page, pages } = pagesNow();
  const name = (id) => NAMES[id] ?? id;
  const lines = pages.map((ids, i) => `Page ${i + 1}${i === page ? ' (on screen)' : ''}: ${ids.map(name).join(', ') || 'empty'}`);
  const on = new Set(pages.flat());
  const off = Object.keys(NAMES).filter((id) => !on.has(id));
  return `## The screen\n${lines.join('\n')}${off.length ? `\nNot on any page: ${off.map(name).join(', ')}` : ''}`;
}

function ask(text) {
  startRequest(text);
  show();
  bridge.send('assistantAsk', { text, tools: toolSpecs(), context: context() });
}

function downloadText() {
  const d = models.find((m) => m.downloading);
  return d ? t('Downloading {0}: {1}', d.name, `${Math.floor((d.received / d.total) * 100)}%`) : t(STATUS.downloading);
}

function onState({ state, error }) {
  $('assistant').dataset.state = state;
  $('assistantWave').style.setProperty('--level', 0);
  $('assistantMic').classList.toggle('active', state === 'listening');
  $('assistantMic').setAttribute('aria-pressed', String(state === 'listening'));
  if (state !== 'idle') show();
  if (state === 'listening') startRequest('');
  if (error) { setStatus(error, true); show(); }
  else setStatus(state === 'downloading' ? downloadText() : STATUS[state] ? t(STATUS[state]) : '');
}

async function onCall({ id, name, args }) {
  const { result, done, undo } = await runTool(name, args);
  if (done) $('assistantDone').append(Object.assign(document.createElement('li'), { textContent: done }));
  if (undo) {
    undos.push(undo);
    $('assistantUndo').hidden = false;
  }
  bridge.send('assistantResult', { id, result });
}

function onReply({ text }) {
  setStatus('');
  $('assistantReply').hidden = !text;
  $('assistantReply').replaceChildren(renderMarkdown(text));
  show();
}

// ---------- Settings → Assistant ----------

// The ready-made services of "Connect to": each is an OpenAI-compatible address, so nobody has to type one. An
// address that is none of these shows as "Another server or agent".
const SERVICES = {
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  openrouter: 'https://openrouter.ai/api/v1',
  ollama: 'http://localhost:11434/v1',
  lmstudio: 'http://localhost:1234/v1',
};
const serviceOf = (url) => Object.keys(SERVICES).find((id) => SERVICES[id] === url.replace(/\/+$/, '')) ?? 'other';
/** What "Connect to" shows for the settings: none, claude, a service or other. */
const connection = (s) => (s.backend === 'server' ? serviceOf(s.serverUrl ?? '') : s.backend === 'claude' ? 'claude' : 'none');
const size = (bytes) => (bytes >= 1e9 ? t('{0} GB', (bytes / 1e9).toFixed(1)) : t('{0} MB', Math.round(bytes / 1e6)));

/** The assistant's part of the `settings` message. */
/** The connected model's name, as Settings has it ('' = none known). */
export const assistantModel = () => (settings.backend === 'claude' ? settings.claudeModel : settings.backend === 'server' ? settings.serverModel : '') || '';

export function setAssistantSettings(s) {
  if (!s) return;
  settings = s;
  $('assistantMic').hidden = !bridge.isHosted || !s.on;
  if (!s.on) hide();
  $('assistantOn').checked = s.on;
  $('assistantHotkeyText').textContent = s.hotkey;
  for (const box of document.querySelectorAll('[data-amod]')) box.checked = (s.hotkeyModifiers & Number(box.dataset.amod)) !== 0;
  $('assistantHotkeyKey').value = String(s.hotkeyKey);
  // Windows refused the hotkey (another program holds it): say so where it is changed, instead of a key that does nothing.
  if (s.hotkeyRefused) {
    $('assistantHotkeyError').textContent = t('{0} is taken by Windows or another app.', s.hotkey);
    $('assistantHotkeyEditor').open = true;
  } else if (refusedShown) $('assistantHotkeyError').textContent = ''; // only the line put there above: a form's own error stays
  refusedShown = !!s.hotkeyRefused;
  $('assistantMic').title = t('Ask Verti ({0})', s.hotkey);
  $('assistantSpeech').value = s.speech;
  $('assistantWake').value = s.wake;
  $('assistantWakeFile').textContent = s.wakeModel || t('No file chosen');
  $('assistantWakeFileRow').hidden = s.wake !== 'custom';
  $('assistantVoice').checked = s.voice;
  $('assistantVoiceRows').hidden = !s.voice;
  $('assistantVoiceEngine').value = s.voiceEngine ?? 'piper';
  $('assistantVoiceTr').value = s.voiceTr ?? 'fahrettin';
  $('assistantVoiceEn').value = s.voiceEn ?? 'ryan';
  for (const row of document.querySelectorAll('[data-voice-row]')) row.hidden = $('assistantVoiceEngine').value !== 'piper';
  $('assistantWindowsVoiceNote').hidden = $('assistantVoiceEngine').value !== 'windows';
  if (connection(s) !== connection(shown ?? s) || s.serverModel !== shown?.serverModel || s.claudeModel !== shown?.claudeModel) setTestResult('');
  shown = s;
  $('assistantBackend').value = connection(s);
  $('assistantNoneNote').hidden = connection(s) !== 'none';
  $('assistantServerRow').hidden = s.backend !== 'server';
  $('assistantClaudeRow').hidden = s.backend !== 'claude';
  $('assistantTestRow').hidden = connection(s) === 'none';
  if (document.activeElement !== $('assistantServerUrl')) $('assistantServerUrl').value = s.serverUrl;
  if (document.activeElement !== $('assistantServerModel')) $('assistantServerModel').value = s.serverModel;
  if (document.activeElement !== $('assistantClaudeModel')) $('assistantClaudeModel').value = s.claudeModel;
  for (const provider of ['openai', 'claude']) {
    $(`${provider}Key`).placeholder = t(s.keys?.[provider] ? 'Saved. Type a new one to change it' : 'Paste the API key');
    $(`${provider}ForgetKey`).hidden = !s.keys?.[provider];
  }
  for (const id of ['assistantDetails']) $(id).hidden = !s.on;
}

function renderModels() {
  $('assistantModels').replaceChildren(...models.map((m) => {
    const li = document.createElement('li');
    li.className = 'assistant-model';
    const percent = `${Math.floor((m.received / m.total) * 100)}%`;
    const state = m.have ? t('Downloaded') : m.downloading ? percent : m.stopped ? t('Stopped ({0})', percent) : m.error ? t('Download failed') : t('Not downloaded');
    const right = Object.assign(document.createElement('span'), { className: 'assistant-model-state' });
    right.append(Object.assign(document.createElement('span'), { className: 'muted', textContent: `${size(m.total || m.size)} · ${state}` }));
    if (m.downloading) {
      // Stops this file; what came is kept, and "Download now" carries on from there.
      const stop = Object.assign(document.createElement('button'), { type: 'button', className: 'btn small', textContent: t('Stop') });
      stop.setAttribute('aria-label', t('Stop downloading {0}', m.name));
      stop.addEventListener('click', () => { stop.disabled = true; bridge.send('assistantStopDownload', { id: m.id }); });
      right.append(stop);
    }
    li.append(Object.assign(document.createElement('span'), { textContent: m.name }), right);
    return li;
  }));
  const missing = models.some((m) => !m.have);
  $('assistantDownloadNow').hidden = !missing;
  $('assistantDownloadNow').disabled = models.some((m) => m.downloading);
  $('assistantModelsFolder').textContent = models.folder ?? '';
  if ($('assistant').dataset.state === 'downloading') setStatus(downloadText());
}

const save = (patch) => bridge.send('saveAssistant', patch);

let shown = null; // the settings the AI model fields show: a test's result is about them
function setTestResult(text, testing = false) {
  $('assistantTestResult').textContent = text;
  $('assistantTest').disabled = testing;
}

export function initAssistant() {
  $('assistantMic').addEventListener('click', () => {
    show();
    bridge.send('assistantListen');
  });
  $('assistantClose').addEventListener('click', () => {
    if ($('assistant').dataset.state !== 'idle') bridge.send('assistantCancel');
    hide();
  });
  $('assistant').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    $('assistantClose').click();
  });
  // Typing a request: the models load meanwhile, so the answer doesn't wait for them.
  $('assistantInput').addEventListener('focus', () => bridge.send('assistantPrepare', {}));
  $('assistantForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('assistantInput').value.trim().slice(0, 1000);
    if (!text) return;
    $('assistantInput').value = '';
    ask(text);
  });
  $('assistantUndo').addEventListener('click', async () => {
    for (const undo of undos.reverse()) await undo();
    undos = [];
    $('assistantUndo').hidden = true;
    for (const li of $('assistantDone').children) li.classList.add('undone');
    setStatus(t('Undone.'));
    stayOpen();
  });

  bridge.on('assistant', onState);
  bridge.on('assistantHeard', ({ text }) => {
    if (!text) { startRequest(''); setStatus(t("I didn't catch that.")); stayOpen(8000); return; }
    ask(text);
  });
  // While it listens, the bars follow the microphone's level (about 12 a second), so it's plain that it hears.
  bridge.on('assistantLevel', ({ level }) => {
    if ($('assistant').dataset.state === 'listening') $('assistantWave').style.setProperty('--level', Math.max(0, Math.min(1, Number(level) || 0)));
  });
  // The conversation goes on from request to request (the host keeps it); "New chat" starts over.
  bridge.on('assistantChat', ({ requests }) => { $('assistantNewChat').hidden = !(requests > 0); });
  $('assistantNewChat').addEventListener('click', () => {
    bridge.send('assistantNewChat');
    startRequest('');
    setStatus(t('New chat started.'));
    $('assistantInput').focus();
    stayOpen();
  });
  bridge.on('assistantCall', onCall);
  bridge.on('assistantReply', onReply);
  bridge.on('assistantModels', (m) => {
    models = Object.assign(m.items, { folder: m.folder });
    renderModels();
  });
  bridge.on('assistantHotkey', ({ error }) => {
    $('assistantHotkeyError').textContent = error ?? '';
    if (!error) $('assistantHotkeyEditor').open = false;
  });

  // Settings → Assistant.
  $('assistantOn').addEventListener('change', (e) => save({ on: e.target.checked }));
  $('assistantSpeech').addEventListener('change', (e) => save({ speech: e.target.value }));
  $('assistantVoice').addEventListener('change', (e) => save({ voice: e.target.checked }));
  $('assistantVoiceEngine').addEventListener('change', (e) => save({ voiceEngine: e.target.value }));
  $('assistantVoiceTr').addEventListener('change', (e) => save({ voiceTr: e.target.value }));
  $('assistantVoiceEn').addEventListener('change', (e) => save({ voiceEn: e.target.value }));
  $('assistantWake').addEventListener('change', (e) => {
    // An own model needs its file first; the host turns it on once one is chosen.
    if (e.target.value === 'custom' && !settings.wakeModel) {
      e.target.value = settings.wake;
      bridge.send('pickWakeModel');
    } else save({ wake: e.target.value });
  });
  $('pickWakeModel').addEventListener('click', () => bridge.send('pickWakeModel'));
  $('assistantBackend').addEventListener('change', (e) => {
    const to = e.target.value;
    if (to === 'none' || to === 'claude') save({ backend: to });
    else if (to !== 'other') save({ backend: 'server', serverUrl: SERVICES[to], ...(serviceOf(settings.serverUrl ?? '') === to ? {} : { serverModel: '' }) });
    // Another server: the address is the owner's to type; a service's address would show as that service again.
    else save({ backend: 'server', ...(serviceOf(settings.serverUrl ?? '') === 'other' ? {} : { serverUrl: '', serverModel: '' }) });
  });
  $('assistantTest').addEventListener('click', () => {
    setTestResult(t('Testing…'), true);
    bridge.send('assistantTest');
  });
  bridge.on('assistantTest', ({ ok, error }) => setTestResult(ok ? t('Connected. The model answered.') : error || t('Something went wrong with the assistant.')));
  for (const [id, key] of [['assistantServerUrl', 'serverUrl'], ['assistantServerModel', 'serverModel'], ['assistantClaudeModel', 'claudeModel']]) {
    $(id).addEventListener('change', (e) => save({ [key]: e.target.value.trim() }));
  }
  // Keys go to the host only, which keeps them encrypted; they come back as "one is saved".
  for (const provider of ['openai', 'claude']) {
    $(`${provider}Key`).addEventListener('change', (e) => {
      const key = e.target.value.trim();
      e.target.value = '';
      if (key) bridge.send('assistantKey', { provider, key });
    });
    $(`${provider}ForgetKey`).addEventListener('click', () => bridge.send('assistantKey', { provider, key: '' }));
  }
  $('assistantDownloadNow').addEventListener('click', () => bridge.send('assistantDownload'));
  $('assistantHotkeyKey').append(...[
    ...Array.from({ length: 26 }, (_, i) => [0x41 + i, String.fromCharCode(0x41 + i)]),
    ...Array.from({ length: 10 }, (_, i) => [0x30 + i, String(i)]),
    ...Array.from({ length: 12 }, (_, i) => [0x70 + i, `F${i + 1}`]),
  ].map(([vk, name]) => new Option(name, String(vk))));
  $('saveAssistantHotkey').addEventListener('click', () => {
    const modifiers = [...document.querySelectorAll('[data-amod]')].reduce((m, box) => (box.checked ? m | Number(box.dataset.amod) : m), 0);
    $('assistantHotkeyError').textContent = modifiers ? '' : t('Pick at least one of Win, Ctrl, Alt or Shift.');
    if (modifiers) bridge.send('setAssistantHotkey', { modifiers, key: Number($('assistantHotkeyKey').value) });
  });
  $('tab-assistant').hidden = !bridge.isHosted; // the models are the host's
  if (bridge.isHosted) { bridge.send('getAssistantModels'); bridge.send('getAssistantChat'); }
}
