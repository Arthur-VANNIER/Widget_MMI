import '../src/main/main.js';
import { app, BrowserWindow, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

/*
 * Premier lancement sur un profil VIERGE (data/test-profile supprimé par scripts/test-first-run.js) :
 * l'application démarre sans aucune donnée, avec les réglages par défaut de la version publique.
 */
const root = path.resolve(import.meta.dirname, '..');
const profile = path.join(root, 'data/test-profile');
const output = path.join(root, 'tests/results');
const checks = [];
const errors = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let main;
const evaluate = (code) => main.webContents.executeJavaScript(code, true);
async function waitFor(test, timeout = 15000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try { if (await test()) return; } catch { /* fenêtre en chargement */ }
    await delay(150);
  }
  throw new Error('Délai dépassé.');
}

app.whenReady().then(async () => {
  try {
    assert.equal(process.env.WIDGET_WINDOWS_TEST, '1');
    session.defaultSession.enableNetworkEmulation({ offline: true });
    await waitFor(() => BrowserWindow.getAllWindows().some((win) => win.getTitle() === 'widget_MMI'));
    main = BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'widget_MMI');
    main.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });
    await waitFor(() => evaluate('Boolean(document.querySelector("[data-widget=focus]"))'));

    const settings = (await evaluate('window.widgetsApi.getSettings()')).value;
    assert.equal(settings.autoStart, false);
    assert.equal(settings.spotifyClientId, '');
    assert.equal(settings.widgets.spotify, false);
    assert.deepEqual(settings.modes, []);
    assert.deepEqual(Object.entries(settings.widgets).filter(([, on]) => on).map(([id]) => id).sort(), ['calendar', 'countdown', 'focus']);
    checks.push('Réglages par défaut : démarrage avec Windows coupé, aucun Client ID Spotify, aucun mode, Focus + Calendrier + Compte à rebours');

    assert.deepEqual(await evaluate('window.widgetsApi.loadEvents()'), []);
    const notes = await evaluate('window.widgetsApi.getNotes()');
    assert.deepEqual(notes.notes, []);
    assert.equal(notes.draft.title + notes.draft.text, '');
    assert.deepEqual((await evaluate('window.widgetsApi.getTasks()')).tasks, []);
    assert.deepEqual(await evaluate('window.widgetsApi.listLauncherApps()'), []);
    const clipboard = await evaluate('window.widgetsApi.getClipboard()');
    assert.deepEqual(clipboard.items, []);
    checks.push('Aucune donnée : événements, notes, brouillon, tâches, applications et presse-papiers vides');

    // Le profil ne contient que des fichiers créés par cette exécution, dans le dossier de test de la copie.
    const created = fs.readdirSync(profile);
    assert.ok(!created.some((name) => /app-paths|spotify-token/.test(name)), created.join(', '));
    checks.push(`Profil créé dans ${path.relative(root, profile)} : ${created.sort().join(', ')}`);
    await delay(800);
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'premier-lancement.png'), (await main.webContents.capturePage()).toPNG());
    assert.deepEqual(errors, []);
    checks.push('Aucune erreur JavaScript ou CSP');
    fs.writeFileSync(path.join(output, 'first-run.json'), JSON.stringify({ ok: true, checks }, null, 2));
  } catch (error) {
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'first-run.json'), JSON.stringify({ ok: false, checks, errors, error: error.stack }, null, 2));
  }
  app.quit();
});
