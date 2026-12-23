import { CLOCK_ZONES_MAX, isValidZone } from '../shared/clock.js';
import fs from 'node:fs';
import path from 'node:path';
import { WIDGETS, DESKTOP_WIDGETS } from '../shared/widgets.js';
import { defaultSettings, EXCLUDED_APP_PATTERN, EXCLUDED_APPS_MAX, MOTION_CHOICES, NOTIFICATION_KINDS, SETTINGS_VERSION } from '../shared/settings.js';
import { normalizeLayout, tidyLayout } from '../shared/placement.js';
import { SPOTIFY_CLIENT_ID_PATTERN } from '../shared/spotify.js';
import { SHORTCUT_ACTIONS, isValidAccelerator, normalizeAccelerator, shortcutConflicts, defaultShortcuts } from '../shared/shortcuts.js';
import { MODES_MAX, MODE_NAME_MAX, LEGACY_DESKTOP, cleanModeName, syncActiveMode } from '../shared/modes.js';
import { REMINDER_OFFSETS_MAX, isValidOffset } from '../shared/reminders.js';

export { defaultSettings } from '../shared/settings.js';

const isColor = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

// Place et taille d'une carte dans l'application.
function layoutItem(item) {
  if (!item || !Number.isFinite(item.x) || item.x < 0 || item.x > 20000 ||
      !Number.isFinite(item.y) || item.y < 0 || item.y > 20000 ||
      !Number.isInteger(item.width) || item.width < 330 || item.width > 1400 ||
      !Number.isInteger(item.height) || item.height < 200 || item.height > 1200 ||
      !Number.isInteger(item.order) || item.order < 0 || item.order >= WIDGETS.length ||
      typeof item.locked !== 'boolean') throw new Error('Disposition de widget invalide.');
  return { x: item.x, y: item.y, width: item.width, height: item.height, order: item.order, locked: item.locked };
}

// Fenêtre de bureau : affichage, verrou, place choisie (limites larges : plusieurs écrans).
function desktopItem(item) {
  if (!item || typeof item.visible !== 'boolean' || typeof item.locked !== 'boolean') throw new Error('Widget de bureau invalide.');
  const bounds = item.bounds;
  if (bounds !== null && (!bounds || !['x', 'y', 'width', 'height'].every((key) => Number.isInteger(bounds[key])) ||
    bounds.x < -32000 || bounds.x > 32000 || bounds.y < -32000 || bounds.y > 32000 ||
    bounds.width < 250 || bounds.width > 8000 || bounds.height < 180 || bounds.height > 8000)) throw new Error('Position de bureau invalide.');
  return { visible: item.visible, locked: item.locked, bounds: bounds && { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } };
}

function validateMode(mode) {
  if (!mode || typeof mode.id !== 'string' || !/^mode-[a-z0-9]{6}$/.test(mode.id)) throw new Error('Mode invalide.');
  const name = cleanModeName(mode.name);
  if (!name || name.length > MODE_NAME_MAX) throw new Error('Nom de mode invalide.');
  const result = { id: mode.id, name, widgets: {}, layout: {}, desktop: {}, legacy: {}, appearance: null };
  for (const { id } of WIDGETS) {
    const visible = mode.widgets?.[id] ?? false;
    if (typeof visible !== 'boolean') throw new Error('Mode invalide.');
    result.widgets[id] = visible;
    if (mode.layout?.[id]) result.layout[id] = layoutItem(mode.layout[id]);
  }
  for (const id of DESKTOP_WIDGETS) if (mode.desktop?.[id]) result.desktop[id] = desktopItem(mode.desktop[id]);
  for (const id of LEGACY_DESKTOP) result.legacy[id] = Boolean(mode.legacy?.[id]);
  if (mode.appearance) {
    if (!['light', 'dark'].includes(mode.appearance.theme) || !isColor(mode.appearance.accent)) throw new Error('Mode invalide.');
    result.appearance = { theme: mode.appearance.theme, accent: mode.appearance.accent.toLowerCase() };
  }
  return result;
}

export function validateSettings(value, preserved = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Réglages invalides.');
  if (!['light', 'dark'].includes(value.theme)) throw new Error('Thème invalide.');
  if (typeof value.accent !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.accent)) throw new Error('Couleur invalide.');
  if (!value.widgets || typeof value.widgets !== 'object') throw new Error('Liste de widgets invalide.');
  const result = defaultSettings();
  result.theme = value.theme;
  result.accent = value.accent.toLowerCase();
  if (typeof value.magnetism !== 'boolean') throw new Error('Magnétisme invalide.');
  result.magnetism = value.magnetism;
  if (typeof value.clipboardPaused !== 'boolean') throw new Error('Pause du presse-papiers invalide.');
  result.clipboardPaused = value.clipboardPaused;
  if (typeof value.autoStart !== 'boolean') throw new Error('Démarrage automatique invalide.');
  result.autoStart = value.autoStart;
  // Client ID Spotify : 32 caractères hexadécimaux, ou vide (widget non configuré).
  if (typeof value.spotifyClientId !== 'string' || (value.spotifyClientId.trim() && !SPOTIFY_CLIENT_ID_PATTERN.test(value.spotifyClientId.trim()))) throw new Error('Client ID Spotify invalide.');
  result.spotifyClientId = value.spotifyClientId.trim().toLowerCase();
  const apps = value.clipboardExcludedApps;
  if (!Array.isArray(apps) || apps.length > EXCLUDED_APPS_MAX ||
    apps.some((name) => typeof name !== 'string' || !EXCLUDED_APP_PATTERN.test(name.trim()))) throw new Error('Liste d’applications exclues invalide.');
  result.clipboardExcludedApps = [...new Set(apps.map((name) => name.trim().toLowerCase().replace(/\.exe$/, '')))];
  if (!Number.isInteger(value.focusMinutes) || value.focusMinutes < 5 || value.focusMinutes > 180 || value.focusMinutes % 5 !== 0) throw new Error('Durée Focus invalide.');
  result.focusMinutes = value.focusMinutes;
  for (const id of Object.keys(result.systemCategories)) {
    if (typeof value.systemCategories?.[id] !== 'boolean') throw new Error('Catégorie de performances invalide.');
    result.systemCategories[id] = value.systemCategories[id];
  }
  for (const { id } of WIDGETS) {
    if (typeof value.widgets[id] !== 'boolean') throw new Error('Sélection de widgets invalide.');
    result.widgets[id] = value.widgets[id];
  }
  if (value.layout && typeof value.layout === 'object') {
    for (const { id } of WIDGETS) if (value.layout[id]) result.layout[id] = layoutItem(value.layout[id]);
  }
  for (const id of DESKTOP_WIDGETS) result.desktop[id] = desktopItem(value.desktop?.[id]);

  // Phase 7 : transitions, cycle Focus, modes, raccourcis, notifications et rappels.
  if (!MOTION_CHOICES.includes(value.motion)) throw new Error('Réglage des transitions invalide.');
  result.motion = value.motion;
  const minutes = (number, min, max) => Number.isInteger(number) && number >= min && number <= max;
  if (!minutes(value.focusBreakMinutes, 1, 30)) throw new Error('Durée de pause invalide.');
  if (!minutes(value.focusLongBreakMinutes, 5, 60)) throw new Error('Durée de pause longue invalide.');
  result.focusBreakMinutes = value.focusBreakMinutes;
  result.focusLongBreakMinutes = value.focusLongBreakMinutes;
  if (!Array.isArray(value.modes) || value.modes.length > MODES_MAX) throw new Error('Liste de modes invalide.');
  result.modes = value.modes.map(validateMode);
  if (new Set(result.modes.map((mode) => mode.id)).size !== result.modes.length) throw new Error('Liste de modes invalide.');
  if (new Set(result.modes.map((mode) => mode.name.toLocaleLowerCase('fr'))).size !== result.modes.length) throw new Error('Deux modes portent le même nom.');
  if (value.activeMode !== null && !result.modes.some((mode) => mode.id === value.activeMode)) throw new Error('Mode actif inconnu.');
  result.activeMode = value.activeMode;
  for (const { id } of SHORTCUT_ACTIONS) {
    const accelerator = value.shortcuts?.[id];
    if (accelerator !== '' && !isValidAccelerator(accelerator)) throw new Error('Raccourci invalide.');
    result.shortcuts[id] = accelerator && normalizeAccelerator(accelerator);
  }
  if (shortcutConflicts(result.shortcuts).length) throw new Error('Deux actions utilisent le même raccourci.');
  for (const kind of NOTIFICATION_KINDS) {
    if (typeof value.notifications?.[kind] !== 'boolean') throw new Error('Réglage de notification invalide.');
    result.notifications[kind] = value.notifications[kind];
  }
  if (!Array.isArray(value.reminderOffsets) || value.reminderOffsets.length > REMINDER_OFFSETS_MAX || !value.reminderOffsets.every(isValidOffset)) throw new Error('Délai de rappel invalide.');
  result.reminderOffsets = [...new Set(value.reminderOffsets)].sort((a, b) => a - b);
  // Phase 9 : horloge.
  if (typeof value.clockSeconds !== 'boolean') throw new Error('Réglage des secondes invalide.');
  result.clockSeconds = value.clockSeconds;
  if (!Array.isArray(value.clockZones) || value.clockZones.length > CLOCK_ZONES_MAX || !value.clockZones.every(isValidZone)) throw new Error('Fuseau horaire invalide.');
  result.clockZones = [...new Set(value.clockZones)];
  if (value.clockZone !== '' && !isValidZone(value.clockZone)) throw new Error('Fuseau horaire invalide.');
  result.clockZone = value.clockZone;
  result.layout = normalizeLayout(result, preserved);
  return result;
}

export class SettingsStore {
  constructor(directory) {
    this.directory = directory;
    this.file = path.join(directory, 'settings.json');
    this.value = defaultSettings();
    this.warning = '';
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      // Les nouveaux widgets reçoivent leur valeur par défaut lors d'une évolution.
      const defaults = defaultSettings();
      const widgets = { ...defaults.widgets, ...saved.widgets };
      if (saved.version < 2) { widgets.calendar = true; widgets.countdown = true; }
      const layout = { ...defaults.layout, ...saved.layout };
      if (saved.version < 3) {
        let x = 0;
        let y = 0;
        let rowHeight = 0;
        for (const [id, item] of Object.entries(layout).sort((a, b) => a[1].order - b[1].order)) {
          if (x + item.width > 1120) { x = 0; y += rowHeight + 20; rowHeight = 0; }
          layout[id] = { ...item, x, y };
          x += item.width + 20;
          rowHeight = Math.max(rowHeight, item.height);
        }
      }
      // Version 7 : disposition rangée une fois (trous retirés, voir tidyLayout), avec une copie
      // de secours des anciens réglages. La largeur 1080 est celle de la fenêtre par défaut.
      if (saved.version < 7) {
        // Nouveaux widgets de la phase 9 affichés d'office (placés dans un espace libre).
        for (const id of ['clock', 'launcher', 'tasks']) widgets[id] = true;
        let backup = true;
        try { fs.copyFileSync(this.file, path.join(directory, `settings.v${saved.version}-avant-rangement.json`), fs.constants.COPYFILE_EXCL); }
        catch (error) { backup = error.code === 'EEXIST'; } // Sans copie de secours, la disposition reste telle quelle.
        const items = Object.entries(layout).filter(([id]) => widgets[id]).map(([id, item]) => ({ id, ...item }));
        if (backup) for (const [id, { x, y }] of Object.entries(tidyLayout(items, 1080))) layout[id] = { ...layout[id], x, y };
      }
      // Version 8 : Centre de contrôle affiché d'office (placé dans un espace libre).
      if (saved.version < 8) widgets.control = true;
      // Version 4 : surveillance permanente (l'ancienne bascule `clipboardMonitoring` disparaît),
      // démarrage avec Windows validé, verrou propre à chaque fenêtre de bureau.
      const desktop = Object.fromEntries(Object.entries(defaults.desktop).map(([id, item]) =>
        [id, { ...item, ...saved.desktop?.[id], locked: saved.desktop?.[id]?.locked ?? false }]));
      const { clipboardMonitoring: _obsolete, ...rest } = saved;
      this.value = validateSettings({ ...defaults, ...rest, widgets, layout, desktop,
        systemCategories: { ...defaults.systemCategories, ...saved.systemCategories },
        magnetism: saved.magnetism ?? defaults.magnetism,
        clipboardPaused: saved.clipboardPaused ?? defaults.clipboardPaused,
        clipboardExcludedApps: saved.clipboardExcludedApps ?? defaults.clipboardExcludedApps,
        autoStart: saved.autoStart ?? defaults.autoStart,
        // Version 5 : widget Spotify (remplace l'aperçu « Contrôle multimédia », qui n'avait ni données ni réglage).
        spotifyClientId: saved.spotifyClientId ?? defaults.spotifyClientId,
        focusMinutes: saved.focusMinutes ?? defaults.focusMinutes,
        // Version 6 : transitions, pauses Focus, modes, raccourcis, notifications. Rien d'existant ne change.
        motion: saved.motion ?? defaults.motion,
        focusBreakMinutes: saved.focusBreakMinutes ?? defaults.focusBreakMinutes,
        focusLongBreakMinutes: saved.focusLongBreakMinutes ?? defaults.focusLongBreakMinutes,
        modes: saved.modes ?? defaults.modes,
        activeMode: saved.activeMode ?? defaults.activeMode,
        shortcuts: { ...defaultShortcuts(), ...saved.shortcuts },
        notifications: { ...defaults.notifications, ...saved.notifications },
        reminderOffsets: saved.reminderOffsets ?? defaults.reminderOffsets,
        // Phase 9 : horloge (nouveaux réglages, valeurs par défaut).
        clockSeconds: saved.clockSeconds ?? defaults.clockSeconds,
        clockZones: saved.clockZones ?? defaults.clockZones,
        // Version 9 (v1.0.1) : un seul fuseau ; le premier fuseau déjà choisi est repris.
        clockZone: saved.clockZone ?? (Array.isArray(saved.clockZones) && isValidZone(saved.clockZones[0]) ? saved.clockZones[0] : defaults.clockZone),
        version: SETTINGS_VERSION });
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.warning = 'Les réglages étaient illisibles. Les valeurs par défaut ont été restaurées.';
        // Conserve l'original avant toute nouvelle sauvegarde.
        try { fs.copyFileSync(this.file, `${this.file}.invalid-${Date.now()}`); }
        catch { this.warning += ' La copie de sauvegarde a échoué.'; }
      }
    }
  }

  read() { return structuredClone(this.value); }

  // `legacy` : état des fenêtres de bureau du Calendrier, quand il vient de changer.
  save(input, legacy) {
    const preserved = Object.keys(this.value.widgets).filter((id) => this.value.widgets[id]);
    const next = syncActiveMode(validateSettings(input, preserved), legacy);
    fs.mkdirSync(this.directory, { recursive: true });
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(temporary, this.file);
    this.value = next;
    return this.read();
  }
}
