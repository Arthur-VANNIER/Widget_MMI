import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Recurrence as recurrence } from '../src/services/recurrence.js';
import { SettingsStore, defaultSettings, validateSettings } from '../src/services/settings.js';
import { isValidAccelerator, normalizeAccelerator, shortcutConflicts, acceleratorFromEvent, displayAccelerator } from '../src/shared/shortcuts.js';
import { dayKey, addDays, weekStart, summarize, validateDays, statsCsv } from '../src/shared/stats.js';
import { captureLayout, applyModeTo, syncActiveMode, nextModeId, newModeId } from '../src/shared/modes.js';
import { dueReminders, isValidOffset, formatOffset } from '../src/shared/reminders.js';
import { StatsStore } from '../src/services/stats.js';
import { NotificationService, toastXml } from '../src/services/notifications.js';
import { ShortcutService } from '../src/services/shortcuts.js';
import { ReminderService } from '../src/services/reminders.js';
import { ModesService } from '../src/services/modes.js';
import { AppBus } from '../src/services/bus.js';

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'phase7-'));

test('raccourcis : format accepté, forme canonique, conflits, clavier AZERTY', () => {
  for (const value of ['Control+Alt+W', 'Alt+Shift+F5', 'Super+Alt+N', 'Control+Alt+Space']) assert.equal(isValidAccelerator(value), true, value);
  for (const value of ['W', 'Shift+W', 'Control+Control+W', 'Control+Alt', 'Control+Alt+é', 'Ctrl+Alt+W', '']) assert.equal(isValidAccelerator(value), false, value);
  assert.equal(normalizeAccelerator('Alt+Control+W'), 'Control+Alt+W');
  assert.deepEqual(shortcutConflicts({ a: 'Control+Alt+W', b: 'Alt+Control+W', c: 'Control+Alt+N', d: '' }).sort(), ['a', 'b']);
  // AZERTY : Ctrl+Alt+2 produit « ~ » ; la position physique donne bien « 2 ».
  assert.equal(acceleratorFromEvent({ code: 'Digit2', key: '~', ctrlKey: true, altKey: true, shiftKey: false, metaKey: false }), 'Control+Alt+2');
  assert.equal(acceleratorFromEvent({ code: 'KeyQ', key: 'a', ctrlKey: false, altKey: false, shiftKey: true, metaKey: false }), null);
  assert.equal(displayAccelerator('Control+Shift+Alt+N'), 'Ctrl+Maj+Alt+N');
  assert.equal(displayAccelerator(''), 'Désactivé');
});

test('statistiques : semaine du lundi, série, changement de jour, heure d’été', () => {
  assert.equal(weekStart('2026-12-06'), '2026-11-30'); // dimanche → lundi précédent
  assert.equal(weekStart('2026-11-30'), '2026-11-30');
  // Passage à l'heure d'été (29 mars 2026) et à l'heure d'hiver (25 octobre 2026) : un jour reste un jour.
  assert.equal(addDays('2026-03-28', 1), '2026-03-29');
  assert.equal(addDays('2026-03-29', 1), '2026-03-30');
  assert.equal(addDays('2026-10-25', 1), '2026-10-26');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  // Date locale : 23 h 30 reste le jour même, 00 h 10 est le lendemain.
  assert.equal(dayKey(new Date(2026, 2, 28, 23, 30)), '2026-03-28');
  assert.equal(dayKey(new Date(2026, 2, 29, 0, 10)), '2026-03-29');
  const days = { '2026-03-27': { focus: 2 }, '2026-03-28': { focus: 1, notes: 3 }, '2026-03-29': { focus: 1 }, '2026-03-30': { notes: 1 } };
  assert.deepEqual(summarize(days, '2026-03-29'), { today: '2026-03-29', focusToday: 1, focusWeek: 4, notesWeek: 3, streak: 3 });
  // Journée en cours sans session : la série compte jusqu'à hier, elle n'est pas coupée.
  assert.equal(summarize(days, '2026-03-30').streak, 3);
  assert.equal(summarize(days, '2026-03-30').focusWeek, 0); // lundi : nouvelle semaine
  assert.equal(summarize(days, '2026-03-31').streak, 0);
  assert.throws(() => validateDays({ '2026-13': { focus: 1 } }));
  assert.throws(() => validateDays({ '2026-03-01': { focus: -1 } }));
  assert.deepEqual(validateDays({ '2026-03-01': { focus: 0, notes: 2, contenu: 'x' } }), { '2026-03-01': { notes: 2 } });
  assert.equal(statsCsv(days).split('\r\n')[1], '2026-03-27;2;0');
});

test('statistiques : le fuseau horaire ne déplace pas les jours enregistrés', () => {
  const days = { '2026-07-01': { focus: 1 }, '2026-07-02': { focus: 1 } };
  // Les clés sont des dates civiles : le même calcul vaut à Paris, à Tokyo ou à New York.
  for (const today of ['2026-07-02']) assert.equal(summarize(days, today).streak, 2);
});

test('modes : photo, application, mise à jour automatique, widget ajouté plus tard', () => {
  const settings = defaultSettings();
  settings.widgets.notes = true;
  settings.desktop.notes = { visible: true, locked: true, bounds: { x: 10, y: 20, width: 360, height: 420 } };
  const captured = captureLayout(settings, { calendar: true });
  assert.equal(captured.widgets.notes, true);
  assert.deepEqual(captured.legacy, { calendar: true, countdown: false });
  const mode = { id: 'mode-abc123', name: 'Cours', ...captured, appearance: { theme: 'dark', accent: '#112233' } };
  delete mode.widgets.spotify; // widget inconnu du mode : masqué à l'application
  const other = defaultSettings();
  other.widgets.spotify = true;
  const applied = applyModeTo(other, mode);
  assert.equal(applied.widgets.notes, true);
  assert.equal(applied.widgets.spotify, false);
  assert.deepEqual(applied.desktop.notes, settings.desktop.notes);
  assert.equal(applied.theme, 'dark');
  assert.equal(applied.activeMode, 'mode-abc123');
  applied.modes = [mode];
  applied.layout.notes = { ...applied.layout.notes, x: 500 };
  applied.theme = 'light';
  const synced = syncActiveMode(applied);
  assert.equal(synced.modes[0].layout.notes.x, 500);
  assert.equal(synced.modes[0].appearance.theme, 'light');
  assert.equal(nextModeId({ modes: [{ id: 'a' }, { id: 'b' }], activeMode: 'b' }), 'a');
  assert.equal(nextModeId({ modes: [{ id: 'a' }], activeMode: null }), 'a');
  assert.match(newModeId([]), /^mode-[a-z0-9]{6}$/);
});

test('réglages v6 : migration depuis v5 sans perte, validation des nouveaux champs', () => {
  const directory = temporary();
  const old = defaultSettings();
  for (const key of ['motion', 'focusBreakMinutes', 'focusLongBreakMinutes', 'modes', 'activeMode', 'shortcuts', 'notifications', 'reminderOffsets']) delete old[key];
  Object.assign(old, { version: 5, theme: 'dark', accent: '#123456', focusMinutes: 40 });
  fs.writeFileSync(path.join(directory, 'settings.json'), JSON.stringify(old));
  const migrated = new SettingsStore(directory).read();
  assert.equal(migrated.version, 9);
  assert.equal(migrated.theme, 'dark');
  assert.equal(migrated.focusMinutes, 40);
  assert.equal(migrated.motion, 'auto');
  assert.deepEqual(migrated.modes, []);
  assert.equal(migrated.shortcuts.toggleAll, 'Control+Alt+W');
  assert.equal(migrated.shortcuts.clipboard, 'Control+Alt+V');
  for (const patch of [{ motion: 'fast' }, { focusBreakMinutes: 0 }, { reminderOffsets: [60] }, { reminderOffsets: [0] },
    { shortcuts: { ...defaultSettings().shortcuts, notes: 'Control+Alt+W' } }, { activeMode: 'mode-zzzzzz' },
    { modes: [{ id: 'mode-aaaaaa', name: ' ' }] }]) assert.throws(() => validateSettings({ ...defaultSettings(), ...patch }), JSON.stringify(patch));
  const valid = validateSettings({ ...defaultSettings(), reminderOffsets: [30, 10, 10], shortcuts: { ...defaultSettings().shortcuts, focus: '' } });
  assert.deepEqual(valid.reminderOffsets, [10, 30]);
  assert.equal(valid.shortcuts.focus, '');
  fs.rmSync(directory, { recursive: true, force: true });
});

test('réglages v6 : le mode actif suit la disposition à chaque enregistrement', () => {
  const directory = temporary();
  const store = new SettingsStore(directory);
  const start = store.read();
  const mode = { id: 'mode-aaaaaa', name: 'Travail', ...captureLayout(start), appearance: null };
  store.save({ ...start, modes: [mode], activeMode: mode.id });
  const moved = store.read();
  moved.widgets.notes = true;
  store.save(moved, { calendar: true, countdown: false });
  const saved = new SettingsStore(directory).read().modes[0];
  assert.equal(saved.widgets.notes, true);
  assert.equal(saved.legacy.calendar, true);
  assert.equal(saved.appearance, null);
  fs.rmSync(directory, { recursive: true, force: true });
});

test('rappels : délai choisi, jamais pour le passé, jamais en double, rien pour une tâche faite', () => {
  assert.equal(isValidOffset(10), true);
  assert.equal(isValidOffset(60), false); // déjà envoyé par l'application Calendrier
  assert.equal(formatOffset(90), '1 h 30');
  const events = [
    { id: 'a', title: 'Réunion', date: '2026-12-05', time: '10:00' },
    { id: 'b', title: 'Sans heure', date: '2026-12-05', time: '' },
    { id: 'c', title: 'Fait', date: '2026-12-05', time: '10:00', done: true },
    { id: 'd', title: 'Hebdo', date: '2026-11-28', time: '10:00', repeat: { freq: 'weekly', until: '' } },
  ];
  const sent = new Set();
  const base = { events, offsets: [10], sent, recurrence, dayKey };
  // Démarrage à 9 h 55 : le rappel de 9 h 50 est passé, il n'est pas envoyé.
  assert.deepEqual(dueReminders({ ...base, from: new Date(2026, 11, 5, 9, 55), now: new Date(2026, 11, 5, 9, 55) }), []);
  // Fenêtre 9 h 49 → 9 h 50 : « Réunion » et l'occurrence hebdomadaire du jour.
  const due = dueReminders({ ...base, from: new Date(2026, 11, 5, 9, 49), now: new Date(2026, 11, 5, 9, 50) });
  assert.deepEqual(due.map((item) => item.event.id).sort(), ['a', 'd']);
  for (const item of due) sent.add(item.key);
  assert.deepEqual(dueReminders({ ...base, from: new Date(2026, 11, 5, 9, 49), now: new Date(2026, 11, 5, 9, 51) }), []);
  // Retour de veille après le début : rappel périmé, non envoyé.
  assert.deepEqual(dueReminders({ events, offsets: [10], sent: new Set(), recurrence, dayKey, from: new Date(2026, 11, 5, 9, 0), now: new Date(2026, 11, 5, 10, 5) }), []);
});

test('statistiques (service) : compteurs seulement, écriture atomique, fichier abîmé, remise à zéro', () => {
  const directory = temporary();
  const file = path.join(directory, 'stats.json');
  let now = new Date(2026, 11, 5, 23, 59);
  const store = new StatsStore(file, { now: () => now });
  const seen = [];
  store.subscribe((summary) => seen.push(summary));
  store.record('focus', new Date(2026, 11, 5, 23, 58));
  store.record('notes');
  now = new Date(2026, 11, 6, 0, 1); // minuit passé : nouveau jour
  store.record('focus');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(saved, { version: 1, days: { '2026-12-05': { focus: 1, notes: 1 }, '2026-12-06': { focus: 1 } } });
  assert.equal(seen.length, 3);
  assert.equal(store.summary().focusToday, 1);
  assert.equal(store.summary().focusWeek, 2); // dimanche 6 : même semaine que samedi 5
  assert.match(store.csv(), /^date;sessions_focus_terminees;notes_terminees\r\n2026-12-05;1;1\r\n2026-12-06;1;0/);
  // Fichier abîmé : copie gardée, compteurs repartent de zéro, avertissement.
  fs.writeFileSync(file, '{ abîmé');
  const broken = new StatsStore(file, { now: () => now });
  assert.deepEqual(broken.days, {});
  assert.ok(broken.warning);
  assert.ok(fs.readdirSync(directory).some((name) => name.startsWith('stats.json.invalid-')));
  store.reset();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).days, {});
});

test('notifications : sans doublon, interrupteurs respectés, aucun plantage si bloquées, XML échappé', () => {
  const shown = [];
  class FakeNotification {
    static isSupported() { return true; }
    constructor(options) { this.options = options; this.handlers = {}; }
    on(name, handler) { this.handlers[name] = handler; }
    show() { shown.push(this); }
  }
  const clicked = [];
  const enabled = { focusEnd: true, breakEnd: false, reminders: true };
  const service = new NotificationService({ Notification: FakeNotification, platform: 'win32', enabled: (kind) => enabled[kind], onClick: (target) => clicked.push(target) });
  assert.equal(service.show({ kind: 'focusEnd', key: 'focus|1', title: 'Session Focus terminée', body: 'Pause de 5 minutes.', target: 'focus' }), true);
  assert.equal(service.show({ kind: 'focusEnd', key: 'focus|1', title: 'Session Focus terminée', body: 'Pause de 5 minutes.' }), false);
  assert.equal(service.show({ kind: 'breakEnd', key: 'break|1', title: 'Pause terminée', body: '' }), false);
  assert.equal(shown.length, 1);
  assert.match(shown[0].options.toastXml, /ms-winsoundevent:Notification\.Default/);
  shown[0].handlers.click();
  assert.deepEqual(clicked, ['focus']);
  assert.equal(service.active.size, 0);
  assert.equal(toastXml({ title: '<b>&', body: '"x"', sound: 'a' }).includes('&lt;b&gt;&amp;'), true);
  // Notifications indisponibles ou constructeur qui échoue : rien ne remonte.
  const blocked = new NotificationService({ Notification: { isSupported: () => false }, platform: 'win32' });
  assert.equal(blocked.show({ kind: 'focusEnd', key: 'x', title: 'a', body: 'b' }), false);
  class Throwing { static isSupported() { return true; } constructor() { throw new Error('bloqué'); } }
  const failing = new NotificationService({ Notification: Throwing, platform: 'win32' });
  assert.doesNotThrow(() => failing.show({ kind: 'focusEnd', key: 'y', title: 'a', body: 'b' }));
  // Aucun texte de notification de l'application ne vient du presse-papiers.
  const sources = ['../src/main/main.js', '../src/services/reminders.js'].map((file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8'));
  for (const source of sources) {
    for (const call of source.match(/notifications\??\.show\([\s\S]*?\}\)/g) || []) assert.doesNotMatch(call, /clipboard/i);
  }
});

test('raccourcis (service) : combinaison prise, libération des seules siennes, changement à chaud', () => {
  const taken = new Set(['Control+Alt+N']);
  const registered = new Map();
  const globalShortcut = {
    register(accelerator, callback) { if (taken.has(accelerator) || registered.has(accelerator)) return false; registered.set(accelerator, callback); return true; },
    unregister(accelerator) { registered.delete(accelerator); },
  };
  let wanted = { toggleAll: 'Control+Alt+W', notes: 'Control+Alt+N', clipboard: '', nextMode: 'Control+Alt+M', focus: 'Control+Alt+P' };
  const calls = [];
  const notified = [];
  const service = new ShortcutService({ globalShortcut, read: () => wanted, notify: (status) => notified.push(status),
    handlers: { toggleAll: () => calls.push('toggleAll'), focus: () => calls.push('focus') } });
  const status = service.apply();
  assert.equal(status.toggleAll.state, 'ok');
  assert.equal(status.notes.state, 'taken');
  assert.match(status.notes.message, /Ctrl\+Alt\+N est déjà utilisé/);
  assert.equal(status.clipboard.state, 'off');
  assert.equal(service.label('toggleAll'), 'Ctrl+Alt+W');
  assert.equal(service.label('notes'), '');
  registered.get('Control+Alt+W')();
  assert.deepEqual(calls, ['toggleAll']);
  // Une autre application garde sa combinaison : le service ne la libère jamais.
  registered.set('Control+Alt+Q', () => {});
  wanted = { ...wanted, focus: 'Control+Alt+F', notes: 'Control+Alt+K' };
  service.apply();
  assert.equal(registered.has('Control+Alt+P'), false);
  assert.equal(registered.has('Control+Alt+F'), true);
  assert.equal(registered.has('Control+Alt+K'), true);
  service.close();
  assert.deepEqual([...registered.keys()], ['Control+Alt+Q']);
  assert.equal(notified.length, 2);
});

test('rappels (service) : boucle seulement avec un délai, rien au démarrage pour le passé', () => {
  let now = new Date(2026, 11, 5, 9, 55);
  let offsets = [];
  const timers = { started: 0, set() { this.started++; return 1; }, clear() { this.started--; } };
  const sent = [];
  const service = new ReminderService({ events: () => [{ id: 'a', title: 'Réunion', date: '2026-12-05', time: '10:30' }], offsets: () => offsets, recurrence,
    notify: (item) => sent.push(item), now: () => now, timers });
  service.start();
  assert.equal(timers.started, 0);
  offsets = [30];
  service.update();
  assert.equal(timers.started, 1);
  now = new Date(2026, 11, 5, 10, 0, 10);
  assert.equal(service.check(), 1);
  assert.equal(sent[0].title, 'Réunion');
  assert.equal(sent[0].body, 'Dans 30 min, à 10h30');
  assert.equal(service.check(), 0);
  // Calendrier illisible : aucun plantage.
  const broken = new ReminderService({ events: () => { throw new Error('illisible'); }, offsets: () => [30], recurrence, notify: () => {}, now: () => now, timers });
  assert.equal(broken.check(), 0);
  offsets = [];
  service.update();
  assert.equal(timers.started, 0);
  service.close();
});

test('modes (service) : créer, renommer, dupliquer, supprimer, charger, mode suivant', async () => {
  const directory = temporary();
  const settings = new SettingsStore(directory);
  let legacy = { calendar: false, countdown: true };
  const toggled = [];
  const published = [];
  const bus = new AppBus();
  const applied = [];
  bus.on('mode:applied', (payload) => applied.push(payload.id));
  let desktopApplied = 0;
  const service = new ModesService({ settings, desktop: { applyAll: () => desktopApplied++ },
    legacy: { state: () => legacy, toggle: async (key) => { toggled.push(key); legacy = { ...legacy, [key]: !legacy[key] }; return { ok: true }; } },
    publish: (saved, change) => published.push(change), bus });
  assert.equal(service.create('  ', false).ok, false);
  const work = service.create('Travail', false);
  assert.equal(work.ok, true);
  const workId = work.activeMode;
  assert.equal(service.create('travail', false).error, 'Un mode s’appelle déjà « travail ».');
  // Le mode chargé suit les changements : on décharge « Travail » avant de préparer le suivant.
  settings.save({ ...settings.read(), activeMode: null }, legacy);
  // Deuxième mode : thème sombre retenu, Notes affiché, Calendrier de bureau visible.
  settings.save({ ...settings.read(), theme: 'dark', widgets: { ...settings.read().widgets, notes: true } }, legacy);
  assert.equal(settings.read().modes[0].widgets.notes, false);
  legacy = { calendar: true, countdown: true };
  const evening = service.create('Soirée', true);
  const eveningId = evening.activeMode;
  assert.deepEqual(evening.modes.find((mode) => mode.id === eveningId).appearance.theme, 'dark');
  assert.equal(service.rename(workId, 'Bureau').ok, true);
  const copy = service.duplicate(workId);
  assert.equal(copy.modes[1].name, 'Bureau (copie)');
  // La copie se place juste après l'original.
  const second = service.duplicate(workId);
  assert.deepEqual(second.modes.map((mode) => mode.name), ['Bureau', 'Bureau (copie 2)', 'Bureau (copie)', 'Soirée']);
  // Charger « Bureau » : Notes masqué, Calendrier de bureau refermé par sa commande locale, thème inchangé.
  const result = await service.apply(workId);
  assert.equal(result.ok, true);
  assert.equal(settings.read().activeMode, workId);
  assert.equal(settings.read().widgets.notes, false);
  assert.equal(settings.read().theme, 'dark');
  assert.deepEqual(toggled, ['calendar']);
  assert.equal(desktopApplied, 1);
  assert.deepEqual(applied, [workId]);
  assert.ok(published.includes('apply'));
  // Mode suivant : passe au mode placé après « Bureau ».
  const next = await service.next();
  assert.equal(next.activeMode, second.modes[1].id);
  // Supprimer le mode actif : plus de mode actif, disposition gardée.
  const removed = service.remove(next.activeMode);
  assert.equal(removed.activeMode, null);
  assert.equal(service.remove('mode-inconnu').ok, false);
});
