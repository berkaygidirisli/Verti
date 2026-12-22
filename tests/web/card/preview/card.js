// What the page tests' server gives the preview's box (in Verti the host serves the assistant's draft there).
export default function start(verti) {
  verti.root.innerHTML = '<span class="big">6</span><div class="row end"><button type="button" class="btn primary">Roll</button></div>';
}
