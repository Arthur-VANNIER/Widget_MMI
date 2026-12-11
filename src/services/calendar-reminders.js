/*
 * Rappels du Calendrier, repris À L'IDENTIQUE de l'ancienne application Calendrier :
 * - la veille à 18 h, le jour même à 8 h, 1 h avant si l'événement a une heure, et le matin du
 *   dernier jour pour un événement sur plusieurs jours. Rien pour ce qui est fait.
 *   Si le PC était éteint au moment prévu, le rappel arrive au démarrage suivant tant que
 *   l'événement n'est pas passé. Les rappels envoyés sont retenus (`notified`) : jamais deux fois.
 * - Tâches urgentes (moins de 24 h avant l'échéance) : une notification par tâche au démarrage,
 *   à la sortie de veille ou au déverrouillage (une fois par minute au plus) et dès qu'une tâche
 *   devient urgente ; puis toutes les 2 h à partir de la fermeture de la notification (ou du clic).
 *
 * Les rappels supplémentaires réglables (Paramètres → Notifications) sont dans reminders.js.
 */
export const URGENT_MS = 24 * 3600 * 1000; // même délai que src/legacy/commun/common.js
export const URGENT_REPEAT_MS = 2 * 3600 * 1000;

const isIso = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const pad = (number) => String(number).padStart(2, '0');
const isoOf = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function atTime(dateStr, timeStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = (timeStr || '00:00').split(':').map(Number);
  return new Date(y, m - 1, d, hh || 0, mm || 0, 0, 0);
}

// « 5 h 20 », « 45 min »
export function leftText(ms) {
  const min = Math.max(0, Math.floor(ms / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h} h ${String(min % 60).padStart(2, '0')}` : `${h} h`;
}

export class CalendarReminders {
  /*
   * events : () => liste des événements ; recurrence : module partagé du Calendrier ;
   * store : { read(), save() } dont read().notified retient les rappels envoyés ;
   * notify({ event, body, occurrence }) affiche la notification et la renvoie (ou null).
   */
  constructor({ events, recurrence, store, notify, now = () => new Date(), timers = { set: setInterval, clear: clearInterval } }) {
    Object.assign(this, { events, recurrence, store, notify, now, timers });
    this.urgent = new Map(); // "id|début" -> { nextAt, notification }
    this.lastWake = -Infinity;
    this.timer = null;
  }

  start() {
    this.checkReminders();
    this.wake(); // démarrage du PC : toutes les tâches urgentes
    this.timer = this.timers.set(() => { this.checkReminders(); this.checkUrgent(); }, 60 * 1000);
  }

  close() { if (this.timer) this.timers.clear(this.timer); this.timer = null; }

  // Une modification d'événement : nouveaux rappels éventuels tout de suite.
  changed() { this.checkReminders(); this.checkUrgent(); }

  // Sortie de veille et déverrouillage arrivent souvent ensemble : une seule fois par minute.
  wake() {
    const now = this.now().getTime();
    if (now - this.lastWake < 60 * 1000) return;
    this.lastWake = now;
    this.checkUrgent(true);
  }

  list() {
    try { return this.events() || []; } catch { return []; }
  }

  // wake = true : on prévient pour toutes les tâches urgentes, tout de suite.
  checkUrgent(wake = false) {
    const Rec = this.recurrence;
    const now = this.now();
    const seen = new Set();
    let sent = 0;
    for (const ev of this.list()) {
      if (!ev || !ev.id || !isIso(ev.date)) continue;
      const occ = Rec.nextOpen(ev, now);
      if (!occ) continue;
      const left = Rec.deadline(ev, occ.start) - now;
      if (left <= 0 || left > URGENT_MS) continue;
      const key = `${ev.id}|${occ.start}`;
      seen.add(key);
      const entry = this.urgent.get(key);
      if (!wake && entry && now.getTime() < entry.nextAt) continue;
      const notification = this.notify({ event: ev, body: `Urgent : il reste ${leftText(left)}`, occurrence: occ.start });
      sent++;
      // La notification est gardée : sans référence, ses événements se perdent.
      const next = { nextAt: this.now().getTime() + URGENT_REPEAT_MS, notification };
      if (notification) {
        const restart = () => { next.nextAt = this.now().getTime() + URGENT_REPEAT_MS; };
        notification.on('close', restart);
        notification.on('click', restart);
      }
      this.urgent.set(key, next);
    }
    // Oublie les tâches qui ne sont plus urgentes (faites, passées, supprimées).
    for (const key of this.urgent.keys()) if (!seen.has(key)) this.urgent.delete(key);
    return sent;
  }

  checkReminders() {
    const Rec = this.recurrence;
    const now = this.now();
    const today = isoOf(now);
    const notified = this.store.read().notified;
    const validKeys = new Set();
    let changed = false;
    let sent = 0;

    for (const ev of this.list()) {
      if (!ev || !ev.id || !isIso(ev.date)) continue;
      const multi = Rec.extraDays(ev) > 0;
      // Les fois qui touchent hier → après-demain.
      const occs = Rec.occurrences(ev, Rec.addDays(today, -1), Rec.addDays(today, 2));
      for (const occ of occs) {
        if (Rec.isDone(ev, occ.start)) continue; // déjà fait : pas de rappel
        const base = `${ev.id}|${occ.start}|${ev.time || ''}|${multi ? occ.end : ''}|${ev.endTime || ''}`;
        const start = ev.time ? atTime(occ.start, ev.time) : atTime(occ.start, '23:59');
        const at = ev.time ? ` à ${ev.time.replace(':', 'h')}` : '';
        const tag = Array.isArray(ev.tags) && ev.tags.length ? `${ev.tags[0]} : ` : '';
        const what = multi ? 'commence ' : '';
        const reminders = [
          { key: `${base}|veille`, from: new Date(atTime(occ.start, '18:00').getTime() - 24 * 3600 * 1000), until: atTime(occ.start, '00:00'), body: `${tag}${what}demain${at}` },
          { key: `${base}|jour`, from: atTime(occ.start, '08:00'), until: ev.time ? start : atTime(occ.start, '23:59'), body: `${tag}${what}aujourd'hui${at}` },
        ];
        if (ev.time) reminders.push({ key: `${base}|1h`, from: new Date(start.getTime() - 3600 * 1000), until: start, body: `${tag}${what}dans 1 heure${at}` });
        if (multi) {
          const endAt = ev.endTime ? ` (fin à ${ev.endTime.replace(':', 'h')})` : '';
          reminders.push({ key: `${base}|fin`, from: atTime(occ.end, '08:00'), until: ev.endTime ? atTime(occ.end, ev.endTime) : atTime(occ.end, '23:59'), body: `${tag}dernier jour aujourd'hui${endAt}` });
        }
        for (const r of reminders) {
          validKeys.add(r.key);
          if (notified[r.key]) continue;
          if (now >= r.from && now < r.until) {
            this.notify({ event: ev, body: r.body, occurrence: occ.start });
            notified[r.key] = this.now().getTime();
            changed = true;
            sent++;
          }
        }
      }
    }
    // Oublie les rappels trop anciens ou d'événements supprimés / modifiés.
    for (const key of Object.keys(notified)) {
      if (!validKeys.has(key)) { delete notified[key]; changed = true; }
    }
    if (changed) { try { this.store.save(); } catch { /* disque indisponible : réessayé au prochain passage */ } }
    return sent;
  }
}
