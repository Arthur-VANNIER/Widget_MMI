import '../src/main/main.js';
import { app, BrowserWindow, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = path.join(root, 'tests/results');
const eventsFile = path.join(root, 'data/test-profile/events.json');
fs.mkdirSync(results, { recursive: true });
const checks = [];
const errors = [];
let win;
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const evaluate = (code) => win.webContents.executeJavaScript(code, true);
async function waitFor(code, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (await evaluate(code)) return; } catch { /* La page ou l'iframe charge encore. */ }
    await delay(120);
  }
  throw new Error('Délai dépassé : ' + code);
}
async function click(selector) { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); }
const frame = (id, code) => `document.querySelector('[data-widget=${id}] iframe')?.contentDocument?.${code}`;
function check(label) { checks.push(label); }
app.whenReady().then(async () => {
  try {
    assert.equal(process.env.WIDGET_WINDOWS_TEST, '1');
    session.defaultSession.enableNetworkEmulation({ offline: true });
    win = BrowserWindow.getAllWindows().find((item) => item.getTitle() === 'widget_MMI'); // pas une fenêtre de bureau
    assert.ok(win);
    win.webContents.on('console-message', (event) => {
      if (event.level === 'error') errors.push(event.message);
    });
    await waitFor("document.querySelector('#open-settings') !== null");
    await click('#open-settings');
    for (const id of ['Calendrier', 'Compte à rebours']) {
      const selector = `input[role=switch][aria-label="${id}"]`;
      if (!(await evaluate(`document.querySelector(${JSON.stringify(selector)}).checked`))) await click(selector);
    }
    await click('#close-settings');
    await waitFor(frame('calendar', "querySelector('#grid .cell') !== null"));
    await waitFor(frame('countdown', "querySelector('#list') !== null"));
    check('Deux vues copiées affichées ensemble dans widget_MMI');

    const now = new Date();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const iso = (date) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
    const event = {
      id: 'widget-windows-test-event', title: 'Tâche commune', date: iso(now), time: '',
      endDate: iso(tomorrow), endTime: '23:59', importance: 3, repeat: null,
      tags: ['Personnel'], apps: [], description: '', notes: '', folder: '',
      done: false, doneAt: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    assert.equal((await evaluate('window.widgetsApi.saveEvents(' + JSON.stringify([event]) + ', [])')).ok, true);
    await waitFor(frame('calendar', "querySelector('#day-list')?.textContent.includes('Tâche commune')"));
    await waitFor(frame('countdown', "querySelector('#list')?.textContent.includes('Tâche commune')"));
    check('Même tâche visible dans le Calendrier et le Compte à rebours');
    const shot = await win.webContents.capturePage();
    fs.writeFileSync(path.join(results, 'widgets-integres.png'), shot.toPNG());

    // Le clic sur la coche passe par la copie du calendrier et son pont sécurisé.
    await evaluate("document.querySelector('[data-widget=calendar] iframe').contentDocument.querySelector('#day-list .check-btn').click()");
    await waitFor("window.widgetsApi.loadEvents().then(events => events[0]?.done === true)");
    await waitFor("!document.querySelector('[data-widget=countdown] iframe')?.contentDocument?.querySelector('#list')?.textContent.includes('Tâche commune')");
    check('Cocher dans le calendrier retire la tâche du compte à rebours');
    await evaluate("document.querySelector('[data-widget=calendar] iframe').contentDocument.querySelector('#day-list .check-btn').click()");
    await waitFor(frame('countdown', "querySelector('#list')?.textContent.includes('Tâche commune')"));

    // Une écriture externe simule l'application de bureau.
    const live = JSON.parse(fs.readFileSync(eventsFile, 'utf8'));
    live[0].title = 'Tâche modifiée sur le bureau';
    fs.writeFileSync(eventsFile, JSON.stringify(live, null, 2));
    await waitFor(frame('calendar', "querySelector('#day-list')?.textContent.includes('Tâche modifiée sur le bureau')"), 7000);
    await waitFor(frame('countdown', "querySelector('#list')?.textContent.includes('Tâche modifiée sur le bureau')"), 7000);
    check('Écriture externe répercutée dans les deux vues');

    await evaluate("document.querySelector('[data-widget=calendar] iframe').contentDocument.querySelector('#day-list .event').click()");
    const editor = await new Promise(async (resolve, reject) => {
      for (let i = 0; i < 80; i++) {
        const candidate = BrowserWindow.getAllWindows().find((item) => item !== win && item.getTitle().includes('Tâche'));
        if (candidate) return resolve(candidate);
        await delay(100);
      }
      reject(new Error('Éditeur non ouvert.'));
    });
    await delay(300);
    assert.ok(await editor.webContents.executeJavaScript("document.querySelector('#d-title')?.textContent.includes('Tâche modifiée')", true));
    check('Éditeur copié ouvert depuis le Calendrier');
    await editor.webContents.executeJavaScript("document.querySelector('#btn-edit').click()", true);
    await editor.webContents.executeJavaScript("const title = document.querySelector('#f-title'); title.value = 'Tâche éditée dans widget_MMI'; document.querySelector('#view-form').requestSubmit()", true);
    await waitFor(frame('calendar', "querySelector('#day-list')?.textContent.includes('Tâche éditée dans widget_MMI')"));
    await waitFor(frame('countdown', "querySelector('#list')?.textContent.includes('Tâche éditée dans widget_MMI')"));
    check('Modification dans l’éditeur répercutée dans les deux widgets');
    editor.close();

    await evaluate("document.querySelector('[data-widget=countdown] iframe').contentDocument.querySelector('#btn-board').click()");
    await delay(500);
    const board = BrowserWindow.getAllWindows().find((item) => item !== win && item.getTitle() === 'Tous les événements');
    assert.ok(board);
    assert.ok(await board.webContents.executeJavaScript("document.body.textContent.includes('Tâche éditée')", true));
    check('Tableau copié relié aux mêmes tâches');
    board.close();

    const calendar = '[data-widget=calendar]';
    // Phase 9 : la zone a la largeur de la fenêtre ; il faut la place d'agrandir le calendrier (x 670 + 420).
    win.setContentSize(1280, 900);
    await delay(300);
    await click(calendar + ' .card-menu-item[aria-pressed=false]');
    assert.equal(await evaluate(`document.querySelector('${calendar}').classList.contains('is-locked')`), true);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('${calendar} .card-resize-grip')).display`), 'none');
    await click(calendar + ' .card-menu-item[aria-pressed=true]');
    const width = await evaluate(`parseInt(document.querySelector('${calendar}').style.width)`);
    await evaluate(`document.querySelector('${calendar} .card-resize-grip').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
    await waitFor(`document.querySelector('${calendar}').style.width === '${width + 20}px'`);
    check('Verrouillage individuel et redimensionnement enregistrés');

    const left = await evaluate("parseInt(document.querySelector('[data-widget=calendar]').style.left)");
    await evaluate("document.querySelector('[data-widget=calendar] .card-drag-handle').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))");
    await waitFor(`document.querySelector('[data-widget=calendar]').style.left === '${left + 10}px'`);
    const layout = (await evaluate('window.widgetsApi.getSettings()')).value.layout;
    assert.equal(layout.calendar.x, left + 10);
    assert.equal(layout.calendar.width, width + 20);
    assert.equal(layout.calendar.locked, false);
    check('Déplacement libre et disposition conservés dans les paramètres');

    assert.deepEqual(errors, []);
    check('Aucune erreur JavaScript ou CSP');
    fs.writeFileSync(path.join(results, 'legacy.json'), JSON.stringify({ ok: true, checks, errors }, null, 2));
    app.exit(0);
  } catch (error) {
    fs.writeFileSync(path.join(results, 'legacy.json'), JSON.stringify({ ok: false, checks, errors, error: error.stack }, null, 2));
    app.exit(1);
  }
});

