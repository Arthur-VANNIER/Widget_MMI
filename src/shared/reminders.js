/*
 * Rappels d'événements du Calendrier, en plus de ceux que l'application Calendrier envoie déjà
 * (veille 18 h, jour même 8 h, 1 h avant). Délais choisis par l'utilisateur, en minutes.
 *
 * Un rappel n'est envoyé que s'il tombe dans la fenêtre (dernier contrôle, maintenant] ET que
 * l'événement n'a pas encore commencé : rien pour le passé au démarrage, rien de périmé au
 * retour de veille. `sent` évite tout doublon pendant la session.
 */
export const REMINDER_OFFSETS_MAX = 8;
// 60 min est exclu : l'application Calendrier envoie déjà un rappel 1 h avant.
export const CALENDAR_OWN_OFFSETS = Object.freeze([60]);
export const isValidOffset = (minutes) => Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 && !CALENDAR_OWN_OFFSETS.includes(minutes);

const atTime = (iso, time) => {
  const [y, m, d] = iso.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return new Date(y, m - 1, d, h, min, 0, 0);
};

export function formatOffset(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${String(rest).padStart(2, '0')}` : `${hours} h`;
}

/*
 * Rappels à envoyer maintenant. `recurrence` est le module partagé du Calendrier (occurrences,
 * état « Fait ») : les règles de répétition restent exactement les siennes.
 */
export function dueReminders({ events, offsets, from, now, sent, recurrence, dayKey }) {
  const due = [];
  if (!offsets.length || !(now > from)) return due;
  const longest = Math.max(...offsets);
  const first = dayKey(new Date(from.getTime() - 86400000));
  const last = dayKey(new Date(now.getTime() + (longest + 1440) * 60000));
  for (const event of events) {
    if (!event || typeof event.id !== 'string' || typeof event.title !== 'string' || !/^\d{2}:\d{2}$/.test(event.time || '')) continue;
    let occurrences;
    try { occurrences = recurrence.occurrences(event, first, last); } catch { continue; }
    for (const occurrence of occurrences) {
      if (recurrence.isDone(event, occurrence.start)) continue;
      const start = atTime(occurrence.start, event.time);
      if (start <= now) continue;
      for (const offset of offsets) {
        const at = new Date(start.getTime() - offset * 60000);
        const key = `${event.id}|${occurrence.start}|${event.time}|${offset}`;
        if (at > from && at <= now && !sent.has(key)) due.push({ key, event, start, offset });
      }
    }
  }
  return due;
}
