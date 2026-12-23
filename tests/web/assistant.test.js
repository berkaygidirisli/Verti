// The voice assistant's page side (js/assistant.js, js/tools.js): the cards' actions, the panel, Undo and Settings →
// Assistant. The host's part (listening, the AI model) is played by these tests: they send what AssistantService sends.
import { test, host, sent, lastSent, eq, ok, wait, tall, english, $ } from './harness.js';
import { toolSpecs, checkArgs, runTool, findItems } from '/js/tools.js';
import { renderMarkdown } from '/js/markdown.js';

const once = () => tall() && english();
const ASSISTANT = {
  on: true, hotkey: 'Win + Shift + A', hotkeyModifiers: 12, hotkeyKey: 0x41, speech: 'auto', wake: 'off', wakeModel: '', voice: true,
  voiceEngine: 'piper', voiceTr: 'fahrettin', voiceEn: 'ryan', backend: 'none', serverUrl: '', serverModel: '', claudeModel: 'claude-opus-5-5', keys: { openai: false, claude: false },
};
const count = (type) => sent.filter((m) => m.type === type).length;
/** Runs an action as the host asks for it, and returns what the page answered. */
async function call(name, args) {
  const id = `t${Math.random()}`;
  host('assistantCall', { id, name, args });
  for (let i = 0; i < 50 && !sent.some((m) => m.type === 'assistantResult' && m.data.id === id); i++) await wait(10);
  return sent.findLast((m) => m.type === 'assistantResult' && m.data.id === id)?.data.result;
}

test('Assistant: every card declares its actions, each with a schema', () => {
  const specs = toolSpecs();
  const names = specs.map((s) => s.name);
  eq(new Set(names).size, names.length, 'unique names');
  for (const name of ['todo_add', 'todo_remove', 'calendar_add', 'calendar_list', 'plans_add', 'water_drink', 'diet_log', 'subscriptions_add', 'finance_add_holding', 'music_control', 'music_play_mine', 'pages_show']) {
    ok(names.includes(name), `${name} missing`);
  }
  for (const s of specs) {
    ok(/^[a-z][a-z0-9_]{1,63}$/.test(s.name) && s.description.length <= 1000, `${s.name}: name or description`);
    eq([s.parameters.type, s.parameters.additionalProperties], ['object', false], `${s.name}: schema`);
    ok(s.parameters.required.every((r) => r in s.parameters.properties), `${s.name}: required`);
  }
}, once);

test('Assistant: arguments are checked before an action runs', async () => {
  const params = { text: { type: 'string', required: true, maxLength: 5 }, when: { type: 'string', format: 'datetime' }, n: { type: 'integer', min: 1, max: 3 }, kind: { type: 'string', enum: ['a', 'b'] } };
  eq(checkArgs(params, { text: 'hi' }), null, 'fine');
  ok(checkArgs(params, {}), 'missing required');
  ok(checkArgs(params, { text: 'hi', other: 1 }), 'unknown argument');
  ok(checkArgs(params, { text: 'too long' }), 'too long');
  ok(checkArgs(params, { text: 'hi', when: '2026-02-30T10:00' }), 'not a real day');
  ok(checkArgs(params, { text: 'hi', when: '2026-12-11 10:00' }), 'wrong format');
  ok(checkArgs(params, { text: 'hi', n: 1.5 }), 'not whole');
  ok(checkArgs(params, { text: 'hi', n: 4 }), 'over max');
  ok(checkArgs(params, { text: 'hi', kind: 'c' }), 'not in enum');
  eq((await runTool('no_such_action', {})).result.error.includes('no action'), true, 'unknown action');
  eq(findItems([{ id: '1', text: 'Süt al' }, { id: '2', text: 'Ekmek al' }], 'SUT').map((i) => i.id), ['1'], 'Turkish letters and case');
}, once);

test('Assistant: the mic button, listening, what was heard goes back with the actions and the screen', () => {
  host('settings', { assistant: ASSISTANT });
  ok(!$('assistantMic').hidden, 'mic shown');
  $('assistantMic').click();
  eq(lastSent('assistantListen'), {}, 'listen');
  host('assistant', { state: 'listening', error: null });
  eq([$('assistant').hidden, $('assistantStatus').textContent, $('assistantMic').getAttribute('aria-pressed')], [false, 'Listening…', 'true'], 'listening');
  host('assistant', { state: 'idle', error: null });
  host('assistantHeard', { text: 'add milk to my list' });
  const ask = lastSent('assistantAsk');
  eq(ask.text, 'add milk to my list', 'text');
  eq(ask.tools.length, toolSpecs().length, 'actions sent');
  ok(/Page 1 \(on screen\): .*To-do/.test(ask.context), `context: ${ask.context}`);
  eq($('assistantHeard').textContent, '“add milk to my list”', 'heard shown');
  host('assistantHeard', { text: '' });
  eq($('assistantStatus').textContent, "I didn't catch that.", 'nothing heard');
  host('settings', { assistant: { ...ASSISTANT, on: false } });
  ok($('assistantMic').hidden && $('assistant').hidden, 'off: no mic, no panel');
  host('settings', { assistant: ASSISTANT });
}, once);

test('Assistant: typing a request, the reply, an error', () => {
  $('assistantMic').click();
  $('assistantInput').value = '  what is on today?  ';
  $('assistantForm').requestSubmit();
  eq(lastSent('assistantAsk').text, 'what is on today?', 'typed');
  eq($('assistantInput').value, '', 'field emptied');
  host('assistant', { state: 'thinking', error: null });
  eq($('assistantStatus').textContent, 'Thinking…', 'thinking');
  host('assistant', { state: 'idle', error: null });
  host('assistantReply', { text: 'Nothing today.' });
  eq([$('assistantReply').hidden, $('assistantReply').textContent], [false, 'Nothing today.'], 'reply');
  host('assistant', { state: 'idle', error: 'Add a Claude API key in Settings → Assistant.' });
  ok($('assistantStatus').classList.contains('form-error'), 'error shown as one');
  const cancels = count('assistantCancel');
  $('assistantClose').click();
  eq([$('assistant').hidden, count('assistantCancel')], [true, cancels], 'closed while idle: nothing to cancel');
}, once);

test('Assistant: New chat shows while there is a conversation, and starts over', () => {
  host('settings', { assistant: ASSISTANT });
  host('assistantChat', { requests: 0 });
  $('assistantMic').click();
  ok($('assistantNewChat').hidden, 'nothing to forget: no button');
  host('assistantHeard', { text: 'what is on today?' });
  host('assistantReply', { text: 'The dentist at 14:00.' });
  host('assistantChat', { requests: 1 });
  ok(!$('assistantNewChat').hidden, 'shown after a request');
  const before = count('assistantNewChat');
  $('assistantNewChat').click();
  eq(count('assistantNewChat'), before + 1, 'the host is told');
  eq([$('assistantHeard').hidden, $('assistantReply').hidden, $('assistantStatus').textContent], [true, true, 'New chat started.'], 'the panel is cleared');
  host('assistantChat', { requests: 0 });
  ok($('assistantNewChat').hidden, 'gone again');
  $('assistantClose').click();
}, once);

test('Assistant: to-do actions run through the card, with Undo', async () => {
  host('todos', { items: [{ id: 'a', text: 'Call mum', done: false }, { id: 'b', text: 'Buy bread', done: false }, { id: 'c', text: 'Buy milk', done: false }] });
  host('assistantHeard', { text: 'add eggs, then check off bread' });
  const added = await call('todo_add', { text: 'Eggs', remind: '2030-01-02T09:00', repeat: 'week' });
  const saved = lastSent('saveTodo');
  eq([saved.text, saved.remind, saved.repeat, added.text], ['Eggs', '2030-01-02T09:00', 'week', 'Eggs'], 'added as the card does');
  const checked = await call('todo_check', { item: 'bread' });
  eq([checked.id, lastSent('saveTodo').done], ['b', true], 'checked off by words');
  const both = await call('todo_remove', { item: 'buy' });
  eq([both.error.startsWith('Several'), both.matches.length], [true, 2], 'two match: nothing removed');
  const bad = await call('todo_add', { text: '' });
  ok(bad.error, 'empty text refused');
  eq([...$('assistantDone').children].map((li) => li.textContent).length, 2, 'two lines of what was done');
  ok(!$('assistantUndo').hidden, 'Undo shown');

  $('assistantUndo').click();
  await wait(0);
  eq(lastSent('deleteTodo').id, saved.id, 'the new to-do went');
  eq(sent.findLast((m) => m.type === 'saveTodo' && m.data.id === 'b').data.done, false, 'bread open again');
  ok($('assistantUndo').hidden && [...$('assistantDone').children].every((li) => li.classList.contains('undone')), 'undone');
}, once);

test('Assistant: removing a to-do, undone as a new copy', async () => {
  host('assistantHeard', { text: 'delete call mum' });
  const removed = await call('todo_remove', { item: 'mum' });
  eq([removed.removed, lastSent('deleteTodo').id], ['Call mum', 'a'], 'removed');
  $('assistantUndo').click();
  await wait(0);
  const back = lastSent('saveTodo');
  eq([back.text, back.id !== 'a'], ['Call mum', true], 'back, as a new to-do');
}, once);

test('Assistant: calendar, plans, water, subscriptions and pages', async () => {
  host('assistantHeard', { text: 'several things' });
  const ev = await call('calendar_add', { title: 'Dentist', date: '2030-03-04', start: '10:00', end: '11:00' });
  const saved = lastSent('saveEvent');
  eq([saved.id, saved.title, saved.start, ev.id], [ev.id, 'Dentist', '10:00', saved.id], 'event saved with its id');
  const before = count('saveEvent');
  const late = await call('calendar_add', { title: 'Oops', date: '2030-03-04', start: '10:00', end: '09:00' });
  eq([Boolean(late.error), count('saveEvent')], [true, before], 'end before start refused, nothing sent');

  const plan = await call('plans_add', { title: 'Run a marathon', milestones: '5 km\n10 km\nHalf' });
  eq([lastSent('savePlan').title, lastSent('savePlan').milestones.length, plan.progress], ['Run a marathon', 3, 0], 'plan');
  await call('plans_check_milestone', { plan: 'marathon', milestone: '10 km' });
  eq(lastSent('savePlan').milestones.map((m) => m.done), [false, true, false], 'milestone done');

  await call('water_drink', { ml: 330 });
  eq(lastSent('drink'), { ml: 330 }, 'drink');
  ok((await call('water_drink', { ml: 0 })).error, 'zero refused');

  host('subscriptions', { items: [] });
  const sub = await call('subscriptions_add', { name: 'Netflix', price: 199.99, currency: 'TRY' });
  eq([lastSent('saveSubscription').name, lastSent('saveSubscription').period, sub.next.length], ['Netflix', 'month', 10], 'subscription');
  ok((await call('subscriptions_add', { name: 'X', price: 5, currency: 'XXX' })).error, 'unknown currency refused');

  ok((await call('pages_show', { page: 9 })).error, 'no such page');

  const undos = count('deleteEvent');
  $('assistantUndo').click();
  await wait(0);
  eq([count('deleteEvent'), lastSent('undoDrink'), lastSent('deleteSubscription').id], [undos + 1, {}, lastSent('saveSubscription').id], 'all undone');
}, once);

test('Assistant: Settings → Assistant sends what changes; keys go one way', () => {
  host('settings', { assistant: ASSISTANT });
  ok($('assistantServerRow').hidden && $('assistantClaudeRow').hidden && $('assistantTestRow').hidden && !$('assistantNoneNote').hidden, 'not connected: no fields, a note');
  eq($('assistantBackend').value, 'none', 'not connected');
  $('assistantBackend').value = 'claude';
  $('assistantBackend').dispatchEvent(new Event('change'));
  eq(lastSent('saveAssistant'), { backend: 'claude' }, 'backend');
  host('settings', { assistant: { ...ASSISTANT, backend: 'claude' } });
  ok(!$('assistantClaudeRow').hidden, 'Claude fields');
  $('claudeKey').value = ' sk-ant-test ';
  $('claudeKey').dispatchEvent(new Event('change'));
  eq([lastSent('assistantKey'), $('claudeKey').value], [{ provider: 'claude', key: 'sk-ant-test' }, ''], 'key sent, field emptied');
  host('settings', { assistant: { ...ASSISTANT, backend: 'claude', keys: { openai: false, claude: true } } });
  ok(!$('claudeForgetKey').hidden && $('claudeKey').placeholder.startsWith('Saved'), 'saved key shown as saved');

  // A ready-made service is an OpenAI-compatible address, filled in for the owner.
  const pick = (value) => { $('assistantBackend').value = value; $('assistantBackend').dispatchEvent(new Event('change')); };
  pick('openrouter');
  eq(lastSent('saveAssistant'), { backend: 'server', serverUrl: 'https://openrouter.ai/api/v1', serverModel: '' }, 'a service: its address');
  const openrouter = { ...ASSISTANT, backend: 'server', serverUrl: 'https://openrouter.ai/api/v1', serverModel: 'some/model' };
  host('settings', { assistant: openrouter });
  eq([$('assistantBackend').value, $('assistantServerRow').hidden, $('assistantClaudeRow').hidden, $('assistantTestRow').hidden, $('assistantNoneNote').hidden],
    ['openrouter', false, true, false, true], 'shown as that service');
  pick('openrouter');
  eq(lastSent('saveAssistant'), { backend: 'server', serverUrl: 'https://openrouter.ai/api/v1' }, 'the same service again keeps the model name');
  pick('other');
  eq(lastSent('saveAssistant'), { backend: 'server', serverUrl: '', serverModel: '' }, 'another server: the address is typed');
  host('settings', { assistant: { ...openrouter, serverUrl: 'http://192.168.1.20:11434/v1/' } });
  eq($('assistantBackend').value, 'other', 'an own address is another server');
  pick('other');
  eq(lastSent('saveAssistant'), { backend: 'server' }, 'and keeps its address');
  host('settings', { assistant: { ...openrouter, serverUrl: 'http://localhost:11434/v1/' } });
  eq($('assistantBackend').value, 'ollama', 'a known address is its service');
  pick('none');
  eq(lastSent('saveAssistant'), { backend: 'none' }, 'disconnected');

  // Test connection: the host tries the connected model and says how it went.
  host('settings', { assistant: openrouter });
  const tests = count('assistantTest');
  $('assistantTest').click();
  eq([count('assistantTest'), $('assistantTestResult').textContent, $('assistantTest').disabled], [tests + 1, 'Testing…', true], 'test asked for');
  host('assistantTest', { ok: false, error: 'The server refused the API key.' });
  eq([$('assistantTestResult').textContent, $('assistantTest').disabled], ['The server refused the API key.', false], 'why it failed');
  $('assistantTest').click();
  host('assistantTest', { ok: true, error: null });
  eq($('assistantTestResult').textContent, 'Connected. The model answered.', 'it works');
  host('settings', { assistant: { ...openrouter, keys: { openai: true, claude: false } } });
  eq($('assistantTestResult').textContent, 'Connected. The model answered.', 'the result stays while the connection is the same');
  host('settings', { assistant: { ...openrouter, serverModel: 'another/model' } });
  eq($('assistantTestResult').textContent, '', 'another model: the result is gone');

  host('assistantModels', { folder: 'C:\\Users\\me\\AppData\\Local\\Verti\\models', items: [
    { id: 'whisper', name: 'Speech recognition', size: 190e6, have: true, downloading: false, received: 0, total: 190e6, error: null },
    { id: 'voice-tr-fahrettin', name: 'Turkish voice', size: 2.5e9, have: false, downloading: true, received: 1.25e9, total: 2.5e9, error: null },
  ] });
  const states = () => [...$('assistantModels').children].map((li) => li.querySelector('.muted').textContent);
  eq(states(), ['190 MB · Downloaded', '2.5 GB · 50%'], 'downloads');
  ok(!$('assistantDownloadNow').hidden && $('assistantDownloadNow').disabled, 'download button waits');
  const stops = [...$('assistantModels').querySelectorAll('button')];
  eq(stops.map((b) => b.getAttribute('aria-label')), ['Stop downloading Turkish voice'], 'a stop button on the running download only');
  stops[0].click();
  eq(lastSent('assistantStopDownload'), { id: 'voice-tr-fahrettin' }, 'stop sent');
  host('assistantModels', { folder: 'C:\\Users\\me\\AppData\\Local\\Verti\\models', items: [
    { id: 'whisper', name: 'Speech recognition', size: 190e6, have: true, downloading: false, received: 0, total: 190e6, error: null },
    { id: 'voice-tr-fahrettin', name: 'Turkish voice', size: 2.5e9, have: false, downloading: false, stopped: true, received: 1.25e9, total: 2.5e9, error: null },
  ] });
  eq(states(), ['190 MB · Downloaded', '2.5 GB · Stopped (50%)'], 'stopped, kept');
  ok(!$('assistantDownloadNow').hidden && !$('assistantDownloadNow').disabled && !$('assistantModels').querySelector('button'), 'download now carries on');
  host('assistantModels', { folder: 'C:\\Users\\me\\AppData\\Local\\Verti\\models', items: [
    { id: 'whisper', name: 'Speech recognition', size: 190e6, have: true, downloading: false, received: 0, total: 190e6, error: null },
    { id: 'voice-tr-fahrettin', name: 'Turkish voice', size: 2.5e9, have: false, downloading: true, received: 1.25e9, total: 2.5e9, error: null },
  ] });
  host('assistant', { state: 'downloading', error: null });
  eq($('assistantStatus').textContent, 'Downloading Turkish voice: 50%', 'progress in the panel');
  host('assistant', { state: 'idle', error: null });
  host('settings', { assistant: ASSISTANT });
}, once);

test('Assistant: the bars follow the microphone while it listens, and ripple while it thinks', () => {
  host('assistant', { state: 'listening', error: null });
  ok(getComputedStyle($('assistantWave')).display !== 'none', 'bars shown');
  host('assistantLevel', { level: 0.6 });
  eq($('assistantWave').style.getPropertyValue('--level'), '0.6', 'level');
  host('assistantLevel', { level: 7 });
  eq($('assistantWave').style.getPropertyValue('--level'), '1', 'kept to 0..1');
  host('assistant', { state: 'thinking', error: null });
  eq($('assistantWave').style.getPropertyValue('--level'), '0', 'level reset');
  host('assistantLevel', { level: 0.9 });
  eq($('assistantWave').style.getPropertyValue('--level'), '0', 'only while listening');
  ok(!document.body.classList.contains('no-anim') ? getComputedStyle($('assistantWave').firstElementChild).animationName === 'assistant-ripple' : true, 'ripple');
  host('assistant', { state: 'idle', error: null });
  eq(getComputedStyle($('assistantWave')).display, 'none', 'idle: no bars');
  const prepares = count('assistantPrepare');
  $('assistantInput').dispatchEvent(new Event('focus'));
  eq(count('assistantPrepare'), prepares + 1, 'typing loads the models');
}, once);

test('Assistant: replies show Markdown, never as HTML', () => {
  const box = document.createElement('div');
  box.append(renderMarkdown('Today:\n- **Dentist** at 14:00\n- Call `mum`\n\n1. one\n2. two\n\n<img src=x onerror=alert(1)> [site](https://x.y) *done*'));
  eq([...box.children].map((e) => e.tagName), ['P', 'UL', 'OL', 'P'], 'blocks');
  eq(box.querySelector('ul strong').textContent, 'Dentist', 'bold');
  eq(box.querySelector('ul code').textContent, 'mum', 'code');
  eq(box.querySelectorAll('ol li').length, 2, 'numbered');
  eq([box.querySelector('img'), box.querySelector('em').textContent, box.querySelector('.md-link').title], [null, 'done', 'https://x.y'], 'no HTML, italic, link');
  ok(box.lastElementChild.textContent.includes('<img src=x'), 'HTML shown as text');
  host('assistantReply', { text: '**Two** things:\n- a\n- b' });
  eq([$('assistantReply').querySelector('strong')?.textContent, $('assistantReply').querySelectorAll('li').length], ['Two', 2], 'in the panel');
}, once);

test('Assistant: the voice settings', () => {
  host('settings', { assistant: ASSISTANT });
  eq([$('assistantVoiceEngine').value, $('assistantVoiceTr').value, $('assistantVoiceEn').value], ['piper', 'fahrettin', 'ryan'], 'shown');
  ok($('assistantWindowsVoiceNote').hidden, 'no Windows note');
  $('assistantVoiceTr').value = 'fettah';
  $('assistantVoiceTr').dispatchEvent(new Event('change'));
  eq(lastSent('saveAssistant'), { voiceTr: 'fettah' }, 'Turkish voice');
  $('assistantVoiceEngine').value = 'windows';
  $('assistantVoiceEngine').dispatchEvent(new Event('change'));
  eq(lastSent('saveAssistant'), { voiceEngine: 'windows' }, 'engine');
  host('settings', { assistant: { ...ASSISTANT, voiceEngine: 'windows' } });
  ok(!$('assistantWindowsVoiceNote').hidden && $('assistantVoiceTr').closest('label').hidden, 'Windows: note, no Piper voices');
  host('settings', { assistant: { ...ASSISTANT, voice: false } });
  ok($('assistantVoiceRows').hidden, 'voice off: no voice rows');
  host('settings', { assistant: ASSISTANT });
}, once);

// A hotkey Windows refused at start-up (another program holds it) used to do nothing without a word.
test('Settings: a hotkey Windows refused is said where it is changed, and a form\'s own error is left alone', () => {
  const [aErr, aEditor, lErr, lEditor] = ['assistantHotkeyError', 'assistantHotkeyEditor', 'hotkeyError', 'hotkeyEditor'].map($);
  aEditor.open = lEditor.open = false;
  host('settings', { hotkey: 'Win + Shift + D', hotkeyRefused: false, assistant: ASSISTANT });
  eq([aErr.textContent, aEditor.open, lErr.textContent, lEditor.open], ['', false, '', false], 'nothing refused, nothing said');

  host('settings', { hotkey: 'Win + Shift + D', hotkeyRefused: false, assistant: { ...ASSISTANT, hotkeyRefused: true } });
  eq([aErr.textContent, aEditor.open], ['Win + Shift + A is taken by Windows or another app.', true], "the assistant's hotkey: said, with the editor open");
  eq([lErr.textContent, lEditor.open], ['', false], 'the layout hotkey is fine');

  host('settings', { hotkey: 'Win + Shift + D', hotkeyRefused: true, assistant: ASSISTANT });
  eq([lErr.textContent, lEditor.open], ['Win + Shift + D is taken by Windows or another app.', true], 'the layout hotkey: said, with the editor open');
  eq(aErr.textContent, '', "the assistant's line goes once Windows takes the hotkey");

  host('settings', { hotkey: 'Win + Shift + D', hotkeyRefused: false, assistant: ASSISTANT });
  eq(lErr.textContent, '', 'and the layout line too');

  // What the form itself says must survive the settings messages that arrive all day (sunset, the taskbar...).
  aErr.textContent = 'Pick at least one of Win, Ctrl, Alt or Shift.';
  lErr.textContent = 'Pick at least one of Win, Ctrl, Alt or Shift.';
  host('settings', { hotkey: 'Win + Shift + D', hotkeyRefused: false, assistant: ASSISTANT });
  eq([aErr.textContent, lErr.textContent], Array(2).fill('Pick at least one of Win, Ctrl, Alt or Shift.'), "a form's own error stays");
  aErr.textContent = lErr.textContent = '';
  aEditor.open = lEditor.open = false;
}, once);

test('Assistant: the page tells the host what its panel shows and where, for the panel above other windows', async () => {
  host('settings', { assistant: ASSISTANT });
  host('assistant', { state: 'listening', error: null });
  await wait(20);
  let panel = lastSent('assistantPanel');
  eq([panel.open, panel.state, panel.status, panel.reply, panel.undo], [true, 'listening', 'Listening…', '', false], 'listening');
  const a = $('assistant');
  eq(panel.rect, { x: Math.floor(a.offsetLeft * devicePixelRatio), y: Math.floor(a.offsetTop * devicePixelRatio), w: Math.ceil(a.offsetWidth * devicePixelRatio), h: Math.ceil(a.offsetHeight * devicePixelRatio) }, 'where it is, in window pixels');
  ok(panel.rect.w > 100 && panel.rect.h > 40 && /^#[0-9a-f]{6}$/i.test(panel.look.theme.card), 'a size and the theme');
  const before = count('assistantPanel');
  host('assistantLevel', { level: 0.5 });
  await wait(20);
  eq(count('assistantPanel'), before, 'the moving bars are not news');
  host('assistant', { state: 'idle', error: null });
  host('assistantReply', { text: 'Done. **Milk** is on the list.' });
  await wait(20);
  panel = lastSent('assistantPanel');
  eq([panel.state, panel.reply], ['idle', 'Done. **Milk** is on the list.'], 'the reply as the model wrote it');

  // What is pressed or typed in that window comes back and goes through this panel's own code.
  host('assistantPanelAction', { name: 'ask', text: '  add eggs  ' });
  eq(lastSent('assistantAsk').text, 'add eggs', 'a typed request');
  const asks = count('assistantAsk');
  host('assistantPanelAction', { name: 'ask', text: '   ' });
  host('assistantPanelAction', { name: 'undo' }); // nothing to undo: ignored
  eq(count('assistantAsk'), asks, 'an empty request is none');
  host('assistantPanelAction', { name: 'newChat' });
  eq($('assistantStatus').textContent, 'New chat started.', 'new chat');
  host('assistantPanelAction', { name: 'close' });
  await wait(20);
  eq([$('assistant').hidden, lastSent('assistantPanel').open], [true, false], 'closed, and said so');
}, once);

test('Assistant: the panel above other windows shows what it is told, every text as text', async () => {
  const { showPanel } = await import('/js/float.js');
  const doc = new DOMParser().parseFromString(await (await fetch('/float.html')).text(), 'text/html');
  const at = (id) => doc.getElementById(id);
  ok(/default-src 'none'/.test(doc.querySelector('meta[http-equiv="Content-Security-Policy"]').content), 'its own policy');
  showPanel(doc, {
    open: true, state: 'idle', status: '<b>Undone.</b>', error: false, heard: '“add milk”', reply: 'Added **milk**.\n\n<img src=x>',
    done: [{ text: 'Added "milk"', undone: true }, { text: '<i>x</i>', undone: false }], undo: true, newChat: true,
    look: { theme: { card: '#262626', accent: '#FF7A1A' }, scheme: 'dark', still: true },
  });
  eq([at('assistantStatus').textContent, at('assistantStatus').children.length], ['<b>Undone.</b>', 0], 'status as text');
  eq([at('assistantHeard').hidden, at('assistantHeard').textContent], [false, '“add milk”'], 'heard');
  eq([at('assistantReply').hidden, at('assistantReply').querySelector('strong')?.textContent, at('assistantReply').querySelectorAll('img').length], [false, 'milk', 0], 'the reply through Markdown, no markup of its own');
  eq([...at('assistantDone').children].map((li) => [li.textContent, li.classList.contains('undone'), li.children.length]), [['Added "milk"', true, 0], ['<i>x</i>', false, 0]], 'done lines');
  eq([at('assistantUndo').hidden, at('assistantNewChat').hidden], [false, false], 'Undo and New chat');
  eq([doc.documentElement.style.getPropertyValue('--card'), doc.documentElement.style.colorScheme, doc.body.classList.contains('no-anim')], ['#262626', 'dark', true], 'the look');
  showPanel(doc, { open: true, state: 'listening', status: 'Listening…', look: {} });
  eq([at('assistant').dataset.state, at('assistantReply').hidden, at('assistantDone').children.length, at('assistantUndo').hidden], ['listening', true, 0, true], 'a new request clears it');
}, once);
