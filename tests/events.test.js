import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventsStore } from '../src/services/events.js';

const root = path.resolve('tests/results');
fs.mkdirSync(root, { recursive: true });
function fixture() {
  const directory = fs.mkdtempSync(path.join(root, 'events-'));
  const file = path.join(directory, 'events.json');
  const first = { id: 'a', title: 'Cours', date: '2026-12-02', done: false };
  const second = { id: 'b', title: 'Rendu', date: '2026-12-03', done: false };
  fs.writeFileSync(file, JSON.stringify([first, second]));
  return { file, first, second };
}
test('fusionner deux tâches distinctes modifiées depuis les deux applications', () => {
  const { file, first, second } = fixture();
  const store = new EventsStore(file);
  try {
    const base = store.read();
    const desktop = [{ ...first, title: 'Cours déplacé' }, second];
    fs.writeFileSync(file, JSON.stringify(desktop));
    const result = store.save([first, { ...second, done: true }], base);
    assert.equal(result.ok, true);
    assert.deepEqual(store.read(), [{ ...first, title: 'Cours déplacé' }, { ...second, done: true }]);
  } finally { store.close(); }
});
test('refuser de remplacer une tâche modifiée par le bureau depuis la lecture', () => {
  const { file, first, second } = fixture();
  const store = new EventsStore(file);
  try {
    const base = store.read();
    const desktop = [{ ...first, title: 'Version bureau' }, second];
    fs.writeFileSync(file, JSON.stringify(desktop));
    const result = store.save([{ ...first, done: true }, second], base);
    assert.equal(result.ok, false);
    assert.deepEqual(store.read(), desktop);
  } finally { store.close(); }
});
test('ne jamais écraser un fichier illisible', () => {
  const { file, first, second } = fixture();
  const store = new EventsStore(file);
  try {
    const base = store.read();
    fs.writeFileSync(file, '{erreur');
    assert.equal(store.save([{ ...first, done: true }, second], base).ok, false);
    assert.equal(fs.readFileSync(file, 'utf8'), '{erreur');
  } finally { store.close(); }
});

