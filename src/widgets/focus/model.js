export const FOCUS_DURATION = 25 * 60 * 1000;
export const LONG_BREAK_EVERY = 4;

/*
 * Minuteur Focus avec cycle : session de travail, puis pause courte, et pause longue toutes les
 * quatre sessions. La pause démarre seule à la fin d'une session ; la session suivante attend
 * l'utilisateur.
 *
 * Le temps vient d'une échéance absolue, jamais du nombre de rafraîchissements. Chaque fin est
 * datée de son échéance réelle (et non du moment où elle est constatée) : après une veille, les
 * enchaînements sont rejoués dans l'ordre et les fins sont signalées par `drain()`.
 * Cette logique reste active même si aucune vue du widget n'est montée.
 */
export class FocusTimer {
  constructor(now = Date.now, duration = FOCUS_DURATION, breaks = { short: 5 * 60000, long: 15 * 60000 }) {
    this.now = now;
    this.duration = duration;
    this.breaks = { ...breaks };
    this.phase = 'work';
    this.completed = 0; // sessions terminées dans le cycle en cours
    this.events = [];
    this.reset();
  }

  phaseDuration(phase = this.phase) {
    return phase === 'work' ? this.duration : phase === 'longBreak' ? this.breaks.long : this.breaks.short;
  }

  snapshot() {
    while (this.status === 'running' && this.deadline <= this.now()) {
      const endedAt = this.deadline;
      if (this.phase === 'work') {
        this.completed = (this.completed % LONG_BREAK_EVERY) + 1;
        this.events.push({ type: 'work-finished', at: endedAt });
        this.phase = this.completed === LONG_BREAK_EVERY ? 'longBreak' : 'break';
        this.breakTotal = this.phaseDuration();
        this.deadline = endedAt + this.breakTotal;
      } else {
        this.events.push({ type: 'break-finished', at: endedAt, long: this.phase === 'longBreak' });
        if (this.phase === 'longBreak') this.completed = 0;
        this.phase = 'work';
        this.status = 'idle';
        this.deadline = null;
        this.remaining = this.duration;
      }
    }
    if (this.status === 'running') this.remaining = this.deadline - this.now();
    return {
      status: this.status, remaining: this.remaining, duration: this.phase === 'work' ? this.duration : this.breakTotal,
      phase: this.phase, completed: this.completed, cycle: LONG_BREAK_EVERY, workDuration: this.duration,
    };
  }

  // Fins survenues depuis le dernier appel (sessions et pauses), dans l'ordre.
  drain() {
    this.snapshot();
    const events = this.events;
    this.events = [];
    return events;
  }

  start() {
    this.snapshot();
    if (this.status === 'running') return this.snapshot();
    this.deadline = this.now() + this.remaining;
    this.status = 'running';
    return this.snapshot();
  }

  pause() {
    this.snapshot();
    if (this.status === 'running') {
      this.status = 'paused';
      this.deadline = null;
    }
    return this.snapshot();
  }

  // Session : remise à zéro. Pause : la pause est passée, la session suivante attend.
  reset() {
    if (this.phase !== 'work') {
      if (this.phase === 'longBreak') this.completed = 0;
      this.phase = 'work';
    }
    this.status = 'idle';
    this.remaining = this.duration;
    this.deadline = null;
    return this.snapshot();
  }

  setDuration(minutes) {
    this.snapshot();
    if (this.phase !== 'work' || this.status === 'running' || this.status === 'paused') return this.snapshot();
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 180 || minutes % 5 !== 0) throw new Error('Durée invalide.');
    this.duration = minutes * 60 * 1000;
    return this.reset();
  }

  // Durées des pauses : appliquées à la prochaine pause, jamais à celle en cours.
  setBreaks(shortMinutes, longMinutes) {
    this.breaks = { short: shortMinutes * 60000, long: longMinutes * 60000 };
    return this.snapshot();
  }
}
