// Home server card: CPU, RAM and drives read from Glances by the host (Services/HomeServerService.cs) every 5 s.
import * as bridge from '../bridge.js';
import { createMeters } from './stats.js';

const $ = (id) => document.getElementById(id);
let meters = null;

/** `server` message: null = no address set; else { address, online, error, machine, uptime, cpu, cpuTemp, ram, disks }. */
export function renderServer(s) {
  const online = Boolean(s?.online);
  $('serverStats').hidden = !online;
  $('serverStatus').hidden = online;
  if (!s) {
    $('serverName').textContent = '';
    $('serverStatus').textContent = 'Add the server address in Settings.';
    return;
  }
  if (!online) {
    $('serverName').textContent = s.address;
    $('serverStatus').textContent = s.error;
    return;
  }
  // Glances' uptime reads like "5 days, 3:22:11"; the seconds are noise on a wallpaper.
  const uptime = s.uptime ? ` · up ${s.uptime.replace(/:\d\d$/, '')}` : '';
  $('serverName').textContent = (s.machine ?? s.address) + uptime;
  meters ??= createMeters($('serverStats'));
  meters.render(s);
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
  });
  tick();
  setInterval(tick, 5000);
}
