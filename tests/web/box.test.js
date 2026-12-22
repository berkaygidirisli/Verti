// Cards the assistant built (view `app`): code, so each runs in its box (js/box.js), a sandboxed frame with the card
// kit (kit/kit.js). The cards here are tests/web/card/: `timer`, a well-behaved sample, and `broken`, which tries
// what a card must not be able to do and then fails. This server stands in for the host's address for cards.
import { test, host, sent, lastSent, eq, ok, wait, tall, english, gridNow } from './harness.js';

const once = () => tall() && english();
const APP = { id: 'timer', name: 'Focus timer', view: 'app', cols: 2, blocks: 2, version: '1', data: { day: new Date().toDateString(), count: 3 }, days: {} };
const BROKEN = { id: 'broken', name: 'Broken', view: 'app', cols: 1, blocks: 1, version: '1', data: null, days: {} };
const card = (id) => document.querySelector(`.card[data-widget="custom-${id}"]`);
const frame = (id) => card(id).querySelector('iframe.box');
const room = () => host('layout', { saved: { page: 0, grid: gridNow(), pages: [{ items: [{ id: 'clock', x: 0, y: 0, w: 1, h: 6 }] }] } });
const add = (id, size) => document.querySelector(`.catalog-size[data-widget="custom-${id}"]${size ? `[data-size="${size}"]` : ''}`).click();
const until = async (what, ms = 5000) => { for (let i = 0; i < ms / 50 && !what(); i++) await wait(50); return what(); };
const none = () => host('customCards', { items: [] });

test('Built card: it runs in a frame that has scripts and nothing else, and the page cannot be reached from it', async () => {
  host('customCards', { items: [APP] });
  eq([...document.querySelectorAll('.catalog-size[data-widget="custom-timer"]')].map((b) => b.dataset.size), ['1x1', '2x1', '1x2', '2x2'], 'every size up to its largest');
  room();
  eq(frame('timer').getAttribute('src'), null, 'in the catalog it does not run');
  add('timer', '2x2');
  const f = frame('timer');
  eq(f.getAttribute('sandbox'), 'allow-scripts', 'sandbox');
  eq(f.getAttribute('allow'), null, 'no feature is handed to the frame');
  ok(new URL(f.src, location.href).pathname === '/kit/box.html' && new URL(f.src, location.href).searchParams.get('card') === 'timer', `the box, for this card: ${f.src}`);
  ok(await until(() => f.classList.contains('on')), 'the card started');
  eq(f.contentDocument, null, 'its document is out of reach: another origin');
  eq(card('timer').querySelector('.box-fail').hidden, true, 'no failure shown');
  eq(card('timer').querySelector('h2').textContent, 'Focus timer', 'its name is drawn by the page');
  // Taken off the page it ends; on another page it keeps running.
  card('timer').querySelector('.card-hide').click();
  eq([frame('timer').getAttribute('src'), frame('timer').classList.contains('on')], [null, false], 'back in the catalog: ended');
  none();
  eq(card('timer'), null, 'gone with its recipe');
}, once);

test('Built card: what a card must not do is refused, its failure is shown as text, and what it kept goes to the host', async () => {
  host('customCards', { items: [BROKEN] });
  room();
  add('broken');
  const fail = card('broken').querySelector('.box-fail');
  ok(await until(() => !fail.hidden), 'the failure is shown');
  eq(fail.querySelector('p').textContent, 'This card stopped.', 'what happened');
  eq(fail.querySelector('small').textContent, '<b>boom</b>', "the card's own words, as text");
  eq(fail.querySelector('b'), null, 'never as markup');
  eq(frame('broken').hidden, true, 'the frame is put away');
  ok(await until(() => lastSent('saveCardData')), 'its data was passed on');
  const kept = lastSent('saveCardData');
  eq(kept.id, 'broken', 'whose data');
  const tried = JSON.parse(kept.data);
  eq(Object.keys(tried).sort(), ['cookie', 'fetch', 'host', 'page', 'script', 'storage', 'top'], 'everything it tried');
  eq(Object.entries(tried).filter(([, got]) => !got.startsWith('refused')), [], 'nothing was reached');
  ok(location.pathname.startsWith('/tests/'), 'the page is still where it was');
  // Try again starts it afresh.
  fail.querySelector('button').click();
  eq([fail.hidden, frame('broken').hidden], [true, false], 'started again');
  none();
}, once);

test('Built card: only its own frame is listened to, and only for what a card may ask', async () => {
  host('customCards', { items: [APP] });
  room();
  add('timer', '1x1');
  ok(await until(() => frame('timer').classList.contains('on')), 'the card started');
  const before = sent.filter((m) => m.type === 'saveCardData').length;
  // The same words from somewhere else: this page itself, as any other frame would be.
  postMessage({ verti: 'card', type: 'save', data: '{"count":99}' }, '*');
  postMessage({ verti: 'card', type: 'failed', message: 'nope' }, '*');
  await wait(1200);
  eq(sent.filter((m) => m.type === 'saveCardData').length, before, 'nothing saved');
  eq(card('timer').querySelector('.box-fail').hidden, true, 'nothing stopped');
  none();
}, once);

test('Built card: new code starts it afresh; a new name does not', async () => {
  host('customCards', { items: [APP] });
  room();
  add('timer', '1x1');
  const f = frame('timer');
  ok(await until(() => f.classList.contains('on')), 'the card started');
  const src = f.src;
  host('customCards', { items: [{ ...APP, name: 'Pomodoro' }] });
  eq([f.src, f.title, card('timer').querySelector('h2').textContent], [src, 'Pomodoro', 'Pomodoro'], 'renamed in place');
  host('customCards', { items: [{ ...APP, name: 'Pomodoro', version: '2' }] });
  ok(f.src !== src && f.src.endsWith('#2'), 'loaded again for the new code');
  ok(await until(() => f.classList.contains('on')), 'and started');
  none();
}, once);

test('Built card: the form renames and resizes it, and never sends code', async () => {
  host('customCards', { items: [APP] });
  document.dispatchEvent(new CustomEvent('verti-edit-card', { detail: 'custom-timer' }));
  const form = document.getElementById('customForm');
  eq(document.getElementById('customViews').hidden, true, 'its kind stays');
  eq([...document.querySelectorAll('#customViews button')].some((b) => b.dataset.view === 'app'), false, 'and is not one the form can make');
  eq([form.cols.value, form.blocks.value], ['2', '2'], 'its largest size');
  form.name.value = 'Pomodoro';
  form.cols.value = '3';
  form.requestSubmit();
  eq(lastSent('saveCustomCard'), { id: 'timer', name: 'Pomodoro', view: 'app', cols: 3, blocks: 2 }, 'the recipe without its code');
  none();
}, once);

test('Built card: the kit gives it the theme, its size and saved data, the pointer and the wheel, and rests it when Verti rests', async () => {
  const PROBE = { id: 'probe', name: 'Probe', view: 'app', cols: 2, blocks: 2, version: '1', data: { had: 'kept' }, days: {} };
  host('customCards', { items: [PROBE] });
  room();
  add('probe', '2x2');
  const f = frame('probe');
  /** What the card last reported, once it has reported something `after` holds for. */
  const told = async (after = () => true) => {
    let got;
    await until(() => { const d = sent.findLast((m) => m.type === 'saveCardData' && m.data.id === 'probe'); got = d && JSON.parse(d.data.data); return got && after(got); }, 4000);
    return got;
  };
  const root = getComputedStyle(document.documentElement);
  let p = await told((d) => d.fades);
  ok(p, 'the card reported');
  eq([p.had, p.lang, p.size.cols, p.size.blocks, p.still], ['kept', document.documentElement.lang === 'tr' ? 'tr' : 'en', 2, 2, false], 'its data, the language, its size');
  eq(p.accent, root.getPropertyValue('--accent').trim(), "the theme's accent");
  ok(p.font.includes(root.getPropertyValue('--font-body').split(',')[0].trim().replaceAll('"', '')), `the theme's font: ${p.font}`);
  ok(p.fades, 'a long list fades at its foot');
  // A point of the card in the page's px: the frame is zoomed with its card.
  const r = f.getBoundingClientRect();
  const at = (pt) => ({ x: (r.left + pt.x * (r.width / p.size.width)) * devicePixelRatio, y: (r.top + pt.y * (r.width / p.size.width)) * devicePixelRatio });
  host('pointer', at(p.button));
  ok((await told((d) => d.hovered)).hovered, 'the pointer over its button: hovered');
  host('pointer', { x: 1, y: 1 });
  eq((await told((d) => !d.hovered)).hovered, false, 'and gone again');
  host('wheel', { ...at(p.list), delta: -120, horizontal: false });
  eq((await told((d) => d.scrolled > 0)).scrolled, 100, 'the wheel scrolls its list');
  const frames = (await told()).frames;
  host('paused', { active: true });
  p = await told((d) => d.still);
  eq([p.still, p.events.includes('still')], [true, true], 'a fullscreen app: the card is told to rest');
  host('paused', { active: false });
  p = await told((d) => !d.still && d.frames > frames);
  ok(p && !p.still, 'and to go on, and its pictures run');
  none();
}, once);
