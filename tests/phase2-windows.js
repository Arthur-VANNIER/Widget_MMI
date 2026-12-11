import '../src/main/main.js';
import { installInputCompat } from './input-compat.js';
import { app, BrowserWindow, session } from 'electron';
import { defaultSettings } from '../src/shared/settings.js';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'tests/results');
const restore = process.argv.includes('--restore');
const checks = [];
const errors = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let main;
const evaluate = (code) => main.webContents.executeJavaScript(code, true);
async function waitFor(test, timeout = 12000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try { if (await test()) return; } catch { /* Fenêtre en chargement. */ }
    await delay(120);
  }
  throw new Error('Délai dépassé.');
}
const findDesktop = (title) => BrowserWindow.getAllWindows().find((win) => win !== main && win.getTitle() === title);
function pass(label) { checks.push(label); }

app.whenReady().then(async () => {
  const { webContents } = await import('electron');
  installInputCompat(webContents.getAllWebContents()[0] || (await new Promise((resolve) => app.once('web-contents-created', (_e, c) => resolve(c)))));
  try {
    assert.equal(process.env.WIDGET_WINDOWS_TEST, '1');
    session.defaultSession.enableNetworkEmulation({ offline: true });
    main = BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'widget_MMI');
    assert.ok(main);
    main.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });
    await waitFor(async () => evaluate('Boolean(window.widgetsApi)'));

    if (restore) {
      await waitFor(async () => Boolean(findDesktop('Focus')));
      assert.equal((await evaluate('window.widgetsApi.getDesktopState()')).focus, true);
      const savedBounds = (await evaluate('window.widgetsApi.getSettings()')).value.desktop.focus.bounds;
      assert.equal(findDesktop('Focus').getBounds().x, savedBounds.x);
      pass('Widget Focus restauré sur le bureau après relancement');
      findDesktop('Focus').close();
      await waitFor(async () => !(await evaluate('window.widgetsApi.getDesktopState()')).focus);
      pass('Retrait individuel du bureau enregistré');
    } else {
      await evaluate(`window.widgetsApi.saveSettings(${JSON.stringify(defaultSettings())})`);
      await evaluate('window.widgetsApi.setFocusDuration(25)');
      await new Promise((resolve) => { main.webContents.once('did-finish-load', resolve); main.webContents.reload(); });
      await waitFor(async () => evaluate('Boolean(document.querySelector("[data-widget=focus]"))'));

      const bounds = await evaluate(`(() => { const r = document.querySelector('[data-widget=focus] .card-drag-handle').getBoundingClientRect(); return { x: Math.round(r.x + 30), y: Math.round(r.y + r.height / 2) }; })()`);
      main.webContents.sendInputEvent({ type: 'mouseMove', x: bounds.x, y: bounds.y });
      main.webContents.sendInputEvent({ type: 'mouseDown', x: bounds.x, y: bounds.y, button: 'left', clickCount: 1 });
      main.webContents.sendInputEvent({ type: 'mouseMove', x: bounds.x + 5, y: bounds.y + 28 });
      await waitFor(async () => evaluate('Boolean(document.querySelector(".drag-preview"))'));
      assert.equal(await evaluate('document.querySelector(".drag-preview").offsetWidth'), 612);
      pass('Aperçu fantôme aux dimensions du widget pendant le déplacement');
      main.webContents.sendInputEvent({ type: 'mouseUp', x: bounds.x + 5, y: bounds.y + 28, button: 'left' });
      await waitFor(async () => evaluate('!document.querySelector(".drag-preview")'));
      await waitFor(async () => evaluate('parseInt(document.querySelector("[data-widget=focus]").style.top) > 0'));
      pass('Déplacement validé et aperçu retiré immédiatement');

      const aligned = await evaluate(`(() => { const r = document.querySelector('[data-widget=focus] .card-drag-handle').getBoundingClientRect(); return { x: Math.round(r.x + 30), y: Math.round(r.y + r.height / 2) }; })()`);
      main.webContents.sendInputEvent({ type: 'mouseMove', x: aligned.x, y: aligned.y });
      main.webContents.sendInputEvent({ type: 'mouseDown', x: aligned.x, y: aligned.y, button: 'left', clickCount: 1 });
      main.webContents.sendInputEvent({ type: 'mouseMove', x: aligned.x - 15, y: aligned.y });
      await waitFor(async () => evaluate('document.querySelector(".snap-guide.vertical")?.style.display === "block"'));
      main.webContents.sendInputEvent({ type: 'mouseUp', x: aligned.x - 15, y: aligned.y, button: 'left' });
      await waitFor(async () => evaluate('!document.querySelector(".snap-guide")'));
      pass('Repère magnétique visible seulement pendant le déplacement');

      await evaluate('document.querySelector("#open-settings").click()');
      await evaluate("document.querySelector('input[aria-label=\"Magnétisme des widgets\"]').click()");
      await waitFor(async () => (await evaluate('window.widgetsApi.getSettings()')).value.magnetism === false);
      await evaluate("document.querySelector('input[aria-label=\"Magnétisme des widgets\"]').click()");
      await evaluate('document.querySelector("#close-settings").click()');
      pass('Magnétisme désactivable depuis les paramètres');

      const focused = await evaluate('window.widgetsApi.toggleDesktop("focus")');
      assert.deepEqual(focused, { ok: true, visible: true });
      await waitFor(async () => Boolean(findDesktop('Focus')));
      const desktop = findDesktop('Focus');
      await waitFor(async () => desktop.webContents.executeJavaScript('Boolean(document.querySelector(".focus-time"))', true));
      assert.equal(BrowserWindow.getAllWindows().filter((win) => win.getTitle() === 'Focus').length, 1);
      assert.equal(desktop.isAlwaysOnTop(), false);
      await waitFor(async () => desktop.isVisible());
      await delay(250);
      const initialBounds = desktop.getBounds();
      desktop.setPosition(initialBounds.x - 20, initialBounds.y + 20);
      try {
        await waitFor(async () => (await evaluate('window.widgetsApi.getSettings()')).value.desktop.focus.bounds?.x === initialBounds.x - 20);
      } catch (error) {
        throw new Error(error.message + ' ' + JSON.stringify({ initialBounds, currentBounds: desktop.getBounds(), saved: (await evaluate('window.widgetsApi.getSettings()')).value.desktop.focus.bounds }));
      }
      pass('Position du widget de bureau sauvegardée');
      await desktop.webContents.executeJavaScript('window.widgetsApi.controlFocus("start")', true);
      await waitFor(async () => evaluate('document.querySelector(".focus-controls .primary").textContent.trim() === "Pause"'));
      await evaluate('window.widgetsApi.controlFocus("pause")');
      await waitFor(async () => desktop.webContents.executeJavaScript('document.querySelector(".focus-controls .primary").textContent.trim() === "Reprendre"', true));
      pass('Une seule session Focus synchronisée entre bureau et application');
      await evaluate('window.widgetsApi.controlFocus("reset")');

      await evaluate('document.querySelector("#open-settings").click()');
      await evaluate('document.querySelector("input[role=switch][aria-label=Performances]").click()');
      await evaluate('document.querySelector("#close-settings").click()');
      await waitFor(async () => evaluate('document.querySelector("[data-widget=system]")?.textContent.includes("Mémoire vive") && document.querySelector("[data-widget=system]")?.textContent.includes("Processeur")'), 15000);
      const ram = await evaluate('document.querySelector("[data-widget=system]").textContent');
      assert.match(ram, /Mémoire vive/);
      assert.match(ram, /Processeur/);
      pass('Performances réelles CPU et RAM affichées hors ligne');
      await waitFor(async () => evaluate('document.querySelector("[data-widget=system]")?.textContent.includes("GPU") && document.querySelector("[data-widget=system]")?.textContent.includes("Réseau")'), 20000);
      pass('Compteurs Windows GPU et réseau réels affichés');
      const system = await evaluate('window.widgetsApi.toggleDesktop("system")');
      assert.equal(system.visible, true);
      await waitFor(async () => Boolean(findDesktop('Performances')));
      try {
        await waitFor(async () => findDesktop('Performances').webContents.executeJavaScript('document.querySelector("#desktop-body")?.textContent.includes("Mémoire vive")', true));
      } catch (error) {
        const detail = await findDesktop('Performances').webContents.executeJavaScript('({ hidden: document.hidden, text: document.body.textContent, api: Boolean(window.widgetsApi) })', true);
        throw new Error(error.message + ' ' + JSON.stringify(detail));
      }
      pass('Performances affichées simultanément dans les deux fenêtres');
      fs.writeFileSync(path.join(output, 'phase2-performances.png'), (await main.webContents.capturePage()).toPNG());
      await evaluate('document.querySelector("#open-settings").click()');
      await evaluate('document.querySelector(".theme-option:nth-child(2)").click()');
      await evaluate('document.querySelector("#close-settings").click()');
      await waitFor(async () => findDesktop('Performances').webContents.executeJavaScript('document.documentElement.dataset.theme === "dark"', true));
      pass('Thème synchronisé avec le widget de bureau');
      findDesktop('Performances').close();
      await waitFor(async () => !(await evaluate('window.widgetsApi.getDesktopState()')).system);

      await evaluate("document.querySelector('[data-widget=focus] .card-actions button:last-child').click()");
      await waitFor(async () => evaluate('!document.querySelector("[data-widget=focus]")'));
      assert.equal((await evaluate('window.widgetsApi.getDesktopState()')).focus, true);
      pass('Masquer Focus dans l’application conserve sa fenêtre de bureau');
      await evaluate('document.querySelector("#open-settings").click()');
      await evaluate('document.querySelector("input[role=switch][aria-label=Focus]").click()');
      await evaluate('document.querySelector("#close-settings").click()');
      await waitFor(async () => evaluate('Boolean(document.querySelector("[data-widget=focus]"))'));
      pass('Focus réactivé depuis les paramètres');
      const saved = (await evaluate('window.widgetsApi.getSettings()')).value;
      assert.ok(saved.layout.focus.x >= 0);
      assert.equal(saved.desktop.focus.visible, true);
      pass('Position libre et état du bureau conservés');
      main.close();
      await waitFor(async () => !desktop.isDestroyed() && BrowserWindow.getAllWindows().includes(desktop));
      await desktop.webContents.executeJavaScript('window.widgetsApi.controlFocus("start")', true);
      assert.equal(await desktop.webContents.executeJavaScript('window.widgetsApi.getFocus().then(state => state.status)', true), 'running');
      pass('Widget de bureau actif après fermeture de la fenêtre principale');
    }
    assert.deepEqual(errors, []);
    pass('Aucune erreur JavaScript ou CSP observée');
    fs.writeFileSync(path.join(output, restore ? 'phase2-restore.json' : 'phase2.json'), JSON.stringify({ ok: true, checks, errors }, null, 2));
    app.quit();
  } catch (error) {
    fs.writeFileSync(path.join(output, restore ? 'phase2-restore.json' : 'phase2.json'), JSON.stringify({ ok: false, checks, errors, error: error.stack }, null, 2));
    app.exit(1);
  }
});
