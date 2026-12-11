import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { NOTE_COLORS } from '../shared/colors.js';

// Couleurs proposées (liste unique dans shared/colors.js).
export { NOTE_COLORS };
export const NOTE_LIMITS = Object.freeze({ title: 200, text: 100000, count: 2000 });
const ID = /^[\w-]{1,64}$/;

const isBlank = (value) => !value.title.trim() && !value.text.trim();
const emptyDraft = (revision = 0) => ({ title: '', text: '', revision, updatedAt: 0 });

function cleanText(input) {
  return {
    title: typeof input?.title === 'string' ? input.title.slice(0, NOTE_LIMITS.title) : '',
    text: typeof input?.text === 'string' ? input.text.slice(0, NOTE_LIMITS.text) : '',
  };
}

function clean(input, previous = null) {
  if (!input || typeof input !== 'object') throw new Error('Note invalide.');
  if (!NOTE_COLORS.includes(input.color ?? null)) throw new Error('Couleur de note invalide.');
  const now = Date.now();
  return {
    id: previous?.id || (typeof input.id === 'string' && ID.test(input.id) ? input.id : randomUUID()),
    ...cleanText(input), color: input.color ?? null, pinned: Boolean(input.pinned),
    createdAt: previous?.createdAt || (Number.isFinite(input.createdAt) ? input.createdAt : now),
    updatedAt: now,
  };
}

function readNote(note) {
  return { ...clean(note), id: note.id, updatedAt: Number(note.updatedAt) || Date.now() };
}

/*
 * Notes rapides : un brouillon unique (la rédaction en cours) et les notes terminées,
 * dans l'ordre choisi par l'utilisateur. Tout est dans un seul fichier local, écrit de
 * façon atomique. Le processus principal est l'unique propriétaire : l'application et le
 * bureau envoient leurs demandes ici et reçoivent le même état.
 *
 * Le brouillon porte un numéro de révision : « Terminer » n'est accepté que pour la révision
 * en cours, ce qui empêche un double enregistrement (double clic, deux fenêtres).
 *
 * Format v2 : { version: 2, draft: { title, text, revision, updatedAt }, notes: [...] }.
 * L'ancien format (tableau de notes) est converti : les notes deviennent des notes terminées.
 */
export class NotesStore {
  constructor(file) {
    this.file = file;
    this.listeners = new Set();
    this.warning = '';
    this.notes = [];
    this.draft = emptyDraft();
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      const list = Array.isArray(saved) ? saved : saved?.notes;
      if (!Array.isArray(list)) throw new Error('Format invalide.');
      this.notes = list.filter((note) => note && typeof note.id === 'string' && ID.test(note.id)).map(readNote);
      // Ancien format : du plus récent au plus ancien, épinglées gardées.
      if (Array.isArray(saved)) this.notes.sort((a, b) => b.updatedAt - a.updatedAt);
      if (!Array.isArray(saved) && saved.draft) {
        this.draft = { ...cleanText(saved.draft), revision: Number.isInteger(saved.draft.revision) ? saved.draft.revision : 0, updatedAt: Number(saved.draft.updatedAt) || 0 };
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.warning = 'Le fichier des notes était illisible. Une copie a été conservée.';
        try { fs.copyFileSync(file, `${file}.invalid-${Date.now()}`); } catch { /* copie impossible */ }
      }
    }
  }

  state() { return structuredClone({ draft: this.draft, notes: this.notes }); }
  list() { return structuredClone(this.notes); }

  write() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ version: 2, draft: this.draft, notes: this.notes }, null, 2), 'utf8');
    fs.renameSync(temporary, this.file);
    const state = this.state();
    for (const listener of this.listeners) listener(state);
  }

  // Écrit en mémoire puis sur disque ; en cas d'échec d'écriture, l'état précédent est rétabli.
  commit(change) {
    const before = { notes: this.notes, draft: this.draft };
    try { const result = change(); this.write(); return result; }
    catch (error) { this.notes = before.notes; this.draft = before.draft; throw error; }
  }

  // Sauvegarde automatique du brouillon. Renvoie sa nouvelle révision.
  saveDraft(input) {
    const next = cleanText(input);
    if (next.title === this.draft.title && next.text === this.draft.text) return structuredClone(this.draft);
    return this.commit(() => {
      this.draft = { ...next, revision: this.draft.revision + 1, updatedAt: Date.now() };
      return structuredClone(this.draft);
    });
  }

  /*
   * « Terminer » : le contenu affiché devient une note terminée (en tête de liste) et le
   * brouillon est vidé, en une seule écriture. Refusé si le brouillon a déjà été terminé
   * (révision différente) ou s'il est vide.
   */
  finish(input, revision) {
    if (revision !== this.draft.revision) return { ok: false, reason: 'stale' };
    const content = cleanText(input);
    if (isBlank(content)) return { ok: false, reason: 'empty' };
    if (this.notes.length >= NOTE_LIMITS.count) throw new Error('Nombre maximal de notes atteint.');
    return this.commit(() => {
      const note = clean({ ...content, color: null, pinned: false });
      this.notes = [note, ...this.notes];
      this.draft = emptyDraft(this.draft.revision + 1);
      return { ok: true, note: structuredClone(note), draft: structuredClone(this.draft) };
    });
  }

  // Modifie une note terminée existante (jamais de création ici : pas de doublon possible).
  update(input) {
    const index = this.notes.findIndex((note) => note.id === input?.id);
    if (index < 0) throw new Error('Cette note n’existe plus.');
    return this.commit(() => {
      const note = clean({ ...this.notes[index], ...input }, this.notes[index]);
      this.notes = this.notes.map((item, position) => position === index ? note : item);
      return structuredClone(note);
    });
  }

  // Nouvel ordre manuel : la liste doit contenir exactement les identifiants existants.
  reorder(ids) {
    if (!Array.isArray(ids) || ids.length !== this.notes.length || new Set(ids).size !== ids.length) throw new Error('Ordre invalide.');
    const byId = new Map(this.notes.map((note) => [note.id, note]));
    if (ids.some((id) => !byId.has(id))) throw new Error('Ordre invalide.');
    return this.commit(() => { this.notes = ids.map((id) => byId.get(id)); return this.list(); });
  }

  // Suppression d'une ou plusieurs notes. Renvoie les notes retirées et leur position, pour Annuler.
  remove(ids) {
    const wanted = new Set(Array.isArray(ids) ? ids : [ids]);
    const removed = this.notes.map((note, index) => ({ note, index })).filter(({ note }) => wanted.has(note.id));
    if (!removed.length) return [];
    return this.commit(() => {
      this.notes = this.notes.filter((note) => !wanted.has(note.id));
      return structuredClone(removed);
    });
  }

  // Annulation d'une suppression : les notes reviennent à leur place, avec leurs dates d'origine.
  restore(entries) {
    if (!Array.isArray(entries)) throw new Error('Restauration invalide.');
    const known = new Set(this.notes.map((note) => note.id));
    const valid = entries.filter((entry) => entry?.note && typeof entry.note.id === 'string' && ID.test(entry.note.id) && !known.has(entry.note.id))
      .sort((a, b) => a.index - b.index);
    if (!valid.length) return this.list();
    if (this.notes.length + valid.length > NOTE_LIMITS.count) throw new Error('Nombre maximal de notes atteint.');
    return this.commit(() => {
      const notes = [...this.notes];
      for (const { note, index } of valid) notes.splice(Math.max(0, Math.min(Number(index) || 0, notes.length)), 0, readNote(note));
      this.notes = notes;
      return this.list();
    });
  }

  /*
   * Remet une note terminée dans la rédaction. Si le brouillon contient déjà du texte,
   * il faut choisir : `mode === 'finish-draft'` termine d'abord le brouillon (il devient une
   * note, à la place de celle reprise). Sans choix, la demande est refusée (`reason: 'draft'`)
   * pour que l'interface pose la question.
   */
  resume(id, mode = null) {
    const index = this.notes.findIndex((note) => note.id === id);
    if (index < 0) return { ok: false, reason: 'missing' };
    const busy = !isBlank(this.draft);
    if (busy && mode !== 'finish-draft') return { ok: false, reason: 'draft' };
    return this.commit(() => {
      const note = this.notes[index];
      const notes = this.notes.filter((item) => item.id !== id);
      if (busy) notes.splice(index, 0, clean({ ...cleanText(this.draft), color: null, pinned: false }));
      this.notes = notes;
      this.draft = { title: note.title, text: note.text, revision: this.draft.revision + 1, updatedAt: Date.now() };
      return { ok: true, draft: structuredClone(this.draft) };
    });
  }

  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
}
