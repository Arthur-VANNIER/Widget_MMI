import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trayTemplate, todayIso } from '../src/main/tray-menu.js';
import { ACCENT_COLORS, NOTE_COLORS, NOTE_COLOR_CHOICES } from '../src/shared/colors.js';

const state = (extra = {}) => ({ shortcutLabel: () => '', modes: [], activeMode: null, calendar: true, countdown: false, calendarLocked: false, clipboardPaused: false, ...extra });

test('menu de l\'icône : modes cochés, raccourcis affichés, actions appelées', () => {
  const calls = [];
  const actions = new Proxy({}, { get: (_, name) => (...args) => calls.push([name, ...args]) });
  const items = trayTemplate(state({ shortcutLabel: (id) => (id === 'notes' ? 'Ctrl+Alt+N' : ''), modes: [{ id: 'a', name: 'Cours & TD' }], activeMode: 'a' }), actions);
  assert.equal(items[1].label, 'Nouvelle note rapide\tCtrl+Alt+N');
  const modes = items.find((item) => item.label === 'Modes').submenu;
  assert.deepEqual([modes[0].label, modes[0].checked], ['Cours && TD', true]);
  modes[0].click();
  items.find((item) => item.label?.startsWith('Afficher sur le bureau : Compte')).click({ checked: true });
  assert.deepEqual(calls, [['applyMode', 'a'], ['showCalendar', 'countdown', true]]);
  assert.equal(trayTemplate(state(), actions).find((item) => item.label === 'Modes').submenu[0].enabled, false);
});

test('date du jour au format AAAA-MM-JJ', () => {
  assert.equal(todayIso(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});

test('couleurs : les notes utilisent les teintes de l\'accentuation', () => {
  const accents = ACCENT_COLORS.map(([, value]) => value);
  assert.equal(NOTE_COLORS[0], null);
  assert.ok(NOTE_COLORS.slice(1).every((value) => accents.includes(value)));
  assert.equal(NOTE_COLORS.length, NOTE_COLOR_CHOICES.length);
});
