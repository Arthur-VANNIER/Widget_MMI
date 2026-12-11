import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fitLayout, tidyLayout, overlaps, GAP } from '../src/shared/placement.js';
import { snapPosition, snapSize } from '../src/renderer/snap.js';
import { SettingsStore, defaultSettings, validateSettings } from '../src/services/settings.js';
import { isValidZone, zoneCity, zoneOffset, offsetLabel, findZone, CLOCK_ZONES_MAX } from '../src/shared/clock.js';

const results = path.resolve('tests/results');
fs.mkdirSync(results, { recursive: true });
const card = (id, x, y, width, height, locked = false) => ({ id, x, y, width, height, locked });
const noOverlap = (layout) => {
  const rects = Object.values(layout);
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) assert.equal(overlaps(rects[i], rects[j]), false);
};
// Disposition de référence avant la phase 9 (Notes dépassait à droite d'une fenêtre de 1120 px).
const before = [card('spotify', 0, 0, 330, 210), card('countdown', 381, 1, 480, 320), card('notes', 929, 1, 330, 300),
  card('system', 0, 333, 621, 399), card('calendar', 708, 333, 400, 610), card('clipboard', 0, 745, 330, 326), card('stats', 342, 745, 330, 210)];

test('fenêtre étroite : rien ne dépasse à droite, rien ne se chevauche, les cartes qui tiennent restent', () => {
  for (const width of [580, 700, 1080, 1500]) {
    const display = fitLayout(before, width);
    for (const rect of Object.values(display)) assert.ok(rect.x >= 0 && rect.x + rect.width <= width, `largeur ${width}`);
    noOverlap(display);
  }
  const display = fitLayout(before, 1500);
  for (const item of before) assert.deepEqual(display[item.id], { x: item.x, y: item.y, width: item.width, height: item.height });
  // Carte plus large que la zone : affichée à la largeur de la zone (affichage seulement).
  assert.equal(fitLayout([card('wide', 0, 0, 900, 300)], 600).wide.width, 600);
});

test('ranger : écarts de 12 px, arrangement gardé, cartes verrouillées immobiles, tailles inchangées', () => {
  const tidied = tidyLayout(before, 1500);
  noOverlap(tidied);
  assert.deepEqual(tidied.countdown, { x: 330 + GAP, y: 0, width: 480, height: 320 });
  assert.deepEqual(tidied.notes, { x: 330 + GAP + 480 + GAP, y: 0, width: 330, height: 300 });
  assert.equal(tidied.system.y, 320 + GAP);
  for (const item of before) assert.deepEqual([tidied[item.id].width, tidied[item.id].height], [item.width, item.height]);
  const locked = tidyLayout([card('a', 50, 70, 330, 200, true), card('b', 600, 400, 330, 200)], 1200);
  assert.deepEqual(locked.a, { x: 50, y: 70, width: 330, height: 200 });
  assert.deepEqual(locked.b, { x: 50 + 330 + GAP, y: 0, width: 330, height: 200 }); // remonte, puis glisse contre la carte verrouillée
  for (const width of [580, 1080]) {
    const result = tidyLayout(before, width);
    noOverlap(result);
    for (const rect of Object.values(result)) assert.ok(rect.x + rect.width <= width || rect.x === 0); // plus large que la zone : collée à gauche
  }
});

test('trame de 12 px : prise sans repère quand aucun alignement n\'est proche, les alignements restent prioritaires', () => {
  const area = { width: 1200, height: 2000 };
  const lone = snapPosition({ x: 250, y: 405, width: 330, height: 200 }, [], area, true);
  assert.deepEqual([lone.x, lone.y, lone.vertical, lone.horizontal], [252, 408, null, null]);
  // Bord d'une autre carte à 7 px : l'alignement gagne sur la trame.
  const other = { x: 0, y: 0, width: 330, height: 200 };
  const aligned = snapPosition({ x: 349, y: 0, width: 330, height: 200 }, [other], area, true);
  assert.equal(aligned.x, 330 + GAP);
  // Magnétisme coupé : aucune trame.
  assert.equal(snapPosition({ x: 250, y: 405, width: 330, height: 200 }, [], area, false).x, 250);
});

test('butée aimantée : le bord droit colle au bord de la zone à moins de 10 px, la taille suit la trame', () => {
  const area = { width: 1000, height: 3000 };
  const origin = { x: 300, y: 0, width: 400, height: 300 };
  assert.deepEqual(snapSize(origin, { width: 693, height: 305 }, area), { width: 700, height: 300 });
  assert.equal(snapSize(origin, { width: 650, height: 300 }, area).width, 648);
  // Pointeur au-delà du bord : la butée (resizeRect) limite ensuite à la largeur restante.
  assert.equal(snapSize(origin, { width: 705, height: 300 }, area).width, 700);
});

test('réglages v7 : disposition rangée une seule fois, copie de secours de l\'ancien fichier', () => {
  const directory = fs.mkdtempSync(path.join(results, 'settings-v7-'));
  const previous = defaultSettings();
  previous.version = 6;
  for (const id of Object.keys(previous.widgets)) previous.widgets[id] = before.some((item) => item.id === id);
  previous.layout = Object.fromEntries(before.map((item, order) => [item.id, { x: item.x, y: item.y, width: item.width, height: item.height, order, locked: false }]));
  fs.writeFileSync(path.join(directory, 'settings.json'), JSON.stringify(previous));
  const migrated = new SettingsStore(directory).read();
  assert.equal(migrated.version, 8);
  // Nouveaux widgets affichés d'office, chacun dans un espace libre, sans chevauchement.
  for (const id of ['clock', 'launcher', 'tasks', 'control']) assert.equal(migrated.widgets[id], true, id);
  const shown = Object.entries(migrated.layout).filter(([id]) => migrated.widgets[id]).map(([id, rect]) => ({ id, ...rect }));
  for (const a of shown) for (const b of shown) if (a.id < b.id) assert.ok(!overlaps(a, b), `${a.id} / ${b.id}`);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, 'settings.v6-avant-rangement.json'), 'utf8')).layout.notes.x, 929);
  for (const item of before) assert.ok(migrated.layout[item.id].x + migrated.layout[item.id].width <= 1080, item.id);
  assert.equal(migrated.layout.countdown.x, 330 + GAP);
  // Deuxième lancement : déjà en v7, rien n'est rangé de nouveau.
  const store = new SettingsStore(directory);
  const moved = store.read();
  moved.layout.stats = { ...moved.layout.stats, x: 700, y: 2000 };
  store.save(moved);
  assert.deepEqual([new SettingsStore(directory).read().layout.stats.x, new SettingsStore(directory).read().layout.stats.y], [700, 2000]);
});

test('horloge : fuseaux reconnus, décalages avec heure d’été, recherche par ville', () => {
  assert.equal(isValidZone('Asia/Tokyo'), true);
  assert.equal(isValidZone('America/Argentina/Buenos_Aires'), true);
  assert.equal(isValidZone('Mars/Olympus'), false);
  assert.equal(isValidZone('<script>'), false);
  assert.equal(zoneCity('America/New_York'), 'New York');
  // Tokyo : UTC+9 toute l'année ; Paris : +1 en hiver, +2 en été ; Calcutta : +5 h 30.
  assert.equal(zoneOffset('Asia/Tokyo', new Date('2026-01-15T12:00:00Z')), 540);
  assert.equal(zoneOffset('Europe/Paris', new Date('2026-01-15T12:00:00Z')), 60);
  assert.equal(zoneOffset('Europe/Paris', new Date('2026-07-15T12:00:00Z')), 120);
  assert.equal(zoneOffset('Asia/Kolkata', new Date('2026-07-15T12:00:00Z')), 330);
  assert.equal(offsetLabel(0), 'même heure');
  assert.equal(offsetLabel(480), '+8 h');
  assert.equal(offsetLabel(-330), '−5 h 30');
  const zones = Intl.supportedValuesOf('timeZone');
  assert.equal(findZone('tokyo', zones), 'Asia/Tokyo');
  assert.equal(findZone('New York', zones), 'America/New_York');
  assert.equal(findZone('Asia/Tokyo', zones), 'Asia/Tokyo');
  assert.equal(findZone('Atlantide', zones), null);
});

test('horloge : réglages validés (secondes, 4 fuseaux au plus, noms inconnus refusés)', () => {
  const base = defaultSettings();
  assert.equal(base.clockSeconds, true);
  assert.deepEqual(base.clockZones, []);
  const saved = validateSettings({ ...base, clockZones: ['Asia/Tokyo', 'Asia/Tokyo', 'America/New_York'] });
  assert.deepEqual(saved.clockZones, ['Asia/Tokyo', 'America/New_York']);
  assert.throws(() => validateSettings({ ...base, clockZones: ['Mars/Olympus'] }));
  assert.throws(() => validateSettings({ ...base, clockZones: Array(CLOCK_ZONES_MAX + 1).fill('Asia/Tokyo') }));
  assert.throws(() => validateSettings({ ...base, clockSeconds: 'oui' }));
});

test('tâches : ajout, sous-tâches, ordre, suppression annulée, fichier à part relu, fichier abîmé conservé', async () => {
  const { TasksStore } = await import('../src/services/tasks.js');
  const folder = fs.mkdtempSync(path.join(results, 'tasks-'));
  const file = path.join(folder, 'tasks.json');
  const store = new TasksStore(file);
  const heard = [];
  store.subscribe((list) => heard.push(list.length));
  const a = store.add('  Rendre   la maquette ');
  const b = store.add('Réviser');
  assert.equal(a.title, 'Rendre la maquette');
  assert.throws(() => store.add('   '), /vide/);
  store.update(a.id, { subtasks: [{ title: 'Exporter', done: true }, { title: 'Envoyer', done: false }] });
  assert.equal(store.list()[0].subtasks.length, 2);
  assert.ok(store.list()[0].subtasks.every((sub) => /^[\w-]+$/.test(sub.id)));
  store.update(a.id, { done: true, title: 'Rendre la maquette finale' });
  store.reorder([b.id, a.id]);
  assert.deepEqual(store.list().map((task) => task.id), [b.id, a.id]);
  assert.throws(() => store.reorder([a.id]), /Ordre invalide/);
  const removed = store.remove(a.id);
  assert.equal(removed.index, 1);
  store.restore(removed);
  assert.deepEqual(store.list().map((task) => task.title), ['Réviser', 'Rendre la maquette finale']);
  assert.equal(store.list()[1].done, true);
  assert.deepEqual(heard, [1, 2, 2, 2, 2, 1, 2]);
  // Relecture : même contenu depuis le fichier.
  assert.deepEqual(new TasksStore(file).list(), store.list());
  // Fichier abîmé : copie conservée, liste vide, avertissement.
  fs.writeFileSync(file, '{ abîmé', 'utf8');
  const broken = new TasksStore(file);
  assert.deepEqual(broken.list(), []);
  assert.match(broken.warning, /illisible/);
  assert.ok(fs.readdirSync(folder).some((name) => name.startsWith('tasks.json.invalid-')));
  fs.rmSync(folder, { recursive: true, force: true });
});

test('centre de contrôle : seules des commandes chiffrées et bornées atteignent le script Windows', async () => {
  const { controlCommand, WINDOWS_SETTINGS } = await import('../src/services/control.js');
  assert.equal(controlCommand('master', 0.5), 'master 0.500');
  assert.equal(controlCommand('mute', true), 'mute 1');
  assert.equal(controlCommand('app', 1234, 0.25), 'app 1234 0.250');
  assert.equal(controlCommand('appmute', 1234, false), 'appmute 1234 0');
  assert.equal(controlCommand('brightness', 60), 'brightness 60');
  for (const bad of [['master', 2], ['master', '0.5'], ['mute', 'oui'], ['app', -1, 0.5], ['app', 1.5, 0.5], ['brightness', 101], ['brightness', 50.5], ['quit'], ['app', '1; Remove-Item', 0.5]]) {
    assert.throws(() => controlCommand(...bad), /Réglage invalide/, JSON.stringify(bad));
  }
  assert.ok(Object.values(WINDOWS_SETTINGS).every((uri) => uri.startsWith('ms-settings:')));
});
