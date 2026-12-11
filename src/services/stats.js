import fs from 'node:fs';
import path from 'node:path';
import { dayKey, summarize, validateDays, statsCsv } from '../shared/stats.js';

/*
 * Statistiques légères, stockées dans data/stats.json :
 *   { version: 1, days: { "2026-12-05": { focus: 3, notes: 1 } } }
 * Uniquement des compteurs par jour : aucun contenu de note ni de copie, aucune heure précise.
 * Conservation sans limite ; « Réinitialiser » efface tout.
 */
export class StatsStore {
  constructor(file, { now = () => new Date() } = {}) {
    this.file = file;
    this.now = now;
    this.days = {};
    this.warning = '';
    this.listeners = new Set();
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      this.days = validateDays(saved.days);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.warning = 'Les statistiques étaient illisibles : elles repartent de zéro.';
        try { fs.copyFileSync(file, `${file}.invalid-${Date.now()}`); } catch { /* copie impossible : rien d'écrasé tant qu'aucun compteur ne change */ }
      }
    }
  }

  write() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, days: this.days }, null, 2), 'utf8');
    fs.renameSync(temporary, this.file);
  }

  // `at` : moment réel de l'événement (une session finie pendant la veille compte pour son jour).
  record(kind, at = this.now()) {
    const key = dayKey(at instanceof Date ? at : new Date(at));
    const entry = { ...this.days[key] };
    entry[kind] = (entry[kind] || 0) + 1;
    const before = this.days;
    this.days = { ...this.days, [key]: entry };
    try { this.write(); } catch { this.days = before; return; }
    this.publish();
  }

  summary() { return summarize(this.days, dayKey(this.now())); }
  csv() { return statsCsv(this.days); }

  reset() {
    const before = this.days;
    this.days = {};
    try { this.write(); } catch (error) { this.days = before; throw error; }
    this.publish();
  }

  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  publish() { const summary = this.summary(); for (const listener of this.listeners) listener(summary); }
}
