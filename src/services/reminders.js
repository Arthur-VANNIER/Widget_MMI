import { dueReminders, formatOffset } from '../shared/reminders.js';
import { dayKey } from '../shared/stats.js';

/*
 * Rappels d'événements du Calendrier, lus dans son fichier sans jamais l'écrire.
 * Contrôle toutes les 20 secondes, et seulement si au moins un délai est choisi.
 * Au démarrage, la fenêtre de contrôle commence MAINTENANT : aucun rappel pour le passé.
 */
export class ReminderService {
  constructor({ events, offsets, recurrence, notify, now = () => new Date(), timers = { set: setInterval, clear: clearInterval }, interval = 20000 }) {
    Object.assign(this, { events, offsets, recurrence, notify, now, timers, interval });
    this.sent = new Set();
    this.timer = null;
    this.from = now();
  }

  start() { this.from = this.now(); this.update(); }

  // Démarre ou arrête la boucle selon les réglages.
  update() {
    const wanted = this.offsets().length > 0;
    if (wanted && !this.timer) { this.from = this.now(); this.timer = this.timers.set(() => this.check(), this.interval); }
    if (!wanted && this.timer) { this.timers.clear(this.timer); this.timer = null; }
  }

  check() {
    const now = this.now();
    let events = [];
    try { events = this.events(); } catch { events = []; }
    const due = dueReminders({ events, offsets: this.offsets(), from: this.from, now, sent: this.sent, recurrence: this.recurrence, dayKey });
    this.from = now;
    for (const item of due) {
      this.sent.add(item.key);
      const time = `${String(item.start.getHours()).padStart(2, '0')}h${String(item.start.getMinutes()).padStart(2, '0')}`;
      this.notify({ key: item.key, title: item.event.title, body: `Dans ${formatOffset(item.offset)}, à ${time}` });
    }
    return due.length;
  }

  close() { if (this.timer) this.timers.clear(this.timer); this.timer = null; }
}
