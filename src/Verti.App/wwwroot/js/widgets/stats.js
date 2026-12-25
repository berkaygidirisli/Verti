import { setFill } from '../fill.js';
import { t, num, pct } from '../i18n.js';

// "This PC" meters (the home server card uses the same ones). Elements are created once and then updated, so the bars glide.
// Order on the card: CPU, GPU, RAM, then the drives side by side in one row.

/** Meters inside `container`, made on first use and then updated. Drives (keys "disk:…") share one row. */
export function createMeters(container) {
  const meters = new Map();
  let diskRow = null;

  function meter(key, label, order) {
    let m = meters.get(key);
    if (!m) {
      const root = document.createElement('div');
      root.className = 'meter';
      root.style.order = order; // the GPU appears a moment after the rest, still in its place
      root.innerHTML =
        '<div class="meter-row"><span class="meter-label"></span><span class="meter-value"></span></div>' +
        '<div class="meter-track"><div class="meter-fill"></div></div>';
      root.querySelector('.meter-label').textContent = label;
      if (key.startsWith('disk:')) {
        if (!diskRow) {
          diskRow = Object.assign(document.createElement('div'), { className: 'meter-grid' });
          diskRow.style.order = order;
          container.append(diskRow);
        }
        diskRow.append(root);
      } else {
        container.append(root);
      }
      m = { root, value: root.querySelector('.meter-value'), fill: root.querySelector('.meter-fill') };
      meters.set(key, m);
    }
    return m;
  }

  /** Shows CPU (with temperature), RAM and drives from a stats-shaped object; order 2 is left for the GPU. */
  function render(data) {
    set('cpu', 'CPU', data.cpu, withTemp(data.cpu, data.cpuTemp), 1);
    set('ram', 'RAM', data.ram.totalGb ? (data.ram.usedGb / data.ram.totalGb) * 100 : 0, `${num(data.ram.usedGb)} / ${num(data.ram.totalGb)} GB`, 3);
    for (const disk of data.disks ?? []) {
      set(`disk:${disk.name}`, disk.name, (disk.usedGb / disk.totalGb) * 100,
        `${Math.round(disk.usedGb)} / ${Math.round(disk.totalGb)} GB`, 4);
    }
    // A drive that is gone (unplugged, unmounted) takes its bar with it, instead of keeping its last numbers.
    const shown = new Set((data.disks ?? []).map((d) => `disk:${d.name}`));
    for (const [key, m] of meters) {
      if (key.startsWith('disk:') && !shown.has(key)) {
        m.root.remove();
        meters.delete(key);
      }
    }
    // The fullest drive: the one a 1-block server card has room for (app.css).
    const share = (d) => (d.totalGb ? d.usedGb / d.totalGb : 0);
    const fullest = (data.disks ?? []).reduce((a, d) => (!a || share(d) > share(a) ? d : a), null);
    for (const [key, m] of meters) if (key.startsWith('disk:')) m.root.classList.toggle('fullest', key === `disk:${fullest?.name}`);
  }

  function set(key, label, percent, text, order) {
    const m = meter(key, label, order);
    m.value.textContent = text;
    m.root.classList.toggle('high', percent >= 90);
    setFill(m.fill, percent);
  }

  return { set, render };
}

/**
 * A titled list under the meters (top processes, containers); `render(rows, note)` with rows of { name, value }
 * replaces it, and hides it when there are none.
 */
export function createList(container, title) {
  const root = Object.assign(document.createElement('div'), { className: 'item-list', hidden: true });
  root.style.order = 5;
  root.innerHTML = '<div class="item-list-title"></div><div class="item-list-rows"></div>';
  const head = root.querySelector('.item-list-title');
  container.append(root);
  return {
    /** `short`: the note for a one-column card, e.g. "4/5". */
    render(rows, note = '', short = '') {
      root.hidden = !rows.length;
      const el = (className, textContent) => Object.assign(document.createElement('span'), { className, textContent });
      head.replaceChildren(title, ...(note ? [el(short ? 'wide-only' : '', ` · ${note}`)] : []), ...(short ? [el('narrow-only', ` · ${short}`)] : []));
      root.querySelector('.item-list-rows').replaceChildren(...rows.map(({ name, value }) => {
        const row = Object.assign(document.createElement('div'), { className: 'meter-row' });
        row.append(Object.assign(document.createElement('span'), { className: 'item-name', textContent: name }),
          Object.assign(document.createElement('span'), { className: 'meter-value', textContent: value }));
        return row;
      }));
    },
  };
}

let pc = null;
let processes = null;

export function renderStats(data) {
  if (!data) return;
  pc ??= createMeters(document.getElementById('pcStats'));
  document.getElementById('pcName').textContent = data.machine ?? '';
  pc.render(data);
  if (data.gpu) pc.set('gpu', 'GPU', data.gpu.load, withTemp(data.gpu.load, data.gpu.temp), 2);
  processes ??= createList(document.getElementById('pcStats'), t('Top processes'));
  processes.render((data.processes ?? []).map((p) => ({ name: p.name, value: pct(p.cpu, 1) })));
}

/** "24%", or "24% · 34°C" when the temperature is known. */
const withTemp = (load, temp) => pct(load) + (temp == null ? '' : ` · ${Math.round(temp)}°C`);

// Browser preview only: fake numbers so the layout can be worked on without the host.
export function startMockStats() {
  const tick = () => renderStats({
    machine: 'Browser preview',
    cpu: 10 + Math.random() * 30,
    cpuTemp: null,
    gpu: { name: '[GPU]', load: 20 + Math.random() * 20, temp: 41 },
    ram: { usedGb: 14.2, totalGb: 32 },
    disks: [{ name: 'C:', usedGb: 400, totalGb: 466 }, { name: 'D:', usedGb: 112, totalGb: 466 }, { name: 'E:', usedGb: 723, totalGb: 932 }],
    processes: [{ name: '[program]', cpu: 8.4 }, { name: '[browser]', cpu: 5.1 }, { name: '[editor]', cpu: 2.7 }],
  });
  tick();
  setInterval(tick, 2000);
}
