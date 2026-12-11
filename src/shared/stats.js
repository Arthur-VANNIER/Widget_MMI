/*
 * Statistiques légères : uniquement des nombres par jour du calendrier local.
 *
 * Chaque événement est rangé sous la date locale du moment où il se produit (« 2026-12-05 »).
 * Les calculs suivants travaillent sur ces dates, jamais sur des durées en millisecondes :
 * un changement d'heure (jour de 23 h ou 25 h) ou de fuseau ne décale donc aucun jour
 * déjà enregistré et ne casse pas une série.
 */
const pad = (number) => String(number).padStart(2, '0');
export const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const STAT_KINDS = Object.freeze(['focus', 'notes']);

export const dayKey = (date = new Date()) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

// Arithmétique de dates en UTC : aucune heure d'été ne s'applique à ces calculs.
const toUtc = (key) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const fromUtc = (time) => { const date = new Date(time); return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`; };
export const addDays = (key, days) => fromUtc(toUtc(key) + days * 86400000);
// Semaine du lundi au dimanche.
export const weekStart = (key) => addDays(key, -((new Date(toUtc(key)).getUTCDay() + 6) % 7));

const count = (days, key, kind) => days[key]?.[kind] || 0;

export function summarize(days, today = dayKey()) {
  const monday = weekStart(today);
  let focusWeek = 0;
  let notesWeek = 0;
  for (let key = monday; key <= today; key = addDays(key, 1)) {
    focusWeek += count(days, key, 'focus');
    notesWeek += count(days, key, 'notes');
  }
  // Série : jours consécutifs avec au moins une session terminée. Une journée en cours sans
  // session ne coupe pas la série : elle compte à partir d'hier tant que la journée n'est pas finie.
  let streak = 0;
  let key = count(days, today, 'focus') ? today : addDays(today, -1);
  while (count(days, key, 'focus') > 0) { streak++; key = addDays(key, -1); }
  return { today, focusToday: count(days, today, 'focus'), focusWeek, notesWeek, streak };
}

export function validateDays(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Statistiques invalides.');
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!DAY_PATTERN.test(key) || !entry || typeof entry !== 'object') throw new Error('Statistiques invalides.');
    const clean = {};
    for (const kind of STAT_KINDS) {
      const number = entry[kind] ?? 0;
      if (!Number.isInteger(number) || number < 0 || number > 100000) throw new Error('Statistiques invalides.');
      if (number) clean[kind] = number;
    }
    if (Object.keys(clean).length) result[key] = clean;
  }
  return result;
}

// Export : une ligne par jour, du plus ancien au plus récent. Aucune autre donnée.
export function statsCsv(days) {
  const lines = ['date;sessions_focus_terminees;notes_terminees'];
  for (const key of Object.keys(days).sort()) lines.push(`${key};${count(days, key, 'focus')};${count(days, key, 'notes')}`);
  return lines.join('\r\n') + '\r\n';
}
