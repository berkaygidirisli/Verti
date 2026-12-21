// Home server card: CPU, RAM and drives read from Glances by the host (Services/HomeServerService.cs) every 5 s.
import * as bridge from '../bridge.js';
import { createList, createMeters } from './stats.js';
import { t } from '../i18n.js';

const $ = (id) => document.getElementById(id);
let meters = null;
let containers = null;

/** `server` message: null = no address set; else { address, online, error, machine, uptime, cpu, cpuTemp, ram, disks, containers }. */
export function renderServer(s) {
  const online = Boolean(s?.online);
  $('serverStats').hidden = !online;
  $('serverStatus').hidden = online;
  if (!s) {
    $('serverName').textContent = '';
    $('serverStatus').textContent = t('No server yet. Add its address in Settings → Cards.');
    return;
  }
  if (!online) {
    $('serverName').textContent = s.address;
    $('serverStatus').textContent = s.error;
    return;
  }
  // Glances' uptime reads like "5 days, 3:22:11"; the seconds are noise on a wallpaper.
  const uptime = s.uptime ? ' · ' + t('up {0}', s.uptime.replace(/:\d\d$/, '').replace(/(\d+) days?/, (_, n) => t(n === '1' ? '1 day' : '{0} days', n))) : '';
  // One column has room for the name only (.wide-only, app.css).
  $('serverName').replaceChildren(s.machine ?? s.address, Object.assign(document.createElement('span'), { className: 'wide-only', textContent: uptime }));
  meters ??= createMeters($('serverStats'));
  meters.render(s);
  // The Docker containers (CasaOS apps), running and busiest first: as many as the card has room for (app.css), and how many run.
  containers ??= createList($('serverStats'), t('Apps'));
  const list = s.containers ?? [];
  const running = list.filter((c) => c.status === 'running').length;
  containers.render(list.map((c) => ({ name: c.name, value: t(c.status) })), t('{0} of {1} running', running, list.length), `${running}/${list.length}`);
}

export function initServer() {
  if (bridge.isHosted) {
    bridge.on('server', renderServer);
    return;
  }
  // Browser preview: fake numbers.
  const tick = () => renderServer({
    address: '[server]', online: true, error: null, machine: 'homeserver', uptime: '5 days, 3:22:11',
    cpu: 3 + Math.random() * 10, cpuTemp: 41,
    ram: { usedGb: 2, totalGb: 7.7 },
    disks: [{ name: '/', usedGb: 20, totalGb: 108 }, { name: '/sandisk_4tb', usedGb: 645, totalGb: 3667 }, { name: '/toshiba_1tb', usedGb: 0, totalGb: 916 }],
    containers: [{ name: '[app 1]', status: 'running', cpu: 2.1 }, { name: '[app 2]', status: 'running', cpu: 0.4 }, { name: '[app 3]', status: 'exited', cpu: 0 }],
  });
  tick();
  setInterval(tick, 5000);
}
