// A sample of a card the assistant could build, written by hand: a focus timer. It uses only the card kit: the
// theme's colors through kit.css, verti.save for today's count, verti.frame for its clock. The page tests run it in
// the box, and it is what the kit's looks are judged on.
const TEXT = {
  en: { start: 'Start', pause: 'Pause', reset: 'Reset', today: (n) => `${n} done today`, ready: 'Ready', going: 'Focus', done: 'Done. Take a break.' },
  tr: { start: 'Başlat', pause: 'Duraklat', reset: 'Sıfırla', today: (n) => `Bugün ${n} tamamlandı`, ready: 'Hazır', going: 'Odak', done: 'Bitti. Mola ver.' },
};
const LENGTH = 25 * 60_000;

export default function start(verti) {
  const day = new Date().toDateString();
  const kept = verti.data?.day === day ? verti.data : { day, count: 0 };
  let left = LENGTH;
  let running = false;

  verti.root.innerHTML = `
    <div class="timer grow">
      <div class="ring stage" role="img"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="ring-track" cx="50" cy="50" r="44"/><circle class="ring-fill" cx="50" cy="50" r="44" pathLength="100"/></svg></div>
      <div class="col readout">
        <span class="big" data-is="time"></span>
        <span class="muted" data-is="state"></span>
      </div>
    </div>
    <div class="row spread">
      <span class="muted clip" data-is="today"></span>
      <span class="row"><button type="button" class="btn quiet" data-act="reset"></button><button type="button" class="btn primary" data-act="go"></button></span>
    </div>`;
  const is = (name) => verti.root.querySelector(`[data-is="${name}"]`);
  const act = (name) => verti.root.querySelector(`[data-act="${name}"]`);

  function draw() {
    const text = TEXT[verti.lang];
    const s = Math.ceil(left / 1000);
    is('time').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    is('state').textContent = left === 0 ? text.done : running ? text.going : text.ready;
    is('state').classList.toggle('now', running || left === 0);
    is('today').textContent = text.today(kept.count);
    act('go').textContent = running ? text.pause : text.start;
    act('go').disabled = left === 0;
    act('reset').textContent = text.reset;
    verti.root.querySelector('.ring-fill').style.strokeDashoffset = String(100 - (1 - left / LENGTH) * 100);
    verti.root.querySelector('.ring').setAttribute('aria-label', `${is('time').textContent} ${is('state').textContent}`);
  }

  // The clock follows real time, so it stays right while the pictures rest (another page, a fullscreen app).
  let endsAt = 0;
  setInterval(() => {
    if (!running) return;
    left = Math.max(0, endsAt - Date.now());
    if (left === 0) {
      running = false;
      kept.count++;
      verti.save(kept);
    }
    draw();
  }, 250);

  act('go').addEventListener('click', () => {
    running = !running;
    endsAt = Date.now() + left;
    draw();
  });
  act('reset').addEventListener('click', () => {
    [running, left] = [false, LENGTH];
    draw();
  });
  verti.on('lang', draw);
  draw();
}
