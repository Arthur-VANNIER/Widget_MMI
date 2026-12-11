import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { outsideAsar } from '../shared/unpacked.js';

const script = outsideAsar(path.join(path.dirname(fileURLToPath(import.meta.url)), 'monitor-windows.ps1'));

function cpuLoad(previous, current) {
  if (!previous || previous.length !== current.length) return null;
  let idle = 0;
  let total = 0;
  for (let index = 0; index < current.length; index++) {
    const old = previous[index].times;
    const now = current[index].times;
    idle += now.idle - old.idle;
    total += Object.keys(now).reduce((sum, key) => sum + now[key] - old[key], 0);
  }
  return total > 0 ? Math.max(0, Math.min(100, Math.round(100 * (1 - idle / total)))) : null;
}

function volumes() {
  const result = [];
  for (let letter = 67; letter <= 90; letter++) {
    const drive = String.fromCharCode(letter) + ':\\';
    if (!fs.existsSync(drive)) continue;
    try {
      const stat = fs.statfsSync(drive);
      const total = stat.blocks * stat.bsize;
      const free = stat.bavail * stat.bsize;
      if (total > 0) result.push({ name: drive.slice(0, 2), total, used: total - free, free, percent: Math.round(100 * (total - free) / total) });
    } catch { /* Lecteur amovible ou non accessible. */ }
  }
  return result;
}

function parseWindows(raw) {
  if (!raw) return {};
  try {
    const data = JSON.parse(raw);
    const engines = new Map();
    for (const item of data.engines || []) {
      const match = /(luid_0x[0-9A-Fa-f]+_0x[0-9A-Fa-f]+_phys_\d+)_eng_(\d+)/.exec(item.name || '');
      if (!match) continue;
      const key = match[1] + ':' + match[2];
      engines.set(key, (engines.get(key) || 0) + Number(item.usage || 0));
    }
    const gpu = new Map();
    for (const [key, usage] of engines) {
      const id = key.split(':')[0];
      gpu.set(id, Math.max(gpu.get(id) || 0, usage));
    }
    const memory = new Map();
    for (const item of data.gpuMemory || []) {
      const match = /(luid_0x[0-9A-Fa-f]+_0x[0-9A-Fa-f]+_phys_\d+)/.exec(item.name || '');
      if (match) memory.set(match[1], Math.max(memory.get(match[1]) || 0, Number(item.used || 0)));
    }
    const identifiers = [...new Set([...memory.keys(), ...gpu.keys()])];
    return {
      cpuMhz: data.cpu?.[0]?.mhz || null,
      network: (data.network || []).filter((item) => item.name && !/loopback|isatap|teredo/i.test(item.name)).map((item) => ({ name: item.name, down: Number(item.down) || 0, up: Number(item.up) || 0 })),
      diskRates: (data.disks || []).map((item) => ({ name: item.name, read: Number(item.read) || 0, write: Number(item.write) || 0 })),
      gpu: identifiers.map((id, index) => ({ name: `GPU ${index}`, usage: Math.round(Math.min(100, gpu.get(id) || 0)), usedMemory: memory.get(id) ?? null,
        totalMemory: identifiers.length === 1 ? Number(data.adapters?.[0]?.memory) || null : null })),
    };
  } catch { return {}; }
}

export class MonitorService {
  constructor() {
    this.subscribers = new Set();
    this.previousCpu = null;
    this.windows = {};
    this.lastProbe = 0;
    this.probing = false;
    this.child = null;
    this.timer = null;
  }

  subscribe(contents) {
    this.subscribers.add(contents);
    contents.once('destroyed', () => this.unsubscribe(contents));
    if (!this.timer) {
      this.tick();
      this.timer = setInterval(() => this.tick(), 1000);
    }
  }

  unsubscribe(contents) {
    this.subscribers.delete(contents);
    if (!this.subscribers.size) {
      clearInterval(this.timer);
      this.timer = null;
      this.previousCpu = null;
      this.windows = {};
      this.child?.kill();
      this.child = null;
      this.probing = false;
    }
  }

  tick() {
    if (!this.subscribers.size) return;
    const currentCpu = os.cpus();
    const total = os.totalmem();
    const free = os.freemem();
    const sample = {
      time: Date.now(), cpu: { usage: cpuLoad(this.previousCpu, currentCpu), mhz: this.windows.cpuMhz || null },
      ram: { total, used: total - free, percent: Math.round(100 * (total - free) / total) },
      gpu: this.windows.gpu || [],
      storage: volumes().map((volume) => ({ ...volume, ...(this.windows.diskRates || []).find((item) => item.name === volume.name) })),
      network: this.windows.network || [],
    };
    this.previousCpu = currentCpu;
    for (const contents of this.subscribers) if (!contents.isDestroyed()) contents.send('monitor:data', sample);
    if (process.platform === 'win32' && !this.probing && Date.now() - this.lastProbe >= 10000) this.probe();
  }

  probe() {
    this.probing = true;
    this.lastProbe = Date.now();
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
        if (this.child === child) {
          this.child = null;
          this.probing = false;
          if (!error && this.subscribers.size) this.windows = parseWindows(stdout);
        }
      });
    this.child = child;
  }

  close() { clearInterval(this.timer); this.timer = null; this.child?.kill(); this.child = null; this.subscribers.clear(); }
}
