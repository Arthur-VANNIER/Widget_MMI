/*
 * Horloge : fonctions pures sur les fuseaux horaires (noms IANA, ex. « Asia/Tokyo »).
 * Tout vient de la base de fuseaux intégrée à Chromium et Node (Intl), sans Internet.
 */
export const CLOCK_ZONES_MAX = 4;

// Fuseau reconnu par Intl (les noms inconnus lèvent une RangeError).
export function isValidZone(zone) {
  if (typeof zone !== 'string' || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){1,2}$/.test(zone)) return false;
  try { new Intl.DateTimeFormat('fr-FR', { timeZone: zone }); return true; }
  catch { return false; }
}

// « America/New_York » → « New York » ; « America/Argentina/Buenos_Aires » → « Buenos Aires ».
export const zoneCity = (zone) => zone.split('/').pop().replaceAll('_', ' ');

// Décalage du fuseau par rapport à UTC, en minutes, à l'instant `date` (heure d'été comprise).
export function zoneOffset(zone, date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(date).map(({ type, value }) => [type, Number(value)]));
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return Math.round((asUtc - Math.floor(date.getTime() / 60000) * 60000) / 60000);
}

// Écart avec l'heure locale, en texte court : « même heure », « +8 h », « −5 h 30 ».
export function offsetLabel(minutes) {
  if (!minutes) return 'même heure';
  const sign = minutes > 0 ? '+' : '−';
  const hours = Math.floor(Math.abs(minutes) / 60);
  const rest = Math.abs(minutes) % 60;
  return `${sign}${hours} h${rest ? ` ${String(rest).padStart(2, '0')}` : ''}`;
}

// Jour du fuseau par rapport au jour local : -1 (hier), 0, 1 (demain).
export function dayShift(zone, date = new Date()) {
  const day = (timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  const there = day(zone);
  const here = day(undefined);
  return there === here ? 0 : there > here ? 1 : -1;
}

// Retrouve un fuseau à partir de ce que l'utilisateur a tapé : nom IANA exact ou nom de ville.
export function findZone(text, zones) {
  const wanted = String(text || '').trim().toLocaleLowerCase('fr').replaceAll('_', ' ');
  if (!wanted) return null;
  return zones.find((zone) => zone.toLocaleLowerCase('fr').replaceAll('_', ' ') === wanted)
    || zones.find((zone) => zoneCity(zone).toLocaleLowerCase('fr') === wanted) || null;
}
