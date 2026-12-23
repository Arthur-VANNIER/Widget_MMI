import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TasksStore } from '../src/services/tasks.js';
import { canNest, graphLayout, place, repair } from '../src/shared/task-tree.js';

const results = path.resolve(import.meta.dirname, 'results');
fs.mkdirSync(results, { recursive: true });
const newFile = () => path.join(fs.mkdtempSync(path.join(results, 'arbre-')), 'tasks.json');
const titles = (tasks, parentId = null) => tasks.filter((task) => task.parentId === parentId).map((task) => task.title);

test('imbrication : plusieurs niveaux, rang choisi, boucle refusée', () => {
  const store = new TasksStore(newFile());
  const [a, b, c] = ['A', 'B', 'C'].map((title) => store.add(title));
  const d = store.add('D', { parentId: a.id });
  store.move(b.id, a.id, 0);
  assert.deepEqual(titles(store.list(), a.id), ['B', 'D']);
  store.move(c.id, b.id);
  assert.deepEqual(titles(store.list()), ['A']);
  assert.throws(() => store.move(a.id, c.id), /sous elle-même/);
  assert.throws(() => store.move(a.id, a.id), /sous elle-même/);
  assert.throws(() => store.add('E', { parentId: 'inconnue' }), /n’existe plus/);
  assert.equal(canNest(store.list(), a.id, c.id), false);
  assert.equal(canNest(store.list(), d.id, c.id), true);
  store.move(c.id, null, 0);
  assert.deepEqual(titles(store.list()), ['C', 'A']);
});

test('suppression : emporte les sous-tâches, Annuler remet tout en place', () => {
  const file = newFile();
  const store = new TasksStore(file);
  const a = store.add('A');
  store.add('B');
  const c = store.add('C', { parentId: a.id });
  store.add('D', { parentId: c.id });
  const before = store.list();
  const removed = store.remove(a.id);
  assert.equal(removed.length, 3);
  assert.deepEqual(titles(store.list()), ['B']);
  store.restore(removed);
  assert.deepEqual(store.list(), before);
  assert.deepEqual(new TasksStore(file).list(), before);
});

test('places de la vue graphique : gardées, refusées si invalides, remises à zéro', () => {
  const file = newFile();
  const store = new TasksStore(file);
  const a = store.add('A');
  const b = store.add('B', { parentId: a.id });
  store.add('C', { parentId: a.id });
  const auto = graphLayout(store.list());
  assert.ok(auto[b.id].x > auto[a.id].x);
  assert.equal(new Set(Object.values(auto).map(({ x, y }) => `${x},${y}`)).size, 3);
  store.position(b.id, { x: 400.4, y: 12 });
  assert.deepEqual(graphLayout(new TasksStore(file).list())[b.id], { x: 400, y: 12 });
  for (const pos of [null, { x: -5, y: 0 }, { x: 'a', y: 0 }, { x: 1e9, y: 0 }]) assert.throws(() => store.position(b.id, pos), /Place invalide/);
  store.position(null, null);
  assert.deepEqual(graphLayout(store.list()), auto);
});

test('ancien format : sous-tâches converties, copie de l’ancien fichier gardée', () => {
  const file = newFile();
  const old = { version: 1, tasks: [
    { id: 'a', title: 'Dossier', done: false, subtasks: [{ id: 's1', title: 'Relire', done: true }, { id: 's2', title: 'Envoyer', done: false }], date: '2027-03-10', eventId: 'ev1', createdAt: 5, updatedAt: 6 },
    { id: 'b', title: 'Salle', done: true, subtasks: [], createdAt: 7, updatedAt: 8 }] };
  fs.writeFileSync(file, JSON.stringify(old));
  const store = new TasksStore(file);
  const list = store.list();
  assert.equal(store.warning, '');
  assert.deepEqual(titles(list), ['Dossier', 'Salle']);
  assert.deepEqual(list.filter((task) => task.parentId === 'a').map((task) => [task.title, task.done]), [['Relire', true], ['Envoyer', false]]);
  assert.equal(store.byEvent('ev1').date, '2027-03-10');
  assert.deepEqual(JSON.parse(fs.readFileSync(file.replace('.json', '.v1-avant-imbrication.json'), 'utf8')), old);
  store.add('Nouvelle');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 2);
  assert.deepEqual(titles(new TasksStore(file).list(), 'a'), ['Relire', 'Envoyer']);
});

test('fichier abîmé : parent inconnu ou boucle, aucune tâche perdue', () => {
  const fixed = repair([{ id: 'a', parentId: 'b' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'zz' }, { id: 'd', parentId: 'd' }, { id: 'e', parentId: 'a' }]);
  assert.equal(fixed.length, 5);
  assert.equal(Object.keys(graphLayout(fixed)).length, 5);
  assert.equal(fixed.find((task) => task.id === 'e').parentId, 'a');
  assert.equal(place(fixed, 'e', null, 0).filter((task) => task.parentId === null)[0].id, 'e');
});
