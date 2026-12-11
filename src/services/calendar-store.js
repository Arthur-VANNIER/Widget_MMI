import fs from 'node:fs';
import path from 'node:path';

/*
 * Calendrier intégré : état des deux widgets posés sur le bureau Windows (Calendrier, Compte à
 * rebours) et rappels déjà envoyés. Fichier `data/calendar.json`, écrit de façon atomique.
 *
 * Les événements restent dans `data/events.json`, au format exact de l'ancienne application
 * Calendrier (aucune conversion).
 */
export const CALENDAR_WIDGETS = Object.freeze({
  calendar: { label: 'Calendrier', page: 'calendrier/calendrier.html', size: { width: 380, height: 600 }, min: { width: 330, height: 500 }, right: 24 },
  // `layout` : forme du widget. S'il change, la taille enregistrée repart de zéro (règle d'origine).
  countdown: { label: 'Compte à rebours', page: 'compte_a_rebours/compte_a_rebours.html', size: { width: 780, height: 270 }, min: { width: 480, height: 220 }, right: 24 + 380 + 16, layout: 2 },
});
export const COMPACT_HEIGHT = 56;
const MODES = ['importance', 'tag', 'time'];

const isBounds = (value) => value && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(value[key]));
const defaults = () => ({
  version: 1,
  widgets: {
    calendar: { bounds: null, locked: false, visible: true, compact: false, fullHeight: null },
    countdown: { bounds: null, locked: false, visible: true, compact: false, fullHeight: null, mode: 'importance', layout: 2 },
  },
  notified: {},
});

// Valeurs reprises telles quelles quand elles sont valides ; le reste prend la valeur par défaut.
export function normalizeCalendar(value) {
  const result = defaults();
  const saved = value && typeof value === 'object' ? value : {};
  for (const name of Object.keys(CALENDAR_WIDGETS)) {
    const source = saved.widgets?.[name] || {};
    const target = result.widgets[name];
    if (isBounds(source.bounds)) target.bounds = { x: Math.round(source.bounds.x), y: Math.round(source.bounds.y), width: Math.round(source.bounds.width), height: Math.round(source.bounds.height) };
    for (const key of ['locked', 'visible', 'compact']) if (typeof source[key] === 'boolean') target[key] = source[key];
    if (Number.isFinite(source.fullHeight)) target.fullHeight = Math.round(source.fullHeight);
    if (name === 'countdown') {
      if (MODES.includes(source.mode)) target.mode = source.mode;
      // Forme changée depuis la dernière fois : on oublie l'ancienne taille.
      if (source.layout !== CALENDAR_WIDGETS.countdown.layout) target.bounds = null;
    }
  }
  if (saved.notified && typeof saved.notified === 'object' && !Array.isArray(saved.notified)) {
    for (const [key, at] of Object.entries(saved.notified)) if (typeof key === 'string' && Number.isFinite(at)) result.notified[key] = at;
  }
  return result;
}

export class CalendarStore {
  constructor(file) {
    this.file = file;
    this.warning = null;
    let saved = null;
    try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') {
        // Fichier abîmé : il est gardé à côté, jamais effacé.
        try { fs.copyFileSync(file, `${file}.illisible-${Date.now()}`); } catch { /* lecture seule */ }
        this.warning = 'Les réglages des widgets Calendrier du bureau étaient illisibles : valeurs par défaut utilisées.';
      }
    }
    this.value = normalizeCalendar(saved);
  }

  read() { return this.value; }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.value, null, 2), 'utf8');
    fs.renameSync(temporary, this.file);
  }
}

/*
 * Reprise des données de l'ancienne application Calendrier (dossier `calendrier+compte_a_rebours`).
 * Uniquement des COPIES, seulement si la donnée n'existe pas encore ici : rien n'est déplacé,
 * modifié ni supprimé dans l'ancien dossier, et rien d'existant n'est écrasé.
 */
export function migrateCalendar({ dataDirectory, legacyDirectory }) {
  const done = [];
  if (!legacyDirectory || !fs.existsSync(legacyDirectory)) return done;
  const legacyData = path.join(legacyDirectory, 'data');
  fs.mkdirSync(dataDirectory, { recursive: true });

  const events = path.join(dataDirectory, 'events.json');
  const oldEvents = path.join(legacyData, 'events.json');
  if (!fs.existsSync(events) && fs.existsSync(oldEvents)) {
    JSON.parse(fs.readFileSync(oldEvents, 'utf8')); // fichier illisible : rien n'est copié
    fs.copyFileSync(oldEvents, events, fs.constants.COPYFILE_EXCL);
    done.push('events');
  }

  let oldSettings = null;
  try { oldSettings = JSON.parse(fs.readFileSync(path.join(legacyData, 'settings.json'), 'utf8')); } catch { /* aucun réglage */ }
  const calendar = path.join(dataDirectory, 'calendar.json');
  if (oldSettings && !fs.existsSync(calendar)) {
    // Très ancienne version : place et verrou du calendrier à la racine.
    const widgets = { ...(oldSettings.widgets || {}) };
    if (!widgets.calendar && (oldSettings.bounds || typeof oldSettings.locked === 'boolean')) widgets.calendar = { bounds: oldSettings.bounds, locked: oldSettings.locked };
    const value = normalizeCalendar({ widgets, notified: oldSettings.notified });
    fs.writeFileSync(calendar, JSON.stringify(value, null, 2), { encoding: 'utf8', flag: 'wx' });
    done.push('calendar');
  }

  // Chemins d'applications choisis à la main : ajoutés sans remplacer un choix déjà fait ici.
  const appPaths = oldSettings?.appPaths;
  if (appPaths && typeof appPaths === 'object' && Object.keys(appPaths).length) {
    const file = path.join(dataDirectory, 'app-paths.json');
    let current = {};
    try { current = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* première utilisation */ }
    const merged = { ...appPaths, ...current };
    if (JSON.stringify(merged) !== JSON.stringify(current)) {
      fs.writeFileSync(file, JSON.stringify(merged, null, 2), 'utf8');
      done.push('appPaths');
    }
  }
  return done;
}
