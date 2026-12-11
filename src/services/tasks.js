import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const TASK_LIMITS = Object.freeze({ title: 300, count: 500, subtasks: 50 });
const ID = /^[\w-]{1,64}$/;

const cleanTitle = (value) => {
  if (typeof value !== 'string') throw new Error('Titre de tâche invalide.');
  const title = value.replace(/\s+/g, ' ').trim().slice(0, TASK_LIMITS.title);
  if (!title) throw new Error('Le titre est vide.');
  return title;
};
const cleanId = (value) => (typeof value === 'string' && ID.test(value) ? value : randomUUID());

function cleanSubtasks(list) {
  if (!Array.isArray(list) || list.length > TASK_LIMITS.subtasks) throw new Error(`${TASK_LIMITS.subtasks} sous-tâches au maximum.`);
  const seen = new Set();
  return list.map((item) => {
    const id = cleanId(item?.id);
    if (seen.has(id)) throw new Error('Sous-tâches invalides.');
    seen.add(id);
    return { id, title: cleanTitle(item?.title), done: Boolean(item?.done) };
  });
}

// Lecture tolérante du fichier : une tâche abîmée est écartée, les autres sont gardées.
function readTask(item) {
  try {
    if (!item || !ID.test(item.id)) return null;
    const subtasks = Array.isArray(item.subtasks) ? item.subtasks.slice(0, TASK_LIMITS.subtasks).filter((sub) => {
      try { cleanTitle(sub?.title); return true; } catch { return false; }
    }) : [];
    return { id: item.id, title: cleanTitle(item.title), done: Boolean(item.done), subtasks: cleanSubtasks(subtasks),
      createdAt: Number(item.createdAt) || Date.now(), updatedAt: Number(item.updatedAt) || Date.now() };
  } catch { return null; }
}

/*
 * Liste de tâches : fichier à part (data/tasks.json), indépendant des événements du Calendrier.
 * Même fonctionnement que les notes : le processus principal est l'unique propriétaire, chaque
 * écriture est atomique (fichier temporaire puis renommage) et l'état est diffusé à toutes
 * les fenêtres. Format : { version: 1, tasks: [{ id, title, done, subtasks: [{ id, title, done }], createdAt, updatedAt }] }.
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
      const seen = new Set();
      this.tasks = saved.tasks.map(readTask).filter((task) => task && !seen.has(task.id) && seen.add(task.id)).slice(0, TASK_LIMITS.count);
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
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, tasks: this.tasks }, null, 2), 'utf8');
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

  // Nouvelle tâche, ajoutée en fin de liste.
  add(title) {
    if (this.tasks.length >= TASK_LIMITS.count) throw new Error(`${TASK_LIMITS.count} tâches au maximum.`);
    const now = Date.now();
    const task = { id: randomUUID(), title: cleanTitle(title), done: false, subtasks: [], createdAt: now, updatedAt: now };
    return this.commit(() => { this.tasks = [...this.tasks, task]; return structuredClone(task); });
  }

  // Modification : titre, case cochée et/ou sous-tâches (liste complète). Le reste est ignoré.
  update(id, patch) {
    const index = this.find(id);
    if (!patch || typeof patch !== 'object') throw new Error('Modification invalide.');
    const current = this.tasks[index];
    const task = {
      ...current,
      title: 'title' in patch ? cleanTitle(patch.title) : current.title,
      done: 'done' in patch ? Boolean(patch.done) : current.done,
      subtasks: 'subtasks' in patch ? cleanSubtasks(patch.subtasks) : current.subtasks,
      updatedAt: Date.now(),
    };
    return this.commit(() => { this.tasks = this.tasks.map((item, position) => position === index ? task : item); return structuredClone(task); });
  }

  // Nouvel ordre manuel : exactement les identifiants existants.
  reorder(ids) {
    if (!Array.isArray(ids) || ids.length !== this.tasks.length || new Set(ids).size !== ids.length) throw new Error('Ordre invalide.');
    const byId = new Map(this.tasks.map((task) => [task.id, task]));
    if (ids.some((id) => !byId.has(id))) throw new Error('Ordre invalide.');
    return this.commit(() => { this.tasks = ids.map((id) => byId.get(id)); return this.list(); });
  }

  // Suppression. Renvoie la tâche retirée et sa place, pour Annuler.
  remove(id) {
    const index = this.find(id);
    return this.commit(() => {
      const [task] = this.tasks.splice(index, 1);
      this.tasks = [...this.tasks];
      return { task: structuredClone(task), index };
    });
  }

  // Annulation d'une suppression : la tâche revient à sa place, avec ses dates d'origine.
  restore(entry) {
    const task = readTask(entry?.task);
    if (!task) throw new Error('Restauration invalide.');
    if (this.tasks.some((item) => item.id === task.id)) return this.list();
    if (this.tasks.length >= TASK_LIMITS.count) throw new Error(`${TASK_LIMITS.count} tâches au maximum.`);
    return this.commit(() => {
      const tasks = [...this.tasks];
      tasks.splice(Math.max(0, Math.min(Number(entry.index) || 0, tasks.length)), 0, task);
      this.tasks = tasks;
      return this.list();
    });
  }

  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
}
