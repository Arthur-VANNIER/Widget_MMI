import { phase7TestHooks as hooks, calendarTestHooks as calendar } from '../src/main/main.js';
import { app, BrowserWindow, session, screen } from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/*
 * Scénario réel du Calendrier intégré (lancé par scripts/test-calendar.js, profil de test).
 * Les données viennent d'une fausse ancienne application (événements fictifs). Les notifications
 * sont enregistrées par un faux émetteur : rien ne s'affiche à l'écran.
 */
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const output = path.resolve('tests/results');
const profile = path.resolve('data/test-profile');
const legacy = path.resolve('tests/results/calendar-legacy/calendrier+compte_a_rebours');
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
const api = (call, win = main) => evaluate(`window.widgetsApi.${call}`, win);
const settingsNow = () => api('getSettings().then(r => r.value)');
const click = (selector, win) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error('absent : ' + ${JSON.stringify(selector)}); e.click(); return true; })()`, win);
const text = (selector, win) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`, win);
const watched = new WeakSet();
const watchErrors = (win) => {
  if (watched.has(win)) return;
  watched.add(win);
  win.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(`${win.getTitle()} : ${event.message}`); });
};
const desk = (name) => calendar.desktop().windows.get(name);
const stored = () => JSON.parse(fs.readFileSync(path.join(profile, 'calendar.json'), 'utf8'));
const readEvents = () => JSON.parse(fs.readFileSync(path.join(profile, 'events.json'), 'utf8'));
async function ready(name) {
  await waitFor(() => desk(name) && !desk(name).webContents.isLoading() && desk(name).isVisible(), 10000);
  watchErrors(desk(name));
  await waitFor(() => evaluate('document.readyState === "complete" && Boolean(window.api)', desk(name)));
  return desk(name);
}
async function capture(name, win) {
  await delay(300);
  fs.writeFileSync(path.join(output, name), (await win.webContents.capturePage()).toPNG());
}
const near = (a, b, tolerance = 2) => Math.abs(a - b) <= tolerance;
// Windows arrondit la taille d'une fenêtre sans cadre à l'échelle d'affichage : quelques pixels d'écart.
const assertBounds = (win, expected, tolerance = 4) => { const b = win.getContentBounds(); assert.ok(Object.keys(expected).every((key) => near(b[key], expected[key], tolerance)), JSON.stringify({ expected, actual: b })); };

// ---------------------------------------------------------------------------------------------
async function migration() {
  const original = JSON.parse(fs.readFileSync(path.join(legacy, 'data/events.json'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(profile, 'events.json'), 'utf8'), fs.readFileSync(path.join(legacy, 'data/events.json'), 'utf8'));
  assert.deepEqual(readEvents(), original);
  pass(`Événements repris : ${original.length} événements, fichier identique octet pour octet`);
  const saved = stored();
  assert.deepEqual(saved.widgets.calendar.bounds, { x: 200, y: 120, width: 360, height: 540 });
  assert.equal(saved.widgets.countdown.mode, 'tag');
  assert.ok(Object.keys(saved.notified).some((key) => key.startsWith('soiree-1|')));
  pass('Place des widgets, vue « Par tag » et rappels déjà envoyés repris');
}

async function desktopWindows() {
  const cal = await ready('calendar');
  const count = await ready('countdown');
  assertBounds(cal, { x: 200, y: 120, width: 360, height: 540 });
  assertBounds(count, { x: 600, y: 120, width: 600, height: 260 });
  assert.equal(cal.isMovable(), true);
  assert.equal(cal.isResizable(), true);
  assert.deepEqual(cal.getMinimumSize(), [330, 500]);
  pass('Calendrier et Compte à rebours ouverts sur le bureau, à leur place d’origine, sans cadre');
  // Style Instrument et contrôles de fenêtre visibles (la règle des cartes ne s'applique pas ici).
  assert.match(await evaluate('getComputedStyle(document.body).fontFamily', cal), /Instrument Sans/);
  assert.equal(await evaluate('document.documentElement.hasAttribute("data-embedded")', cal), false);
  for (const id of ['btn-lock', 'btn-compact', 'btn-theme']) assert.notEqual(await evaluate(`getComputedStyle(document.getElementById('${id}')).display`, cal), 'none');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".titlebar")).webkitAppRegion', cal), 'drag');
  pass('Style Instrument ; cadenas, mode compact et thème présents ; en-tête déplaçable');
  // Les événements apparaissent.
  await waitFor(async () => (await text('#day-list', cal)).includes('Rendu urgent fictif') || (await text('.day', cal)).length > 0);
  await waitFor(async () => (await text('#list', count)).includes('Rendu urgent fictif'));
  assert.equal(await evaluate('document.getElementById("mode-tag").getAttribute("aria-selected")', count), 'true');
  pass('Événements affichés ; le Compte à rebours garde sa vue « Par tag »');
  await capture('calendar-bureau-calendrier.png', cal);
  await capture('calendar-bureau-compte.png', count);
}

async function cardsStillEmbedded() {
  const settings = await settingsNow();
  assert.equal((await api(`saveSettings(${JSON.stringify({ ...settings, widgets: { ...settings.widgets, calendar: true } })})`)).ok, true);
  await new Promise((resolve) => { main.webContents.once('did-finish-load', resolve); main.webContents.reload(); });
  await waitFor(() => evaluate(`(() => { const f = document.querySelector('[data-widget=calendar] iframe'); return Boolean(f?.contentDocument?.getElementById('btn-lock')); })()`));
  assert.equal(await evaluate(`document.querySelector('[data-widget=calendar] iframe').contentDocument.documentElement.hasAttribute('data-embedded')`), true);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-widget=calendar] iframe').contentDocument.getElementById('btn-lock')).display`), 'none');
  pass('Carte Calendrier de l’application inchangée (contrôles de fenêtre toujours remplacés par ceux de la carte)');
}

async function reminders() {
  // Au démarrage : une notification par tâche urgente, rien pour la tâche faite.
  await waitFor(() => hooks.notifications.some((n) => n.options.title === 'Rendu urgent fictif' && /^Urgent : il reste/.test(n.options.body)));
  assert.equal(hooks.notifications.some((n) => n.options.title === 'Tâche faite fictive'), false);
  pass('Démarrage : notification « Urgent : il reste … » pour la tâche urgente, rien pour la tâche faite');
  // Rappel déjà envoyé par l'ancienne application : pas renvoyé.
  const evening = new Date(); evening.setHours(19, 0, 0, 0);
  calendar.remind(evening);
  assert.equal(hooks.notifications.some((n) => n.options.title === 'Soirée fictive'), false);
  pass('Rappel « veille » déjà envoyé par l’ancienne application : pas envoyé une deuxième fois');
  // Veille à 18 h, puis clic → détail de l'événement, fenêtre à 70 % de l'écran du Calendrier.
  main.hide();
  const before = hooks.notifications.length;
  const sent = calendar.remind(new Date(2027, 0, 14, 18, 30));
  assert.ok(sent.reminders >= 1);
  const notification = hooks.notifications.slice(before).find((n) => n.options.title === 'Examen fictif');
  assert.equal(notification.options.body, 'Cours : demain à 10h00');
  assert.equal(calendar.remind(new Date(2027, 0, 14, 18, 31)).reminders, 0);
  assert.ok(Object.keys(stored().notified).includes('examen-1|2027-01-15|10:00|||veille'));
  pass('Rappel « la veille à 18 h » envoyé une seule fois et retenu dans calendar.json');
  notification.handlers.click();
  await waitFor(() => calendar.editorWindow()?.isVisible());
  const editor = calendar.editorWindow();
  watchErrors(editor);
  const area = screen.getDisplayMatching(desk('calendar').getContentBounds()).workArea;
  assert.ok(near(editor.getBounds().width, Math.round(area.width * .7), 8) && near(editor.getBounds().height, Math.round(area.height * .7), 8), JSON.stringify({ editor: editor.getBounds(), area, main: main.getBounds(), visible: main.isVisible() }));
  await waitFor(async () => (await evaluate('document.body.innerText', editor)).includes('Examen fictif'));
  pass('Clic sur le rappel : détail de l’événement, fenêtre à 70 % de l’écran (application fermée)');
  editor.close();
  await waitFor(() => !calendar.editorWindow());
}

async function windowControls() {
  const cal = desk('calendar');
  const height = cal.getContentBounds().height;
  await click('#btn-lock', cal);
  await waitFor(() => !cal.isMovable() && stored().widgets.calendar.locked === true);
  assert.equal(await evaluate('document.body.classList.contains("locked")', cal), true);
  assert.equal(cal.isResizable(), false);
  await click('#btn-lock', cal);
  await waitFor(() => cal.isMovable() && stored().widgets.calendar.locked === false);
  pass('Cadenas : taille et position figées puis libérées, enregistré');
  await click('#btn-compact', cal);
  await waitFor(() => cal.getContentBounds().height === 56 && stored().widgets.calendar.compact === true);
  await capture('calendar-bureau-compact.png', cal);
  await click('#c-expand', cal);
  await waitFor(() => near(cal.getContentBounds().height, height, 4) && stored().widgets.calendar.compact === false);
  pass('Mode compact sur une ligne (56 px) puis retour à la hauteur d’avant');
  const count = desk('countdown');
  await click('#mode-time', count);
  await waitFor(() => stored().widgets.countdown.mode === 'time');
  pass('Vue « Par temps » du Compte à rebours enregistrée');
}

async function appearance() {
  const settings = await settingsNow();
  await api(`saveSettings(${JSON.stringify({ ...settings, theme: 'dark', accent: '#2f80ed' })})`);
  for (const name of ['calendar', 'countdown']) {
    await waitFor(() => evaluate('document.documentElement.dataset.theme === "dark"', desk(name)));
    await waitFor(async () => (await evaluate('getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()', desk(name))) === '#2f80ed');
  }
  await capture('calendar-bureau-calendrier-sombre.png', desk('calendar'));
  await capture('calendar-bureau-compte-sombre.png', desk('countdown'));
  // Bouton thème du widget : change le thème de toute l'application, comme avant.
  await click('#btn-theme', desk('calendar'));
  await waitFor(async () => (await settingsNow()).theme === 'light');
  await waitFor(() => evaluate('document.documentElement.dataset.theme === "light"', desk('countdown')));
  await api(`saveSettings(${JSON.stringify({ ...(await settingsNow()), accent: settings.accent })})`);
  pass('Thème et couleur de widget_MMI suivis ; le bouton thème du widget change toute l’application');
}

async function trayAndToggle() {
  calendar.applyBackground();
  const labels = calendar.trayItems();
  for (const label of ['Nouvel événement', 'Tous les événements', 'Afficher sur le bureau : Calendrier', 'Afficher sur le bureau : Compte à rebours', 'Verrouiller Calendrier et Compte à rebours', 'Remettre Calendrier et Compte à rebours en haut à droite']) {
    assert.ok(labels.includes(label), 'Menu : ' + label);
  }
  pass('Menu de l’icône : actions du Calendrier présentes');
  await api('toggleDesktop("countdown")');
  await waitFor(() => !desk('countdown') && stored().widgets.countdown.visible === false);
  assert.equal((await api('getDesktopState()')).countdown, false);
  await api('toggleDesktop("countdown")');
  const count = await ready('countdown');
  await waitFor(() => evaluate('document.getElementById("mode-time").getAttribute("aria-selected") === "true"', count));
  pass('Bouton Bureau des cartes : Compte à rebours retiré puis remis, vue conservée');
  calendar.desktop().setAllLocked(true);
  assert.equal(desk('calendar').isMovable() || desk('countdown').isMovable(), false);
  calendar.desktop().setAllLocked(false);
  calendar.desktop().resetPositions();
  const area = screen.getPrimaryDisplay().workArea;
  await waitFor(() => desk('calendar').getContentBounds().x === Math.max(area.x, area.x + area.width - 380 - 24) && desk('calendar').getContentBounds().y === area.y + 24);
  pass('« Verrouiller » les deux widgets et « Remettre en haut à droite »');
}

async function editing() {
  const count = desk('countdown');
  await click('#btn-board', count);
  await waitFor(() => calendar.boardWindow()?.isVisible());
  watchErrors(calendar.boardWindow());
  await waitFor(async () => (await evaluate('document.body.innerText', calendar.boardWindow())).includes('Examen fictif'));
  calendar.boardWindow().close();
  pass('« Tous les événements » ouvert depuis le Compte à rebours du bureau');
  await click('#btn-add', desk('calendar'));
  await waitFor(() => calendar.editorWindow()?.isVisible());
  watchErrors(calendar.editorWindow());
  calendar.editorWindow().close();
  // Enregistrement depuis le widget du bureau : fichier mis à jour, autres vues prévenues.
  const result = await evaluate(`window.api.loadEvents().then((list) => window.api.saveEvents([...list, { id: 'ajout-1', title: 'Ajout fictif', date: '2027-03-01', time: '', endDate: '', endTime: '', importance: 5, repeat: null, tags: [], apps: [], createdAt: 2, updatedAt: 2 }]))`, desk('calendar'));
  assert.equal(result.ok, true);
  assert.ok(readEvents().some((event) => event.id === 'ajout-1'));
  await waitFor(async () => (await text('#list', count)).includes('Ajout fictif'));
  pass('Événement ajouté depuis le bureau : enregistré et affiché dans le Compte à rebours');
  // Place choisie et cadenas, vérifiés au relancement.
  desk('calendar').setBounds({ x: 250, y: 140, width: 370, height: 560 });
  // Un déplacement par programme ne déclenche pas « moved » sous Windows (un vrai geste, si).
  calendar.desktop().scheduleSave('calendar');
  await waitFor(() => JSON.stringify(stored().widgets.calendar.bounds) === JSON.stringify(desk('calendar').getContentBounds()) && near(stored().widgets.calendar.bounds.x, 250));
  calendar.desktop().setLocked('calendar', true);
}

async function restored() {
  const events = readEvents();
  assert.ok(events.some((event) => event.id === 'ajout-1'));
  assert.equal(events.some((event) => event.id === 'tardif-1'), false);
  pass('Relancement : événements conservés, pas de nouvelle reprise depuis l’ancien dossier');
  const cal = await ready('calendar');
  const count = await ready('countdown');
  assertBounds(cal, stored().widgets.calendar.bounds);
  assertBounds(cal, { x: 250, y: 140, width: 370, height: 560 }, 6);
  assert.equal(cal.isMovable(), false);
  assert.equal(await evaluate('document.body.classList.contains("locked")', cal), true);
  await waitFor(() => evaluate('document.getElementById("mode-time").getAttribute("aria-selected") === "true"', count));
  pass('Relancement : place, cadenas et vue des widgets du bureau retrouvés');
  // Nettoyage pour les autres scénarios.
  calendar.desktop().setLocked('calendar', false);
  await api('toggleDesktop("calendar")');
  await api('toggleDesktop("countdown")');
  await waitFor(() => !desk('calendar') && !desk('countdown'));
}

app.whenReady().then(async () => {
  fs.mkdirSync(output, { recursive: true });
  const report = path.join(output, restore ? 'calendar-restore.json' : 'calendar.json');
  try {
    assert.equal(process.env.WIDGET_WINDOWS_TEST, '1');
    assert.ok(hooks && calendar, 'Accroches de test disponibles');
    session.defaultSession.enableNetworkEmulation({ offline: true });
    main = BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'widget_MMI');
    watchErrors(main);
    await waitFor(() => evaluate('Boolean(window.widgetsApi)'));
    await waitFor(() => evaluate('document.querySelector("#save-status").textContent.startsWith("Paramètres enregistrés")'));
    if (restore) {
      await restored();
    } else {
      await migration();
      await desktopWindows();
      await cardsStillEmbedded();
      await reminders();
      main.show();
      await windowControls();
      await appearance();
      await trayAndToggle();
      await editing();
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
