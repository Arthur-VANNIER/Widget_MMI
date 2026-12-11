import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { outsideAsar } from '../shared/unpacked.js';

const script = outsideAsar(path.join(import.meta.dirname, 'control-windows.ps1'));
const IDLE_STOP = 60000; // script arrêté après une minute sans demande (widget masqué ou fermé)

// Raccourcis vers les pages des Paramètres Windows (liste fermée : rien d'autre ne peut être ouvert).
export const WINDOWS_SETTINGS = Object.freeze({
  wifi: 'ms-settings:network-wifi',
  bluetooth: 'ms-settings:bluetooth',
  airplane: 'ms-settings:network-airplanemode',
  sound: 'ms-settings:sound',
  display: 'ms-settings:display',
  battery: 'ms-settings:batterysaver',
  notifications: 'ms-settings:notifications',
});

// Commandes acceptées, contrôlées avant d'être écrites au script (aucun texte libre).
export function controlCommand(action, ...args) {
  const level = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
  const pid = (value) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
  switch (action) {
    case 'master': if (level(args[0])) return `master ${args[0].toFixed(3)}`; break;
    case 'mute': if (typeof args[0] === 'boolean') return `mute ${args[0] ? 1 : 0}`; break;
    case 'app': if (pid(args[0]) && level(args[1])) return `app ${args[0]} ${args[1].toFixed(3)}`; break;
    case 'appmute': if (pid(args[0]) && typeof args[1] === 'boolean') return `appmute ${args[0]} ${args[1] ? 1 : 0}`; break;
    case 'brightness': if (Number.isInteger(args[0]) && args[0] >= 0 && args[0] <= 100) return `brightness ${args[0]}`; break;
    default: break;
  }
  throw new Error('Réglage invalide.');
}

/*
 * Centre de contrôle : un seul script PowerShell persistant (API audio de Windows, WMI pour la
 * luminosité), démarré à la première demande et arrêté après une minute sans demande.
 * Les demandes passent une à une : chaque ligne écrite reçoit une ligne JSON en réponse.
 */
export class ControlCenter {
  constructor() {
    this.child = null;
    this.waiting = [];
    this.chain = Promise.resolve();
    this.idle = null;
  }

  start() {
    if (this.child) return;
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script], { windowsHide: true });
    this.child = child;
    let ready;
    this.ready = new Promise((resolve) => { ready = resolve; });
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      if (line.trim() === 'ready') { ready(); return; }
      this.waiting.shift()?.resolve(line);
    });
    const stop = () => {
      if (this.child !== child) return;
      this.child = null;
      ready();
      for (const request of this.waiting.splice(0)) request.reject(new Error('Commande Windows interrompue.'));
    };
    child.on('error', stop);
    child.on('exit', stop);
  }

  // Envoie une ligne et attend la réponse (état complet). 8 s au plus.
  send(line) {
    const run = async () => {
      if (process.platform !== 'win32') throw new Error('Disponible seulement sous Windows.');
      clearTimeout(this.idle);
      this.start();
      await this.ready;
      if (!this.child) throw new Error('Commande Windows interrompue.');
      const answer = new Promise((resolve, reject) => {
        const timer = setTimeout(() => { reject(new Error('Windows ne répond pas.')); this.child?.kill(); }, 8000); // relance propre à la demande suivante
        this.waiting.push({ resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(error); } });
      });
      this.child.stdin.write(line + '\n');
      try { return JSON.parse(await answer); }
      finally { this.idle = setTimeout(() => this.stop(), IDLE_STOP); }
    };
    this.chain = this.chain.then(run, run);
    return this.chain;
  }

  state() { return this.send('state'); }
  set(action, ...args) { return this.send(controlCommand(action, ...args)); }

  stop() {
    clearTimeout(this.idle);
    if (!this.child) return;
    try { this.child.stdin.write('quit\n'); } catch { /* déjà fermé */ }
  }
}
