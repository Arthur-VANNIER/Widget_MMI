import { calendarTestHooks as calendar } from '../src/main/main.js';
import { app, BrowserWindow, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

/*
 * Version 1.0.1 dans Electron (profil de test) : « Enregistrer + tâche » dans la vraie fenêtre
 * Événement (création, modification, Entrée sans tâche, tâche déjà créée), case de la tâche qui
 * coche et décoche l'événement (unique et répété), date affichée dans la Liste de tâches,
 * tâches imbriquées (souris et clavier) et vue graphique (déplacer, tirer et retirer une flèche).
 */
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const output = path.resolve(import.meta.dirname, 'results');
const checks = [];
const errors = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let main;
const evaluate = (code, win = main) => win.webContents.executeJavaScript(code, true);
async function waitFor(test, timeout = 12000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try { if (await test()) return; } catch { /* fenêtre en chargement */ }
    await delay(120);
  }
  throw new Error('Délai dépassé.');
}
const pass = (label) => checks.push(label);
const events = () => evaluate('window.widgetsApi.loadEvents()');
const tasks = async () => (await evaluate('window.widgetsApi.getTasks()')).tasks;

// Ouvre la fenêtre Événement et attend qu'elle affiche le formulaire.
async function editor(payload) {
  calendar.openEditor(payload);
  await waitFor(() => calendar.editorWindow() && !calendar.editorWindow().webContents.isLoading());
  const win = calendar.editorWindow();
  win.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push('Événement : ' + event.message); });
  await waitFor(() => evaluate('!document.getElementById("view-form").hidden', win));
  return win;
}
async function closeEditor() {
  const win = calendar.editorWindow();
  if (win) { win.close(); await waitFor(() => !calendar.editorWindow()); }
}

app.whenReady().then(async () => {
  try {
    assert.equal(process.env.WIDGET_WINDOWS_TEST, '1');
    session.defaultSession.enableNetworkEmulation({ offline: true });
    await waitFor(() => BrowserWindow.getAllWindows().some((win) => win.getTitle() === 'widget_MMI'));
    main = BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'widget_MMI');
    main.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });
    await waitFor(() => evaluate('Boolean(window.widgetsApi)'));
    main.show();

    // Profil de test vidé : aucun événement, aucune tâche.
    const before = await events();
    await evaluate(`window.widgetsApi.saveEvents([], ${JSON.stringify(before)})`);
    for (const task of await tasks()) await evaluate(`window.widgetsApi.deleteTask(${JSON.stringify(task.id)})`);

    // 1. Nouvel événement + tâche
    let win = await editor({ mode: 'new', date: '2027-03-10' });
    assert.equal(await evaluate('document.getElementById("btn-save-task").textContent', win), 'Enregistrer + tâche');
    await evaluate(`document.getElementById('f-title').value = 'Rendu maquette fictif'; document.getElementById('btn-save-task').click()`, win);
    await waitFor(async () => (await tasks()).length === 1);
    const [first] = await events();
    let [task] = await tasks();
    assert.equal(task.title, 'Rendu maquette fictif');
    assert.equal(task.date, '2027-03-10');
    assert.equal(task.eventId, first.id);
    pass('« Enregistrer + tâche » : événement enregistré et tâche créée avec son titre et sa date');
    await closeEditor();

    // 2. « Enregistrer » seul, puis la touche Entrée : aucune tâche
    win = await editor({ mode: 'new', date: '2027-03-11' });
    await evaluate(`document.getElementById('f-title').value = 'Réunion fictive'; document.getElementById('btn-save').click()`, win);
    await waitFor(async () => (await events()).length === 2);
    await closeEditor();
    win = await editor({ mode: 'new', date: '2027-03-12' });
    await evaluate(`document.getElementById('f-title').value = 'Rendez-vous fictif'`, win);
    await evaluate(`document.getElementById('f-title').focus()`, win);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await waitFor(async () => (await events()).length === 3);
    await delay(400);
    assert.equal((await tasks()).length, 1);
    pass('« Enregistrer » et la touche Entrée enregistrent l’événement sans créer de tâche');
    await closeEditor();

    // 3. Modification : tâche déjà créée → bouton inactif ; autre événement → tâche créée à la modification
    win = await editor({ mode: 'edit', id: first.id });
    await waitFor(() => evaluate('document.getElementById("btn-save-task").disabled', win));
    assert.equal(await evaluate('document.getElementById("btn-save-task").textContent', win), 'Tâche déjà créée');
    await closeEditor();
    const meeting = (await events()).find((ev) => ev.title === 'Réunion fictive');
    win = await editor({ mode: 'edit', id: meeting.id });
    await waitFor(() => evaluate('!document.getElementById("btn-save-task").disabled', win));
    await evaluate(`document.getElementById('btn-save-task').click()`, win);
    await waitFor(async () => (await tasks()).some((item) => item.eventId === meeting.id));
    await closeEditor();
    pass('Modification : « Tâche déjà créée » si une tâche existe, sinon la tâche est créée');

    // 4. Cocher la tâche marque l'événement fait ; la décocher le remet à faire
    await evaluate(`window.widgetsApi.updateTask(${JSON.stringify(task.id)}, { done: true })`);
    await waitFor(async () => (await events()).find((ev) => ev.id === first.id).done === true);
    await evaluate(`window.widgetsApi.updateTask(${JSON.stringify(task.id)}, { done: false })`);
    await waitFor(async () => (await events()).find((ev) => ev.id === first.id).done === false);
    pass('Tâche cochée : événement « fait » ; décochée : événement « à faire »');

    // 5. Événement répété : seule la fois de la date de la tâche est cochée
    const current = await events();
    const weekly = { id: 'serie-fictive', title: 'Cours fictif hebdomadaire', date: '2027-03-01', time: '', endDate: '', endTime: '', importance: 3,
      repeat: { freq: 'weekly', until: '' }, tags: [], apps: [], description: '', notes: '', folder: '', createdAt: new Date().toISOString() };
    await evaluate(`window.widgetsApi.saveEvents(${JSON.stringify([...current, weekly])}, ${JSON.stringify(current)})`);
    win = await editor({ mode: 'edit', id: weekly.id });
    await evaluate(`document.getElementById('btn-save-task').click()`, win);
    await waitFor(async () => (await tasks()).some((item) => item.eventId === weekly.id));
    await closeEditor();
    task = (await tasks()).find((item) => item.eventId === weekly.id);
    await evaluate(`window.widgetsApi.updateTask(${JSON.stringify(task.id)}, { done: true })`);
    await waitFor(async () => (await events()).find((ev) => ev.id === weekly.id).doneDates?.join() === '2027-03-01');
    pass('Événement répété : la tâche coche seulement la fois du 1er mars');

    // 6. Supprimer l'événement ne touche pas la tâche
    const now = await events();
    await evaluate(`window.widgetsApi.saveEvents(${JSON.stringify(now.filter((ev) => ev.id !== weekly.id))}, ${JSON.stringify(now)})`);
    await delay(300);
    assert.ok((await tasks()).some((item) => item.id === task.id));
    pass('Événement supprimé : la tâche reste');

    // 7. Liste de tâches : date en pilule, jaune pour une tâche venue du Calendrier
    await evaluate('document.querySelector("#open-settings") && true');
    const settings = (await evaluate('window.widgetsApi.getSettings()')).value;
    for (const id of Object.keys(settings.widgets)) settings.widgets[id] = id === 'tasks';
    settings.layout.tasks = { x: 0, y: 0, width: 432, height: 420, order: 0, locked: false };
    await evaluate(`window.widgetsApi.saveSettings(${JSON.stringify(settings)})`);
    await new Promise((resolve) => { main.webContents.once('did-finish-load', resolve); main.webContents.reload(); });
    await waitFor(() => evaluate('document.querySelectorAll(".task-date.is-linked").length >= 2'));
    const label = await evaluate('document.querySelector(".task-date.is-linked").textContent');
    assert.match(label, /10 mars/);
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'v101-taches.png'), (await main.webContents.capturePage()).toPNG());
    pass(`Liste de tâches : date affichée (« ${label} »), en jaune pour une tâche venue du Calendrier`);

    // 8. Imbrication à la souris dans la liste : glisser une tâche au milieu d'une autre
    for (const item of (await tasks()).filter((item) => item.parentId === null)) await evaluate(`window.widgetsApi.deleteTask(${JSON.stringify(item.id)})`);
    for (const title of ['Soutenance', 'Diaporama', 'Images', 'Salle']) await evaluate(`window.widgetsApi.addTask(${JSON.stringify(title)})`);
    await waitFor(() => evaluate('document.querySelectorAll(".task-row").length === 4'));
    const byTitle = async (title) => (await tasks()).find((item) => item.title === title);
    const spot = (selector, title, ratio = .5, win = main) => evaluate(`(() => {
      const holder = [...document.querySelectorAll('.task-line, .graph-box')].find((node) => (node.querySelector('.task-title')?.value ?? node.title) === ${JSON.stringify(title)});
      const box = (${JSON.stringify(selector)} ? holder.querySelector(${JSON.stringify(selector)}) : holder).getBoundingClientRect();
      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height * ${ratio}) };
    })()`, win);
    // Vrai geste de souris simulé par Chromium : appui, trajet, relâchement.
    async function mouse(from, to, win = main, shot) {
      const send = (type, point, held) => win.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1, ...(held ? { modifiers: ['leftButtonDown'] } : {}) });
      send('mouseMove', from);
      send('mouseDown', from);
      for (let step = 1; step <= 6; step++) {
        send('mouseMove', { x: Math.round(from.x + (to.x - from.x) * step / 6), y: Math.round(from.y + (to.y - from.y) * step / 6) }, true);
        await delay(30);
      }
      if (shot) await capture(shot, win);
      send('mouseUp', to);
      await delay(150);
    }
    const capture = async (name, win = main) => { await delay(250); fs.writeFileSync(path.join(output, name), (await win.webContents.capturePage()).toPNG()); };
    await mouse(await spot('.task-handle', 'Diaporama'), await spot('', 'Soutenance'), main, 'v101-imbriquer-geste.png');
    const main1 = await byTitle('Soutenance');
    await waitFor(async () => (await byTitle('Diaporama')).parentId === main1.id);
    await waitFor(() => evaluate('document.querySelectorAll(".subtask-list .task-row").length === 1'));
    await mouse(await spot('.task-handle', 'Images'), await spot('', 'Diaporama'));
    await waitFor(async () => (await byTitle('Images')).parentId === (await byTitle('Diaporama')).id);
    pass('Liste : une tâche glissée sur une autre devient sa sous-tâche, sur deux niveaux');
    await mouse(await spot('.task-handle', 'Salle'), await spot('', 'Soutenance', .08));
    await waitFor(() => evaluate('document.querySelector(".tasks-list > .task-row .task-title").value === "Salle"'));
    pass('Liste : glissée près du bord, la tâche change seulement de place');
    const key = (keyCode) => { main.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers: ['alt'] }); main.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers: ['alt'] }); };
    const focusTask = (title) => evaluate(`[...document.querySelectorAll('.task-line')].find((line) => line.querySelector('.task-title').value === ${JSON.stringify(title)}).querySelector('.task-check').focus()`);
    await focusTask('Images');
    key('Left');
    await waitFor(async () => (await byTitle('Images')).parentId === main1.id);
    await delay(200);
    key('Right');
    await waitFor(async () => (await byTitle('Images')).parentId === (await byTitle('Diaporama')).id);
    pass('Liste au clavier : Alt + gauche remonte d’un niveau, Alt + droite range dessous');
    await evaluate(`window.widgetsApi.updateTask(${JSON.stringify((await byTitle('Images')).id)}, { done: true })`);
    await capture('v101-taches-imbriquees.png');

    // 9. Vue graphique : boîtes, flèches, déplacement, création et retrait d'une flèche
    await evaluate('document.querySelector(".tasks-graph").click()');
    const graphWindow = () => BrowserWindow.getAllWindows().find((item) => item.getTitle() === 'Vue graphique des tâches');
    await waitFor(() => graphWindow() && evaluate('document.querySelectorAll(".graph-box").length === 4 && document.querySelectorAll(".graph-link").length === 2', graphWindow()));
    const graph = graphWindow();
    graph.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push('Vue graphique : ' + event.message); });
    await evaluate('document.querySelector(".tasks-graph").click()');
    await delay(300);
    assert.equal(BrowserWindow.getAllWindows().filter((item) => item.getTitle() === 'Vue graphique des tâches').length, 1);
    assert.ok((await spot('', 'Diaporama', .5, graph)).x > (await spot('', 'Soutenance', .5, graph)).x);
    await capture('v101-graphe-clair.png', graph);
    pass('Vue graphique dans une seule fenêtre à part : 4 boîtes, 2 flèches, sous-tâches à droite');

    const from = await spot('', 'Salle', .5, graph);
    await mouse(from, { x: from.x + 60, y: from.y + 260 }, graph);
    await waitFor(async () => Boolean((await byTitle('Salle')).pos));
    const kept = (await byTitle('Salle')).pos;
    await new Promise((resolve) => { graph.webContents.once('did-finish-load', resolve); graph.webContents.reload(); });
    await waitFor(() => evaluate(`[...document.querySelectorAll('.graph-box')].find((node) => node.title === 'Salle')?.style.left === '${kept.x}px'`, graph));
    pass(`Boîte déplacée à la souris : sa place (${kept.x}, ${kept.y}) est gardée après rechargement`);

    await mouse(await spot('.graph-port', 'Salle', .5, graph), await spot('', 'Soutenance', .5, graph), graph, 'v101-graphe-fleche-tiree.png');
    await waitFor(async () => (await byTitle('Soutenance')).parentId === (await byTitle('Salle')).id);
    await waitFor(() => evaluate('document.querySelectorAll(".tasks-list > .task-row").length === 1'));
    pass('Flèche tirée de A vers B : B devient sous-tâche de A, la liste suit');
    await mouse(await spot('.graph-port', 'Diaporama', .5, graph), await spot('', 'Salle', .5, graph), graph);
    assert.match(await evaluate('document.getElementById("graph-status").textContent', graph), /Impossible/);
    assert.equal((await byTitle('Salle')).parentId, null);
    pass('Flèche qui ferait une boucle : refusée avec un message');

    // Clic réel au milieu de la flèche (point de la courbe), une fois puis deux.
    const middle = await evaluate(`(() => { const line = document.querySelector('.graph-link[data-id="${main1.id}"] .graph-link-hit'); const p = line.getPointAtLength(line.getTotalLength() / 2); const c = document.getElementById('graph-canvas').getBoundingClientRect(); return { x: Math.round(p.x + c.left), y: Math.round(p.y + c.top) }; })()`, graph);
    const click = async () => { for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) graph.webContents.sendInputEvent({ type, ...middle, button: 'left', clickCount: 1 }); await delay(250); };
    await click();
    assert.equal((await byTitle('Soutenance')).parentId, (await byTitle('Salle')).id);
    await waitFor(() => evaluate('Boolean(document.querySelector(".graph-link.is-confirming"))', graph));
    await capture('v101-graphe-retirer.png', graph);
    await click();
    await waitFor(async () => (await byTitle('Soutenance')).parentId === null);
    pass('Flèche retirée au deuxième clic seulement : B redevient une tâche principale');
    await evaluate('document.getElementById("graph-auto").click()', graph);
    await waitFor(async () => (await tasks()).every((item) => item.pos === null));
    pass('« Placement automatique » remet les boîtes en place');

    await evaluate(`window.widgetsApi.getSettings().then(({ value }) => window.widgetsApi.saveSettings({ ...value, theme: 'dark' }))`);
    await waitFor(() => evaluate('document.documentElement.dataset.theme === "dark"', graph));
    await capture('v101-graphe-sombre.png', graph);
    await capture('v101-taches-imbriquees-sombre.png');
    await evaluate(`window.widgetsApi.getSettings().then(({ value }) => window.widgetsApi.saveSettings({ ...value, theme: 'light' }))`);
    graph.close();
    await waitFor(() => !graphWindow());

    // 10. Suppression d'une tâche avec ses sous-tâches, puis Annuler
    const order = (await tasks()).map((item) => [item.id, item.parentId]);
    await evaluate(`document.querySelector('[data-id="${main1.id}"] > .task-line > .card-tool').click()`);
    await waitFor(async () => (await tasks()).length === 1);
    assert.match(await evaluate('document.querySelector(".tasks-toast-text").textContent'), /avec 2 sous-tâches/);
    await evaluate('document.querySelector(".tasks-undo").click()');
    await waitFor(async () => (await tasks()).length === 4);
    assert.deepEqual((await tasks()).map((item) => [item.id, item.parentId]), order);
    pass('Suppression avec les sous-tâches, puis Annuler : tout revient à sa place');

    assert.deepEqual(errors, []);
    pass('Aucune erreur JavaScript ou CSP');
    fs.writeFileSync(path.join(output, 'v101.json'), JSON.stringify({ ok: true, checks, errors }, null, 2));
  } catch (error) {
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'v101.json'), JSON.stringify({ ok: false, checks, errors, error: error.stack }, null, 2));
  }
  app.quit();
});
