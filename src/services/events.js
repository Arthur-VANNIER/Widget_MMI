import fs from 'node:fs';
import path from 'node:path';

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

// Les deux vues utilisent le fichier de tâches du calendrier de bureau.
// Une édition basée sur une ancienne lecture est refusée au lieu d'écraser
// silencieusement le travail fait depuis l'autre application.
export class EventsStore {
  constructor(file) {
    this.file = file;
    this.listeners = new Set();
    this.onFileChanged = (current, previous) => {
      if (current.mtimeMs !== previous.mtimeMs || current.size !== previous.size) {
        for (const listener of this.listeners) listener();
      }
    };
    fs.watchFile(file, { interval: 1000 }, this.onFileChanged);
  }

  read() {
    try {
      const value = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!Array.isArray(value)) throw new Error('Format invalide.');
      return value;
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw new Error('Le fichier des événements est illisible. Aucune écriture ne sera effectuée.');
    }
  }

  save(next, base) {
    if (!Array.isArray(next) || !Array.isArray(base)) return { ok: false, error: 'Données invalides.' };
    try {
      const current = this.read();
      const old = new Map(base.map((event) => [event.id, event]));
      const incoming = new Map(next.map((event) => [event.id, event]));
      const live = new Map(current.map((event) => [event.id, event]));
      if ([old, incoming, live].some((map, index) => map.size !== [base, next, current][index].length)) {
        return { ok: false, error: 'Identifiants de tâches en double.' };
      }
      const changed = new Set([...old.keys(), ...incoming.keys()].filter((id) => !same(old.get(id), incoming.get(id))));
      for (const id of changed) {
        if (!same(old.get(id), live.get(id))) {
          return { ok: false, error: 'Cette tâche a changé dans l’autre application. Rechargez-la avant de réessayer.' };
        }
      }
      const merged = current.filter((event) => !changed.has(event.id) || incoming.has(event.id));
      for (const event of next) if (changed.has(event.id)) {
        const index = merged.findIndex((item) => item.id === event.id);
        if (index >= 0) merged[index] = event;
        else merged.push(event);
      }
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.widget-windows-${process.pid}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify(merged, null, 2), 'utf8');
      fs.renameSync(temporary, this.file);
      for (const listener of this.listeners) listener();
      return { ok: true, events: merged };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  close() { fs.unwatchFile(this.file, this.onFileChanged); this.listeners.clear(); }
}
