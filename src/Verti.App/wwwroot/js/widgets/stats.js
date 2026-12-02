// "This PC" meters. Elements are created once and then updated, so the bars glide.

const meters = new Map();

function meter(key, label) {
  let m = meters.get(key);
  if (!m) {
    const root = document.createElement('div');
    root.className = 'meter';
    root.innerHTML =
      '<div class="meter-row"><span class="meter-label"></span><span class="meter-value"></span></div>' +
      '<div class="meter-track"><div class="meter-fill"></div></div>';
    root.querySelector('.meter-label').textContent = label;
    document.getElementById('pcStats').append(root);
    m = { value: root.querySelector('.meter-value'), fill: root.querySelector('.meter-fill') };
    meters.set(key, m);
  }
  return m;
}

function set(key, label, percent, text) {
  const m = meter(key, label);
  m.value.textContent = text;
  m.fill.style.width = `${Math.min(100, Math.max(0, percent))}%`;
}

export function renderStats(data) {
  if (!data) return;
  document.getElementById('pcName').textContent = data.machine ?? '';
  set('cpu', 'CPU', data.cpu, `${Math.round(data.cpu)}%`);
  set('ram', 'RAM', (data.ram.usedGb / data.ram.totalGb) * 100, `${data.ram.usedGb} / ${data.ram.totalGb} GB`);
  for (const disk of data.disks ?? []) {
    set(`disk:${disk.name}`, `Storage ${disk.name}`, (disk.usedGb / disk.totalGb) * 100,
      `${Math.round(disk.usedGb)} / ${Math.round(disk.totalGb)} GB`);
  }
}

// Browser preview only: fake numbers so the layout can be worked on without the host.
export function startMockStats() {
  const tick = () => renderStats({
    machine: 'Browser preview',
    cpu: 10 + Math.random() * 30,
    ram: { usedGb: 14.2, totalGb: 32 },
    disks: [{ name: 'C:', usedGb: 612, totalGb: 1000 }],
  });
  tick();
  setInterval(tick, 2000);
}
