import { BrowserWindow, screen } from 'electron';
import os from 'node:os';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WIDGETS } from '../shared/widgets.js';
import { constraints } from '../shared/placement.js';
import { placeOnDisplays, displayFor, clampTo } from '../shared/desktop-bounds.js';
import { outsideAsar } from '../shared/unpacked.js';

const directory = path.dirname(fileURLToPath(import.meta.url));
// Effet acrylique de Windows 11 (flou du fond d'écran derrière le widget). Windows 10 : fond opaque.
export const ACRYLIC = process.platform === 'win32' && Number(os.release().split('.')[2]) >= 22621;
const helperScript = outsideAsar(path.join(directory, 'desktop-helper.ps1'));
// Taille d'ouverture et décalage vertical de chaque widget de bureau.
const sizes = {
  focus: { width: 420, height: 330, offset: 0 },
  system: { width: 440, height: 420, offset: 350 },
  notes: { width: 360, height: 420, offset: 120 },
  clipboard: { width: 360, height: 400, offset: 240 },
  spotify: { width: 360, height: 240, offset: 480 },
  stats: { width: 340, height: 230, offset: 600 },
  clock: { width: 340, height: 340, offset: 720 },
  launcher: { width: 460, height: 200, offset: 840 },
  tasks: { width: 360, height: 440, offset: 160 },
  control: { width: 420, height: 460, offset: 280 },
};
// Fenêtre de bureau : la barre de 34 px remplace celle de la carte, le minimum reste celui du contenu.
const minimumOf = (id, settings) => {
  const { width, height } = constraints(id, settings);
  return { width: Math.max(250, width), height: Math.max(180, height) };
};
const same = (a, b) => a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/*
 * Fenêtres des widgets sur le bureau Windows. Fonctions communes à tous les widgets de bureau,
 * actuels et futurs : verrou, redimensionnement (bords Windows et poignée), mémorisation de la
 * place choisie, adaptation aux écrans (branchement, débranchement, résolution, mise à l'échelle).
 *
 * `settings.desktop[id].bounds` contient la place CHOISIE par l'utilisateur. Si son écran est
 * débranché, la fenêtre est affichée sur l'écran le plus proche sans modifier cette place :
 * elle y revient dès que l'écran est rebranché.
 */
export class DesktopWidgets {
  constructor({ page, preload, settings, notify }) {
    this.page = page;
    this.preload = preload;
    this.settings = settings;
    this.notify = notify;
    this.windows = new Map();
    this.hidden = new Set();    // fenêtres cachées par le raccourci « tout masquer »
    this.saveTimers = new Map();
    this.applied = new Map();   // dernières dimensions posées par le programme (pas par l'utilisateur)
    this.resizing = new Map();  // redimensionnement en cours par la poignée
    this.helper = null;
    this.helperReady = false;
    this.externalUsers = 0;     // fenêtres du Calendrier qui utilisent aussi le script
    this.queue = [];
    this.stopTimer = null;
    this.displayTimer = null;
    this.displayChangedAt = 0;
    this.quitting = false;
    this.screenListening = false;
  }

  start() {
    for (const [id, state] of Object.entries(this.settings.read().desktop)) if (state.visible) this.show(id);
  }

  // Les changements d'écran sont regroupés : Windows envoie souvent plusieurs événements de suite.
  listenToScreens() {
    if (this.screenListening) return;
    this.screenListening = true;
    const refit = () => {
      this.displayChangedAt = Date.now();
      clearTimeout(this.displayTimer);
      this.displayTimer = setTimeout(() => this.refitAll(), 300);
    };
    for (const name of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(name, refit);
  }

  refitAll() {
    for (const [id, win] of this.windows) {
      if (win.isDestroyed() || this.resizing.has(id)) continue;
      this.apply(id, win, this.placement(id));
    }
  }

  // Place effective d'un widget à partir de sa place choisie et des écrans actuels.
  placement(id) {
    const current = this.settings.read();
    const minimum = minimumOf(id, current);
    const primary = screen.getPrimaryDisplay().workArea;
    const { width, height, offset } = sizes[id];
    const fallback = { x: primary.x + Math.max(0, primary.width - width - 32), y: primary.y + 32 + offset,
      width: Math.max(minimum.width, width), height: Math.max(minimum.height, height) };
    return placeOnDisplays(current.desktop[id].bounds, screen.getAllDisplays(), minimum, fallback);
  }

  apply(id, win, bounds) {
    if (same(win.getContentBounds(), bounds)) return;
    this.applied.set(id, bounds);
    win.setContentBounds(bounds);
  }

  ensureHelper() {
    if (process.platform === 'win32' && !this.helper) {
      this.helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', helperScript], { windowsHide: true });
      this.helper.stdout.on('data', (data) => {
        if (this.helperReady || !data.toString().includes('ready')) return;
        this.helperReady = true;
        for (const command of this.queue) this.helper.stdin.write(command + '\n');
        this.queue = [];
      });
      this.helper.on('error', () => { this.helper = null; this.helperReady = false; });
      this.helper.on('exit', () => { this.helper = null; this.helperReady = false; });
    }
  }

  // Le script est arrêté une seconde après la fermeture de la dernière fenêtre qui l'utilise.
  stopHelperWhenIdle() {
    if (this.windows.size || this.externalUsers || !this.helper) return;
    clearTimeout(this.stopTimer);
    this.stopTimer = setTimeout(() => {
      if (!this.windows.size && !this.externalUsers && this.helper) {
        try { this.helper.stdin.write('quit\n'); } catch { /* déjà fermé */ }
      }
    }, 1000);
  }

  /*
   * Même script de collage au bureau pour les widgets du Calendrier (calendar-desktop.js) :
   * un seul processus PowerShell pour toute l'application.
   */
  sharedHelper() {
    return {
      retain: () => { this.externalUsers += 1; clearTimeout(this.stopTimer); this.stopTimer = null; this.ensureHelper(); },
      release: () => { this.externalUsers = Math.max(0, this.externalUsers - 1); this.stopHelperWhenIdle(); },
      send: (command, win) => this.send(command, win),
    };
  }

  send(command, win) {
    if (!this.helper || win.isDestroyed()) return;
    const handle = win.getNativeWindowHandle();
    const number = handle.length >= 8 ? handle.readBigUInt64LE(0).toString() : String(handle.readUInt32LE(0));
    const line = `${command} ${number}`;
    if (this.helperReady) this.helper.stdin.write(line + '\n');
    else this.queue.push(line);
  }

  // Verrou : la fenêtre ne bouge plus et ne change plus de taille ; son contenu reste utilisable.
  applyLock(id, win) {
    const locked = this.settings.read().desktop[id].locked;
    win.setMovable(!locked);
    win.setResizable(!locked);
    // Windows peut oublier la taille minimale après setResizable : elle est remise.
    const minimum = minimumOf(id, this.settings.read());
    win.setMinimumSize(minimum.width, minimum.height);
    return locked;
  }

  show(id) {
    if (!sizes[id] || this.windows.has(id)) return;
    clearTimeout(this.stopTimer);
    this.stopTimer = null;
    this.ensureHelper();
    this.listenToScreens();
    const minimum = minimumOf(id, this.settings.read());
    const bounds = this.placement(id);
    const win = new BrowserWindow({ ...bounds, minWidth: minimum.width, minHeight: minimum.height,
      frame: false, skipTaskbar: true, alwaysOnTop: false, show: false,
      minimizable: false, maximizable: false, fullscreenable: false,
      title: WIDGETS.find((widget) => widget.id === id).title,
      ...(ACRYLIC ? { backgroundMaterial: 'acrylic', backgroundColor: '#00000000' } : { backgroundColor: this.settings.read().theme === 'dark' ? '#1b1c1f' : '#ffffff' }),
      webPreferences: { preload: this.preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    // Electron 45 (Windows, échelle > 100 %) agrandit une fenêtre sans cadre à sa création : la taille
    // voulue est remise ici, et seule la taille du contenu est lue et enregistrée (sinon, le widget
    // grandirait de quelques pixels à chaque lancement).
    win.setContentBounds(bounds);
    this.windows.set(id, win);
    this.applied.set(id, bounds);
    this.applyLock(id, win);
    win.loadFile(this.page, { query: { widget: id, ...(ACRYLIC ? { acrylic: '1' } : {}) } });
    win.once('ready-to-show', () => { win.showInactive(); this.send('pin', win); });
    win.on('blur', () => this.send('bottom', win));
    const onChange = () => {
      clearTimeout(this.saveTimers.get(id));
      this.saveTimers.set(id, setTimeout(() => this.remember(id, win), 350));
    };
    for (const name of ['moved', 'resized', 'move', 'resize']) win.on(name, onChange);
    win.on('closed', () => {
      clearTimeout(this.saveTimers.get(id));
      this.saveTimers.delete(id);
      this.windows.delete(id);
      this.hidden.delete(id);
      this.applied.delete(id);
      this.resizing.delete(id);
      this.stopHelperWhenIdle();
      if (!this.quitting) {
        const current = this.settings.read();
        current.desktop[id].visible = false;
        this.settings.save(current);
        this.notify();
      }
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
  }

  /*
   * Fin d'un déplacement ou d'un redimensionnement fait par l'utilisateur : la fenêtre est
   * gardée entièrement dans la zone utile de son écran (jamais sous la barre des tâches), puis
   * la place est enregistrée. Un changement fait par le programme (écran débranché…) n'est
   * pas enregistré : la place choisie reste celle d'avant.
   */
  remember(id, win) {
    if (win.isDestroyed() || this.resizing.has(id)) return;
    // Juste après un changement d'écran, c'est Windows qui a déplacé la fenêtre, pas l'utilisateur.
    if (Date.now() - this.displayChangedAt < 2000) return;
    const bounds = win.getContentBounds();
    if (same(bounds, this.applied.get(id))) return;
    const minimum = minimumOf(id, this.settings.read());
    const inside = clampTo(bounds, displayFor(bounds, screen.getAllDisplays()).workArea, minimum);
    this.applied.set(id, inside);
    if (!same(inside, bounds)) win.setContentBounds(inside);
    try {
      const current = this.settings.read();
      current.desktop[id].bounds = inside;
      this.settings.save(current);
    } catch { /* valeur hors limites : la place précédente est conservée */ }
  }

  idOf(sender) {
    for (const [id, win] of this.windows) if (!win.isDestroyed() && win.webContents === sender) return id;
    return null;
  }

  windowState(sender) {
    const id = this.idOf(sender);
    return id ? { id, locked: this.settings.read().desktop[id].locked } : null;
  }

  setLocked(sender, locked) {
    const id = this.idOf(sender);
    if (!id) return { ok: false, error: 'Fenêtre de bureau inconnue.' };
    const win = this.windows.get(id);
    const current = this.settings.read();
    current.desktop[id].locked = locked;
    this.settings.save(current);
    this.applyLock(id, win);
    win.webContents.send('desktop:window-state', { id, locked });
    return { ok: true, locked };
  }

  // Poignée visible : la page envoie la taille voulue, le processus principal applique les limites.
  resizeBegin(sender) {
    const id = this.idOf(sender);
    if (!id || this.settings.read().desktop[id].locked) return { ok: false };
    const win = this.windows.get(id);
    this.resizing.set(id, win.getContentBounds());
    return { ok: true, bounds: win.getContentBounds() };
  }

  resizeTo(sender, size) {
    const id = this.idOf(sender);
    if (!id || this.settings.read().desktop[id].locked) return { ok: false };
    const win = this.windows.get(id);
    const origin = this.resizing.get(id) || win.getContentBounds();
    const area = displayFor(origin, screen.getAllDisplays()).workArea;
    const minimum = minimumOf(id, this.settings.read());
    // Le coin haut gauche ne bouge pas ; la taille s'arrête au bord de la zone utile.
    const width = Math.round(Math.max(minimum.width, Math.min(size.width, area.x + area.width - origin.x)));
    const height = Math.round(Math.max(minimum.height, Math.min(size.height, area.y + area.height - origin.y)));
    const bounds = { x: origin.x, y: origin.y, width, height };
    win.setContentBounds(bounds);
    return { ok: true, bounds };
  }

  resizeEnd(sender) {
    const id = this.idOf(sender);
    if (!id) return { ok: false };
    this.resizing.delete(id);
    this.remember(id, this.windows.get(id));
    return { ok: true, bounds: this.windows.get(id).getContentBounds() };
  }

  toggle(id) {
    if (!sizes[id]) return { ok: false, error: 'Widget de bureau inconnu.' };
    const current = this.settings.read();
    const visible = !current.desktop[id].visible;
    current.desktop[id].visible = visible;
    this.settings.save(current);
    if (visible) this.show(id);
    else this.windows.get(id)?.close();
    this.notify();
    return { ok: true, visible };
  }

  /*
   * Met les fenêtres en accord avec les réglages (chargement d'un mode) : ouverture, fermeture,
   * place, taille et verrou. La place passe par `placement` : sur un écran absent ou après un
   * changement de résolution, la fenêtre reste toujours accessible.
   */
  applyAll() {
    const current = this.settings.read();
    for (const [id, state] of Object.entries(current.desktop)) {
      const win = this.windows.get(id);
      if (!state.visible) { if (win && !win.isDestroyed()) win.close(); continue; }
      if (!win || win.isDestroyed()) { this.show(id); continue; }
      if (this.hidden.has(id)) { this.hidden.delete(id); win.showInactive(); }
      this.apply(id, win, this.placement(id));
      const locked = this.applyLock(id, win);
      win.webContents.send('desktop:window-state', { id, locked });
    }
  }

  // Raccourci « tout masquer » : fenêtres cachées sans rien changer aux réglages.
  hiddenIds() { return [...this.hidden]; }
  setAllHidden(hidden) {
    for (const [id, win] of this.windows) {
      if (win.isDestroyed()) continue;
      if (hidden && win.isVisible()) { this.hidden.add(id); win.hide(); }
      if (!hidden && this.hidden.has(id)) { win.showInactive(); this.send('pin', win); }
    }
    if (!hidden) this.hidden.clear();
  }
  anyVisible() { return [...this.windows.values()].some((win) => !win.isDestroyed() && win.isVisible()); }

  // Affiche le widget sur le bureau s'il n'y est pas, puis lui donne le clavier.
  reveal(id) {
    if (!sizes[id]) return;
    if (!this.settings.read().desktop[id].visible) this.toggle(id);
    const win = this.windows.get(id);
    if (!win || win.isDestroyed()) return;
    const focus = () => { win.show(); win.focus(); };
    if (win.isVisible()) focus();
    else win.once('ready-to-show', () => setTimeout(focus, 50));
  }

  // Le minimum d'une fenêtre suit les réglages (catégories de Performances par exemple).
  updateConstraints(settings) {
    for (const [id, win] of this.windows) {
      if (win.isDestroyed()) continue;
      const { width, height } = minimumOf(id, settings);
      win.setMinimumSize(width, height);
      const bounds = win.getContentBounds();
      if (bounds.width < width || bounds.height < height) win.setContentBounds({ ...bounds, width: Math.max(width, bounds.width), height: Math.max(height, bounds.height) });
    }
  }

  allWindows() { return [...this.windows.values()].filter((win) => !win.isDestroyed()); }

  close() {
    this.quitting = true;
    clearTimeout(this.stopTimer);
    clearTimeout(this.displayTimer);
    for (const timer of this.saveTimers.values()) clearTimeout(timer);
    if (this.helper) { try { this.helper.stdin.write('quit\n'); } catch { /* déjà fermé */ } }
  }
}
