import '../src/main/main.js';
import { installInputCompat } from './input-compat.js';
import { app, BrowserWindow, session } from 'electron';
import { defaultSettings } from '../src/shared/settings.js';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { listApps } from '../src/services/legacy-tools.js';

/*
 * Phase 9 dans Electron (profil de test isolé) : widget Horloge dans l'application et sur le
 * bureau, réglages des secondes et des fuseaux, captures claire et sombre, aucune barre horizontale.
 */
const output = path.resolve(import.meta.dirname, 'results');
const profile = path.resolve(import.meta.dirname, '../data/test-profile');
const checks = [];
const errors = [];
const notes = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let main;
const evaluate = (code, win = main) => win.webContents.executeJavaScript(code, true);
async function waitFor(test, timeout = 12000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try { if (await test()) return; } catch { /* Fenêtre en chargement. */ }
    await delay(120);
  }
  throw new Error('Délai dépassé.');
}
const findDesktop = (title) => BrowserWindow.getAllWindows().find((win) => win !== main && win.getTitle() === title);
const pass = (label) => checks.push(label);
const capture = async (name, win = main) => fs.writeFileSync(path.join(output, name), (await win.webContents.capturePage()).toPNG());
const two = (number) => String(number).padStart(2, '0');

async function scene(patch, widget = 'clock', size = { width: 420, height: 330 }) {
  const settings = { ...defaultSettings(), ...patch };
  for (const id of Object.keys(settings.widgets)) settings.widgets[id] = id === widget;
  settings.layout = { [widget]: { x: 0, y: 0, ...size, order: 0, locked: false } };
  const result = await evaluate(`window.widgetsApi.saveSettings(${JSON.stringify(settings)})`);
  assert.equal(result.ok, true, result.error);
  await new Promise((resolve) => { main.webContents.once('did-finish-load', resolve); main.webContents.reload(); });
  if (widget === 'clock') await waitFor(() => evaluate('Boolean(document.querySelector("[data-widget=clock] .clock-hm")?.textContent)'));
}

app.whenReady().then(async () => {
  const { webContents } = await import('electron');
  installInputCompat(webContents.getAllWebContents()[0] || (await new Promise((resolve) => app.once('web-contents-created', (_e, c) => resolve(c)))));
  try {
    assert.equal(process.env.WIDGET_WINDOWS_TEST, '1');
    session.defaultSession.enableNetworkEmulation({ offline: true });
    await waitFor(() => BrowserWindow.getAllWindows().some((win) => win.getTitle() === 'widget_MMI'));
    main = BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'widget_MMI');
    main.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });
    main.setContentSize(1120, 760);
    await waitFor(() => evaluate('Boolean(window.widgetsApi)'));

    // Heure locale : comparée à l'horloge du système au moment de la lecture.
    await scene({ clockSeconds: true, clockZones: ['Asia/Tokyo', 'America/New_York'] });
    const shown = await evaluate('document.querySelector(".clock-hm").textContent');
    const now = new Date();
    const expected = [now, new Date(now - 60000)].map((date) => `${two(date.getHours())}:${two(date.getMinutes())}`);
    assert.ok(expected.includes(shown), `${shown} au lieu de ${expected[0]}`);
    const first = await evaluate('document.querySelector(".clock-s").textContent');
    assert.match(first, /^:\d\d$/);
    await waitFor(async () => (await evaluate('document.querySelector(".clock-s").textContent')) !== first, 2500);
    pass('Heure locale exacte, secondes qui avancent');

    const zones = await evaluate('[...document.querySelectorAll(".clock-zone")].map((row) => [row.querySelector("strong").textContent, row.querySelector(".clock-zone-time").textContent])');
    assert.deepEqual(zones.map(([city]) => city), ['Tokyo', 'New York']);
    const tokyo = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' });
    assert.ok([tokyo.format(new Date()), tokyo.format(new Date(Date.now() - 60000))].includes(zones[0][1]));
    pass('Fuseaux Tokyo et New York affichés à l’heure réelle du fuseau');
    await capture('phase9-horloge-clair.png');

    // Paramètres : secondes retirées, puis un fuseau ajouté par nom de ville.
    await evaluate('document.querySelector("#open-settings").click()');
    await evaluate('[...document.querySelectorAll(".settings-tabs [role=tab]")].find((tab) => tab.textContent.includes("Widgets")).click()');
    await evaluate('document.querySelector("input[aria-label=\\"Afficher les secondes\\"]").click()');
    await waitFor(async () => (await evaluate('document.querySelector(".clock-s").textContent')) === '');
    await evaluate('{ const input = document.querySelector("#clock-zone"); input.value = "sydney"; input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }');
    await waitFor(async () => (await evaluate('window.widgetsApi.getSettings()')).value.clockZones.includes('Australia/Sydney'));
    await evaluate('{ const input = document.querySelector("#clock-zone"); input.value = "Atlantide"; input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }');
    assert.match(await evaluate('document.querySelector("#clock-zone").closest("section").querySelector(".settings-error").textContent'), /Fuseau inconnu/);
    await capture('phase9-horloge-parametres.png');
    await evaluate('document.querySelector("#close-settings").click()');
    await waitFor(async () => (await evaluate('document.querySelectorAll(".clock-zone").length')) === 3);
    pass('Paramètres : secondes masquées, ville ajoutée par son nom, ville inconnue refusée');

    // Bureau : même widget dans sa fenêtre, réglages suivis.
    await evaluate('window.widgetsApi.toggleDesktop("clock")');
    await waitFor(() => Boolean(findDesktop('Horloge')));
    const desktop = findDesktop('Horloge');
    await waitFor(() => evaluate('document.querySelectorAll(".clock-zone").length === 3', desktop));
    await capture('phase9-horloge-bureau.png', desktop);
    pass('Horloge sur le bureau avec les mêmes fuseaux');

    await scene({ theme: 'dark', clockSeconds: true, clockZones: ['Asia/Tokyo'] });
    await waitFor(() => evaluate('document.querySelectorAll(".clock-zone").length === 1', findDesktop('Horloge')));
    await capture('phase9-horloge-sombre.png');
    assert.equal(await evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true);
    pass('Thème sombre ; fenêtre de bureau mise à jour ; aucune barre horizontale');

    await evaluate('window.widgetsApi.toggleDesktop("clock")');
    await waitFor(() => !findDesktop('Horloge'));

    // Lanceur : vide au premier lancement, puis une application ajoutée (Bloc-notes de Windows,
    // présent sur tout PC). Aucune application n'est ouverte par le test.
    fs.rmSync(path.join(profile, 'apps.json'), { force: true });
    await listApps(true);
    await scene({ theme: 'light' }, 'launcher', { width: 504, height: 204 });
    await waitFor(() => evaluate('document.querySelector(".launcher-grid")?.getAttribute("aria-busy") === "false"'), 60000);
    assert.deepEqual(await evaluate('window.widgetsApi.listLauncherApps()'), []);
    assert.equal(await evaluate('document.querySelectorAll(".launcher-grid > li").length'), 1, 'seule la tuile « Ajouter » au départ');
    await capture('phase9-lanceur-vide.png');
    const notepad = path.join(process.env.SystemRoot || 'C:\Windows', 'System32', 'notepad.exe');
    fs.writeFileSync(path.join(profile, 'apps.json'), JSON.stringify([{ id: 'app-0000abcd', name: 'Bloc-notes', exe: notepad }]));
    await listApps(true);
    await scene({ theme: 'light' }, 'launcher', { width: 504, height: 204 });
    await waitFor(() => evaluate('document.querySelectorAll("button.launcher-app:not(.is-add)").length === 1'), 30000);
    assert.equal(await evaluate('document.querySelector("button.launcher-app:not(.is-add) .launcher-name").textContent'), 'Bloc-notes');
    pass('Lanceur : vide au départ (tuile « Ajouter »), application ajoutée affichée avec son nom');
    await capture('phase9-lanceur-clair.png');
    const refused = await evaluate('window.widgetsApi.launchLauncherApp("app-ffffffff")');
    assert.equal(refused.ok, false);
    assert.match(refused.error, /Application inconnue/);
    pass('Identifiant d’application inconnu refusé');
    await scene({ theme: 'dark' }, 'launcher', { width: 336, height: 300 });
    await waitFor(() => evaluate('document.querySelectorAll("button.launcher-app:not(.is-add)").length === 1'), 30000);
    await capture('phase9-lanceur-sombre-etroit.png');
    await evaluate('window.widgetsApi.toggleDesktop("launcher")');
    await waitFor(() => Boolean(findDesktop('Lanceur d’applications')));
    await waitFor(() => evaluate('document.querySelectorAll("button.launcher-app:not(.is-add)").length === 1', findDesktop('Lanceur d’applications')), 30000);
    await capture('phase9-lanceur-bureau.png', findDesktop('Lanceur d’applications'));
    await evaluate('window.widgetsApi.toggleDesktop("launcher")');
    await waitFor(() => !findDesktop('Lanceur d’applications'));
    fs.rmSync(path.join(profile, 'apps.json'), { force: true });
    await listApps(true);
    pass('Lanceur en thème sombre, en largeur minimale et sur le bureau');

    // Liste de tâches : profil de test vidé, puis saisie réelle au clavier dans la page.
    for (const task of (await evaluate('window.widgetsApi.getTasks()')).tasks) await evaluate(`window.widgetsApi.deleteTask(${JSON.stringify(task.id)})`);
    await scene({ theme: 'light' }, 'tasks', { width: 420, height: 420 });
    await waitFor(() => evaluate('Boolean(document.querySelector(".tasks-input"))'));
    const type = async (selector, text) => {
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
      await main.webContents.insertText(text);
      main.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
      main.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    };
    const titles = () => evaluate('[...document.querySelectorAll(".task-title")].map((input) => input.value)');
    await type('.tasks-add .tasks-input', 'Préparer la soutenance');
    await waitFor(async () => (await titles()).length === 1);
    await type('.tasks-add .tasks-input', 'Imprimer le dossier');
    await waitFor(async () => (await titles()).length === 2);
    await type('.tasks-add .tasks-input', 'Réserver la salle');
    await waitFor(async () => (await titles()).length === 3);
    assert.equal(await evaluate('document.activeElement === document.querySelector(".tasks-add .tasks-input")'), true);
    pass('Trois tâches ajoutées au clavier, le champ reste prêt pour la suivante');

    await evaluate('document.querySelector(".task-row .task-subtoggle").click()');
    await waitFor(() => evaluate('Boolean(document.querySelector(".tasks-input.is-sub"))'));
    await type('.tasks-input.is-sub', 'Relire les diapositives');
    await waitFor(() => evaluate('document.querySelectorAll(".subtask-row").length === 1'));
    await type('.tasks-input.is-sub', 'Chronométrer');
    await waitFor(() => evaluate('document.querySelectorAll(".subtask-row").length === 2'));
    await evaluate('document.querySelector(".subtask-row .task-check").click()');
    await waitFor(() => evaluate('document.querySelector(".task-subtoggle span")?.textContent === "1/2"'));
    await evaluate('document.querySelectorAll(".task-row")[1].querySelector(".task-check").click()');
    await waitFor(async () => (await evaluate('window.widgetsApi.getTasks()')).tasks[1].done === true);
    const saved = (await evaluate('window.widgetsApi.getTasks()')).tasks;
    assert.deepEqual(saved[0].subtasks.map((sub) => [sub.title, sub.done]), [['Relire les diapositives', true], ['Chronométrer', false]]);
    pass('Sous-tâches ajoutées et cochées (compteur 1/2), tâche cochée enregistrée');

    await evaluate('document.querySelectorAll(".task-row")[2].querySelector(".task-check").focus()');
    main.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Up', modifiers: ['alt'] });
    await waitFor(async () => (await titles())[1] === 'Réserver la salle');
    pass('Alt + flèche haut déplace la tâche, ordre enregistré');

    await capture('phase9-taches-clair.png');
    await evaluate('[...document.querySelectorAll(".task-row")].find((row) => row.querySelector(".task-title").value === "Imprimer le dossier").querySelector(".task-line > .card-tool").click()');
    await waitFor(async () => (await titles()).length === 2);
    assert.equal(await evaluate('document.querySelector(".tasks-toast").hidden'), false);
    await evaluate('document.querySelector(".tasks-undo").click()');
    await waitFor(async () => (await titles()).join('|') === 'Préparer la soutenance|Réserver la salle|Imprimer le dossier');
    pass('Suppression puis Annuler : la tâche revient à sa place');

    await evaluate('window.widgetsApi.toggleDesktop("tasks")');
    await waitFor(() => Boolean(findDesktop('Liste de tâches')));
    const board = findDesktop('Liste de tâches');
    await waitFor(() => evaluate('document.querySelectorAll(".task-row").length === 3', board));
    await evaluate('window.widgetsApi.addTask("Ajoutée depuis le bureau")', board);
    await waitFor(async () => (await titles()).includes('Ajoutée depuis le bureau'));
    await capture('phase9-taches-bureau.png', board);
    pass('Bureau et application synchronisés');
    await scene({ theme: 'dark' }, 'tasks', { width: 336, height: 420 });
    await waitFor(() => evaluate('document.querySelectorAll(".task-row").length === 4'));
    await evaluate('document.querySelector(".task-row .task-subtoggle").click()');
    await capture('phase9-taches-sombre-etroit.png');
    await evaluate('window.widgetsApi.toggleDesktop("tasks")');
    await waitFor(() => !findDesktop('Liste de tâches'));
    pass('Thème sombre en largeur minimale');

    // Centre de contrôle : lecture réelle ; les réglages sont renvoyés à l'identique (aucun son ni luminosité changés).
    await scene({ theme: 'light' }, 'control', { width: 432, height: 492 });
    await waitFor(() => evaluate('document.querySelectorAll(".control-row").length > 0'), 20000);
    const control = await evaluate('window.widgetsApi.getControl()');
    assert.equal(control.ok, true, control.error);
    const rowNames = await evaluate('[...document.querySelectorAll(".control-row .control-name")].map((node) => node.textContent)');
    assert.equal(rowNames[0], 'Général');
    if (control.state.audio) assert.equal(rowNames.length, 1 + control.state.audio.apps.length + (Number.isInteger(control.state.brightness) ? 1 : 0));
    notes.push(`Centre de contrôle : ${rowNames.join(', ')}`);
    pass('Centre de contrôle : volume général, une ligne par application qui utilise le son, luminosité');
    const same = await evaluate(`window.widgetsApi.setControl('master', ${control.state.audio.volume})`);
    assert.equal(same.ok, true, same.error);
    assert.equal(same.state.audio.volume, control.state.audio.volume);
    if (Number.isInteger(control.state.brightness)) assert.equal((await evaluate(`window.widgetsApi.setControl('brightness', ${control.state.brightness})`)).ok, true);
    assert.equal((await evaluate('window.widgetsApi.setControl("master", 5)')).ok, false);
    assert.match(await evaluate('window.widgetsApi.openWindowsSettings("calc").then(() => "ouvert", (error) => error.message)'), /Page inconnue/);
    pass('Réglages envoyés à Windows sans rien changer ; valeur hors limites et page inconnue refusées');
    await capture('phase9-controle-clair.png');
    await scene({ theme: 'dark' }, 'control', { width: 360, height: 492 });
    await waitFor(() => evaluate('document.querySelectorAll(".control-row").length > 0'), 20000);
    await capture('phase9-controle-sombre-etroit.png');
    pass('Centre de contrôle en thème sombre et largeur minimale');
    assert.deepEqual(errors, []);
    pass('Aucune erreur JavaScript ou CSP');
    fs.writeFileSync(path.join(output, 'phase9.json'), JSON.stringify({ ok: true, checks, notes, errors }, null, 2));
  } catch (error) {
    fs.writeFileSync(path.join(output, 'phase9.json'), JSON.stringify({ ok: false, checks, errors, error: error.stack }, null, 2));
  }
  app.quit();
});
