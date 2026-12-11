// Test d'intégration exécuté par Electron, avec un profil isolé.
import '../src/main/main.js';
import { defaultSettings } from '../src/shared/settings.js';
import { app, BrowserWindow, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

// Test seulement : session Windows verrouillée = fenêtre jugée « cachée » par Chromium, animations et
// fondus figés sur les captures. Même réglage que le test de la phase 6.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'tests/results');
fs.mkdirSync(output, { recursive: true });
const restorePhase = process.argv.includes('--restore');
const checks = [];
const errors = [];
let win;
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const evaluate = (code) => win.webContents.executeJavaScript(code, true);
async function waitFor(code) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await evaluate(code)) return;
    await delay(100);
  }
  throw new Error('Délai dépassé : ' + code);
}
async function click(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
}
async function capture(name) {
  await delay(150);
  const shot = await win.webContents.capturePage();
  fs.writeFileSync(path.join(output, name + '.png'), shot.toPNG());
}
function pass(label) { checks.push(label); }

app.whenReady().then(async () => {
try {
  assert.equal(process.env.WIDGET_WINDOWS_TEST, '1', 'Le profil de test est obligatoire.');
  // Simule une absence totale de réseau dans la session Chromium de l'application.
  session.defaultSession.enableNetworkEmulation({ offline: true });
  win = BrowserWindow.getAllWindows().find((item) => item.getTitle() === 'widget_MMI');
  assert.ok(win, 'La fenêtre Windows doit exister.');
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') errors.push(event.message);
  });
  await waitFor("Boolean(window.widgetsApi)");
  if (!restorePhase) {
    await evaluate('window.widgetsApi.saveSettings(' + JSON.stringify(defaultSettings()) + ')');
    await evaluate('window.widgetsApi.setFocusDuration(25)');
    await new Promise(resolve => { win.webContents.once('did-finish-load', resolve); win.webContents.reload(); });
  }
  await waitFor("document.querySelector('.focus-time') !== null");
  await waitFor("document.querySelector('.focus-time').textContent === '" + (restorePhase ? '30:00' : '25:00') + "'");
  pass('Démarrage Windows hors ligne, Focus configuré');

  if (restorePhase) {
    assert.equal(await evaluate('document.documentElement.dataset.theme'), 'dark');
    assert.equal(await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()"), '#44aa88');
    assert.equal(await evaluate("Boolean(document.querySelector('[data-widget=calendar]'))"), true);
    pass('Thème, accent personnalisé et widgets restaurés après fermeture complète');
    pass('Durée Focus conservée après fermeture');
    await capture('restauration');
  } else {
    await capture('accueil-clair');
    await click('.focus-controls .primary');
    await delay(1300);
    let state = await evaluate('window.widgetsApi.getFocus()');
    assert.equal(state.status, 'running');
    assert.ok(state.remaining < 1500000);
    assert.equal(await evaluate("document.querySelector('.focus-controls .primary').textContent.trim()"), 'Pause');
    pass('Démarrer et bouton dynamique Pause');

    await click('.focus-controls .primary');
    const paused = await evaluate('window.widgetsApi.getFocus()');
    await delay(1100);
    state = await evaluate('window.widgetsApi.getFocus()');
    assert.equal(state.status, 'paused');
    assert.equal(state.remaining, paused.remaining);
    assert.equal(await evaluate("document.querySelector('.focus-controls .primary').textContent.trim()"), 'Reprendre');
    pass('Pause conserve le temps et affiche Reprendre');
    await click('.focus-controls .primary');
    await delay(200);
    state = await evaluate('window.widgetsApi.getFocus()');
    assert.equal(state.status, 'running');
    assert.ok(state.remaining < paused.remaining);
    pass('Reprendre poursuit la session');

    const before = state.remaining;
    const start = Date.now();
    win.minimize();
    await delay(2300);
    assert.equal(win.isMinimized(), true);
    win.restore();
    state = await evaluate('window.widgetsApi.getFocus()');
    assert.ok(Math.abs((before - state.remaining) - (Date.now() - start)) < 300);
    pass('Minuteur précis pendant la réduction réelle de la fenêtre');

    await click('#open-settings');
    await click('.theme-option:nth-child(2)');
    // Fondu de thème (180 ms, transition de vue) : le nouvel aspect arrive à l'image suivante.
    await waitFor("document.documentElement.dataset.theme === 'dark'");
    pass('Thème sombre appliqué');
    await click('.swatch[aria-label=Violet]');
    await waitFor("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#8058d5'");
    await evaluate("const field = document.querySelector('#accent-hex'); field.value = '#44aa88'; field.dispatchEvent(new Event('input', { bubbles: true }));");
    await waitFor("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#44aa88'");
    pass('Accent prédéfini et couleur personnalisée appliqués');

    await click('input[role=switch][aria-label=Focus]');
    assert.equal(await evaluate("Boolean(document.querySelector('[data-widget=focus]'))"), false);
    await delay(1100);
    assert.equal((await evaluate('window.widgetsApi.getFocus()')).status, 'running');
    await click('input[role=switch][aria-label=Focus]');
    await waitFor("document.querySelector('.focus-time').textContent !== '25:00'");
    pass('Masquer et réafficher Focus sans arrêter la session');
    await click('input[role=switch][aria-label=Calendrier]');
    assert.equal(await evaluate("Boolean(document.querySelector('[data-widget=calendar]'))"), false);
    await click('input[role=switch][aria-label=Calendrier]');
    await waitFor("document.querySelector('[data-widget=calendar] iframe')?.contentDocument?.querySelector('#grid .cell') !== null");
    pass('Calendrier intégré chargé dans sa carte');
    await waitFor("document.querySelector('#save-status').textContent.includes('enregistrés')");
    await capture('parametres-sombres');
    await click('#close-settings');

    await click('.focus-controls button:nth-child(2)');
    await waitFor("document.querySelector('.focus-time').textContent === '25:00'");
    state = await evaluate('window.widgetsApi.getFocus()');
    assert.equal(state.status, 'idle');
    pass('Réinitialiser arrête et restaure 25:00');
    await click('.focus-duration-button:last-child');
    await waitFor("document.querySelector('.focus-time').textContent === '30:00'");
    await waitFor("document.querySelector('#save-status').textContent.includes('enregistrés')");
    pass('Durée Focus augmentée et sauvegardée');
    await capture('accueil-sombre');

    win.setSize(620, 540);
    await delay(400);
    assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
    await capture('fenetre-compacte');
    await click('#open-settings');
    assert.equal(await evaluate('document.querySelector(".settings-dialog").scrollWidth <= window.innerWidth'), true);
    await click('#close-settings');
    pass('Fenêtre minimale et paramètres sans débordement horizontal');
    win.setSize(1120, 800);

    const saved = JSON.parse(fs.readFileSync(path.join(root, 'data/test-profile/settings.json'), 'utf8'));
    assert.equal(saved.theme, 'dark');
    assert.equal(saved.accent, '#44aa88');
    assert.equal(saved.widgets.calendar, true);
    pass('Réglages écrits sur disque');
    await click('.focus-controls .primary');
  }
  assert.deepEqual(errors, [], 'Aucune erreur du renderer.');
  pass('Aucune erreur JavaScript ou CSP observée');
  fs.writeFileSync(path.join(output, restorePhase ? 'restore.json' : 'smoke.json'), JSON.stringify({ ok: true, checks, errors }, null, 2));
  app.exit(0);
} catch (error) {
  fs.writeFileSync(path.join(output, restorePhase ? 'restore.json' : 'smoke.json'), JSON.stringify({ ok: false, checks, errors, error: error.stack }, null, 2));
  app.exit(1);
}


});


