// A card that reports what the kit tells it, for the tests: it keeps what it knows as its data, which the page passes on.
export default function start(verti) {
  verti.root.innerHTML = '<button type="button" class="btn" id="b">Button</button><ul class="list" id="l"></ul>';
  const list = verti.root.querySelector('#l');
  list.append(...Array.from({ length: 40 }, (_, i) => Object.assign(document.createElement('li'), { textContent: `Row ${i + 1}` })));
  const button = verti.root.querySelector('#b');
  const events = [];
  let frames = 0;
  verti.frame(() => frames++);
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  const report = () => verti.save({
    had: verti.data?.had ?? verti.data, lang: verti.lang, size: verti.size, still: verti.still, accent: verti.theme.accent,
    drawn: getComputedStyle(button).borderTopColor, font: getComputedStyle(document.body).fontFamily, scheme: getComputedStyle(document.documentElement).colorScheme,
    button: rect(button), list: rect(list), hovered: button.classList.contains('hovered'), scrolled: list.scrollTop, fades: list.classList.contains('more-below'), events, frames,
  });
  for (const what of ['size', 'still', 'theme', 'lang']) verti.on(what, () => { events.push(what); report(); });
  new MutationObserver(report).observe(button, { attributes: true, attributeFilter: ['class'] });
  list.addEventListener('scroll', report);
  setTimeout(report, 50); // once the kit has looked at the list
}
