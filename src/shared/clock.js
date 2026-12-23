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

/*
 * v1.0.1 : un seul fuseau, choisi dans la liste de la plus grande ville de chaque fuseau horaire
 * (décalage standard, de UTC−11 à UTC+14). '' = heure locale de l'ordinateur.
 */
export const CLOCK_CITIES = Object.freeze([
  { zone: 'Pacific/Pago_Pago', city: 'Pago Pago' },
  { zone: 'Pacific/Honolulu', city: 'Honolulu' },
  { zone: 'Pacific/Marquesas', city: 'Taiohae' },
  { zone: 'America/Anchorage', city: 'Anchorage' },
  { zone: 'America/Los_Angeles', city: 'Los Angeles' },
  { zone: 'America/Phoenix', city: 'Phoenix' },
  { zone: 'America/Mexico_City', city: 'Mexico' },
  { zone: 'America/New_York', city: 'New York' },
  { zone: 'America/Santiago', city: 'Santiago' },
  { zone: 'America/St_Johns', city: 'Saint-Jean de Terre-Neuve' },
  { zone: 'America/Sao_Paulo', city: 'São Paulo' },
  { zone: 'America/Nuuk', city: 'Nuuk' },
  { zone: 'Atlantic/Cape_Verde', city: 'Praia' },
  { zone: 'Europe/London', city: 'Londres' },
  { zone: 'Africa/Kinshasa', city: 'Kinshasa' },
  { zone: 'Europe/Paris', city: 'Paris' },
  { zone: 'Africa/Cairo', city: 'Le Caire' },
  { zone: 'Europe/Istanbul', city: 'Istanbul' },
  { zone: 'Asia/Tehran', city: 'Téhéran' },
  { zone: 'Asia/Dubai', city: 'Dubaï' },
  { zone: 'Asia/Kabul', city: 'Kaboul' },
  { zone: 'Asia/Karachi', city: 'Karachi' },
  { zone: 'Asia/Kolkata', city: 'Mumbai' },
  { zone: 'Asia/Kathmandu', city: 'Katmandou' },
  { zone: 'Asia/Dhaka', city: 'Dacca' },
  { zone: 'Asia/Yangon', city: 'Rangoun' },
  { zone: 'Asia/Jakarta', city: 'Jakarta' },
  { zone: 'Asia/Shanghai', city: 'Shanghai' },
  { zone: 'Australia/Eucla', city: 'Eucla' },
  { zone: 'Asia/Tokyo', city: 'Tokyo' },
  { zone: 'Australia/Adelaide', city: 'Adélaïde' },
  { zone: 'Australia/Sydney', city: 'Sydney' },
  { zone: 'Australia/Lord_Howe', city: 'Lord Howe' },
  { zone: 'Pacific/Noumea', city: 'Nouméa' },
  { zone: 'Pacific/Auckland', city: 'Auckland' },
  { zone: 'Pacific/Chatham', city: 'Chatham' },
  { zone: 'Pacific/Tongatapu', city: 'Nukuʻalofa' },
  { zone: 'Pacific/Kiritimati', city: 'Kiritimati' },
]);

// Nom affiché d'un fuseau : ville de la liste, sinon dernier mot du nom IANA ; '' = heure locale.
export function cityOf(zone) {
  if (!zone) return 'Heure locale';
  return CLOCK_CITIES.find((item) => item.zone === zone)?.city || zoneCity(zone);
}

// Heures, minutes, secondes (texte « hhmmss ») et date du jour dans le fuseau ('' = local).
export function clockText(zone, date = new Date()) {
  const options = { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit', ...(zone ? { timeZone: zone } : {}) };
  const parts = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', options).formatToParts(date).map(({ type, value }) => [type, value]));
  const day = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', ...(zone ? { timeZone: zone } : {}) }).format(date);
  return { digits: parts.hour + parts.minute + parts.second, day };
}
