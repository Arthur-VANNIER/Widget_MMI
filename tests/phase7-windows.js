import { phase7TestHooks as hooks } from '../src/main/main.js';
import { app, BrowserWindow, session, screen } from 'electron';
import { defaultSettings } from '../src/shared/settings.js';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/*
 * Scénario réel de la phase 7 : direction artistique, transitions, modes, statistiques,
 * raccourcis, notifications, note rapide. Lancé par scripts/test-phase7.js (profil de test).
 * Les notifications sont enregistrées par un faux émetteur (rien ne s'affiche à l'écran). Les
 * widgets Calendrier du bureau sont ceux du profil de test (données fictives).
 */
// Test seulement : session Windows verrouillée = fenêtres jugées « cachées », animations figées.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const output = path.resolve('tests/results');
const profile = path.resolve('data/test-profile');
const eventsFile = path.join(profile, 'events.json');
const restore = process.argv.includes('--restore');
const checks = [];
const notes = [];
const errors = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let main;
const evaluate = (code, win = main) => win.webContents.executeJavaScript(code, true);
async function waitFor(test, timeout = 8000) {
  const until = Date.now() + timeout;
  let last;
  while (Date.now() < until) {
    try { if (await test()) return; } catch (error) { last = error; }
    await delay(60);
  }
  throw new Error('Délai dépassé : ' + String(test) + (last ? ' / ' + last.message : ''));
}
const pass = (label) => checks.push(label);
const note = (label) => notes.push(label);
const api = (call, win = main) => evaluate(`window.widgetsApi.${call}`, win);
const settingsNow = () => api('getSettings().then(r => r.value)');
const click = (selector, win = main) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error('absent : ' + ${JSON.stringify(selector)}); e.click(); return true; })()`, win);
const exists = (selector, win = main) => evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, win);
const text = (selector, win = main) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`, win);
const findWindow = (title) => BrowserWindow.getAllWindows().find((win) => !win.isDestroyed() && win !== main && win.getTitle() === title);
const watchErrors = (win) => win.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });
async function capture(name, win = main, selector = null) {
  await delay(260);
  let rect;
  if (selector) rect = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`, win);
  fs.writeFileSync(path.join(output, name), (await win.webContents.capturePage(rect)).toPNG());
}
async function reload() {
  await new Promise((resolve) => { main.webContents.once('did-finish-load', resolve); main.webContents.reload(); });
  await waitFor(() => evaluate('document.querySelector("#save-status").textContent.startsWith("Paramètres enregistrés")'));
}
async function openTab(id) {
  await evaluate(`(() => { const d = document.querySelector('#settings-dialog'); if (!d.open) document.querySelector('#open-settings').click(); document.querySelector('#tab-${id}').click(); })()`);
  await waitFor(() => evaluate(`!document.querySelector('#panel-${id}').hidden`));
}
const closeSettings = () => evaluate('document.querySelector("#settings-dialog").close()');
// Total enregistré (tous jours confondus) : indépendant de l'heure à laquelle le test tourne.
const recorded = (kind) => Object.values(JSON.parse(fs.readFileSync(path.join(profile, 'stats.json'), 'utf8')).days).reduce((sum, day) => sum + (day[kind] || 0), 0);
const statsValues = () => evaluate(`Array.from(document.querySelectorAll('[data-widget=stats] .stats-value'), (e) => e.textContent)`);
const motionDurations = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return e ? e.getAnimations().map((a) => a.effect.getTiming().duration) : null; })()`);
async function emulateReducedMotion(reduce) {
  if (!main.webContents.debugger.isAttached()) main.webContents.debugger.attach('1.3');
  await main.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
}

// ---------------------------------------------------------------------------------------------
async function setup() {
  // Départ propre : aucun mode, statistiques à zéro, aucun widget de bureau, réglages par défaut.
  for (const mode of (await api('getModes()')).modes) await api(`deleteMode(${JSON.stringify(mode.id)})`);
  await api('resetStats()');
  const desktop = await api('getDesktopState()');
  for (const id of ['focus', 'system', 'notes', 'clipboard', 'spotify', 'stats', 'calendar', 'countdown']) if (desktop[id]) await api(`toggleDesktop(${JSON.stringify(id)})`);
  const settings = defaultSettings();
  for (const id of Object.keys(settings.widgets)) settings.widgets[id] = ['focus', 'notes', 'stats'].includes(id);
  settings.layout.focus = { x: 0, y: 0, width: 420, height: 440, order: 0, locked: false };
  settings.layout.notes = { x: 440, y: 0, width: 360, height: 440, order: 1, locked: false };
  settings.layout.stats = { x: 820, y: 0, width: 340, height: 230, order: 2, locked: false };
  assert.equal((await api(`saveSettings(${JSON.stringify(settings)})`)).ok, true);
  await api('controlFocus("reset")');
  await api('setFocusDuration(25)');
  // Brouillon vidé pour partir d'un état connu.
  const state = await api('getNotes()');
  if (state.draft.title || state.draft.text) await api(`finishDraft(${JSON.stringify({ title: state.draft.title, text: state.draft.text })}, ${state.draft.revision})`);
  await api('resetStats()');
  hooks.notifications.length = 0;
  await emulateReducedMotion(false);
  await reload();
}

async function artDirection() {
  assert.equal(await evaluate(`document.fonts.check('600 14px "Instrument Sans"')`), true);
  await evaluate('document.fonts.ready.then(() => true)');
  const family = await evaluate(`getComputedStyle(document.body).fontFamily`);
  assert.match(family, /^"?Instrument Sans/);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.widget-card')).borderTopLeftRadius`), '4px');
  assert.equal(await exists('[data-widget=focus] .meter.focus-meter'), true);
  assert.equal(await text('[data-widget=focus] .focus-phase'), 'Session de travail');
  pass('Direction « Instrument » : police locale Instrument Sans, coins de 4 px, échelle graduée');
  await capture('phase7-accueil-clair.png');
}

async function transitions() {
  const tokens = await evaluate(`(() => { const s = getComputedStyle(document.documentElement); return ['enter', 'exit', 'move', 'fade', 'progress', 'hover'].map((k) => s.getPropertyValue('--motion-' + k).trim()); })()`);
  assert.deepEqual(tokens, ['160ms', '120ms', '200ms', '180ms', '200ms', '120ms']);
  assert.equal(await evaluate('document.documentElement.dataset.motion'), 'on');
  pass('Durées des transitions : 160 / 120 / 200 / 180 ms, actives par défaut');

  // Les widgets déjà affichés ne sont jamais recréés : aucun clignotement, état conservé.
  await evaluate(`document.querySelector('[data-widget=focus]').__phase7 = 1; document.querySelector('[data-widget=notes]').__phase7 = 1;`);
  await openTab('widgets');
  await click('input[role=switch][aria-label="Presse-papiers"]');
  assert.deepEqual(await motionDurations('[data-widget=clipboard]'), [160]);
  assert.equal(await evaluate(`document.querySelector('[data-widget=focus]').__phase7 === 1 && document.querySelector('[data-widget=notes]').__phase7 === 1`), true);
  assert.equal(await evaluate(`document.querySelector('[data-widget=focus]').getAnimations().length`), 0);
  await delay(250);
  await click('input[role=switch][aria-label="Presse-papiers"]');
  assert.equal(await exists('.managed-card[data-widget=clipboard]'), false);
  assert.deepEqual(await motionDurations('.leaving-card'), [120]);
  await waitFor(async () => !(await exists('.leaving-card')), 1000);
  pass('Apparition 160 ms et disparition 120 ms ; les autres widgets ne sont ni recréés ni animés');

  await openTab('appearance');
  await click('#motion-options .theme-option:nth-child(3)');
  await waitFor(() => evaluate('document.documentElement.dataset.motion === "off"'));
  await openTab('widgets');
  await click('input[role=switch][aria-label="Presse-papiers"]');
  assert.deepEqual(await motionDurations('[data-widget=clipboard]'), []);
  await click('input[role=switch][aria-label="Presse-papiers"]');
  assert.equal(await exists('.leaving-card'), false);
  pass('Réglage « Jamais » : aucune animation, apparition et retrait immédiats');

  await openTab('appearance');
  await click('#motion-options .theme-option:nth-child(1)');
  await emulateReducedMotion(true);
  await waitFor(() => evaluate('document.documentElement.dataset.motion === "off"'));
  pass('« Comme Windows » + animations réduites dans Windows : transitions coupées');
  await click('#motion-options .theme-option:nth-child(2)');
  await waitFor(() => evaluate('document.documentElement.dataset.motion === "on"'));
  pass('« Toujours » : transitions gardées même si Windows les réduit');
  await click('#motion-options .theme-option:nth-child(1)');
  await emulateReducedMotion(false);
  await waitFor(() => evaluate('document.documentElement.dataset.motion === "on"'));
  assert.equal((await settingsNow()).motion, 'auto');
  await closeSettings();
}

async function modes() {
  assert.equal(await text('#mode-current'), 'Aucun');
  await click('#mode-switch');
  await waitFor(() => evaluate('document.querySelector("#mode-menu").matches(":popover-open")'));
  assert.equal(await text('#mode-menu .mode-empty'), 'Aucun mode enregistré.');
  await capture('phase7-menu-modes-vide.png');
  await evaluate('document.querySelector("#mode-menu").hidePopover()');

  // État à préserver pendant les changements de mode : session Focus en cours et brouillon.
  await api('controlFocus("start")');
  await evaluate(`(() => { const t = document.querySelector('[data-widget=notes] .notes-compose .note-text'); t.value = 'Brouillon pendant les modes'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await waitFor(async () => (await api('getNotes()')).draft.text === 'Brouillon pendant les modes');

  // Mode « Travail » : disposition actuelle, sans thème.
  await openTab('modes');
  await evaluate(`(() => { const i = document.querySelector('#mode-name'); i.value = 'Travail'; })()`);
  await click('.mode-create .button');
  await waitFor(async () => (await text('#mode-current')) === 'Travail');
  // Le mode chargé suit les changements : Statistiques retirée, puis remise.
  await openTab('widgets');
  await click('input[role=switch][aria-label="Statistiques"]');
  await waitFor(async () => (await api('getModes()')).modes[0].widgets.stats === false);
  pass('Mode créé depuis la disposition actuelle ; le mode chargé suit les changements');

  // Mode « Soirée » : thème sombre retenu, Statistiques affichée aussi sur le bureau, Calendrier de bureau (profil de test).
  await openTab('appearance');
  await click('#panel-appearance .theme-option:nth-child(2)');
  await waitFor(() => evaluate('document.documentElement.dataset.theme === "dark"'));
  await openTab('widgets');
  await click('input[role=switch][aria-label="Statistiques"]');
  await api('toggleDesktop("stats")');
  await waitFor(() => Boolean(findWindow('Statistiques')));
  await api('toggleDesktop("calendar")');
  await openTab('modes');
  // Décharger « Travail » serait sinon modifier « Travail » : on enregistre directement un nouveau mode.
  assert.equal((await api('getModes()')).activeMode !== null, true);
  await evaluate(`(() => { document.querySelector('#mode-name').value = 'Soirée'; document.querySelector('#mode-appearance').checked = true; })()`);
  await click('.mode-create .button');
  await waitFor(async () => (await text('#mode-current')) === 'Soirée');
  let list = await api('getModes()');
  const work = list.modes.find((mode) => mode.name === 'Travail');
  const evening = list.modes.find((mode) => mode.name === 'Soirée');
  // « Travail » a suivi les changements faits pendant qu'il était chargé (thème non retenu).
  assert.equal(work.appearance, null);
  assert.equal(evening.appearance.theme, 'dark');
  assert.equal(evening.desktop.stats.visible, true);
  assert.equal(evening.legacy.calendar, true);
  await capture('phase7-parametres-modes-sombre.png', main, '#settings-dialog');
  await closeSettings();

  // Remettre « Travail » sans Statistiques ni bureau, pour avoir deux dispositions différentes.
  await api(`applyMode(${JSON.stringify(work.id)})`);
  await waitFor(async () => (await text('#mode-current')) === 'Travail');
  await openTab('widgets');
  await click('input[role=switch][aria-label="Statistiques"]');
  await api('toggleDesktop("stats")');
  await api('toggleDesktop("calendar")');
  await closeSettings();
  await waitFor(async () => { const mode = (await api('getModes()')).modes.find((m) => m.id === work.id); return mode.widgets.stats === false && mode.desktop.stats.visible === false && mode.legacy.calendar === false; });

  // Charger « Soirée » par le menu de l'en-tête.
  await evaluate(`document.querySelector('[data-widget=notes]').__phase7 = 1`);
  const focusBefore = await api('getFocus()');
  await click('#mode-switch');
  await waitFor(() => evaluate('document.querySelector("#mode-menu").matches(":popover-open")'));
  await capture('phase7-menu-modes.png');
  await evaluate(`Array.from(document.querySelectorAll('#mode-menu [role=menuitemradio]')).find((b) => b.textContent.includes('Soirée')).click()`);
  await waitFor(async () => (await text('#mode-current')) === 'Soirée');
  await waitFor(() => exists('.managed-card[data-widget=stats]'));
  await waitFor(() => Boolean(findWindow('Statistiques')));
  assert.equal((await api('getDesktopState()')).calendar, true);
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'dark');
  const focusAfter = await api('getFocus()');
  assert.equal(focusAfter.status, 'running');
  assert.ok(focusAfter.remaining <= focusBefore.remaining);
  assert.equal(await evaluate(`document.querySelector('[data-widget=notes]').__phase7`), 1);
  assert.equal(await evaluate(`document.querySelector('[data-widget=notes] .notes-compose .note-text').value`), 'Brouillon pendant les modes');
  pass('Menu de l’en-tête : mode chargé, widgets, bureau et Calendrier de bureau suivent ; Focus et brouillon intacts');
  await capture('phase7-mode-soiree.png');

  // Mode suivant (même action que Ctrl+Alt+M) : retour à « Travail », thème sombre conservé (non retenu par Travail).
  const next = await hooks.nextMode();
  assert.equal(next.ok, true);
  await waitFor(async () => (await text('#mode-current')) === 'Travail');
  await waitFor(async () => !(await exists('.managed-card[data-widget=stats]')));
  await waitFor(() => !findWindow('Statistiques'));
  assert.equal((await api('getDesktopState()')).calendar, false);
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'dark');
  assert.equal((await api('getFocus()')).status, 'running');
  pass('Mode suivant : disposition et bureau rechargés, thème gardé quand le mode ne le retient pas');

  // Renommer, dupliquer, supprimer (deux clics) depuis les paramètres.
  await openTab('modes');
  await evaluate(`document.querySelector('.mode-row[data-mode="${work.id}"] [aria-label="Renommer Travail"]').click()`);
  await waitFor(() => exists(`.mode-row[data-mode="${work.id}"] input.text-input`));
  await evaluate(`(() => { const i = document.querySelector('.mode-row[data-mode="${work.id}"] input.text-input'); i.value = 'Journée'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
  await waitFor(async () => (await text('#mode-current')) === 'Journée');
  await evaluate(`document.querySelector('.mode-row[data-mode="${work.id}"] [aria-label="Dupliquer Journée"]').click()`);
  await waitFor(async () => (await api('getModes()')).modes.some((m) => m.name === 'Journée (copie)'));
  list = await api('getModes()');
  assert.deepEqual(list.modes.map((m) => m.name), ['Journée', 'Journée (copie)', 'Soirée']);
  const copy = list.modes[1];
  const remove = `.mode-row[data-mode="${copy.id}"] .button.danger`;
  await click(remove);
  assert.equal(await text(remove), 'Confirmer');
  assert.equal((await api('getModes()')).modes.length, 3);
  await click(remove);
  await waitFor(async () => (await api('getModes()')).modes.length === 2);
  pass('Renommer, dupliquer (placé après l’original) et supprimer avec confirmation');
  await closeSettings();
  await api('controlFocus("reset")');
}

async function statistics() {
  await api(`applyMode(${JSON.stringify((await api('getModes()')).modes.find((m) => m.name === 'Soirée').id)})`);
  await waitFor(() => exists('.managed-card[data-widget=stats]'));
  await api('resetStats()');
  await waitFor(async () => JSON.stringify(await statsValues()) === '["0","0","0","0"]');
  hooks.notifications.length = 0;

  // Note terminée depuis le widget Notes : comptée, jamais son texte.
  await evaluate(`(() => { const t = document.querySelector('[data-widget=notes] .notes-compose .note-text'); t.value = 'Texte secret fictif 4242'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await waitFor(async () => (await api('getNotes()')).draft.text === 'Texte secret fictif 4242');
  await click('[data-widget=notes] .notes-finish');
  await waitFor(() => recorded('notes') === 1);

  // Session Focus menée à son terme (horloge avancée de 25 min).
  await api('controlFocus("start")');
  let state = hooks.advanceClock(25 * 60000 + 500);
  assert.equal(state.phase, 'break');
  assert.equal(state.status, 'running');
  await waitFor(() => recorded('focus') === 1);
  assert.equal(hooks.notifications.length, 1);
  assert.equal(hooks.notifications[0].options.title, 'Session Focus terminée');
  assert.match(hooks.notifications[0].options.toastXml, /Pause de 5 minutes\..*Notification\.Default/);
  pass('Session terminée : comptée, notification « Session Focus terminée » avec le son Windows, pause démarrée seule');
  await capture('phase7-focus-pause.png', main, '[data-widget=focus]');

  state = hooks.advanceClock(5 * 60000 + 500);
  assert.equal(state.phase, 'work');
  assert.equal(state.status, 'idle');
  assert.equal(hooks.notifications.length, 2);
  assert.equal(hooks.notifications[1].options.title, 'Pause terminée');
  assert.match(hooks.notifications[1].options.toastXml, /Notification\.IM/);
  hooks.advanceClock(1000);
  assert.equal(hooks.notifications.length, 2);
  pass('Fin de pause notifiée une seule fois ; la session suivante attend un clic');

  // Retour de veille : session finie il y a 10 minutes → comptée, sans notification ni son.
  await api('controlFocus("start")');
  hooks.advanceClock(35 * 60000);
  await waitFor(() => recorded('focus') === 2);
  assert.equal(hooks.notifications.length, 2);
  pass('Après une veille : session comptée, aucune notification en retard');

  // Interrupteur coupé : aucune notification.
  const settings = await settingsNow();
  assert.equal((await api(`saveSettings(${JSON.stringify({ ...settings, notifications: { ...settings.notifications, focusEnd: false } })})`)).ok, true);
  await api('controlFocus("start")');
  hooks.advanceClock(25 * 60000 + 500);
  await waitFor(() => recorded('focus') === 3);
  assert.equal(hooks.notifications.length, 2);
  await api('controlFocus("reset")');
  const restored = await settingsNow();
  await api(`saveSettings(${JSON.stringify({ ...restored, notifications: { ...restored.notifications, focusEnd: true } })})`);
  pass('Notification de fin de session désactivable');

  // Le widget affiche exactement le résumé calculé par le processus principal.
  const summary = await api('getStats()');
  assert.equal(summary.notesWeek + summary.focusWeek >= 1, true);
  await waitFor(async () => JSON.stringify(await statsValues()) === JSON.stringify([summary.focusToday, summary.focusWeek, summary.streak, summary.notesWeek].map(String)));
  for (const item of hooks.notifications) assert.doesNotMatch(item.options.toastXml, /4242|secret/i);
  const file = fs.readFileSync(path.join(profile, 'stats.json'), 'utf8');
  assert.doesNotMatch(file, /4242|secret|Brouillon/i);
  assert.equal(recorded('focus'), 3);
  pass('Statistiques : 3 sessions et 1 note comptées, widget conforme au résumé ; fichier sans aucun texte');
  await capture('phase7-statistiques.png', main, '[data-widget=stats]');

  // Clic sur une notification : la fenêtre revient.
  main.hide();
  hooks.clickNotification(0);
  await waitFor(() => main.isVisible());
  pass('Clic sur une notification : fenêtre de widget_MMI ramenée');

  // Remise à zéro en deux clics depuis les paramètres.
  await openTab('privacy');
  const reset = '#panel-privacy .button.danger';
  await click(reset);
  assert.equal(await text(reset), 'Confirmer l’effacement');
  await click(reset);
  await waitFor(async () => JSON.stringify(await statsValues()) === '["0","0","0","0"]');
  pass('Statistiques effacées après confirmation');
  await closeSettings();
}

async function reminders() {
  const backup = fs.existsSync(eventsFile) ? fs.readFileSync(eventsFile) : null;
  try {
    fs.writeFileSync(eventsFile, JSON.stringify([
      { id: 'phase7-a', title: 'Réunion fictive', date: '2026-12-31', time: '10:00', importance: 3, tags: [] },
      { id: 'phase7-b', title: 'Fictive faite', date: '2026-12-31', time: '10:00', done: true, importance: 3, tags: [] },
    ]));
    const settings = await settingsNow();
    assert.equal((await api(`saveSettings(${JSON.stringify({ ...settings, reminderOffsets: [15] })})`)).ok, true);
    hooks.notifications.length = 0;
    // Démarrage à 9 h 50 : le rappel de 9 h 45 est passé, il n'est pas envoyé.
    hooks.startReminders(new Date(2026, 11, 31, 9, 50));
    assert.equal(hooks.checkReminders(new Date(2026, 11, 31, 9, 50, 30)), 0);
    hooks.startReminders(new Date(2026, 11, 31, 9, 44, 50));
    assert.equal(hooks.checkReminders(new Date(2026, 11, 31, 9, 45, 10)), 1);
    assert.equal(hooks.checkReminders(new Date(2026, 11, 31, 9, 45, 30)), 0);
    assert.equal(hooks.notifications.length, 1);
    assert.match(hooks.notifications[0].options.toastXml, /Réunion fictive.*Dans 15 min, à 10h00.*Notification\.Reminder/);
    pass('Rappel du Calendrier : délai choisi, rien pour le passé ni pour une tâche faite, jamais en double');
    // 60 min refusé dans les paramètres (déjà envoyé par le Calendrier).
    await openTab('notifications');
    await evaluate(`(() => { document.querySelector('#offset-hours').value = 1; document.querySelector('#offset-minutes').value = 0; })()`);
    await click('#panel-notifications .number-row .button');
    assert.match(await text('#panel-notifications .settings-error'), /déjà 1 h avant/);
    await capture('phase7-parametres-notifications.png', main, '#settings-dialog');
    await closeSettings();
    const after = await settingsNow();
    await api(`saveSettings(${JSON.stringify({ ...after, reminderOffsets: [] })})`);
    pass('Délai de 1 h refusé : le Calendrier l’envoie déjà');
  } finally {
    if (backup) fs.writeFileSync(eventsFile, backup); else fs.rmSync(eventsFile, { force: true });
  }
}

async function shortcuts() {
  const status = hooks.shortcutStatus();
  for (const id of ['toggleAll', 'notes', 'clipboard', 'nextMode', 'focus']) {
    if (status[id].state !== 'ok') note(`Raccourci ${status[id].accelerator} non enregistré par le test (${status[id].state}) : probablement gardé par l’application réelle ouverte.`);
  }
  await openTab('shortcuts');
  assert.equal(await evaluate(`document.querySelectorAll('#panel-shortcuts .shortcut-row').length`), 5);
  assert.equal(await text('#panel-shortcuts .shortcut-row:nth-of-type(1) .shortcut-key'), 'Ctrl+Alt+W');
  // Conflit interne : Ctrl+Alt+W demandé pour la note rapide.
  const record = (index, code) => evaluate(`(() => { const k = document.querySelectorAll('#panel-shortcuts .shortcut-key')[${index}]; k.click(); k.dispatchEvent(new KeyboardEvent('keydown', { code: '${code}', key: 'x', ctrlKey: true, altKey: true, bubbles: true, cancelable: true })); })()`);
  await record(1, 'KeyW');
  assert.match(await text('#panel-shortcuts .settings-error'), /sert déjà à « Afficher ou masquer tous les widgets »/);
  assert.equal((await settingsNow()).shortcuts.notes, 'Control+Alt+N');
  pass('Raccourci déjà utilisé dans l’application : refusé avec un message clair');

  // Combinaison gardée par un AUTRE processus (comme une autre application).
  const holderEnv = { ...process.env };
  delete holderEnv.ELECTRON_RUN_AS_NODE;
  delete holderEnv.WIDGET_WINDOWS_TEST;
  const holder = spawn(process.execPath, [path.resolve('tests/shortcut-holder.cjs'), 'Control+Alt+F9'], { windowsHide: true, env: holderEnv });
  try {
    let printed = '';
    const held = await new Promise((resolve) => {
      holder.stdout.on('data', (data) => { printed += data; const word = printed.match(/held|refused/); if (word) resolve(word[0]); });
      setTimeout(() => resolve('timeout'), 8000);
    });
    assert.equal(held, 'held');
    await record(4, 'F9');
    await waitFor(async () => (await settingsNow()).shortcuts.focus === 'Control+Alt+F9');
    await waitFor(() => hooks.shortcutStatus().focus.state === 'taken');
    await waitFor(() => exists('#panel-shortcuts .shortcut-key.is-taken'));
    assert.match(await text('#panel-shortcuts .shortcut-row:nth-of-type(5) .shortcut-error'), /Ctrl\+Alt\+F9 est déjà utilisé par une autre application/);
    await capture('phase7-parametres-raccourcis.png', main, '#settings-dialog');
    pass('Combinaison prise par une autre application : signalée, l’application continue');
  } finally { holder.kill(); }
  await new Promise((resolve) => holder.once('exit', resolve).once('error', resolve));
  await evaluate(`Array.from(document.querySelectorAll('#panel-shortcuts .shortcut-row'))[4].querySelector('[title="Ctrl+Alt+P"]').click()`);
  await waitFor(async () => (await settingsNow()).shortcuts.focus === 'Control+Alt+P');
  // Désactiver puis rétablir.
  await evaluate(`Array.from(document.querySelectorAll('#panel-shortcuts .shortcut-row'))[2].querySelector('.button.quiet').click()`);
  await waitFor(async () => (await settingsNow()).shortcuts.clipboard === '');
  await waitFor(() => hooks.shortcutStatus().clipboard.state === 'off');
  assert.equal(await text('#panel-shortcuts .shortcut-row:nth-of-type(3) .shortcut-key'), 'Désactivé');
  await evaluate(`Array.from(document.querySelectorAll('#panel-shortcuts .shortcut-row'))[2].querySelector('[title="Ctrl+Alt+V"]').click()`);
  await waitFor(async () => (await settingsNow()).shortcuts.clipboard === 'Control+Alt+V');
  pass('Raccourci désactivé puis rétabli, sans redémarrer');
  await closeSettings();
}

async function quickNote() {
  // Sans brouillon : saisie directe, Ctrl+Entrée range la note et ferme la fenêtre.
  const before = (await api('getNotes()')).notes.length;
  hooks.openQuickNote();
  await waitFor(() => Boolean(hooks.quickNoteWindow()));
  const quick = hooks.quickNoteWindow();
  watchErrors(quick);
  await waitFor(() => evaluate('!document.querySelector("#quick-editor").hidden', quick));
  assert.equal(quick.isAlwaysOnTop(), true);
  assert.equal(await evaluate('document.activeElement?.id', quick), 'quick-text');
  await capture('phase7-note-rapide.png', quick);
  await evaluate(`(() => { const t = document.querySelector('#quick-text'); t.value = 'Note rapide fictive'; t.dispatchEvent(new Event('input', { bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })); })()`, quick);
  await waitFor(() => !hooks.quickNoteWindow());
  await waitFor(async () => (await api('getNotes()')).notes.length === before + 1);
  pass('Note rapide (Ctrl+Alt+N) : fenêtre au premier plan, curseur dans le texte, Ctrl+Entrée range la note');

  // Avec brouillon : choix « Continuer » / « Nouvelle note ».
  const draft = await api('getNotes()');
  await api(`saveDraft(${JSON.stringify({ title: '', text: 'Brouillon déjà commencé' })})`);
  hooks.openQuickNote();
  await waitFor(() => Boolean(hooks.quickNoteWindow()));
  let win = hooks.quickNoteWindow();
  await waitFor(() => evaluate('!document.querySelector("#quick-choice").hidden', win));
  assert.equal(await text('#quick-preview', win), 'Brouillon déjà commencé');
  await capture('phase7-note-rapide-choix.png', win);
  await click('#quick-continue', win);
  assert.equal(await evaluate('document.querySelector("#quick-text").value', win), 'Brouillon déjà commencé');
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`, win);
  await waitFor(() => !hooks.quickNoteWindow());
  assert.equal((await api('getNotes()')).draft.text, 'Brouillon déjà commencé');
  pass('Brouillon en cours : « Continuer » le reprend ; Échap ferme sans rien perdre');

  hooks.openQuickNote();
  await waitFor(() => Boolean(hooks.quickNoteWindow()));
  win = hooks.quickNoteWindow();
  await waitFor(() => evaluate('!document.querySelector("#quick-choice").hidden', win));
  await click('#quick-new', win);
  await waitFor(() => evaluate('!document.querySelector("#quick-editor").hidden && document.querySelector("#quick-text").value === ""', win));
  const after = await api('getNotes()');
  assert.equal(after.notes.length, draft.notes.length + 1);
  assert.equal(after.notes[0].text, 'Brouillon déjà commencé');
  assert.equal(after.draft.text, '');
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`, win);
  await waitFor(() => !hooks.quickNoteWindow());
  pass('« Nouvelle note » range d’abord le brouillon, puis ouvre une page vide');
}

async function captures() {
  for (const theme of ['light', 'dark']) {
    const settings = await settingsNow();
    await api(`saveSettings(${JSON.stringify({ ...settings, theme })})`);
    await reload();
    await capture(`phase7-accueil-${theme === 'dark' ? 'sombre' : 'clair-final'}.png`);
    for (const tab of ['modes', 'shortcuts', 'privacy']) {
      await openTab(tab);
      await capture(`phase7-parametres-${tab}-${theme === 'dark' ? 'sombre' : 'clair'}.png`, main, '#settings-dialog');
    }
    await closeSettings();
    const desk = findWindow('Statistiques');
    if (desk) await capture(`phase7-bureau-statistiques-${theme === 'dark' ? 'sombre' : 'clair'}.png`, desk);
  }
  pass('Captures clair et sombre : accueil, paramètres (modes, raccourcis, confidentialité), Statistiques sur le bureau');
}

async function restored() {
  const list = await api('getModes()');
  assert.deepEqual(list.modes.map((m) => m.name), ['Journée', 'Soirée']);
  const active = list.modes.find((m) => m.id === list.activeMode);
  assert.equal(await text('#mode-current'), active.name);
  assert.equal(await exists('.managed-card[data-widget=stats]'), Boolean(active.widgets.stats));
  assert.equal(Boolean(findWindow('Statistiques')), Boolean(active.desktop.stats?.visible));
  const status = hooks.shortcutStatus();
  assert.deepEqual(Object.keys(status).sort(), ['clipboard', 'focus', 'nextMode', 'notes', 'toggleAll']);
  assert.equal((await settingsNow()).version, 8);
  pass('Après relancement : modes, mode chargé, Statistiques du bureau et raccourcis retrouvés');
  // Nettoyage : le profil de test repart sans mode et sans widget de bureau.
  for (const mode of list.modes) await api(`deleteMode(${JSON.stringify(mode.id)})`);
  if ((await api('getDesktopState()')).stats) await api('toggleDesktop("stats")');
  const settings = await settingsNow();
  await api(`saveSettings(${JSON.stringify({ ...settings, theme: 'light' })})`);
}

app.whenReady().then(async () => {
  fs.mkdirSync(output, { recursive: true });
  const report = path.join(output, restore ? 'phase7-restore.json' : 'phase7.json');
  try {
    assert.equal(process.env.WIDGET_WINDOWS_TEST, '1');
    assert.ok(hooks, 'Accroches de test disponibles');
    session.defaultSession.enableNetworkEmulation({ offline: true });
    main = BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'widget_MMI');
    watchErrors(main);
    main.setContentSize(1280, 900);
    await waitFor(() => evaluate('Boolean(window.widgetsApi)'));
    await waitFor(() => evaluate('document.querySelector("#save-status").textContent.startsWith("Paramètres enregistrés")'));
    if (restore) {
      await restored();
    } else {
      await setup();
      await artDirection();
      await transitions();
      await modes();
      await statistics();
      await reminders();
      await shortcuts();
      await quickNote();
      await captures();
      if (screen.getAllDisplays().length < 2) note('Un seul écran branché : placement multi-écran NON VÉRIFIÉ.');
    }
    assert.deepEqual(errors, [], 'Aucune erreur JavaScript ou CSP');
    pass('Aucune erreur JavaScript ou CSP');
    fs.writeFileSync(report, JSON.stringify({ ok: true, checks, notes, errors }, null, 2));
    app.exit(0);
  } catch (error) {
    fs.writeFileSync(report, JSON.stringify({ ok: false, checks, notes, errors, error: error.stack }, null, 2));
    app.exit(1);
  }
});
