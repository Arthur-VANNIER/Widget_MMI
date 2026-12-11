import { WIDGETS, DESKTOP_WIDGETS } from './widgets.js';

/*
 * Modes : dispositions complètes enregistrées (widgets affichés, place et taille dans l'application,
 * fenêtres du bureau, Calendrier et Compte à rebours du bureau, thème facultatif).
 * Un mode ne contient que de la disposition : notes, minuteur, presse-papiers et autres données
 * restent partagés et ne changent jamais quand on passe d'un mode à l'autre.
 * Tout widget du catalogue, actuel ou futur, en fait partie sans code particulier.
 */
export const MODES_MAX = 12;
export const MODE_NAME_MAX = 40;
export const LEGACY_DESKTOP = Object.freeze(['calendar', 'countdown']);

export const cleanModeName = (name) => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '');

export function newModeId(existing, random = Math.random) {
  for (;;) {
    const id = 'mode-' + Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0');
    if (!existing.some((mode) => mode.id === id)) return id;
  }
}

// Photographie de la disposition actuelle.
export function captureLayout(settings, legacy = {}) {
  return structuredClone({
    widgets: settings.widgets,
    layout: settings.layout,
    desktop: settings.desktop,
    legacy: Object.fromEntries(LEGACY_DESKTOP.map((id) => [id, Boolean(legacy[id])])),
  });
}

/*
 * Réglages obtenus en appliquant un mode. Un widget apparu après l'enregistrement du mode y est
 * masqué ; sa place actuelle est gardée pour le jour où il sera affiché.
 */
export function applyModeTo(settings, mode) {
  const next = structuredClone(settings);
  for (const { id } of WIDGETS) next.widgets[id] = Boolean(mode.widgets?.[id]);
  for (const [id, item] of Object.entries(mode.layout || {})) if (next.layout[id] || WIDGETS.some((widget) => widget.id === id)) next.layout[id] = { ...item };
  for (const id of DESKTOP_WIDGETS) {
    const saved = mode.desktop?.[id];
    next.desktop[id] = saved ? { visible: saved.visible, locked: saved.locked, bounds: saved.bounds ?? next.desktop[id].bounds }
      : { ...next.desktop[id], visible: false };
  }
  if (mode.appearance) { next.theme = mode.appearance.theme; next.accent = mode.appearance.accent; }
  next.activeMode = mode.id;
  return next;
}

// Le mode actif suit les changements de disposition (mise à jour automatique).
export function syncActiveMode(settings, legacy) {
  if (!settings.activeMode) return settings;
  return {
    ...settings,
    modes: settings.modes.map((mode) => {
      if (mode.id !== settings.activeMode) return mode;
      const captured = captureLayout(settings, legacy ?? mode.legacy);
      return { ...mode, ...captured, appearance: mode.appearance ? { theme: settings.theme, accent: settings.accent } : null };
    }),
  };
}

export function nextModeId(settings) {
  const { modes, activeMode } = settings;
  if (!modes.length) return null;
  const index = modes.findIndex((mode) => mode.id === activeMode);
  return modes[(index + 1) % modes.length].id;
}
