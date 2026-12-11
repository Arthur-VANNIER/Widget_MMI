// ---------------------------------------------------------------------------
// recurrence.js — événements qui se répètent et statut « Fait ».
// Utilisé à la fois par les fenêtres (window.Recurrence) et par main.js
// (require), pour que les rappels et l'affichage calculent pareil.
//
// Dans un événement :
//   repeat    : { freq: 'daily' | 'weekly' | 'biweekly' | 'monthly', until: 'AAAA-MM-JJ' | '' }
//   done      : true quand un événement unique est fait
//   doneDates : pour un événement récurrent, les dates (de début) des fois déjà faites
// ---------------------------------------------------------------------------
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Recurrence = api;
}(typeof self !== 'undefined' ? self : this, () => {
  const REPEATS = {
    daily:    { label: 'Tous les jours',        short: 'chaque jour',         days: 1 },
    weekly:   { label: 'Toutes les semaines',   short: 'chaque semaine',      days: 7 },
    biweekly: { label: 'Toutes les 2 semaines', short: 'toutes les 2 semaines', days: 14 },
    monthly:  { label: 'Tous les mois',         short: 'chaque mois',         months: 1 },
  };

  const pad = (n) => String(n).padStart(2, '0');
  const isIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const toIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

  function addDays(iso, n) {
    const d = fromIso(iso);
    d.setDate(d.getDate() + n);
    return toIso(d);
  }
  const diffDays = (a, b) => Math.round((fromIso(b) - fromIso(a)) / 86400000);

  // Même jour du mois, n mois plus tard. null si ce jour n'existe pas (ex. 31 février).
  function addMonths(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const date = new Date(y, m - 1 + n, d);
    return date.getDate() === d ? toIso(date) : null;
  }

  function repeatOf(ev) {
    const r = ev && ev.repeat;
    return r && REPEATS[r.freq] ? r : null;
  }

  // Nombre de jours en plus du premier (0 pour un événement d'un seul jour).
  function extraDays(ev) {
    return isIso(ev.endDate) && ev.endDate > ev.date ? diffDays(ev.date, ev.endDate) : 0;
  }

  // Les fois où l'événement a lieu et qui touchent la période [fromIso, toIso].
  // Chaque fois : { start, end } (dates de début et de fin).
  function occurrences(ev, fromIso, toIso, limit = 600) {
    const extra = extraDays(ev);
    const r = repeatOf(ev);
    const out = [];

    if (!r) {
      const end = addDays(ev.date, extra);
      if (end >= fromIso && ev.date <= toIso) out.push({ start: ev.date, end });
      return out;
    }

    const rule = REPEATS[r.freq];
    const until = isIso(r.until) ? r.until : null;
    let i = 0;
    if (rule.days) {
      // On saute directement près de la période demandée.
      const gap = diffDays(ev.date, addDays(fromIso, -extra));
      i = Math.max(0, Math.floor(gap / rule.days));
    }

    for (let n = 0; n < limit; n += 1, i += 1) {
      const start = rule.days ? addDays(ev.date, i * rule.days) : addMonths(ev.date, i * rule.months);
      if (start === null) continue;
      if (start > toIso || (until && start > until)) break;
      const end = addDays(start, extra);
      if (end >= fromIso) out.push({ start, end });
    }
    return out;
  }

  function isDone(ev, start) {
    if (repeatOf(ev)) return Array.isArray(ev.doneDates) && ev.doneDates.includes(start);
    return Boolean(ev.done);
  }

  // Renvoie une copie de l'événement avec la fois `start` cochée ou décochée.
  function withDone(ev, start, done) {
    if (repeatOf(ev)) {
      const dates = new Set(Array.isArray(ev.doneDates) ? ev.doneDates : []);
      if (done) dates.add(start); else dates.delete(start);
      return { ...ev, doneDates: [...dates].sort() };
    }
    return { ...ev, done: Boolean(done), doneAt: done ? new Date().toISOString() : '' };
  }

  // La date et l'heure d'échéance d'une fois (fin de l'événement, 23h59 par défaut).
  function deadline(ev, start) {
    const end = addDays(start, extraDays(ev));
    const time = extraDays(ev) ? ev.endTime : ev.time;
    const d = fromIso(end);
    const [h, m] = (time || '23:59').split(':').map(Number);
    d.setHours(h || 0, m || 0, 0, 0);
    return d;
  }

  // La prochaine fois pas encore faite dont l'échéance n'est pas passée.
  function nextOpen(ev, now = new Date()) {
    const today = toIso(now);
    const horizon = addDays(today, 800);
    const list = occurrences(ev, addDays(today, -extraDays(ev) - 1), horizon);
    return list.find((o) => !isDone(ev, o.start) && deadline(ev, o.start) > now) || null;
  }

  return {
    REPEATS, isIso, toIso, fromIso, addDays, diffDays,
    repeatOf, extraDays, occurrences, isDone, withDone, deadline, nextOpen,
  };
}));
