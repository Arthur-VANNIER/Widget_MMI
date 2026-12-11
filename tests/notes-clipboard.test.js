import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NotesStore } from '../src/services/notes.js';
import { looksSensitive, sensitiveReason } from '../src/services/sensitive.js';

const results = path.resolve('tests/results');
fs.mkdirSync(results, { recursive: true });
const newStore = () => {
  const directory = fs.mkdtempSync(path.join(results, 'notes-'));
  const file = path.join(directory, 'notes.json');
  return { file, directory, store: new NotesStore(file) };
};

test('notes : brouillon enregistré, « Terminer » crée une seule note et vide le brouillon', () => {
  const { file, store } = newStore();
  const events = [];
  store.subscribe((state) => events.push(state.notes.length));
  const draft = store.saveDraft({ title: '', text: 'Courses\nPain' });
  assert.equal(draft.revision, 1);
  assert.equal(new NotesStore(file).state().draft.text, 'Courses\nPain', 'brouillon relu après redémarrage');
  const done = store.finish({ title: '', text: 'Courses\nPain' }, draft.revision);
  assert.equal(done.ok, true);
  assert.equal(store.list().length, 1);
  assert.deepEqual([store.state().draft.title, store.state().draft.text], ['', '']);
  // Double clic ou deuxième fenêtre : même révision, refusé, aucune note en double.
  assert.deepEqual(store.finish({ title: '', text: 'Courses\nPain' }, draft.revision), { ok: false, reason: 'stale' });
  assert.equal(store.list().length, 1);
  // Brouillon vide : refusé.
  assert.deepEqual(store.finish({ title: ' ', text: '\n' }, store.state().draft.revision), { ok: false, reason: 'empty' });
  assert.deepEqual(events, [0, 1]);
});

test('notes : modification sans doublon, ordre manuel, suppression multiple et annulation', () => {
  const { file, store } = newStore();
  for (const text of ['A', 'B', 'C']) store.finish({ title: text, text: text + ' texte' }, store.state().draft.revision);
  assert.deepEqual(store.list().map((note) => note.title), ['C', 'B', 'A'], 'la dernière terminée en tête');
  const [c] = store.list();
  const edited = store.update({ ...c, text: 'modifié', pinned: true, color: '#2f80ed' });
  assert.equal(edited.createdAt, c.createdAt);
  assert.equal(store.list().length, 3);
  assert.throws(() => store.update({ id: 'inconnue', title: 'x', text: '' }), /n’existe plus/);
  assert.throws(() => store.update({ ...c, color: '#ff0000' }), /Couleur/);
  const ids = store.list().map((note) => note.id);
  store.reorder([ids[2], ids[0], ids[1]]);
  assert.deepEqual(store.list().map((note) => note.title), ['A', 'C', 'B']);
  assert.throws(() => store.reorder([ids[0], ids[1]]), /Ordre/);
  assert.throws(() => store.reorder([ids[0], ids[0], ids[1]]), /Ordre/);
  const removed = store.remove([ids[2], ids[1]]);
  assert.equal(removed.length, 2);
  assert.deepEqual(store.list().map((note) => note.title), ['C']);
  store.restore(removed);
  assert.deepEqual(new NotesStore(file).list().map((note) => note.title), ['A', 'C', 'B'], 'notes restaurées à leur place');
});

test('notes : reprendre une note dans la rédaction, avec ou sans brouillon en cours', () => {
  const { store } = newStore();
  store.finish({ title: 'Idée', text: 'Texte de l’idée' }, store.state().draft.revision);
  const id = store.list()[0].id;
  const resumed = store.resume(id);
  assert.equal(resumed.ok, true);
  assert.equal(store.state().draft.title, 'Idée');
  assert.equal(store.list().length, 0);
  store.finish(store.state().draft, store.state().draft.revision);
  store.saveDraft({ title: 'En cours', text: 'brouillon' });
  const second = store.list()[0].id;
  assert.deepEqual(store.resume(second), { ok: false, reason: 'draft' }, 'brouillon en cours : la question doit être posée');
  assert.equal(store.state().draft.title, 'En cours', 'brouillon intact');
  assert.equal(store.resume(second, 'finish-draft').ok, true);
  assert.equal(store.state().draft.title, 'Idée');
  assert.deepEqual(store.list().map((note) => note.title), ['En cours'], 'ancien brouillon rangé, aucune perte');
});

test('notes : l’ancien format devient la liste des notes terminées', () => {
  const directory = fs.mkdtempSync(path.join(results, 'notes-'));
  const file = path.join(directory, 'notes.json');
  fs.writeFileSync(file, JSON.stringify([
    { id: 'a', title: 'Ancienne', text: 'x', color: null, pinned: false, createdAt: 1, updatedAt: 10 },
    { id: 'b', title: 'Récente', text: 'y', color: '#2f80ed', pinned: true, createdAt: 2, updatedAt: 20 },
  ]));
  const store = new NotesStore(file);
  assert.deepEqual(store.list().map((note) => note.id), ['b', 'a']);
  assert.equal(store.list()[0].pinned, true);
  assert.deepEqual([store.state().draft.title, store.state().draft.text], ['', '']);
  store.saveDraft({ title: 'Nouveau', text: '' });
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.version, 2);
  assert.equal(saved.notes.length, 2);
});

test('notes : un fichier abîmé est conservé à part, jamais écrasé sans copie', () => {
  const directory = fs.mkdtempSync(path.join(results, 'notes-'));
  const file = path.join(directory, 'notes.json');
  fs.writeFileSync(file, '{abîmé');
  const store = new NotesStore(file);
  assert.ok(store.warning);
  assert.ok(fs.readdirSync(directory).some((name) => name.includes('.invalid-')));
});

// Toutes les valeurs ci-dessous sont fictives (exemples publiés ou inventés pour le test).
const SECRETS = {
  format: [
    'sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz012345',
    'sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
    'ghp_0123456789abcdefABCDEF0123456789abcd',
    'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyzABCDEFGH',
    'glpat-AbCdEfGhIj0123456789',
    'npm_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
    'AKIAIOSFODNN7EXAMPLE',
    'xoxb-1234567890-abcdefghijkl',
    'AIzaSyA-FAKEFAKEFAKEFAKEFAKEFAKEFAKE123',
    'sk_live_FAKE0123456789abcdef',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
    '-----BEGIN RSA PRIVATE KEY-----\nabc',
    '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA',
    'DefaultEndpointsProtocol=https;AccountName=demo;AccountKey=ZmFrZWZha2VmYWtlZmFrZWZha2VmYWtlZmFrZWZha2VmYWtl==',
  ],
  card: ['4111 1111 1111 1111', '5555555555554444', '3782-822463-10005'],
  iban: ['FR76 3000 6000 0112 3456 7890 189', 'DE89370400440532013000'],
  context: [
    'password = hunter22secret',
    'Mot de passe : Soleil2024',
    'mdp: chat-noir-42',
    'DB_PASSWORD=motdepassefictif',
    'export API_KEY="abc123def456"',
    'Server=db.local;Database=app;User Id=sa;Password=Fictif!2024;',
    'postgres://admin:fictif123@localhost:5432/app',
    'Authorization: Bearer abcdefghijklmnop0123456789',
    'PIN: 4821',
  ],
  code: ['Votre code de vérification est 482913', 'Your verification code: 774201', 'Code de connexion 2FA : 1234'],
  isolated: ['Tr0ub4dor&3', 'X7#kL9!qP2', 'Zq8vB3nM1xL4cR7tY2wP9kD5'],
};
const ORDINARY = [
  'Bonjour, rendez-vous demain à 14 h.', 'https://www.example.com/page?id=42', 'C:\\Users\\exemple\\Documents',
  'prenom@example.com', 'getElementById', '06 12 34 56 78', 'Réunion 2026', '',
  'mon-fichier-2', 'Rapport_final.pdf', 'v2.13.4', '2026-12-05', 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0',
  '3f2504e0-4f89-11d3-9a0c-0305e82c3301', '#Projet2026', 'Code postal : 45000', '123456',
  'password: string', 'token = ${TOKEN}', 'api_key: <votre clé>', 'Le secret est simple : écrire tous les jours.',
  'Facture n° 2026-0042 du 3 décembre', 'Total : 1 234,56 €', 'npm run test:phase4', 'Electron 35.7.5',
  'function add(a, b) { return a + b; }', 'Mot de passe oublié ? Cliquez ici.',
];

test('presse-papiers : secrets fictifs reconnus, avec la bonne catégorie', () => {
  for (const [reason, values] of Object.entries(SECRETS)) {
    for (const value of values) assert.equal(sensitiveReason(value), reason, value);
  }
});

test('presse-papiers : textes ordinaires gardés (faux positifs connus évités)', () => {
  for (const ordinary of ORDINARY) assert.equal(looksSensitive(ordinary), false, ordinary);
});

test('presse-papiers : limites connues documentées (faux négatifs et faux positifs assumés)', () => {
  // Faux négatifs : un mot de passe simple ou un nombre seul ne peuvent pas être distingués d'un texte ordinaire.
  assert.equal(looksSensitive('soleil2024'), false);
  assert.equal(looksSensitive('482913'), false);
  // Clé hexadécimale sans contexte : ressemble à une empreinte Git, donc gardée.
  assert.equal(looksSensitive('9f86d081884c7d659a2feaa0c55ad015'), false);
  // Faux positif assumé : un identifiant mélangeant majuscules, minuscules et chiffres.
  assert.equal(looksSensitive('getUser2Name'), true);
});
