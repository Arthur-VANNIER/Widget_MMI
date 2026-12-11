import '../src/main/main.js';
import { installInputCompat } from './input-compat.js';
import { app, BrowserWindow, session, clipboard, screen, safeStorage } from 'electron';
import { defaultSettings } from '../src/shared/settings.js';
import { constraints } from '../src/shared/placement.js';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/*
 * Scénarios réels de la phase 5 : widgets du bureau (verrou, redimensionnement, écrans),
 * Notes rapides (rédaction, Terminer, notes terminées, ordre, sélection, reprise, synchronisation)
 * et Presse-papiers (surveillance permanente, secrets FICTIFS, marqueurs, apps exclues, pause).
 * Le presse-papiers Windows de la session est utilisé : son texte est remis à la fin.
 * Une vraie souris Windows est utilisée pour déplacer et redimensionner les fenêtres du bureau.
 */
const output = path.resolve('tests/results');
const profile = path.resolve('data/test-profile');
const stateFile = path.join(profile, 'phase5-state.json');
const restore = process.argv.includes('--restore');
const checks = [];
const errors = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let main;
let realMouse = false; // vraie souris utilisable (session ouverte, widget visible au premier plan)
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
const findDesktop = (title) => BrowserWindow.getAllWindows().find((win) => win !== main && !win.isDestroyed() && win.getTitle() === title);
const settingsNow = () => evaluate('window.widgetsApi.getSettings().then(r => r.value)');
const notesNow = () => evaluate('window.widgetsApi.getNotes()');
const clip = () => evaluate('window.widgetsApi.getClipboard()');
const watchError = (win) => win.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });

async function reload() {
  await new Promise((resolve) => { main.webContents.once('did-finish-load', resolve); main.webContents.reload(); });
  await waitFor(() => evaluate('document.querySelector("#save-status").textContent.startsWith("Paramètres enregistrés")'));
}
async function saveSettings(patch) {
  const next = { ...(await settingsNow()), ...patch };
  const result = await evaluate(`window.widgetsApi.saveSettings(${JSON.stringify(next)})`);
  assert.equal(result.ok, true, result.error);
  return result.value;
}
async function openDesktop(id, title) {
  if (!findDesktop(title)) assert.equal((await evaluate(`window.widgetsApi.toggleDesktop(${JSON.stringify(id)})`)).visible, true);
  await waitFor(() => Boolean(findDesktop(title)));
  const desk = findDesktop(title);
  watchError(desk);
  await waitFor(() => evaluate('document.querySelector("#desktop-lock svg") !== null', desk));
  return desk;
}
// Clic réel (événements souris Chromium) au centre d'un élément d'une fenêtre.
async function click(selector, win = main, modifiers = []) {
  const point = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`, win);
  win.webContents.sendInputEvent({ type: 'mouseMove', ...point });
  win.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1, modifiers });
  win.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1, modifiers });
  await delay(150);
}
function key(win, keyCode, modifiers = []) {
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
}
// Vraie souris Windows : coordonnées logiques Electron converties en pixels physiques.
// Sécurité : le script vérifie que la fenêtre sous le point de départ est bien ce widget ;
// sinon il ne clique pas du tout (aucune autre application ne peut recevoir le clic).
async function realDrag(win, from, to, optional = false) {
  const handle = win.getNativeWindowHandle();
  const hwnd = handle.length >= 8 ? handle.readBigUInt64LE(0).toString() : String(handle.readUInt32LE(0));
  const a = screen.dipToScreenPoint(from);
  const b = screen.dipToScreenPoint(to);
  // Un widget de bureau qui perd le focus est renvoyé au fond : le focus est d'abord rendu
  // à la fenêtre principale, puis le widget passe au premier plan le temps du geste.
  main.focus();
  await delay(500);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
  await delay(250);
  // Lancement asynchrone : Electron doit rester libre de traiter la souris pendant le geste.
  const result = await new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('tests/real-mouse.ps1'),
      hwnd, String(Math.round(a.x)), String(Math.round(a.y)), String(Math.round(b.x)), String(Math.round(b.y))], { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (data) => { stderr += data; });
    const timer = setTimeout(() => child.kill(), 30000);
    child.on('exit', (status) => { clearTimeout(timer); resolve({ status, stderr }); });
  });
  win.setAlwaysOnTop(false);
  if (optional && result.status === 3) return false;
  assert.equal(result.status, 0, 'souris réelle : ' + (result.stderr || result.status));
  await delay(700);
  return true;
}
const near = (a, b, tolerance = 3) => Math.abs(a - b) <= tolerance;

// ---------------------------------------------------------------------------------------------
async function setup() {
  const settings = defaultSettings();
  for (const id of Object.keys(settings.widgets)) settings.widgets[id] = ['focus', 'notes', 'clipboard'].includes(id);
  settings.layout.focus = { x: 0, y: 0, width: 390, height: 420, order: 0, locked: false };
  settings.layout.notes = { x: 402, y: 0, width: 360, height: 420, order: 3, locked: false };
  settings.layout.clipboard = { x: 774, y: 0, width: 360, height: 420, order: 7, locked: false };
  settings.clipboardExcludedApps = defaultSettings().clipboardExcludedApps;
  await evaluate(`window.widgetsApi.saveSettings(${JSON.stringify(settings)})`);
  await evaluate('window.widgetsApi.setClipboardPaused(false)');
  await reload();
}

async function notesScenario() {
  const card = '[data-widget=notes]';
  assert.equal(await evaluate(`Boolean(document.querySelector('${card} .notes-compose .note-title') && document.querySelector('${card} .notes-compose .note-text') && document.querySelector('${card} .notes-finish'))`), true);
  assert.equal(await evaluate(`document.querySelector('${card} .notes-finish').disabled`), true);
  pass('Notes : rédaction affichée immédiatement (titre, texte, « Terminer » désactivé tant que vide)');

  await evaluate(`document.querySelector('${card} .note-title').focus()`);
  main.webContents.insertText('Courses');
  await evaluate(`document.querySelector('${card} .note-text').focus()`);
  main.webContents.insertText('Pain\nLait');
  await waitFor(async () => { const { draft } = await notesNow(); return draft.title === 'Courses' && draft.text === 'Pain\nLait'; });
  pass('Brouillon enregistré automatiquement pendant la saisie');
  await click(`${card} .notes-archive`);
  assert.equal(await evaluate(`Boolean(document.querySelector('${card} .notes-storage'))`), true);
  await click(`${card} .notes-storage .note-back`);
  assert.deepEqual(await evaluate(`[document.querySelector('${card} .note-title').value, document.querySelector('${card} .note-text').value]`), ['Courses', 'Pain\nLait']);
  pass('Changement de vue sans perte du brouillon');

  await click(`${card} .notes-finish`);
  await waitFor(async () => (await notesNow()).notes.length === 1);
  const afterFinish = await notesNow();
  assert.deepEqual([afterFinish.draft.title, afterFinish.draft.text], ['', '']);
  assert.deepEqual(await evaluate(`[document.querySelector('${card} .note-title').value, document.querySelector('${card} .note-text').value, Boolean(document.querySelector('${card} .notes-compose'))]`), ['', '', true]);
  assert.match(await evaluate(`document.querySelector('${card} .notes-compose .note-status').textContent`), /« Courses » rangée/);
  // Deuxième clic immédiat : rien de plus (bouton désactivé, révision déjà utilisée).
  await evaluate(`document.querySelector('${card} .notes-finish').click()`);
  await delay(300);
  assert.equal((await notesNow()).notes.length, 1);
  pass('« Terminer » : note rangée, champs vidés après succès, rédaction vide prête, pas de doublon');

  const long = 'Première ligne très longue qui dépasse largement la largeur du widget pour vérifier la troncature propre';
  await evaluate(`document.querySelector('${card} .note-text').focus()`);
  main.webContents.insertText(long + '\nSeconde ligne');
  await waitFor(async () => (await notesNow()).draft.text.startsWith('Première'));
  key(main, 'Enter', ['control']);
  await waitFor(async () => (await notesNow()).notes.length === 2);
  await evaluate(`document.querySelector('${card} .note-title').focus()`);
  main.webContents.insertText('Idée');
  await evaluate(`document.querySelector('${card} .note-text').focus()`);
  main.webContents.insertText('Texte de l’idée');
  await waitFor(async () => (await notesNow()).draft.title === 'Idée');
  await click(`${card} .notes-finish`);
  await waitFor(async () => (await notesNow()).notes.length === 3);
  pass('Ctrl+Entrée équivaut à « Terminer »');

  await click(`${card} .notes-archive`);
  const rows = await evaluate(`[...document.querySelectorAll('${card} .note-row')].map(r => ({ name: r.querySelector('strong').textContent, first: r.querySelector('.note-row-main span').textContent, cut: r.querySelector('strong').scrollWidth > r.querySelector('strong').clientWidth }))`);
  assert.deepEqual(rows.map((row) => row.name), ['Idée', long, 'Courses']);
  assert.deepEqual(rows.map((row) => row.first), ['Texte de l’idée', 'Seconde ligne', 'Pain']);
  assert.equal(rows[1].cut, true, 'titre long tronqué à l’affichage');
  assert.equal((await notesNow()).notes[1].text, long + '\nSeconde ligne', 'contenu d’origine intact');
  pass('Notes terminées : titre (ou 1re ligne sans titre) et première ligne, texte long tronqué sans modification');

  await click(`${card} .note-row:nth-child(3)`);
  assert.equal(await evaluate(`document.querySelector('${card} .notes-note .note-text').value`), 'Pain\nLait');
  await evaluate(`(() => { const t = document.querySelector('${card} .notes-note .note-text'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); })()`);
  main.webContents.insertText('\nŒufs');
  await waitFor(async () => (await notesNow()).notes.find((note) => note.title === 'Courses')?.text === 'Pain\nLait\nŒufs');
  assert.equal((await notesNow()).notes.length, 3);
  key(main, 'Escape');
  await waitFor(() => evaluate(`Boolean(document.querySelector('${card} .notes-storage'))`));
  pass('Ancienne note consultée et modifiée directement, sans créer de deuxième note');

  // Ordre : clavier (Alt+Bas), puis glisser-déposer par la poignée.
  await evaluate(`document.querySelector('${card} .note-row').focus()`);
  key(main, 'Down', ['alt']);
  await waitFor(async () => (await notesNow()).notes[0].text.startsWith('Première'));
  const handle = await evaluate(`(() => { const rows = document.querySelectorAll('${card} .note-row'); const h = rows[2].querySelector('.note-handle').getBoundingClientRect(); const top = rows[0].getBoundingClientRect(); return { x: Math.round(h.x + h.width / 2), y: Math.round(h.y + h.height / 2), top: Math.round(top.y + 4) }; })()`);
  main.show();
  main.focus();
  await delay(100);
  main.webContents.sendInputEvent({ type: 'mouseMove', x: handle.x, y: handle.y });
  await delay(40);
  main.webContents.sendInputEvent({ type: 'mouseDown', x: handle.x, y: handle.y, button: 'left', clickCount: 1 });
  await delay(40);
  for (const y of [handle.y - 20, handle.y - 50, handle.top]) { main.webContents.sendInputEvent({ type: 'mouseMove', x: handle.x, y }); await delay(60); }
  main.webContents.sendInputEvent({ type: 'mouseUp', x: handle.x, y: handle.top, button: 'left', clickCount: 1 });
  await waitFor(async () => (await notesNow()).notes[0].title === 'Courses', 4000);
  const order = (await notesNow()).notes.map((note) => note.title || note.text.split('\n')[0]);
  assert.deepEqual(order, ['Courses', long, 'Idée']);
  pass('Réorganisation manuelle : Alt+flèches et glisser-déposer, ordre enregistré');

  // Sélection multiple (Ctrl+clic) puis suppression et annulation.
  await click(`${card} .note-row:nth-child(1)`, main, ['control']);
  await click(`${card} .note-row:nth-child(3)`, main, ['control']);
  assert.equal(await evaluate(`document.querySelector('${card} .notes-selection-count').textContent`), '2 sélectionnées');
  await click(`${card} .notes-selection-actions .is-danger`);
  await waitFor(async () => (await notesNow()).notes.length === 1);
  assert.match(await evaluate(`document.querySelector('${card} .notes-toast').textContent`), /2 notes supprimées.*Annuler/);
  await click(`${card} .notes-undo`);
  await waitFor(async () => (await notesNow()).notes.length === 3);
  assert.deepEqual((await notesNow()).notes.map((note) => note.title || note.text.split('\n')[0]), order);
  pass('Sélection multiple, suppression de plusieurs notes, Annuler les remet à leur place');
  await click(`${card} .note-row:nth-child(2)`, main, ['control']);
  assert.equal(await evaluate(`document.querySelector('${card} .notes-selection-count').textContent`), '1 sélectionnée');
  await click(`${card} [aria-label="Monter la note"]`);
  await waitFor(async () => (await notesNow()).notes[0].text.startsWith('Première'));
  await click(`${card} .notes-text-button[aria-pressed="true"]`);
  pass('Sélection individuelle et boutons Monter / Descendre (alternative au glisser)');

  // Reprise d'une note alors qu'un brouillon est en cours : la question est posée.
  await click(`${card} .notes-storage .note-back`);
  await evaluate(`document.querySelector('${card} .note-title').focus()`);
  main.webContents.insertText('Brouillon en cours');
  await waitFor(async () => (await notesNow()).draft.title === 'Brouillon en cours');
  await click(`${card} .notes-archive`);
  await evaluate(`[...document.querySelectorAll('${card} .note-row')].find(r => r.textContent.includes('Idée')).click()`);
  await click(`${card} [aria-label="Reprendre dans la rédaction"]`);
  await waitFor(() => evaluate(`!document.querySelector('${card} .notes-confirm').hidden`));
  assert.equal((await notesNow()).draft.title, 'Brouillon en cours', 'brouillon intact tant que rien n’est choisi');
  await click(`${card} .notes-confirm .button.primary`);
  await waitFor(async () => (await notesNow()).draft.title === 'Idée');
  const resumed = await notesNow();
  assert.ok(resumed.notes.some((note) => note.title === 'Brouillon en cours'));
  assert.equal(resumed.notes.some((note) => note.title === 'Idée'), false);
  assert.equal(await evaluate(`document.querySelector('${card} .note-title').value`), 'Idée');
  pass('Reprise d’une note avec brouillon en cours : question posée, ancien brouillon rangé, aucune perte');
  fs.writeFileSync(path.join(output, 'phase5-notes.png'), (await main.webContents.capturePage()).toPNG());
}

async function desktopScenario() {
  const card = '[data-widget=notes]';
  const desk = await openDesktop('notes', 'Notes rapides');
  await waitFor(() => evaluate('document.querySelector(".note-title").value === "Idée"', desk));
  pass('Bureau : le brouillon en cours est le même que dans l’application');
  assert.equal(desk.isMovable(), true);
  assert.equal(desk.isResizable(), true);
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#desktop-grip")).display', desk), 'block');
  const minimum = constraints('notes', await settingsNow());
  const cardBefore = (await settingsNow()).layout.notes;

  // Redimensionnement : clavier sur la poignée (horizontal, vertical), puis vraie souris (diagonal).
  // Place de départ connue, loin des bords, pour laisser la place de grandir.
  const work = screen.getPrimaryDisplay().workArea;
  desk.setBounds({ x: work.x + 300, y: work.y + 120, width: 360, height: 420 });
  await delay(800);
  let start = desk.getBounds();
  desk.focus();
  desk.webContents.focus();
  await delay(200);
  await evaluate('document.querySelector("#desktop-grip").focus()', desk);
  await waitFor(() => evaluate('document.hasFocus() && document.activeElement.id === "desktop-grip"', desk), 4000);
  for (const [code, width, height] of [['Right', 20, 0], ['Right', 40, 0], ['Down', 40, 20]]) {
    key(desk, code);
    await waitFor(() => desk.getBounds().width === start.width + width && desk.getBounds().height === start.height + height, 4000)
      .catch(() => { throw new Error('Clavier : ' + JSON.stringify({ code, start, now: desk.getBounds() })); });
  }
  pass('Redimensionnement horizontal et vertical (poignée au clavier)');
  start = desk.getBounds();
  realMouse = await realDrag(desk, { x: start.x + start.width - 6, y: start.y + start.height - 6 }, { x: start.x + start.width + 54, y: start.y + start.height + 44 }, true);
  if (realMouse) {
    const diagonal = desk.getBounds();
    assert.ok(near(diagonal.width, start.width + 60, 4) && near(diagonal.height, start.height + 50, 4), JSON.stringify({ start, diagonal }));
    assert.equal(diagonal.x, start.x);
    pass('Redimensionnement diagonal avec la vraie souris Windows sur la poignée');
    start = desk.getBounds();
    const reached = await realDrag(desk, { x: start.x + start.width - 1, y: start.y + Math.round(start.height / 2) }, { x: start.x + start.width + 39, y: start.y + Math.round(start.height / 2) }, true);
    const edge = desk.getBounds();
    if (reached && near(edge.width, start.width + 40, 6)) pass('Bord droit natif de Windows : redimensionnement à la vraie souris');
    else checks.push('NON VÉRIFIÉ : bord natif non saisi par la souris du test (largeur ' + start.width + ' → ' + edge.width + ') ; à vérifier à la main');
  } else {
    checks.push('NON VÉRIFIÉ : souris réelle impossible (une autre fenêtre, par exemple l’écran de verrouillage Windows, couvre le widget) ; aucun clic envoyé');
    await evaluate(`window.widgetsApi.beginDesktopResize().then(b => window.widgetsApi.resizeDesktop({ width: b.bounds.width + 60, height: b.bounds.height + 50 })).then(() => window.widgetsApi.endDesktopResize())`, desk);
    await waitFor(() => desk.getBounds().width === start.width + 60 && desk.getBounds().height === start.height + 50);
    pass('Redimensionnement diagonal par la commande de la poignée (repli sans souris réelle)');
  }
  await evaluate('window.widgetsApi.beginDesktopResize().then(() => window.widgetsApi.resizeDesktop({ width: 10, height: 10 })).then(() => window.widgetsApi.endDesktopResize())', desk);
  await waitFor(() => desk.getBounds().width === minimum.width && desk.getBounds().height === minimum.height);
  assert.deepEqual(desk.getMinimumSize(), [minimum.width, minimum.height]);
  assert.equal(await evaluate('(() => { const b = document.querySelector(".notes-finish").getBoundingClientRect(); return b.bottom <= innerHeight && b.right <= innerWidth; })()', desk), true);
  pass(`Taille minimale respectée (${minimum.width} × ${minimum.height}) ; « Terminer » reste visible et utilisable`);
  await evaluate('window.widgetsApi.beginDesktopResize().then(b => window.widgetsApi.resizeDesktop({ width: 380, height: 460 })).then(() => window.widgetsApi.endDesktopResize())', desk);
  await waitFor(() => desk.getBounds().width === 380);

  // Déplacement par la barre du haut (vraie souris si possible, sinon déplacement Windows simulé).
  start = desk.getBounds();
  if (realMouse) await realDrag(desk, { x: start.x + 70, y: start.y + 17 }, { x: start.x - 50, y: start.y + 77 });
  else desk.setPosition(start.x - 120, start.y + 60);
  const moved = desk.getBounds();
  assert.ok(near(moved.x, start.x - 120, 4) && near(moved.y, start.y + 60, 4), JSON.stringify({ start, moved }));
  await delay(800);
  assert.deepEqual((await settingsNow()).desktop.notes.bounds, desk.getBounds());
  assert.deepEqual((await settingsNow()).layout.notes, cardBefore);
  pass(`Déplacement ${realMouse ? 'à la vraie souris' : 'de la fenêtre (simulé)'} enregistré ; la carte de l’application garde sa propre place et sa taille`);
  // Fenêtre poussée en partie hors de l'écran : ramenée dans la zone utile à la fin du geste.
  const area = screen.getDisplayMatching(desk.getBounds()).workArea;
  desk.setPosition(area.x + area.width - 100, area.y + area.height - 50);
  await waitFor(() => { const b = desk.getBounds(); return b.x + b.width <= area.x + area.width && b.y + b.height <= area.y + area.height; });
  pass('Widget lâché en partie hors écran ou sous la barre des tâches : ramené dans la zone utile');
  desk.setPosition(start.x - 120, start.y + 60);
  await delay(800);

  // Verrou.
  await evaluate('document.querySelector("#desktop-lock").click()', desk);
  await waitFor(() => !desk.isMovable());
  assert.equal(desk.isResizable(), false);
  assert.equal((await settingsNow()).desktop.notes.locked, true);
  assert.equal(await evaluate('document.querySelector("#desktop-lock").getAttribute("aria-pressed")', desk), 'true');
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#desktop-grip")).display', desk), 'none');
  assert.deepEqual(desk.getMinimumSize(), [minimum.width, minimum.height], 'minimum gardé après setResizable');
  pass('Verrouillage : cadenas fermé, fenêtre ni déplaçable ni redimensionnable, état enregistré');
  const locked = desk.getBounds();
  if (realMouse) {
    await realDrag(desk, { x: locked.x + 70, y: locked.y + 17 }, { x: locked.x + 190, y: locked.y + 97 });
    await realDrag(desk, { x: locked.x + locked.width - 2, y: locked.y + locked.height - 2 }, { x: locked.x + locked.width + 80, y: locked.y + locked.height + 80 });
  }
  assert.equal((await evaluate('window.widgetsApi.beginDesktopResize()', desk)).ok, false);
  assert.equal((await evaluate('window.widgetsApi.resizeDesktop({ width: 900, height: 900 })', desk)).ok, false);
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".desktop-toolbar")).webkitAppRegion || getComputedStyle(document.querySelector(".desktop-toolbar")).getPropertyValue("-webkit-app-region")', desk), 'no-drag');
  assert.deepEqual(desk.getBounds(), locked);
  pass(`Verrouillé : ${realMouse ? 'vraie souris sur la barre et le coin, ' : ''}commandes de taille refusées, barre non déplaçable : rien ne bouge`);

  // Contenu utilisable même verrouillé : écrire et terminer une note depuis le bureau.
  await evaluate('document.activeElement?.blur()');
  desk.focus();
  await evaluate('(() => { const t = document.querySelector(".note-text"); t.focus(); t.setSelectionRange(t.value.length, t.value.length); })()', desk);
  desk.webContents.insertText(' — écrit sur le bureau');
  await waitFor(() => evaluate(`document.querySelector('${card} .note-text').value.includes('écrit sur le bureau')`));
  pass('Synchronisation : saisie sur le bureau visible dans l’application');
  const count = (await notesNow()).notes.length;
  await evaluate('document.querySelector(".notes-finish").click()', desk);
  await waitFor(async () => (await notesNow()).notes.length === count + 1);
  await waitFor(() => evaluate(`document.querySelector('${card} .note-title').value === '' && document.querySelector('${card} .notes-archive-count').textContent === '${count + 1}'`));
  pass('Widget verrouillé utilisable : note terminée depuis le bureau, visible aussitôt dans l’application');

  const focus = await openDesktop('focus', 'Focus');
  await evaluate('document.querySelector("#desktop-lock").click()', focus);
  await waitFor(() => !focus.isMovable());
  await evaluate('[...document.querySelectorAll("button")].find(b => /Démarrer/.test(b.textContent)).click()', focus);
  await waitFor(async () => (await evaluate('window.widgetsApi.getFocus()')).status === 'running');
  await evaluate('[...document.querySelectorAll("button")].find(b => /Pause/.test(b.textContent)).click()', focus);
  await waitFor(async () => (await evaluate('window.widgetsApi.getFocus()')).status === 'paused');
  await evaluate('window.widgetsApi.controlFocus("reset")');
  pass('Focus verrouillé : Démarrer et Pause fonctionnent');
  await evaluate('document.querySelector("#desktop-lock").click()', focus);
  await waitFor(() => focus.isMovable());
  assert.equal(focus.isResizable(), true);
  assert.equal((await settingsNow()).desktop.focus.locked, false);
  pass('Déverrouillage : déplacement et redimensionnement de nouveau possibles ; verrou propre à chaque widget');
  fs.writeFileSync(path.join(output, 'phase5-bureau-notes.png'), (await desk.webContents.capturePage()).toPNG());
  focus.close();
  return { notes: desk.getBounds() };
}

function watchers() {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    `@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*clipboard-watcher.ps1*' -and $_.ParentProcessId -eq ${process.pid} }) | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8', windowsHide: true });
  return result.stdout.split(/\s+/).filter(Boolean).map(Number);
}
async function copied(text, expected, wait = 900) {
  clipboard.writeText(text);
  if (expected) return waitFor(async () => (await clip()).items.some((item) => item.preview === text), 6000);
  await delay(wait);
  assert.equal((await clip()).items.some((item) => item.preview.includes(text.slice(0, 12))), false, 'ne doit pas être gardé : ' + text.slice(0, 6) + '…');
}
// Valeurs FICTIVES uniquement (exemples inventés ou publiés dans les documentations).
const FAKE_SECRETS = [
  'sk-proj-FakeFakeFake0123456789abcdefXYZ', 'ghp_0123456789abcdefABCDEF0123456789abcd', '4111 1111 1111 1111',
  'FR76 3000 6000 0112 3456 7890 189', 'Mot de passe : Fictif!2024', 'Votre code de vérification est 482913',
  'DB_PASSWORD=motdepassefictif', 'X7#kL9!qP2',
];

async function clipboardScenario(original) {
  const card = '[data-widget=clipboard]';
  const first = await clip();
  assert.equal(first.monitoring, true);
  assert.equal(first.paused, false);
  assert.equal(await evaluate(`document.querySelector('${card} .switch')`), null);
  assert.equal(await evaluate(`document.querySelector('${card} .clipboard-status').textContent`), 'Surveillance active');
  pass('Presse-papiers : surveillance active au démarrage, sans bascule dans le widget');
  let detected = false;
  for (let attempt = 0; attempt < 10 && !detected; attempt++) {
    clipboard.writeText('Bonjour phase 5 ' + attempt);
    try { await waitFor(async () => (await clip()).items.some((item) => item.preview.startsWith('Bonjour phase 5')), 2500); detected = true; } catch { /* démarrage du script */ }
  }
  assert.ok(detected, 'aucune copie signalée par Windows (écran de verrouillage affiché ? relancer le test session ouverte)');
  await copied('Texte ordinaire de test', true);
  pass('Texte ordinaire détecté');

  const desk = await openDesktop('clipboard', 'Presse-papiers');
  await waitFor(() => evaluate('document.querySelectorAll(".clipboard-row").length > 0', desk));
  assert.deepEqual(watchers().length, 1);
  pass('Un seul script d’écoute, même avec le widget dans l’application et sur le bureau');
  desk.close();

  await saveSettings({ widgets: { ...(await settingsNow()).widgets, clipboard: false } });
  await reload();
  assert.equal(await evaluate(`document.querySelector('${card}')`), null);
  await copied('Copie pendant que le widget est masqué', true);
  pass('Surveillance pendant que le widget est masqué');
  main.minimize();
  await delay(300);
  await copied('Copie pendant que la fenêtre est réduite', true);
  main.restore();
  pass('Surveillance pendant que l’application est réduite');
  await saveSettings({ widgets: { ...(await settingsNow()).widgets, clipboard: true } });
  await reload();

  for (const secret of FAKE_SECRETS) {
    await copied(secret, false, 700);
    assert.equal(clipboard.readText(), secret, 'le presse-papiers Windows n’est pas modifié');
  }
  await copied('Texte ordinaire après les secrets', true);
  pass(`${FAKE_SECRETS.length} secrets fictifs (clé d’API, jeton, carte, IBAN, mot de passe, code, .env, mot isolé) ignorés ; copier-coller Windows intact`);

  const flagged = spawnSync('powershell.exe', ['-NoProfile', '-STA', '-Command',
    'Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.DataObject; $d.SetData([System.Windows.Forms.DataFormats]::UnicodeText, "Copie marquee confidentielle"); $d.SetData("ExcludeClipboardContentFromMonitorProcessing", (New-Object System.IO.MemoryStream (,[byte[]](0,0,0,0)))); [System.Windows.Forms.Clipboard]::SetDataObject($d, $true)'], { windowsHide: true, encoding: 'utf8' });
  assert.equal(flagged.status, 0, flagged.stderr);
  await delay(1200);
  assert.equal(clipboard.readText(), 'Copie marquee confidentielle');
  assert.equal((await clip()).items.some((item) => item.preview.includes('marquee')), false);
  pass('Marqueur Windows de confidentialité respecté');

  const excluded = (await settingsNow()).clipboardExcludedApps;
  await saveSettings({ clipboardExcludedApps: [...excluded, 'electron'] });
  await copied('Copie depuis une application exclue', false, 1200);
  await saveSettings({ clipboardExcludedApps: excluded });
  await copied('Copie après retrait de l’exclusion', true);
  pass('Application exclue (processus d’origine) ignorée ; liste modifiable');

  await evaluate('window.widgetsApi.setClipboardPaused(true)');
  await waitFor(() => evaluate(`document.querySelector('${card} .clipboard-status').textContent === 'Surveillance en pause'`));
  await copied('Copie pendant la pause', false, 1200);
  assert.equal(watchers().length, 0);
  await evaluate('window.widgetsApi.setClipboardPaused(false)');
  await waitFor(() => watchers().length === 1);
  for (let attempt = 0; attempt < 10; attempt++) {
    try { await copied('Copie après la pause ' + attempt, true); break; } catch { /* redémarrage du script */ }
  }
  pass('Pause (menu de l’icône) : écoute arrêtée puis reprise');

  const before = (await clip()).items.map((item) => item.id);
  await evaluate(`[...document.querySelectorAll('${card} .clipboard-item')].find(b => b.textContent.includes('Texte ordinaire après')).click()`);
  await waitFor(() => clipboard.readText() === 'Texte ordinaire après les secrets');
  await delay(1200);
  assert.deepEqual((await clip()).items.map((item) => item.id).sort(), [...before].sort());
  pass('Recopie depuis le widget sans boucle de détection');

  const encrypted = fs.readFileSync(path.join(profile, 'clipboard.dat'));
  assert.equal(encrypted.includes(Buffer.from('Texte ordinaire')), false);
  pass('Historique chiffré sur le disque');

  // Ressources du script d'écoute au repos.
  const [watcher] = watchers();
  const cpu = () => Number(spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${watcher}).TotalProcessorTime.TotalSeconds.ToString([cultureinfo]::InvariantCulture)`], { encoding: 'utf8', windowsHide: true }).stdout.trim());
  const memory = Number(spawnSync('powershell.exe', ['-NoProfile', '-Command', `[math]::Round((Get-Process -Id ${watcher}).WorkingSet64 / 1MB)`], { encoding: 'utf8', windowsHide: true }).stdout.trim());
  const cpuStart = cpu();
  await delay(10000);
  const used = cpu() - cpuStart;
  assert.ok(used < 0.5, 'CPU ' + used);
  checks.push(`Script d’écoute au repos : ${used.toFixed(3)} s de processeur en 10 s, ${memory} Mo de mémoire`);

  if (original !== null) fs.writeFileSync(path.join(profile, 'clipboard-original.txt'), original, 'utf8');
}

// Aucun secret fictif dans les journaux de l'application.
function logsClean() {
  const logs = path.join(profile, 'logs');
  const files = fs.existsSync(logs) ? fs.readdirSync(logs, { recursive: true }).map((name) => path.join(logs, name)).filter((file) => fs.statSync(file).isFile()) : [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    for (const secret of FAKE_SECRETS) assert.equal(content.includes(secret), false, 'secret dans ' + file);
  }
  pass(`Aucun secret fictif dans les journaux (${files.length} fichier(s) examiné(s))`);
}

// Ancien historique contenant un secret : il doit être retiré au prochain lancement, le reste gardé.
function plantHistory() {
  const signature = (text) => createHash('sha256').update('text').update(text).digest('hex');
  const items = ['Élément ordinaire conservé', 'password = AncienSecretFictif1'].map((text, index) => ({ id: randomUUID(), type: 'text', text, signature: signature(text), time: Date.now() - index * 1000 }));
  fs.writeFileSync(path.join(profile, 'clipboard.dat'), safeStorage.encryptString(JSON.stringify(items)));
}

async function restored() {
  const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const card = '[data-widget=notes]';
  const notes = await notesNow();
  assert.equal(notes.draft.title, 'Brouillon persistant');
  assert.equal(notes.notes.length, saved.notes);
  await waitFor(() => evaluate(`document.querySelector('${card} .note-title').value === 'Brouillon persistant'`));
  pass('Après redémarrage : brouillon et notes terminées retrouvés');

  const desk = findDesktop('Notes rapides') || await (async () => { await waitFor(() => Boolean(findDesktop('Notes rapides'))); return findDesktop('Notes rapides'); })();
  watchError(desk);
  await waitFor(() => evaluate('document.querySelector("#desktop-lock")?.getAttribute("aria-pressed") === "true"', desk));
  assert.equal(desk.isMovable(), false);
  assert.equal(desk.isResizable(), false);
  assert.deepEqual(desk.getBounds(), saved.desktop.notes);
  pass('Après redémarrage (échelle 125 %) : position, taille et verrou du widget de bureau restaurés');

  await waitFor(() => Boolean(findDesktop('Performances')));
  const system = findDesktop('Performances');
  const bounds = system.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  assert.ok(bounds.x >= area.x && bounds.y >= area.y && bounds.x + bounds.width <= area.x + area.width && bounds.y + bounds.height <= area.y + area.height, JSON.stringify({ bounds, area }));
  assert.equal((await settingsNow()).desktop.system.bounds.x, 6000, 'place choisie gardée pour le retour de l’écran');
  pass('Écran absent (place à x = 6000) : widget affiché dans la zone utile visible, place d’origine conservée');

  const history = await clip();
  assert.ok(history.items.some((item) => item.preview === 'Élément ordinaire conservé'));
  assert.equal(history.items.some((item) => item.preview.includes('AncienSecret')), false);
  const decrypted = safeStorage.decryptString(fs.readFileSync(path.join(profile, 'clipboard.dat')));
  assert.equal(decrypted.includes('AncienSecretFictif1'), false);
  pass('Ancien historique relu avec le nouveau filtre : secret retiré du disque, élément ordinaire conservé');

  for (const win of BrowserWindow.getAllWindows()) if (win !== main && !win.isDestroyed()) win.close();
  await evaluate('window.widgetsApi.clearClipboard()');
  const original = path.join(profile, 'clipboard-original.txt');
  if (fs.existsSync(original)) { clipboard.writeText(fs.readFileSync(original, 'utf8')); fs.rmSync(original); }
}

app.whenReady().then(async () => {
  const { webContents } = await import('electron');
  installInputCompat(webContents.getAllWebContents()[0] || (await new Promise((resolve) => app.once('web-contents-created', (_e, c) => resolve(c)))));
  fs.mkdirSync(output, { recursive: true });
  const report = path.join(output, restore ? 'phase5-restore.json' : 'phase5.json');
  try {
    assert.equal(process.env.WIDGET_WINDOWS_TEST, '1');
    session.defaultSession.enableNetworkEmulation({ offline: true });
    main = BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'widget_MMI');
    watchError(main);
    main.setContentSize(1280, 1000);
    await waitFor(() => evaluate('Boolean(window.widgetsApi)'));
    if (restore) {
      await waitFor(() => evaluate('Boolean(document.querySelector("[data-widget=notes] .notes-compose"))'));
      await restored();
    } else {
      const original = clipboard.readText() || null;
      await setup();
      await waitFor(() => evaluate('Boolean(document.querySelector("[data-widget=notes] .notes-compose"))'));
      await notesScenario();
      const desktop = await desktopScenario();
      await clipboardScenario(original);
      logsClean();
      const card = '[data-widget=notes]';
      await evaluate(`document.querySelector('${card} .note-title').focus()`);
      main.webContents.insertText('Brouillon persistant');
      await waitFor(async () => (await notesNow()).draft.title === 'Brouillon persistant');
      fs.writeFileSync(stateFile, JSON.stringify({ notes: (await notesNow()).notes.length, desktop }));
      fs.writeFileSync(path.join(output, 'phase5-app.png'), (await main.webContents.capturePage()).toPNG());
      plantHistory();
    }
    assert.deepEqual(errors, []);
    pass('Aucune erreur JavaScript ou CSP');
    fs.writeFileSync(report, JSON.stringify({ ok: true, checks }, null, 2));
    app.quit();
  } catch (error) {
    fs.writeFileSync(report, JSON.stringify({ ok: false, checks, errors, error: error.stack }, null, 2));
    app.exit(1);
  }
});
