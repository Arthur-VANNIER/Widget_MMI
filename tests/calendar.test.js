import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { CalendarStore, migrateCalendar, normalizeCalendar } from '../src/services/calendar-store.js';
import { CalendarReminders, URGENT_REPEAT_MS, leftText } from '../src/services/calendar-reminders.js';
import { Recurrence } from '../src/services/recurrence.js';

// Événements fictifs uniquement.
const EVENTS = [
  { id: 'a', title: 'Rendu fictif', date: '2026-12-10', time: '14:00', endDate: '', endTime: '', importance: 3, repeat: null, tags: ['Rendu cours'], apps: [], description: 'Texte é à ü', notes: '', folder: '', done: false, createdAt: 1, updatedAt: 1 },
  { id: 'b', title: 'Séjour fictif', date: '2026-12-11', time: '', endDate: '2026-12-13', endTime: '18:00', importance: 2, repeat: null, tags: [], apps: [] },
];
const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function legacyFolder(settings) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-calendar-'));
  const legacy = path.join(root, 'calendrier+compte_a_rebours');
  fs.mkdirSync(path.join(legacy, 'data'), { recursive: true });
  // Mise en forme volontairement différente : la copie doit rester identique octet pour octet.
  fs.writeFileSync(path.join(legacy, 'data/events.json'), JSON.stringify(EVENTS, null, 4));
  if (settings) fs.writeFileSync(path.join(legacy, 'data/settings.json'), JSON.stringify(settings));
  return { root, legacy, data: path.join(root, 'widget_windows/data') };
}

test('Migration : événements copiés à l’identique, ancien dossier intact', () => {
  const { legacy, data } = legacyFolder({
    autostart: true, theme: 'dark', accent: '#ad7628',
    widgets: {
      calendar: { bounds: { x: 1184, y: 252, width: 348, height: 512 }, locked: true, visible: true, compact: false, fullHeight: 512 },
      countdown: { bounds: { x: 1054, y: 16, width: 481, height: 224 }, locked: true, visible: false, compact: true, fullHeight: 224, mode: 'tag', layout: 2 },
    },
    notified: { 'a|2026-12-10|14:00|||veille': 1796494008459 },
    appPaths: { figma: 'C:/Fictif/Figma.exe' }, desktopShortcut: true,
  });
  const before = { events: hash(path.join(legacy, 'data/events.json')), settings: hash(path.join(legacy, 'data/settings.json')) };
  const done = migrateCalendar({ dataDirectory: data, legacyDirectory: legacy });
  assert.deepEqual(done, ['events', 'calendar', 'appPaths']);
  assert.equal(hash(path.join(data, 'events.json')), before.events);
  assert.equal(hash(path.join(legacy, 'data/events.json')), before.events);
  assert.equal(hash(path.join(legacy, 'data/settings.json')), before.settings);
  const calendar = JSON.parse(fs.readFileSync(path.join(data, 'calendar.json'), 'utf8'));
  assert.deepEqual(calendar.widgets.calendar, { bounds: { x: 1184, y: 252, width: 348, height: 512 }, locked: true, visible: true, compact: false, fullHeight: 512 });
  assert.deepEqual(calendar.widgets.countdown, { bounds: { x: 1054, y: 16, width: 481, height: 224 }, locked: true, visible: false, compact: true, fullHeight: 224, mode: 'tag', layout: 2 });
  assert.deepEqual(calendar.notified, { 'a|2026-12-10|14:00|||veille': 1796494008459 });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'app-paths.json'), 'utf8')), { figma: 'C:/Fictif/Figma.exe' });
});

test('Migration : rien n’est écrasé si les données existent déjà ici', () => {
  const { legacy, data } = legacyFolder({ widgets: {}, appPaths: { figma: 'C:/Ancien/Figma.exe', vscode: 'C:/Ancien/Code.exe' } });
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'events.json'), '[]');
  fs.writeFileSync(path.join(data, 'calendar.json'), '{"version":1}');
  fs.writeFileSync(path.join(data, 'app-paths.json'), JSON.stringify({ figma: 'C:/Choisi/Figma.exe' }));
  migrateCalendar({ dataDirectory: data, legacyDirectory: legacy });
  assert.equal(fs.readFileSync(path.join(data, 'events.json'), 'utf8'), '[]');
  assert.equal(fs.readFileSync(path.join(data, 'calendar.json'), 'utf8'), '{"version":1}');
  // Le choix fait ici est gardé ; l'ancien chemin manquant est ajouté.
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'app-paths.json'), 'utf8')), { figma: 'C:/Choisi/Figma.exe', vscode: 'C:/Ancien/Code.exe' });
});

test('Migration : ancien fichier illisible, rien n’est copié et l’erreur remonte', () => {
  const { legacy, data } = legacyFolder(null);
  fs.writeFileSync(path.join(legacy, 'data/events.json'), '[{"id":');
  assert.throws(() => migrateCalendar({ dataDirectory: data, legacyDirectory: legacy }));
  assert.equal(fs.existsSync(path.join(data, 'events.json')), false);
});

test('Migration : sans ancien dossier, rien ne se passe', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-calendar-none-'));
  assert.deepEqual(migrateCalendar({ dataDirectory: data, legacyDirectory: path.join(data, 'absent') }), []);
  assert.deepEqual(migrateCalendar({ dataDirectory: data, legacyDirectory: null }), []);
});

test('Réglages : forme du compte à rebours changée → taille oubliée ; valeurs invalides ignorées', () => {
  const value = normalizeCalendar({ widgets: {
    calendar: { bounds: { x: 'a' }, locked: 'oui', visible: false },
    countdown: { bounds: { x: 1, y: 2, width: 700, height: 300 }, layout: 1, mode: 'inconnu' },
  }, notified: { ok: 5, faux: 'x' } });
  assert.equal(value.widgets.calendar.bounds, null);
  assert.equal(value.widgets.calendar.locked, false);
  assert.equal(value.widgets.calendar.visible, false);
  assert.equal(value.widgets.countdown.bounds, null);
  assert.equal(value.widgets.countdown.mode, 'importance');
  assert.deepEqual(value.notified, { ok: 5 });
});

test('Réglages : fichier abîmé gardé à côté, jamais effacé', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-calendar-store-'));
  const file = path.join(directory, 'calendar.json');
  fs.writeFileSync(file, '{abîmé');
  const store = new CalendarStore(file);
  assert.ok(store.warning);
  assert.equal(fs.readdirSync(directory).filter((name) => name.startsWith('calendar.json.illisible-')).length, 1);
  store.read().widgets.calendar.locked = true;
  store.save();
  assert.equal(new CalendarStore(file).read().widgets.calendar.locked, true);
});

function reminders(events, notified = {}) {
  const sent = [];
  const store = { value: { notified }, read() { return this.value; }, saves: 0, save() { this.saves++; } };
  const handlers = [];
  const service = new CalendarReminders({
    events: () => events, recurrence: Recurrence, store,
    notify: ({ event, body, occurrence }) => {
      const notification = { on: (name, handler) => handlers.push({ name, handler }) };
      sent.push({ title: event.title, body, occurrence });
      return notification;
    },
    timers: { set: () => 1, clear: () => {} },
  });
  return { service, sent, store, handlers };
}
const at = (text) => new Date(text);

test('Rappels d’origine : veille 18 h, jour même 8 h, 1 h avant, jamais deux fois', () => {
  const { service, sent, store } = reminders([EVENTS[0]]);
  service.now = () => at('2026-12-09T17:59:00');
  assert.equal(service.checkReminders(), 0);
  service.now = () => at('2026-12-09T18:00:00');
  assert.equal(service.checkReminders(), 1);
  assert.deepEqual(sent.at(-1), { title: 'Rendu fictif', body: 'Rendu cours : demain à 14h00', occurrence: '2026-12-10' });
  assert.equal(service.checkReminders(), 0);
  service.now = () => at('2026-12-10T08:05:00');
  assert.equal(service.checkReminders(), 1);
  assert.equal(sent.at(-1).body, 'Rendu cours : aujourd\'hui à 14h00');
  service.now = () => at('2026-12-10T13:10:00');
  assert.equal(service.checkReminders(), 1);
  assert.equal(sent.at(-1).body, 'Rendu cours : dans 1 heure à 14h00');
  assert.equal(service.checkReminders(), 0);
  assert.ok(store.saves >= 3);
  assert.deepEqual(Object.keys(store.read().notified).sort(), ['a|2026-12-10|14:00|||1h', 'a|2026-12-10|14:00|||jour', 'a|2026-12-10|14:00|||veille']);
});

test('Rappels d’origine : un rappel déjà envoyé par l’ancienne application n’est pas renvoyé', () => {
  const { service, sent } = reminders([EVENTS[0]], { 'a|2026-12-10|14:00|||veille': 1796494008459 });
  service.now = () => at('2026-12-09T20:00:00');
  assert.equal(service.checkReminders(), 0);
  assert.equal(sent.length, 0);
});

test('Rappels d’origine : rien pour une tâche faite ; événement sur plusieurs jours (début et dernier jour)', () => {
  const done = { ...EVENTS[0], done: true, doneAt: 1 };
  const { service, sent } = reminders([done, EVENTS[1]]);
  service.now = () => at('2026-12-10T19:00:00');
  service.checkReminders();
  assert.deepEqual(sent.map((item) => item.body), ['commence demain']);
  service.now = () => at('2026-12-13T09:00:00');
  service.checkReminders();
  assert.equal(sent.at(-1).body, 'dernier jour aujourd\'hui (fin à 18h00)');
});

test('Rappels d’origine : clés périmées oubliées (événement supprimé)', () => {
  const { service, store } = reminders([], { 'disparu|2026-12-01||||jour': 1 });
  service.now = () => at('2026-12-10T10:00:00');
  service.checkReminders();
  assert.deepEqual(store.read().notified, {});
});

test('Tâches urgentes : au réveil toutes, puis toutes les 2 h après fermeture de la notification', () => {
  const { service, sent, handlers } = reminders([EVENTS[0]]);
  service.now = () => at('2026-12-10T10:00:00');
  assert.equal(service.checkUrgent(), 1);
  assert.equal(sent.at(-1).body, 'Urgent : il reste 4 h');
  assert.equal(service.checkUrgent(), 0);
  assert.equal(service.checkUrgent(true), 1); // sortie de veille : de nouveau
  // Fermeture à 10 h 30 : prochain rappel à 12 h 30.
  service.now = () => at('2026-12-10T10:30:00');
  handlers.filter((entry) => entry.name === 'close').at(-1).handler();
  service.now = () => at('2026-12-10T12:29:00');
  assert.equal(service.checkUrgent(), 0);
  service.now = () => at('2026-12-10T12:30:00');
  assert.equal(service.checkUrgent(), 1);
  assert.equal(sent.at(-1).body, 'Urgent : il reste 1 h 30');
});

test('Tâches urgentes : plus rien une fois faite ; réveil limité à une fois par minute', () => {
  const events = [{ ...EVENTS[0] }];
  const { service, sent } = reminders(events);
  service.now = () => at('2026-12-10T10:00:00');
  service.wake();
  service.wake();
  assert.equal(sent.length, 1);
  events[0].done = true;
  service.now = () => at('2026-12-10T13:00:00');
  service.wake();
  assert.equal(sent.length, 1);
  assert.equal(URGENT_REPEAT_MS, 7200000);
  assert.equal(leftText(65 * 60000), '1 h 05');
});
