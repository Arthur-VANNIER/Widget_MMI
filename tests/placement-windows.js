import '../src/main/main.js';
import { installInputCompat } from './input-compat.js';
import { app, BrowserWindow, session } from 'electron';
import { defaultSettings } from '../src/shared/settings.js';
import { overlaps, constraints } from '../src/shared/placement.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Test seulement : session Windows verrouillée = fenêtre jugée « cachée » par Chromium, gestes simulés
// ignorés. Même réglage que le test de la phase 6.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const output = path.resolve('tests/results');
const scale = process.env.PLACEMENT_SCALE || '1';
const checks = [];
const errors = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let main;
const evaluate = (code) => main.webContents.executeJavaScript(code, true);
async function waitFor(test) {
  for (let i = 0; i < 100; i++) { if (await test()) return; await delay(50); }
  throw new Error('Délai dépassé : ' + String(test));
}
const pass = (label) => checks.push(label);
const read = () => evaluate('window.widgetsApi.getSettings().then(result => result.value)');
const rect = (id) => evaluate(`(() => { const s = document.querySelector('[data-widget=${id}]').style; return { x: parseFloat(s.left), y: parseFloat(s.top), width: parseFloat(s.width), height: parseFloat(s.height) }; })()`);
async function reload() {
  await new Promise((resolve) => { main.webContents.once('did-finish-load', resolve); main.webContents.reload(); });
  await waitFor(() => evaluate('Boolean(document.querySelector("[data-widget=focus]"))'));
  await waitFor(() => evaluate('document.querySelector("#save-status").textContent.startsWith("Paramètres enregistrés")'));
}
async function scene(extra = {}) {
  const settings = defaultSettings();
  for (const id of Object.keys(settings.widgets)) settings.widgets[id] = ['focus', 'calendar'].includes(id);
  settings.layout.focus = { x: 0, y: 0, width: 390, height: 420, order: 0, locked: false };
  settings.layout.calendar = { x: 500, y: 0, width: 400, height: 560, order: 1, locked: false };
  Object.assign(settings, extra);
  const result = await evaluate(`window.widgetsApi.saveSettings(${JSON.stringify(settings)})`);
  assert.equal(result.ok, true);
  await reload();
}
async function begin(id, part = '.card-drag-handle') {
  main.show();
  main.focus();
  await delay(100);
  const point = await evaluate(`(() => { const item = document.querySelector('[data-widget=${id}] ${part}'); item.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = item.getBoundingClientRect(); return { x: Math.round(r.x + Math.min(20, r.width / 2)), y: Math.round(r.y + r.height / 2) }; })()`);
  assert.equal(await evaluate(`Boolean(document.elementFromPoint(${point.x}, ${point.y})?.closest('[data-widget=${id}] ${part}'))`), true, 'Cible visible : ' + part + ' ' + JSON.stringify(point));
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
async function end(point) {
  main.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left' });
  await delay(100);
}
const preview = () => evaluate(`(() => { const p = document.querySelector('.drag-preview:not(.is-displaced)'); return p && { x: parseFloat(p.style.left), y: parseFloat(p.style.top), valid: p.dataset.valid, label: p.textContent }; })()`);
const ghost = (id) => evaluate(`(() => { const p = document.querySelector('.drag-preview.is-displaced[data-widget-preview=${id}]'); return p && { x: parseFloat(p.style.left), y: parseFloat(p.style.top), width: parseFloat(p.style.width), height: parseFloat(p.style.height) }; })()`);
async function noOverlap() {
  const rects = await evaluate(`Array.from(document.querySelectorAll('.managed-card'), c => ({ x: parseFloat(c.style.left), y: parseFloat(c.style.top), width: parseFloat(c.style.width), height: parseFloat(c.style.height) }))`);
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) assert.equal(overlaps(rects[i], rects[j]), false);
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
    await scene();
    const ratio = await evaluate('devicePixelRatio');
    assert.ok(Math.abs(ratio - Number(scale)) < .02, `DPI attendu ${scale}, obtenu ${ratio}`);

    let start = await begin('focus');
    let endPoint = await move(start, 500, 0);
    const taking = await preview();
    const pushed = await ghost('calendar');
    assert.equal(taking.valid, 'true');
    assert.ok(pushed, 'Aperçu du widget poussé visible');
    await end(endPoint);
    assert.deepEqual({ x: (await rect('focus')).x, y: (await rect('focus')).y }, { x: taking.x, y: taking.y });
    assert.deepEqual({ x: (await rect('calendar')).x, y: (await rect('calendar')).y }, { x: pushed.x, y: pushed.y });
    assert.equal(await evaluate('document.querySelectorAll(".drag-preview").length'), 0);
    await noOverlap();
    pass('Prise de place : deux aperçus, positions finales identiques aux aperçus');

    await scene({ layout: { ...defaultSettings().layout, focus: { x: 0, y: 0, width: 390, height: 420, order: 0, locked: false }, calendar: { x: 500, y: 0, width: 400, height: 560, order: 1, locked: true } } });
    start = await begin('focus');
    endPoint = await move(start, 500, 0);
    assert.equal((await preview()).valid, 'false');
    assert.equal((await preview()).label, 'Widget verrouillé : dépôt impossible');
    assert.equal(await ghost('calendar'), null);
    await end(endPoint);
    assert.deepEqual(await rect('focus'), { x: 0, y: 0, width: 390, height: 420 });
    assert.deepEqual(await rect('calendar'), { x: 500, y: 0, width: 400, height: 560 });
    pass('Widget verrouillé jamais poussé ; dépôt impossible signalé, rien ne bouge');

    await scene();
    start = await begin('focus');
    endPoint = await move(start, 106, 576);
    const aligned = await preview();
    assert.equal(aligned.valid, 'true');
    assert.equal(aligned.x, 110);
    assert.equal(aligned.y, 572);
    assert.equal(await evaluate('document.querySelector(".snap-guide.vertical").style.left'), '500px');
    assert.equal(await evaluate('document.querySelector(".snap-guide.horizontal").style.top'), '572px');
    await end(endPoint);
    assert.equal((await rect('focus')).x, aligned.x);
    assert.equal((await rect('focus')).y, aligned.y);
    assert.equal(await evaluate('document.querySelector(".drag-preview") === null && document.querySelector(".snap-guide") === null'), true);
    await noOverlap();
    pass('Accrochage réel sur deux axes ; guides, aperçu et position finale identiques');
    await reload();
    assert.equal((await rect('focus')).y, 572);
    pass('Position sauvegardée et restaurée');

    await scene();
    start = await begin('focus');
    await move(start, 70, 50);
    main.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    main.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await delay(80);
    assert.equal((await rect('focus')).x, 0);
    assert.equal(await preview(), null);
    await end(start);
    pass('Échap annule le geste et retire immédiatement les repères');

    await scene();
    start = await begin('focus');
    await evaluate('window.scrollBy(0, 40)');
    await waitFor(async () => (await preview())?.valid === 'true');
    const scrolledPreview = await preview();
    await end(start);
    assert.equal((await rect('focus')).y, scrolledPreview.y);
    pass('Défilement pendant le déplacement : aperçu et dépôt cohérents');
    await scene();
    start = await begin('focus', '.card-resize-grip');
    endPoint = await move(start, 300, 0);
    await end(endPoint);
    assert.equal((await rect('focus')).width, 488);
    await noOverlap();
    pass('Redimensionnement horizontal arrêté à 12 pixels du voisin');
    start = await begin('focus', '.card-resize-grip');
    endPoint = await move(start, -800, -800);
    await end(endPoint);
    assert.deepEqual(await rect('focus'), { x: 0, y: 0, width: 390, height: 420 });
    await evaluate('window.widgetsApi.controlFocus("reset")');
    await evaluate('window.widgetsApi.setFocusDuration(180)');
    await waitFor(() => evaluate('document.querySelector(".focus-time").textContent === "180:00"'));
    const readable = await evaluate(`(() => { const body = document.querySelector('[data-widget=focus] .card-body'); const box = body.getBoundingClientRect(); return body.scrollHeight <= body.clientHeight + 1 && [...body.querySelectorAll('button,.focus-time')].every(item => { const r = item.getBoundingClientRect(); return r.left >= box.left && r.right <= box.right && r.bottom <= box.bottom && r.top >= box.top; }); })()`);
    assert.equal(readable, true);
    fs.writeFileSync(path.join(output, `placement-focus-min-${scale}.png`), (await main.webContents.capturePage()).toPNG());
    pass('Focus à sa taille minimale : temps, boutons et durée entièrement visibles');
    await reload();
    assert.equal((await rect('focus')).height, 420);
    assert.equal((await rect('focus')).width, 390);
    pass('Dimensions minimales sauvegardées et restaurées');

    const settings = await read();
    settings.widgets.notes = true;
    settings.layout.notes = { x: 0, y: 650, width: 390, height: 280, locked: false, order: 3 };
    await evaluate(`window.widgetsApi.saveSettings(${JSON.stringify(settings)})`);
    await reload();
    start = await begin('focus', '.card-resize-grip');
    endPoint = await move(start, 0, 400);
    await end(endPoint);
    assert.equal((await rect('focus')).height, 638);
    await noOverlap();
    pass('Redimensionnement vertical arrêté avant collision');
    start = await begin('focus', '.card-resize-grip');
    endPoint = await move(start, 250, 250);
    await end(endPoint);
    await noOverlap();
    pass('Redimensionnement diagonal sans superposition');

    await scene();
    await evaluate("document.querySelector('[data-widget=calendar] .card-actions button:last-child').click()");
    await waitFor(() => evaluate('!document.querySelector("[data-widget=calendar]")'));
    start = await begin('focus');
    endPoint = await move(start, 500, 0);
    await end(endPoint);
    const protectedFocus = await rect('focus');
    await evaluate('document.querySelector("#open-settings").click()');
    await evaluate('document.querySelector("input[aria-label=Calendrier]").click()');
    await evaluate('document.querySelector("#close-settings").click()');
    await noOverlap();
    assert.deepEqual(await rect('focus'), protectedFocus);
    pass('Réactivation à une place libre sans déplacer le widget déjà présent');
    const allBefore = await read();
    main.setContentSize(760, 650);
    await delay(150);
    await noOverlap();
    // Phase 9 : aucune barre horizontale ; les widgets qui débordent passent dessous, à l'affichage seulement.
    assert.equal(await evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth && document.querySelector(".canvas-scroll").scrollWidth <= document.querySelector(".canvas-scroll").clientWidth'), true);
    assert.equal(await evaluate('[...document.querySelectorAll(".widget-card")].every((card) => card.getBoundingClientRect().right <= document.querySelector(".widget-grid").getBoundingClientRect().right + 1)'), true);
    assert.deepEqual((await read()).layout, allBefore.layout);
    pass('Petite fenêtre : aucun défilement horizontal, aucune superposition, disposition enregistrée intacte');
    main.setContentSize(1280, 1000);

    // Phase 9 : « Ranger » retire l'espace vide (calendrier collé à 12 px de Focus), puis « Annuler » restaure.
    await scene();
    await evaluate('document.querySelector("#tidy-widgets").click()');
    await waitFor(async () => (await read()).layout.calendar.x === 402);
    await noOverlap();
    await evaluate('document.querySelector("#app-message button").click()');
    await waitFor(async () => (await read()).layout.calendar.x === 500);
    assert.equal((await rect('calendar')).x, 500);
    pass('Ranger retire les espaces vides ; Annuler rétablit la disposition');

    const broken = defaultSettings();
    broken.layout.calendar.x = 0;
    broken.layout.calendar.y = 0;
    broken.layout.focus.height = 220;
    await scene(broken);
    await noOverlap();
    assert.equal((await rect('focus')).height, 420);
    pass('Chargement d’une ancienne disposition trop petite et superposée corrigé');

    const perf = defaultSettings();
    perf.widgets.system = true;
    perf.widgets.calendar = false;
    perf.widgets.countdown = false;
    perf.layout.system = { x: 500, y: 0, width: 350, height: 220, order: 3, locked: false };
    perf.layout.focus.width = 390;
    await scene(perf);
    // Cinq catégories : 270 px au minimum, bien moins que les 775 px imposés auparavant.
    assert.equal((await rect('system')).height, constraints('system', perf).height);
    assert.equal(constraints('system', perf).height, 270);
    // Les compteurs GPU et réseau arrivent après le premier relevé Windows (jusqu'à ~12 s).
    for (let i = 0; i < 60 && await evaluate('document.querySelectorAll("[data-widget=system] .system-row").length < 5'); i++) await delay(250);
    const compact = await evaluate(`(() => { const body = document.querySelector('[data-widget=system] .card-body'); const box = body.getBoundingClientRect();
      const rows = [...body.querySelectorAll('.system-row')].slice(0, 5);
      return { compact: body.classList.contains('is-compact'), noHorizontal: body.scrollWidth <= body.clientWidth,
        firstRowsVisible: rows.length >= 3 && rows.every(row => { const r = row.getBoundingClientRect(); return r.top >= box.top && r.bottom <= box.bottom + 0.5; }),
        noOverlapInside: rows.every((row, i) => i === 0 || rows[i - 1].getBoundingClientRect().bottom <= row.getBoundingClientRect().top) }; })()`);
    assert.deepEqual(compact, { compact: true, noHorizontal: true, firstRowsVisible: true, noOverlapInside: true });
    fs.writeFileSync(path.join(output, `placement-system-min-${scale}.png`), (await main.webContents.capturePage()).toPNG());
    pass('Performances au minimum (270 px) : mode compact, une ligne lisible par catégorie, rien de coupé');
    start = await begin('system', '.card-resize-grip');
    endPoint = await move(start, 300, 400);
    await end(endPoint);
    assert.ok((await rect('system')).height >= 600);
    await delay(1200);
    await waitFor(() => evaluate('!document.querySelector("[data-widget=system] .card-body").classList.contains("is-compact")'));
    assert.equal(await evaluate('Boolean(document.querySelector("[data-widget=system] .system-sparkline"))'), true);
    pass('Performances agrandi : retour automatique à l’affichage complet avec courbe');
    start = await begin('system', '.card-resize-grip');
    endPoint = await move(start, -800, -800);
    await end(endPoint);
    assert.equal((await rect('system')).height, 270);
    assert.equal((await rect('system')).width, 350);
    await reload();
    assert.equal((await rect('system')).height, 270);
    await noOverlap();
    pass('Hauteur de Performances réduite à la souris, sauvegardée et restaurée');
    fs.writeFileSync(path.join(output, `placement-${scale}.png`), (await main.webContents.capturePage()).toPNG());
    assert.deepEqual(errors, []);
    pass('Aucune erreur JavaScript ou CSP');
    fs.writeFileSync(path.join(output, `placement-${scale}.json`), JSON.stringify({ ok: true, ratio, checks }, null, 2));
    app.quit();
  } catch (error) {
    fs.writeFileSync(path.join(output, `placement-${scale}.json`), JSON.stringify({ ok: false, checks, errors, error: error.stack }, null, 2));
    app.exit(1);
  }
});
