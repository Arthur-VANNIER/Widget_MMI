// ---------------------------------------------------------------------------
// common.js — ce que le widget et la grande fenêtre partagent :
// les tags et quelques outils pour les dates.
// ---------------------------------------------------------------------------

// Fenêtre de bureau en verre (Windows 11) : le fond de la page devient translucide (theme.css).
if (new URLSearchParams(location.search).get('acrylic')) document.documentElement.classList.add('is-acrylic');

// Pour ajouter ou modifier un tag : change cette liste (nom + couleur).
const TAGS = [
  { name: 'Cours',       color: '#4A4FC4' },   // indigo : le rouge est réservé à l'urgence
  { name: 'Travail',     color: '#8B6CEF' },
  { name: 'Personnel',   color: '#2FA36B' },
  { name: 'Rendez-vous', color: '#1E9E9E' },
];
const NO_TAG_COLOR = '#9E9E9E';

// Les applications proposées dans les événements sont celles ajoutées par l'utilisateur
// (apps.json, partagé avec le widget Lanceur) : voir window.api.listApps().

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet',
  'août', 'septembre', 'octobre', 'novembre', 'décembre'];

const $ = (id) => document.getElementById(id);

// --- Dates -----------------------------------------------------------------
const pad = (n) => String(n).padStart(2, '0');
const toIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const todayIso = () => toIso(new Date());
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const isIsoDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

function longDate(iso, withYear = false) {
  const opts = { weekday: 'long', day: 'numeric', month: 'long' };
  if (withYear) opts.year = 'numeric';
  return fromIso(iso).toLocaleDateString('fr-FR', opts);
}
const formatTime = (t) => {
  if (!t) return '';
  const [h, m] = t.split(':');
  return `${Number(h)}h${m}`;
};

// "dans 3 jours", "demain", "il y a 2 jours"…
function relativeDay(iso) {
  const diff = Math.round((fromIso(iso) - fromIso(todayIso())) / 86400000);
  if (diff === 0) return 'aujourd\'hui';
  if (diff === 1) return 'demain';
  if (diff === -1) return 'hier';
  return diff > 0 ? `dans ${diff} jours` : `il y a ${-diff} jours`;
}

// --- Événements sur plusieurs jours et récurrents ------------------------------
// date = premier jour, endDate = dernier jour (absent pour un seul jour).
// Un événement récurrent a plusieurs « fois » (occurrences) : chacune a son
// propre début (start), sa fin (end) et son statut Fait.
// La logique de répétition est dans recurrence.js (partagée avec main.js).
const Rec = window.Recurrence;

const isMultiDay = (ev) => Rec.extraDays(ev) > 0;
const isRecurring = (ev) => Boolean(Rec.repeatOf(ev));
const endIsoOf = (ev) => Rec.addDays(ev.date, Rec.extraDays(ev));
const dayCount = (ev) => Rec.extraDays(ev) + 1;
const dayIndex = (start, iso) => Rec.diffDays(start, iso) + 1;

function atTime(iso, time) {
  const d = fromIso(iso);
  const [h, m] = (time || '23:59').split(':').map(Number);
  d.setHours(h || 0, m || 0, 0, 0);
  return d;
}

// Toutes les fois qui ont lieu ce jour-là : [{ ev, start, end, done }]
function instancesOn(events, iso) {
  return events.flatMap((ev) => Rec.occurrences(ev, iso, iso)
    .map((o) => ({ ev, start: o.start, end: o.end, done: Rec.isDone(ev, o.start) })));
}

// L'échéance d'une fois : fin de l'événement (heure de fin, ou 23h59).
const deadlineOf = (ev, start = ev.date) => Rec.deadline(ev, start);

// --- Urgence -----------------------------------------------------------------
// Une tâche devient urgente 24 h avant son échéance (heure de fin), tant
// qu'elle n'est pas cochée « Fait » et que l'échéance n'est pas passée.
const URGENT_MS = 24 * 3600 * 1000;
function isUrgent(ev, start = ev.date, done = Rec.isDone(ev, start), now = Date.now()) {
  if (done) return false;
  const left = deadlineOf(ev, start) - now;
  return left > 0 && left <= URGENT_MS;
}

// "Mardi 1 décembre à 9h00" ou "Du lundi 1 au jeudi 4 décembre"
function whenText(ev, withYear = false, start = ev.date) {
  const end = Rec.addDays(start, Rec.extraDays(ev));
  if (!isMultiDay(ev)) return capitalize(longDate(start, withYear)) + (ev.time ? ` à ${formatTime(ev.time)}` : '');
  const a = longDate(start) + (ev.time ? ` à ${formatTime(ev.time)}` : '');
  const b = longDate(end, withYear) + (ev.endTime ? ` à ${formatTime(ev.endTime)}` : '');
  return `Du ${a} au ${b}`;
}

// "Toutes les semaines, jusqu'au 5 janvier"
function repeatText(ev) {
  const r = Rec.repeatOf(ev);
  if (!r) return '';
  const rule = Rec.REPEATS[r.freq];
  return rule.label + (Rec.isIso(r.until) ? `, jusqu'au ${longDate(r.until, true).replace(/^\S+ /, '')}` : '');
}

// Coche / décoche une fois et enregistre. Renvoie { ok, error? }.
async function saveDone(id, start, done) {
  const events = cleanEvents(await window.api.loadEvents());
  const next = events.map((e) => (e.id === id ? Rec.withDone(e, start, done) : e));
  const result = await window.api.saveEvents(next);
  return result || { ok: false, error: 'Enregistrement impossible.' };
}

// --- Importance (1 à 5) ---------------------------------------------------------
const IMPORTANCE_LABELS = { 1: 'Faible', 2: 'Modérée', 3: 'Normale', 4: 'Haute', 5: 'Critique' };
function importanceOf(ev) {
  const n = Number(ev && ev.importance);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 3;
}

// Importance automatique : plus l'échéance approche, plus elle monte.
// Ne fait jamais baisser l'importance choisie. Rien pour ce qui est fait.
//   7 jours ou moins -> 3   |   5 jours ou moins -> 4   |   3 jours ou moins -> 5
const AUTO_IMPORTANCE = [
  { days: 3, level: 5 },
  { days: 5, level: 4 },
  { days: 7, level: 3 },
];
function autoImportance(ev, start = ev.date, now = Date.now()) {
  const days = (deadlineOf(ev, start) - now) / 86400000;
  if (days < 0) return 0;
  const rule = AUTO_IMPORTANCE.find((r) => days <= r.days);
  return rule ? rule.level : 0;
}
// Importance réelle d'une fois : la plus haute entre choisie et automatique.
function effectiveImportance(ev, start = ev.date, done = Rec.isDone(ev, start)) {
  const chosen = importanceOf(ev);
  return done ? chosen : Math.max(chosen, autoImportance(ev, start));
}

// Cinq petites barres, autant de remplies que l'importance.
function importanceMeter(level) {
  return el('span', {
    class: `meter level-${level}`,
    role: 'img',
    'aria-label': `Importance ${level} sur 5`,
    title: `Importance ${level}/5 : ${IMPORTANCE_LABELS[level]}`,
  }, [1, 2, 3, 4, 5].map((i) => el('span', { class: i <= level ? 'on' : '' })));
}

// --- Compte à rebours -------------------------------------------------------------
// "45 min", "5 h 20", "3 j 4 h", "12 j"
function formatCountdown(ms) {
  const min = Math.max(0, Math.floor(ms / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${pad(min % 60)}` : `${h} h`;
  const d = Math.floor(h / 24);
  if (d < 7) return h % 24 ? `${d} j ${h % 24} h` : `${d} j`;
  return `${d} j`;
}

// --- Tags ------------------------------------------------------------------
const tagColor = (name) => (TAGS.find((t) => t.name === name) || {}).color || NO_TAG_COLOR;
const eventColor = (ev) => (ev.tags && ev.tags.length ? tagColor(ev.tags[0]) : NO_TAG_COLOR);

// Garde seulement les événements bien formés.
function cleanEvents(list) {
  return Array.isArray(list)
    ? list.filter((e) => e && e.id && typeof e.title === 'string' && isIsoDate(e.date))
    : [];
}

// --- Petit outil pour créer des éléments HTML sans risque ------------------
// (le texte passe toujours par textContent, jamais par innerHTML)
function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'vars') Object.entries(value).forEach(([k, v]) => node.style.setProperty(k, v));
    else if (key === 'style') Object.assign(node.style, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  children.forEach((c) => c && node.append(c));
  return node;
}

// Petite icône SVG 16×16 à un seul tracé (coche, flèche…).
function svgIcon(d) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', d);
  svg.append(p);
  return svg;
}
const CHECK_PATH = 'm4.5 8.5 2.5 2.5 4.5-5';

// Lance fn au début de chaque minute (le temps restant change pile à ce
// moment-là). Fenêtre cachée ou réduite : on saute, et on rattrape dès
// qu'elle réapparaît. Économise le processeur.
function everyMinute(fn) {
  let missed = false;
  const tick = () => {
    if (document.hidden) missed = true;
    else fn();
    setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && missed) { missed = false; fn(); }
  });
  setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
}

// --- Widgets : cadenas et mode compact (calendrier + compte à rebours) -------
function applyLocked(locked) {
  document.body.classList.toggle('locked', locked);
  const btn = $('btn-lock');
  btn.setAttribute('aria-pressed', String(locked));
  const label = locked ? 'Déverrouiller la taille et la position' : 'Verrouiller la taille et la position';
  btn.setAttribute('aria-label', label);
  btn.title = label;
}

function applyCompact(compact) {
  document.body.classList.toggle('compact', Boolean(compact));
}

// Branche les boutons communs aux widgets et applique les réglages.
function setupWidget(settings) {
  $('btn-lock').addEventListener('click', async () => {
    const locked = $('btn-lock').getAttribute('aria-pressed') !== 'true';
    applyLocked(await window.api.setLocked(locked));
  });
  $('btn-compact').addEventListener('click', async () => applyCompact(await window.api.setCompact(true)));
  $('c-expand').addEventListener('click', async () => applyCompact(await window.api.setCompact(false)));
  window.api.onLockChanged(applyLocked);
  window.api.onCompactChanged(applyCompact);
  applyLocked(Boolean(settings && settings.locked));
  applyCompact(settings && settings.compact);
}

// --- Mode clair / sombre ----------------------------------------------------
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
}
window.api.onThemeChanged(applyTheme);
window.api.getSettings().then((s) => applyTheme(s && s.theme));
