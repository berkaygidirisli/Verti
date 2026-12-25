// A small Markdown reader for the assistant's replies: paragraphs, line breaks, headings, bullet and numbered lists,
// code blocks, **bold**, *italic*, `code` and links (shown as their text; a click must not navigate the wallpaper).
// It builds elements and text nodes only, never HTML from the text, so nothing the model writes can run in the page.

/** The text as elements, in a fragment. */
export function renderMarkdown(text) {
  const out = document.createDocumentFragment();
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  let para = [];
  let list = null; // { el, ordered }
  const flushPara = () => {
    if (!para.length) return;
    const p = document.createElement('p');
    para.forEach((line, i) => {
      if (i) p.append(document.createElement('br'));
      p.append(inline(line));
    });
    out.append(p);
    para = [];
  };
  const endList = () => { list = null; };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*```/);
    if (fence) {
      flushPara(); endList();
      const code = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      const pre = document.createElement('pre');
      const c = document.createElement('code');
      c.textContent = code.join('\n');
      pre.append(c);
      out.append(pre);
      continue;
    }
    if (!line.trim()) { flushPara(); endList(); continue; }
    const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
    if (heading) {
      flushPara(); endList();
      const h = document.createElement('p');
      h.className = 'md-heading';
      h.append(inline(heading[1]));
      out.append(h);
      continue;
    }
    const item = line.match(/^\s*(?:([-*+•])|(\d{1,3})[.)])\s+(.*)$/);
    if (item) {
      flushPara();
      const ordered = !item[1];
      if (!list || list.ordered !== ordered) {
        list = { el: document.createElement(ordered ? 'ol' : 'ul'), ordered };
        if (ordered && item[2] !== '1') list.el.start = Number(item[2]);
        out.append(list.el);
      }
      const li = document.createElement('li');
      li.append(inline(item[3]));
      list.el.append(li);
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) { // a list item going on to the next line
      list.el.lastElementChild.append(' ', inline(line.trim()));
      continue;
    }
    endList();
    para.push(line.trim());
  }
  flushPara();
  return out;
}

const INLINE = /(`+)([^`]+?)\1|\*\*([^*]+?)\*\*|__([^_]+?)__|\*([^*\s][^*]*?)\*|(?<![\w])_([^_\s][^_]*?)_(?![\w])|\[([^\]]+)\]\(([^)\s]+)\)/g;

/** One line's inline marks. */
function inline(text) {
  const frag = document.createDocumentFragment();
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) frag.append(text.slice(at, m.index));
    let el;
    if (m[2] != null) { el = document.createElement('code'); el.textContent = m[2]; }
    else if (m[3] != null || m[4] != null) { el = document.createElement('strong'); el.append(inline(m[3] ?? m[4])); }
    else if (m[5] != null || m[6] != null) { el = document.createElement('em'); el.append(inline(m[5] ?? m[6])); }
    else { el = document.createElement('span'); el.className = 'md-link'; el.title = m[8]; el.append(inline(m[7])); }
    frag.append(el);
    at = m.index + m[0].length;
  }
  if (at < text.length) frag.append(text.slice(at));
  return frag;
}
