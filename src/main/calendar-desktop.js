import { BrowserWindow, screen } from 'electron';
import path from 'node:path';
import { CALENDAR_WIDGETS, COMPACT_HEIGHT } from '../services/calendar-store.js';
import { accentText, accentInk, SURFACES } from '../renderer/theme.js';
import { ACRYLIC } from './desktop-widgets.js';

/*
 * Widgets Calendrier et Compte à rebours posés sur le bureau Windows. Comportement repris de
 * l'ancienne application Calendrier : fenêtre sans cadre collée au fond d'écran (elle reste
 * derrière les fenêtres et ne disparaît pas avec Win+D), place, taille et cadenas propres à
 * chacun, mode compact sur une ligne, vue choisie du compte à rebours.
 *
 * Les pages sont celles de src/legacy (aucune modification de leur code). Elles parlent au
 * processus principal par `window.api` (preload.cjs).
 */
const same = (a, b) => a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const surfaceOf = (theme) => (SURFACES[theme] || SURFACES.light).surface;

export class CalendarDesktop {
  constructor({ store, legacyRoot, preload, helper, appearance, onChange = () => {} }) {
    Object.assign(this, { store, legacyRoot, preload, helper, appearance, onChange });
    this.windows = new Map();
    this.saveTimers = new Map();
    this.accentKeys = new WeakMap();
    this.quitting = false;
  }

  conf(name) { return this.store.read().widgets[name]; }
  persist() { try { this.store.save(); } catch { /* disque indisponible : réessayé au prochain changement */ } }

  start() {
    for (const name of Object.keys(CALENDAR_WIDGETS)) if (this.conf(name).visible) this.create(name);
  }

  // --- Position -----------------------------------------------------------
  defaultBounds(name) {
    const def = CALENDAR_WIDGETS[name];
    const area = screen.getPrimaryDisplay().workArea;
    return { width: def.size.width, height: def.size.height, x: Math.max(area.x, area.x + area.width - def.size.width - def.right), y: area.y + 24 };
  }

  // Position enregistrée encore sur un écran (second écran débranché…) et taille minimale respectée.
  validBounds(name, bounds) {
    if (!bounds || typeof bounds.x !== 'number') return null;
    const visible = screen.getAllDisplays().some(({ workArea: a }) =>
      bounds.x + 60 > a.x && bounds.x < a.x + a.width - 60 && bounds.y + 30 > a.y && bounds.y < a.y + a.height - 30);
    if (!visible) return null;
    const { min } = CALENDAR_WIDGETS[name];
    return { ...bounds, width: Math.max(bounds.width || 0, min.width), height: Math.max(bounds.height || 0, min.height) };
  }

  minimum(name) {
    const { min } = CALENDAR_WIDGETS[name];
    return this.conf(name).compact ? { width: min.width, height: COMPACT_HEIGHT } : min;
  }

  // En mode compact, la hauteur est fixe. (Windows peut oublier les limites après setResizable.)
  applySizeLimits(name) {
    const win = this.windows.get(name);
    if (!win || win.isDestroyed()) return;
    const min = this.minimum(name);
    win.setMinimumSize(min.width, min.height);
    win.setMaximumSize(10000, this.conf(name).compact ? COMPACT_HEIGHT : 10000);
  }

  scheduleSave(name) {
    clearTimeout(this.saveTimers.get(name));
    this.saveTimers.set(name, setTimeout(() => {
      const win = this.windows.get(name);
      if (!win || win.isDestroyed()) return;
      const conf = this.conf(name);
      const bounds = win.getContentBounds();
      // En mode compact, on garde la hauteur normale pour la retrouver ensuite.
      conf.bounds = conf.compact ? { ...bounds, height: conf.fullHeight || CALENDAR_WIDGETS[name].size.height } : bounds;
      this.persist();
    }, 400));
  }

  // --- Fenêtres -----------------------------------------------------------
  create(name) {
    if (this.windows.has(name)) return this.windows.get(name);
    const def = CALENDAR_WIDGETS[name];
    const conf = this.conf(name);
    const bounds = this.validBounds(name, conf.bounds) || this.defaultBounds(name);
    if (conf.compact) { conf.fullHeight = bounds.height; bounds.height = COMPACT_HEIGHT; }
    this.helper.retain();
    const win = new BrowserWindow({
      ...bounds, minWidth: def.min.width, minHeight: this.minimum(name).height,
      frame: false, resizable: !conf.locked, movable: !conf.locked,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, show: false,
      title: def.label, ...(ACRYLIC ? { backgroundMaterial: 'acrylic', backgroundColor: '#00000000' } : { backgroundColor: surfaceOf(this.appearance().theme) }),
      webPreferences: { preload: this.preload, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    // Electron 45 (Windows, échelle > 100 %) agrandit une fenêtre sans cadre à sa création : la taille
    // voulue est remise ici, et seule la taille du contenu est lue et enregistrée (sinon, le widget
    // grandirait de quelques pixels à chaque lancement).
    win.setContentBounds(bounds);
    this.windows.set(name, win);
    // Taille minimale vérifiée à chaque redimensionnement (Windows l'oublie parfois).
    win.on('will-resize', (event, next) => {
      const min = this.minimum(name);
      if (next.width < min.width || next.height < min.height) event.preventDefault();
    });
    this.applySizeLimits(name);
    win.loadFile(path.join(this.legacyRoot, def.page), ACRYLIC ? { query: { acrylic: '1' } } : undefined);
    win.webContents.on('did-finish-load', () => this.applyAccent(win));
    win.once('ready-to-show', () => { win.showInactive(); this.helper.send('pin', win); });
    win.on('moved', () => this.scheduleSave(name));
    win.on('resized', () => this.scheduleSave(name));
    // Quand on clique ailleurs, le widget retourne derrière les fenêtres.
    win.on('blur', () => this.helper.send('bottom', win));
    // Un widget ne se ferme pas par accident : on passe par le menu de l'icône ou les paramètres.
    win.on('close', (event) => { if (!this.quitting && this.conf(name).visible) event.preventDefault(); });
    win.on('closed', () => {
      clearTimeout(this.saveTimers.get(name));
      if (this.windows.get(name) === win) this.windows.delete(name);
      this.helper.release();
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    return win;
  }

  nameOf(sender) {
    for (const [name, win] of this.windows) if (!win.isDestroyed() && win.webContents === sender) return name;
    return null;
  }

  // Réglages vus par la page qui demande (chaque widget a les siens).
  settingsFor(sender) {
    const name = this.nameOf(sender);
    const conf = name ? this.conf(name) : {};
    return { locked: Boolean(conf.locked), compact: Boolean(conf.compact), mode: conf.mode };
  }

  setVisible(name, visible) {
    if (!CALENDAR_WIDGETS[name]) return { ok: false, error: 'Widget de bureau inconnu.' };
    this.conf(name).visible = Boolean(visible);
    this.persist();
    const win = this.windows.get(name);
    if (visible && (!win || win.isDestroyed())) this.create(name);
    if (!visible && win && !win.isDestroyed()) win.close();
    this.onChange();
    return { ok: true, visible: Boolean(visible) };
  }

  toggle(name) { return CALENDAR_WIDGETS[name] ? this.setVisible(name, !this.conf(name).visible) : { ok: false, error: 'Widget de bureau inconnu.' }; }

  state() { return { calendar: this.conf('calendar').visible, countdown: this.conf('countdown').visible }; }

  // Clic sur une notification ou menu de l'icône : le widget passe devant pour être utilisé.
  reveal(name = 'calendar') {
    if (!this.conf(name).visible) { this.setVisible(name, true); return; }
    const win = this.windows.get(name);
    if (win && !win.isDestroyed()) { win.show(); win.focus(); }
  }

  setLocked(name, locked) {
    if (!CALENDAR_WIDGETS[name]) return false;
    this.conf(name).locked = Boolean(locked);
    const win = this.windows.get(name);
    if (win && !win.isDestroyed()) {
      win.setMovable(!locked);
      win.setResizable(!locked);
      this.applySizeLimits(name);
      win.webContents.send('legacy:lock-changed', Boolean(locked));
    }
    this.persist();
    this.onChange();
    return this.conf(name).locked;
  }

  allLocked() { return Object.keys(CALENDAR_WIDGETS).every((name) => this.conf(name).locked); }
  setAllLocked(locked) { for (const name of Object.keys(CALENDAR_WIDGETS)) this.setLocked(name, locked); }

  // Mode compact : le widget se réduit à une seule ligne.
  setCompact(name, compact) {
    const conf = this.conf(name);
    const win = this.windows.get(name);
    if (!win || win.isDestroyed() || conf.compact === Boolean(compact)) return conf.compact;
    const bounds = win.getContentBounds();
    if (compact) {
      conf.fullHeight = bounds.height;
      conf.compact = true;
      this.applySizeLimits(name);
      win.setContentBounds({ ...bounds, height: COMPACT_HEIGHT });
    } else {
      conf.compact = false;
      this.applySizeLimits(name);
      const height = Math.max(conf.fullHeight || CALENDAR_WIDGETS[name].size.height, CALENDAR_WIDGETS[name].min.height);
      win.setContentBounds({ ...bounds, height });
    }
    win.webContents.send('legacy:compact-changed', conf.compact);
    this.scheduleSave(name);
    this.persist();
    return conf.compact;
  }

  setMode(name, mode) {
    if (name !== 'countdown' || !['importance', 'tag', 'time'].includes(mode)) return;
    this.conf(name).mode = mode;
    this.persist();
  }

  // Menu de l'icône : remet les deux widgets en haut à droite s'ils se sont perdus.
  resetPositions() {
    for (const name of Object.keys(CALENDAR_WIDGETS)) {
      const win = this.windows.get(name);
      if (!win || win.isDestroyed()) continue;
      if (this.conf(name).compact) this.setCompact(name, false);
      win.setContentBounds(this.defaultBounds(name));
      this.scheduleSave(name);
    }
  }

  // --- Apparence : thème et couleur d'accentuation de widget_MMI ------
  applyAccent(win) {
    if (!win || win.isDestroyed()) return;
    const { theme, accent } = this.appearance();
    const color = /^#[0-9a-f]{6}$/i.test(accent) ? accent : '#f2c230';
    const css = `:root { --accent: ${color} !important; --accent-soft: color-mix(in srgb, ${color} 18%, var(--paper)) !important; --accent-hover: color-mix(in srgb, ${color} 82%, var(--ink)) !important; --on-accent: ${accentText(color)} !important; --accent-ink: ${accentInk(color, theme)} !important; }`;
    const previous = this.accentKeys.get(win);
    if (previous) win.webContents.removeInsertedCSS(previous).catch(() => {});
    win.webContents.insertCSS(css, { cssOrigin: 'user' }).then((key) => this.accentKeys.set(win, key)).catch(() => {});
  }

  applyAppearance() {
    const { theme } = this.appearance();
    for (const win of this.allWindows()) {
      win.setBackgroundColor(surfaceOf(theme));
      win.webContents.send('legacy:theme-changed', theme);
      this.applyAccent(win);
    }
  }

  displayFor() {
    const win = this.windows.get('calendar');
    return win && !win.isDestroyed() ? screen.getDisplayMatching(win.getContentBounds()) : null;
  }

  allWindows() { return [...this.windows.values()].filter((win) => !win.isDestroyed()); }

  close() {
    this.quitting = true;
    for (const timer of this.saveTimers.values()) clearTimeout(timer);
  }
}
