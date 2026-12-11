import '../src/main/main.js';
import { installInputCompat } from './input-compat.js';
import { app, BrowserWindow, session } from 'electron';
import { defaultSettings } from '../src/shared/settings.js';
import { overlaps, constraints } from '../src/shared/placement.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Scénarios réels de la phase 4 : prise de place, annulation, Performances sur le bureau, thème.
// Notes rapides et Presse-papiers ont changé en phase 5 : voir tests/phase5-windows.js.
const output = path.resolve('tests/results');
const restore = process.argv.includes('--restore');
const checks = [];
const errors = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let main;
const evaluate = (code, win = main) => win.webContents.executeJavaScript(code, true);
async function waitFor(test, timeout = 12000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try { if (await test()) return; } catch { /* page en chargement */ }
    await delay(100);
  }
  throw new Error('Délai dépassé : ' + String(test));
}
const pass = (label) => checks.push(label);
const findDesktop = (title) => BrowserWindow.getAllWindows().find((win) => win !== main && win.getTitle() === title);
const rect = (id) => evaluate(`(() => { const s = document.querySelector('[data-widget=${id}]').style; return { x: parseFloat(s.left), y: parseFloat(s.top), width: parseFloat(s.width), height: parseFloat(s.height) }; })()`);
const ghost = (id) => evaluate(`(() => { const p = document.querySelector('.drag-preview.is-displaced[data-widget-preview=${id}]'); return p && { x: parseFloat(p.style.left), y: parseFloat(p.style.top) }; })()`);
const preview = () => evaluate(`(() => { const p = document.querySelector('.drag-preview:not(.is-displaced)'); return p && { x: parseFloat(p.style.left), y: parseFloat(p.style.top), valid: p.dataset.valid }; })()`);
const settingsNow = () => evaluate('window.widgetsApi.getSettings().then(r => r.value)');

async function reload() {
  await new Promise((resolve) => { main.webContents.once('did-finish-load', resolve); main.webContents.reload(); });
  await waitFor(() => evaluate('document.querySelector("#save-status").textContent.startsWith("Paramètres enregistrés")'));
}
async function begin(id) {
  main.show(); main.focus();
  await delay(100);
  const point = await evaluate(`(() => { const item = document.querySelector('[data-widget=${id}] .card-drag-handle'); item.scrollIntoView({ block: 'center' }); const r = item.getBoundingClientRect(); return { x: Math.round(r.x + 20), y: Math.round(r.y + r.height / 2) }; })()`);
  main.webContents.sendInputEvent({ type: 'mouseMove', ...point });
  main.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
  await delay(40);
  return point;
}
async function move(point, dx, dy) {
  const next = { x: Math.round(point.x + dx), y: Math.round(point.y + dy) };
  main.webContents.sendInputEvent({ type: 'mouseMove', ...next });
  await delay(180);
  return next;
}
async function end(point) { main.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left' }); await delay(120); }
async function noOverlap() {
  const rects = await evaluate(`Array.from(document.querySelectorAll('.managed-card'), c => ({ x: parseFloat(c.style.left), y: parseFloat(c.style.top), width: parseFloat(c.style.width), height: parseFloat(c.style.height) }))`);
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) assert.equal(overlaps(rects[i], rects[j]), false);
}

async function placement() {
  const settings = defaultSettings();
  for (const id of Object.keys(settings.widgets)) settings.widgets[id] = ['focus', 'notes', 'clipboard'].includes(id);
  settings.layout.focus = { x: 0, y: 0, width: 390, height: 420, order: 0, locked: false };
  settings.layout.notes = { x: 402, y: 0, width: 330, height: 300, order: 3, locked: false };
  settings.layout.clipboard = { x: 744, y: 0, width: 330, height: 300, order: 7, locked: false };
  assert.equal((await evaluate(`window.widgetsApi.saveSettings(${JSON.stringify(settings)})`)).ok, true);
  await reload();
  const before = (await settingsNow()).layout;

  let start = await begin('focus');
  let point = await move(start, 402, 0);
  assert.equal((await preview()).valid, 'true');
  const notesGhost = await ghost('notes');
  const clipboardGhost = await ghost('clipboard');
  assert.ok(notesGhost && clipboardGhost, 'deux widgets poussés prévisualisés');
  assert.equal(await evaluate('document.querySelectorAll(".drag-displaced").length'), 2);
  pass('Prise de place sur deux widgets : trois aperçus simultanés');
  main.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  main.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await delay(150);
  await end(point);
  assert.equal(await evaluate('document.querySelectorAll(".drag-preview, .drag-displaced").length'), 0);
  for (const id of ['focus', 'notes', 'clipboard']) assert.deepEqual(await rect(id), { x: before[id].x, y: before[id].y, width: before[id].width, height: before[id].height });
  await delay(300);
  assert.deepEqual((await settingsNow()).layout, before);
  pass('Échap : tous les widgets restent en place, aucune position enregistrée');

  start = await begin('focus');
  point = await move(start, 402, 0);
  const finalFocus = await preview();
  const finalNotes = await ghost('notes');
  const finalClipboard = await ghost('clipboard');
  await end(point);
  assert.deepEqual({ x: (await rect('focus')).x, y: (await rect('focus')).y }, { x: finalFocus.x, y: finalFocus.y });
  assert.deepEqual({ x: (await rect('notes')).x, y: (await rect('notes')).y }, finalNotes);
  assert.deepEqual({ x: (await rect('clipboard')).x, y: (await rect('clipboard')).y }, finalClipboard);
  await noOverlap();
  for (const id of ['notes', 'clipboard']) assert.equal((await rect(id)).width, 330);
  pass('Dépôt : positions finales identiques aux trois aperçus, tailles conservées, aucune superposition');
  await reload();
  assert.deepEqual({ x: (await rect('notes')).x, y: (await rect('notes')).y }, finalNotes);
  await noOverlap();
  pass('Positions des widgets poussés sauvegardées et restaurées');
}

async function themeAndSystem() {
  const settings = await settingsNow();
  settings.theme = 'dark';
  settings.widgets.system = true;
  await evaluate(`window.widgetsApi.saveSettings(${JSON.stringify(settings)})`);
  await reload();
  assert.equal((await evaluate('window.widgetsApi.toggleDesktop("system")')).visible, true);
  await waitFor(() => Boolean(findDesktop('Performances')));
  const desk = findDesktop('Performances');
  assert.deepEqual(desk.getMinimumSize(), [350, constraints('system', settings).height]);
  pass('Fenêtre de bureau Performances : minimum 350 × 270, identique à la carte');
  const colors = await evaluate(`(() => { const s = getComputedStyle(document.querySelector('[data-widget=notes] .note-title')); return [document.documentElement.dataset.theme, s.color]; })()`);
  assert.equal(colors[0], 'dark');
  fs.writeFileSync(path.join(output, 'phase4-sombre.png'), (await main.webContents.capturePage()).toPNG());
  pass('Thème sombre appliqué aux nouveaux widgets');
  desk.close();
}

app.whenReady().then(async () => {
  const { webContents } = await import('electron');
  installInputCompat(webContents.getAllWebContents()[0] || (await new Promise((resolve) => app.once('web-contents-created', (_e, c) => resolve(c)))));
  fs.mkdirSync(output, { recursive: true });
  try {
    assert.equal(process.env.WIDGET_WINDOWS_TEST, '1');
    session.defaultSession.enableNetworkEmulation({ offline: true });
    main = BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'widget_MMI');
    main.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });
    main.setContentSize(1280, 1000);
    await waitFor(() => evaluate('Boolean(window.widgetsApi)'));
    // Notes et Presse-papiers sont vérifiés par tests/phase5-windows.js (fonctionnement de la phase 5).
    if (restore) {
      await reload();
      await noOverlap();
      const saved = (await settingsNow()).layout;
      for (const id of ['focus', 'notes', 'clipboard']) assert.deepEqual({ x: (await rect(id)).x, y: (await rect(id)).y }, { x: saved[id].x, y: saved[id].y });
      pass('Positions des widgets retrouvées après fermeture et réouverture de l’application');
      await evaluate('window.widgetsApi.setClipboardPaused(false)');
    } else {
      // Le presse-papiers réel n'est pas utilisé ici : surveillance en pause pendant ce scénario.
      await evaluate('window.widgetsApi.setClipboardPaused(true)');
      await placement();
      await themeAndSystem();
    }
    assert.deepEqual(errors, []);
    pass('Aucune erreur JavaScript ou CSP');
    fs.writeFileSync(path.join(output, restore ? 'phase4-restore.json' : 'phase4.json'), JSON.stringify({ ok: true, checks }, null, 2));
    app.quit();
  } catch (error) {
    fs.writeFileSync(path.join(output, restore ? 'phase4-restore.json' : 'phase4.json'), JSON.stringify({ ok: false, checks, errors, error: error.stack }, null, 2));
    app.exit(1);
  }
});
