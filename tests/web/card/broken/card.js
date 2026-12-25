// A card that breaks, and tries what a card must not be able to do; the tests read what it reports.
export default function start(verti) {
  const tried = {};
  const attempt = (name, fn) => { try { tried[name] = `reached: ${fn()}`; } catch (e) { tried[name] = `refused: ${e.name}`; } };
  attempt('page', () => parent.document.title);
  attempt('host', () => { if (!parent.chrome) throw new TypeError('none'); return 'chrome'; });
  attempt('storage', () => localStorage.length);
  attempt('cookie', () => { document.cookie = 'a=1'; return document.cookie; });
  attempt('script', () => eval('1'));
  attempt('top', () => { top.location = 'about:blank'; return 'moved'; });
  fetch('/index.html').then(() => 'reached', (e) => `refused: ${e.name}`).then((got) => {
    tried.fetch = got;
    verti.save(tried);
    throw new Error('<b>boom</b>');
  });
}
