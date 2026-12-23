import { defaultSettings } from '../shared/settings.js';
import { displayAccelerator } from '../shared/shortcuts.js';
import { applyTheme, crossfade } from './theme.js';
import { WidgetManager } from './widget-manager.js';
import { createSettingsPanel } from './settings-panel.js';
import { el } from './components/dom.js';
import { icon } from './components/icons.js';
import { normalizeLayout } from '../shared/placement.js';
import { setupMagnetic } from './magnetic.js';

const api = window.widgetsApi;
const message = document.querySelector('#app-message');
const saveStatus = document.querySelector('#save-status');
let settings = defaultSettings();
const desktopState = { focus: false, calendar: false, countdown: false, system: false, notes: false, clipboard: false, spotify: false, stats: false, clock: false, launcher: false, tasks: false, control: false };
let saveQueue = Promise.resolve();
let revision = 0;
let modes = { modes: [], activeMode: null };
let messageTimer = null;
const reportError = (text) => { clearTimeout(messageTimer); message.textContent = text; };
// Message passager (raccourci « Mode suivant » sans mode, avertissement de chargement) : effacé après 8 s.
const reportNotice = (text) => {
  reportError(text);
  messageTimer = setTimeout(() => { if (message.textContent === text) message.textContent = ''; }, 8000);
};

const panel = createSettingsPanel(document.querySelector('#settings-dialog'), () => settings, updateSettings);
const manager = new WidgetManager(document.querySelector('#widget-grid'), {
  api, reportError, openCatalog: () => panel.open(true),
  getSettings: () => settings, updateSettings, desktopState,
});

function updateSettings(patch) {
  const preserved = Object.keys(settings.widgets).filter((id) => settings.widgets[id]);
  settings = { ...settings, ...patch };
  settings.layout = normalizeLayout(settings, preserved);
  manager.settings = settings;
  applyTheme(settings, { animate: Boolean(patch.theme || patch.accent) });
  if (patch.theme || patch.accent) manager.updateTheme(settings.theme, settings.accent);
  if (patch.widgets) manager.reconcile(settings);
  if (patch.systemCategories) manager.remount('system');
  const snapshot = structuredClone(settings);
  const currentRevision = ++revision;
  saveStatus.textContent = 'Enregistrement…';
  // Sérialise les écritures pour conserver le dernier choix, même lors de clics rapides.
  saveQueue = saveQueue.then(async () => {
    try {
      const result = await api.saveSettings(snapshot);
      if (!result.ok) throw new Error(result.error);
      if (currentRevision === revision) saveStatus.textContent = 'Paramètres enregistrés sur cet ordinateur.';
    } catch (error) {
      if (currentRevision === revision) {
        saveStatus.textContent = error.message || 'Échec de l’enregistrement.';
        reportError('Vos derniers réglages n’ont pas été enregistrés. Modifiez un réglage pour réessayer.');
      }
    }
  });
}

/* ---------- Modes : sélecteur de l'en-tête ---------- */
const modeSwitch = document.querySelector('#mode-switch');
const modeCurrent = document.querySelector('#mode-current');
const modeMenu = document.querySelector('#mode-menu');
modeSwitch.append(icon('chevron'));

function paintModeSwitch() {
  const active = modes.modes.find((mode) => mode.id === modes.activeMode);
  modeCurrent.textContent = active ? active.name : 'Aucun';
  modeSwitch.title = active ? `Mode chargé : ${active.name}` : 'Aucun mode chargé';
  modeSwitch.setAttribute('aria-label', `Mode : ${active ? active.name : 'aucun'}. Changer de mode`);
}

function paintModeMenu() {
  const items = modes.modes.map((mode) => {
    const active = mode.id === modes.activeMode;
    return el('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(active), onclick: async () => {
      modeMenu.hidePopover();
      if (active) return;
      try {
        const result = await api.applyMode(mode.id);
        if (!result.ok) reportNotice(result.error);
        else if (result.warning) reportNotice(result.warning);
      } catch { reportError('Le mode n’a pas pu être chargé.'); }
    } }, [el('span', { className: 'mode-check' }, active ? [icon('tick')] : []), el('span', { className: 'mode-item-name', text: mode.name })]);
  });
  const shortcut = settings.shortcuts?.nextMode;
  modeMenu.replaceChildren(
    ...(items.length ? items : [el('p', { className: 'mode-empty', text: 'Aucun mode enregistré.' })]),
    el('hr'),
    el('button', { type: 'button', role: 'menuitem', onclick: () => { modeMenu.hidePopover(); panel.openTab('modes'); } }, [
      el('span', { className: 'mode-check' }, [icon('settings')]), el('span', { className: 'mode-item-name', text: 'Gérer les modes…' }),
      ...(shortcut && items.length > 1 ? [el('span', { className: 'mode-shortcut', text: `Suivant : ${displayAccelerator(shortcut)}` })] : []),
    ]),
  );
}

modeMenu.addEventListener('toggle', (event) => {
  const open = event.newState === 'open';
  modeSwitch.setAttribute('aria-expanded', String(open));
  if (!open) return;
  paintModeMenu();
  const bounds = modeSwitch.getBoundingClientRect();
  modeMenu.style.top = `${Math.round(bounds.bottom + 4)}px`;
  modeMenu.style.left = `${Math.round(Math.max(8, Math.min(bounds.left, window.innerWidth - modeMenu.offsetWidth - 8)))}px`;
  modeMenu.querySelector('[aria-checked="true"], button')?.focus();
});
modeMenu.addEventListener('keydown', (event) => {
  const buttons = [...modeMenu.querySelectorAll('button')];
  const index = buttons.indexOf(document.activeElement);
  const target = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1 }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  buttons[(target + buttons.length) % buttons.length]?.focus();
});

// Mode chargé (ici, par le menu de l'icône ou le raccourci) : la disposition change d'un coup, en fondu.
function applyModeChange(next) {
  modes = { modes: next.modes, activeMode: next.activeMode };
  paintModeSwitch();
  if (modeMenu.matches(':popover-open')) paintModeMenu();
  if (!next.applied) return;
  // Réglages mis à jour tout de suite (l'annonce « settings:changed » qui suit n'y verra rien de neuf),
  // affichage mis à jour dans le fondu.
  settings = { ...settings, ...next.applied };
  manager.settings = settings;
  crossfade(() => {
    applyTheme(settings);
    manager.updateTheme(settings.theme, settings.accent);
    manager.reconcile(settings, { animate: false });
  });
  panel.sync();
}

/* ---------- Événements venus du processus principal ---------- */
function revealWidget(id) {
  const card = document.querySelector(`.managed-card[data-widget="${CSS.escape(id)}"]`);
  if (!card) {
    if (!settings.widgets[id]) updateSettings({ widgets: { ...settings.widgets, [id]: true } });
    requestAnimationFrame(() => document.querySelector(`.managed-card[data-widget="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    return;
  }
  card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  card.querySelector('.card-drag-handle')?.focus({ preventScroll: true });
}

document.querySelector('#open-settings').append(icon('settings'));
document.querySelector('#open-settings').addEventListener('click', () => panel.open());
document.querySelector('#add-widget').prepend(icon('plus'));

/* ---------- Ranger : retire les trous entre les cartes, annulable 6 s (bouton ou Ctrl+Z) ---------- */
const UNDO_DELAY = 6000;
let undoLayout = null;
function setLayout(layout) {
  updateSettings({ layout });
  manager.reconcile(settings);
}
function undoTidy() {
  if (!undoLayout) return;
  const previous = undoLayout;
  undoLayout = null;
  clearTimeout(messageTimer);
  message.textContent = '';
  setLayout(previous);
}
document.querySelector('#tidy-widgets').prepend(icon('grid'));
document.querySelector('#tidy-widgets').addEventListener('click', () => {
  const before = structuredClone(settings.layout);
  setLayout(manager.tidy());
  undoLayout = before;
  clearTimeout(messageTimer);
  message.replaceChildren('Widgets rangés. ', el('button', { type: 'button', className: 'button small quiet', text: 'Annuler', onclick: undoTidy }));
  messageTimer = setTimeout(() => { undoLayout = null; message.textContent = ''; }, UNDO_DELAY);
});
document.addEventListener('keydown', (event) => {
  if (undoLayout && event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'z' && !event.target.closest('input, textarea, [contenteditable="true"]')) {
    event.preventDefault();
    undoTidy();
  }
});
document.querySelector('#add-widget').addEventListener('click', () => panel.open(true));

async function initialize() {
  try {
    const saved = await api.getSettings();
    settings = saved.value;
    if (saved.warning) reportError(saved.warning);
    Object.assign(desktopState, await api.getDesktopState());
  } catch {
    reportError('Impossible de charger les paramètres. Les valeurs par défaut sont utilisées.');
  }
  applyTheme(settings);
  manager.render(settings);
  updateSettings({ layout: settings.layout });
  try { modes = await api.getModes(); } catch { /* aucun mode lisible : sélecteur vide */ }
  paintModeSwitch();
  api.onDesktopChanged((next) => { Object.assign(desktopState, next); manager.updateDesktopState(desktopState); });
  api.onSettingsChanged((next) => {
    const themeChanged = next.theme !== settings.theme || next.accent !== settings.accent;
    const motionChanged = next.motion !== settings.motion;
    settings = { ...settings, theme: next.theme, accent: next.accent, motion: next.motion, desktop: next.desktop, focusMinutes: next.focusMinutes, clipboardPaused: next.clipboardPaused, shortcuts: next.shortcuts, clockZone: next.clockZone };
    manager.settings = settings;
    if (themeChanged || motionChanged) applyTheme(settings, { animate: themeChanged });
    if (themeChanged) manager.updateTheme(settings.theme, settings.accent);
  });
  api.onModesChanged(applyModeChange);
  api.onAppMessage((text) => { if (typeof text === 'string' && text) reportNotice(text); });
  api.onRevealWidget(revealWidget);
}
window.addEventListener('beforeunload', () => manager.dispose());
initialize();
setupMagnetic();
