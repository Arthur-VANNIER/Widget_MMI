import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SettingsStore, defaultSettings, validateSettings } from '../src/services/settings.js';
import { accentText } from '../src/renderer/theme.js';
import { overlaps } from '../src/shared/placement.js';

const results = path.resolve('tests/results');
fs.mkdirSync(results, { recursive: true });

test('sauvegarder thème, couleur et widgets puis les relire dans une nouvelle instance', () => {
  const directory = fs.mkdtempSync(path.join(results, 'settings-'));
  const store = new SettingsStore(directory);
  const next = defaultSettings();
  next.theme = 'dark';
  next.accent = '#AABBCC';
  next.widgets.focus = false;
  next.widgets.calendar = true;
  store.save(next);
  const restored = new SettingsStore(directory).read();
  assert.equal(restored.theme, 'dark');
  assert.equal(restored.accent, '#aabbcc');
  assert.equal(restored.widgets.focus, false);
  assert.equal(restored.widgets.calendar, true);
  assert.equal(fs.existsSync(path.join(directory, 'settings.json.tmp')), false);
});

test('refuser les valeurs incorrectes avant de remplacer les paramètres', () => {
  for (const patch of [{ accent: 'red' }, { theme: 'system' }, { widgets: {} }]) {
    assert.throws(() => validateSettings({ ...defaultSettings(), ...patch }));
  }
});

test('conserver un fichier corrompu et revenir aux valeurs par défaut', () => {
  const directory = fs.mkdtempSync(path.join(results, 'invalid-'));
  fs.writeFileSync(path.join(directory, 'settings.json'), '{incorrect');
  const store = new SettingsStore(directory);
  assert.deepEqual(store.read(), defaultSettings());
  assert.ok(store.warning);
  assert.ok(fs.readdirSync(directory).some((file) => file.includes('.invalid-')));
});

test('choisir un texte lisible sur une couleur claire ou sombre', () => {
  assert.equal(accentText('#ffffff'), '#111111');
  assert.equal(accentText('#000000'), '#ffffff');
});

test('migrer les réglages de la version précédente sans perdre les choix', () => {
  const directory = fs.mkdtempSync(path.join(results, 'migration-'));
  const previous = defaultSettings();
  previous.version = 2;
  previous.theme = 'dark';
  previous.accent = '#5259c9';
  previous.widgets.system = true;
  previous.layout.focus = { width: 650, height: 580, order: 0, locked: true };
  previous.layout.calendar = { width: 400, height: 610, order: 1, locked: false };
  delete previous.magnetism;
  delete previous.focusMinutes;
  delete previous.systemCategories;
  delete previous.desktop;
  fs.writeFileSync(path.join(directory, 'settings.json'), JSON.stringify(previous));
  const restored = new SettingsStore(directory).read();
  assert.equal(restored.version, 8);
  assert.equal(restored.theme, 'dark');
  assert.equal(restored.accent, '#5259c9');
  assert.equal(restored.widgets.system, true);
  assert.equal(restored.layout.focus.height, 580);
  assert.equal(restored.layout.focus.locked, true);
  assert.equal(restored.layout.focus.x, 0);
  // Version 7 : la disposition est rangée une fois (Calendrier collé à Focus, écart de 12 px).
  assert.equal(restored.layout.calendar.x, 662);
});

test('migrer la version 3 : bascule de surveillance retirée, verrou de bureau et position conservés', () => {
  const directory = fs.mkdtempSync(path.join(results, 'migration-'));
  const previous = defaultSettings();
  previous.version = 3;
  previous.clipboardMonitoring = false;
  delete previous.clipboardPaused;
  delete previous.clipboardExcludedApps;
  delete previous.autoStart;
  previous.desktop.notes = { visible: true, bounds: { x: 1200, y: 40, width: 360, height: 420 } };
  fs.writeFileSync(path.join(directory, 'settings.json'), JSON.stringify(previous));
  const restored = new SettingsStore(directory).read();
  assert.equal('clipboardMonitoring' in restored, false);
  assert.equal(restored.clipboardPaused, false, 'surveillance permanente après migration');
  assert.equal(restored.autoStart, false, 'démarrage avec Windows : choix de l’utilisateur, jamais imposé');
  assert.ok(restored.clipboardExcludedApps.includes('keepass'));
  assert.deepEqual(restored.desktop.notes, { visible: true, locked: false, bounds: { x: 1200, y: 40, width: 360, height: 420 } });
});

test('migrer la version 4 : aperçu « Contrôle multimédia » remplacé par Spotify, autres choix conservés', () => {
  const directory = fs.mkdtempSync(path.join(results, 'migration-'));
  const previous = defaultSettings();
  previous.version = 4;
  delete previous.spotifyClientId;
  delete previous.widgets.spotify;
  delete previous.desktop.spotify;
  previous.widgets.media = true;
  previous.widgets.notes = true;
  previous.theme = 'dark';
  previous.desktop.notes = { visible: true, locked: true, bounds: { x: 100, y: 40, width: 360, height: 420 } };
  fs.writeFileSync(path.join(directory, 'settings.json'), JSON.stringify(previous));
  const restored = new SettingsStore(directory).read();
  assert.equal(restored.version, 8);
  assert.equal('media' in restored.widgets, false);
  assert.equal(restored.widgets.spotify, false, 'nouveau widget masqué par défaut');
  assert.deepEqual(restored.desktop.spotify, { visible: false, locked: false, bounds: null });
  assert.equal(restored.spotifyClientId, '', 'aucun Client ID fourni par défaut');
  assert.equal(restored.theme, 'dark');
  assert.equal(restored.widgets.notes, true);
  assert.deepEqual(restored.desktop.notes, previous.desktop.notes);
});

test('Client ID Spotify validé (32 caractères hexadécimaux ou vide)', () => {
  const directory = fs.mkdtempSync(path.join(results, 'settings-'));
  const store = new SettingsStore(directory);
  assert.equal(store.save({ ...store.read(), spotifyClientId: ' 0123456789ABCDEF0123456789ABCDEF ' }).spotifyClientId, '0123456789abcdef0123456789abcdef');
  assert.equal(store.save({ ...store.read(), spotifyClientId: '' }).spotifyClientId, '');
  assert.throws(() => store.save({ ...store.read(), spotifyClientId: 'pas-un-id' }));
  assert.throws(() => store.save({ ...store.read(), spotifyClientId: 42 }));
});

test('liste d’applications exclues validée et normalisée', () => {
  const directory = fs.mkdtempSync(path.join(results, 'settings-'));
  const store = new SettingsStore(directory);
  const saved = store.save({ ...store.read(), clipboardExcludedApps: ['KeePass.exe', 'keepass', ' Bitwarden '] });
  assert.deepEqual(saved.clipboardExcludedApps, ['keepass', 'bitwarden']);
  assert.throws(() => store.save({ ...store.read(), clipboardExcludedApps: ['a/b'] }));
  assert.throws(() => store.save({ ...store.read(), clipboardExcludedApps: 'keepass' }));
});

test('charger une disposition superposée, préserver les préférences et les demi-pixels', () => {
  const directory = fs.mkdtempSync(path.join(results, 'placement-'));
  const previous = defaultSettings();
  previous.theme = 'dark';
  previous.accent = '#123456';
  previous.layout.focus.height = 220;
  previous.layout.focus.x = 0.5;
  previous.layout.calendar.x = 0.5;
  fs.writeFileSync(path.join(directory, 'settings.json'), JSON.stringify(previous));
  const store = new SettingsStore(directory);
  const restored = store.read();
  assert.equal(restored.theme, 'dark');
  assert.equal(restored.accent, '#123456');
  assert.equal(restored.layout.focus.height, 420);
  assert.equal(restored.layout.focus.x, 0.5);
  assert.equal(overlaps(restored.layout.focus, restored.layout.calendar), false);
  assert.equal(overlaps(restored.layout.focus, restored.layout.countdown), false);
  store.save(restored);
  assert.deepEqual(new SettingsStore(directory).read().layout, restored.layout);
});

