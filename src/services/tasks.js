import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { place, repair, branch } from '../shared/task-tree.js';

export const TASK_LIMITS = Object.freeze({ title: 300, count: 500, position: 20000 });
const ID = /^[\w-]{1,64}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Date facultative d'une tâche (« AAAA-MM-JJ ») et événement du Calendrier d'origine.
const cleanDate = (value) => (typeof value === 'string' && ISO_DATE.test(value) ? value : '');
const cleanEventId = (value) => (typeof value === 'string' && ID.test(value) ? value : null);

const cleanTitle = (value) => {
  if (typeof value !== 'string') throw new Error('Titre de tâche invalide.');
  const title = value.replace(/\s+/g, ' ').trim().slice(0, TASK_LIMITS.title);
  if (!title) throw new Error('Le titre est vide.');
  return title;
};
// Place choisie à la main dans la vue graphique, ou null (place automatique).
const cleanPos = (value) => {
  const inside = (number) => Number.isFinite(number) && number >= 0 && number <= TASK_LIMITS.position;
  return value && inside(value.x) && inside(value.y) ? { x: Math.round(value.x), y: Math.round(value.y) } : null;
};

// Lecture tolérante du fichier : une tâche abîmée est écartée, les autres sont gardées.
function readTask(item) {
  try {
    if (!item || !ID.test(item.id)) return null;
    return { id: item.id, title: cleanTitle(item.title), done: Boolean(item.done),
      parentId: typeof item.parentId === 'string' ? item.parentId : null, pos: cleanPos(item.pos),
      date: cleanDate(item.date), eventId: cleanEventId(item.eventId),
      createdAt: Number(item.createdAt) || Date.now(), updatedAt: Number(item.updatedAt) || Date.now() };
  } catch { return null; }
}

// Format 1 : chaque tâche contenait ses sous-tâches. Elles deviennent des tâches rangées sous elle.
const flatten = (items) => items.flatMap((item) => [item, ...(Array.isArray(item?.subtasks) ? item.subtasks : [])
  .map((sub) => ({ createdAt: item.createdAt, updatedAt: item.updatedAt, ...sub, id: randomUUID(), parentId: item.id }))]);

/*
 * Liste de tâches : fichier à part (data/tasks.json), indépendant des événements du Calendrier.
 * Même fonctionnement que les notes : le processus principal est l'unique propriétaire, chaque
 * écriture est atomique (fichier temporaire puis renommage) et l'état est diffusé à toutes
 * les fenêtres. Format : { version: 2, tasks: [{ id, title, done, parentId, pos, date, eventId, createdAt, updatedAt }] }.
 * `parentId` : tâche dont celle-ci est une sous-tâche (voir shared/task-tree.js), sur autant de niveaux
 * que voulu. `pos` : place choisie dans la vue graphique.
 * `date` et `eventId` (v1.0.1) : tâche créée depuis un événement du Calendrier (« Enregistrer + tâche »).
 */
export class TasksStore {
  constructor(file) {
    this.file = file;
    this.listeners = new Set();
    this.warning = '';
    this.tasks = [];
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(saved?.tasks)) throw new Error('Format invalide.');
      let items = saved.tasks;
      if (!(saved.version >= 2)) {
        try { fs.copyFileSync(file, file.replace(/\.json$/, '.v1-avant-imbrication.json'), fs.constants.COPYFILE_EXCL); }
        catch { /* copie déjà faite, ou impossible : la conversion ne perd rien */ }
        items = flatten(items);
      }
      const seen = new Set();
      this.tasks = repair(items.map(readTask).filter((task) => task && !seen.has(task.id) && seen.add(task.id)));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.warning = 'Le fichier des tâches était illisible. Une copie a été conservée.';
        try { fs.copyFileSync(file, `${file}.invalid-${Date.now()}`); } catch { /* copie impossible */ }
      }
    }
  }

  list() { return structuredClone(this.tasks); }

  write() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ version: 2, tasks: this.tasks }, null, 2), 'utf8');
    fs.renameSync(temporary, this.file);
    const tasks = this.list();
    for (const listener of this.listeners) listener(tasks);
  }

  // Écrit en mémoire puis sur disque ; en cas d'échec d'écriture, l'état précédent est rétabli.
  commit(change) {
    const before = this.tasks;
    try { const result = change(); this.write(); return result; }
    catch (error) { this.tasks = before; throw error; }
  }

  find(id) {
    const index = this.tasks.findIndex((task) => task.id === id);
    if (index < 0) throw new Error('Cette tâche n’existe plus.');
    return index;
  }

  // Nouvelle tâche, ajoutée en fin de liste, ou sous-tâche de `parentId`.
  add(title, { date = '', eventId = null, parentId = null } = {}) {
    if (this.tasks.length >= TASK_LIMITS.count) throw new Error(`${TASK_LIMITS.count} tâches au maximum.`);
    if (parentId !== null) this.find(parentId);
    const now = Date.now();
    const task = { id: randomUUID(), title: cleanTitle(title), done: false, parentId, pos: null, date: cleanDate(date), eventId: cleanEventId(eventId), createdAt: now, updatedAt: now };
    return this.commit(() => { this.tasks = [...this.tasks, task]; return structuredClone(task); });
  }

  // Modification : titre et/ou case cochée. Le reste est ignoré.
  update(id, patch) {
    const index = this.find(id);
    if (!patch || typeof patch !== 'object') throw new Error('Modification invalide.');
    const current = this.tasks[index];
    const task = {
      ...current,
      title: 'title' in patch ? cleanTitle(patch.title) : current.title,
      done: 'done' in patch ? Boolean(patch.done) : current.done,
      updatedAt: Date.now(),
    };
    return this.commit(() => { this.tasks = this.tasks.map((item, position) => position === index ? task : item); return structuredClone(task); });
  }

  // Tâche liée à un événement du Calendrier (une seule par événement), ou null.
  byEvent(eventId) { return structuredClone(this.tasks.find((task) => task.eventId === eventId) || null); }

  // Range une tâche sous une autre (null = tâche principale), au rang voulu parmi ses sœurs.
  move(id, parentId, index) {
    this.find(id);
    if (parentId !== null) this.find(parentId);
    const rank = Number.isInteger(index) && index >= 0 ? index : Infinity;
    return this.commit(() => { this.tasks = place(this.tasks, id, parentId, rank); return this.list(); });
  }

  // Place d'une tâche dans la vue graphique ; `id` null : toutes reprennent leur place automatique.
  position(id, pos) {
    if (id !== null) this.find(id);
    const value = id === null ? null : cleanPos(pos);
    if (id !== null && !value) throw new Error('Place invalide.');
    return this.commit(() => { this.tasks = this.tasks.map((task) => (id === null || task.id === id ? { ...task, pos: value } : task)); return this.list(); });
  }

  // Suppression d'une tâche et de ses sous-tâches. Renvoie ce qui est retiré, avec les places, pour Annuler.
  remove(id) {
    this.find(id);
    const ids = branch(this.tasks, id);
    const removed = this.tasks.map((task, index) => ({ task, index })).filter(({ task }) => ids.has(task.id));
    return this.commit(() => { this.tasks = this.tasks.filter((task) => !ids.has(task.id)); return structuredClone(removed); });
  }

  // Annulation d'une suppression : les tâches reviennent à leur place, avec leurs dates d'origine.
  restore(entries) {
    if (!Array.isArray(entries)) throw new Error('Restauration invalide.');
    const known = new Set(this.tasks.map((task) => task.id));
    const back = entries.map((entry) => ({ task: readTask(entry?.task), index: Number(entry?.index) || 0 }))
      .filter(({ task }) => task && !known.has(task.id)).sort((a, b) => a.index - b.index);
    if (this.tasks.length + back.length > TASK_LIMITS.count) throw new Error(`${TASK_LIMITS.count} tâches au maximum.`);
    return this.commit(() => {
      const tasks = [...this.tasks];
      for (const { task, index } of back) tasks.splice(Math.max(0, index), 0, task);
      this.tasks = repair(tasks);
      return this.list();
    });
  }

  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
}
