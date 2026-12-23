import { app, BrowserWindow, ipcMain, powerMonitor, session, dialog, shell, Tray, Menu, nativeImage, globalShortcut, safeStorage, Notification, screen } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SettingsStore } from '../services/settings.js';
import { EventsStore } from '../services/events.js';
import { FocusTimer } from '../widgets/focus/model.js';
import { listApps, launchApp, pickApp, addApp, removeApp, exportEvents, setDataDirectory } from '../services/legacy-tools.js';
import { DesktopWidgets } from './desktop-widgets.js';
import { trayTemplate, todayIso } from './tray-menu.js';
import { CalendarDesktop } from './calendar-desktop.js';
import { CalendarStore, migrateCalendar } from '../services/calendar-store.js';
import { CalendarReminders } from '../services/calendar-reminders.js';
import { MonitorService } from '../services/monitor.js';
import { NotesStore } from '../services/notes.js';
import { TasksStore } from '../services/tasks.js';
import { ControlCenter, WINDOWS_SETTINGS } from '../services/control.js';
import { ClipboardService } from '../services/clipboard.js';
import { DESKTOP_WIDGETS } from '../shared/widgets.js';
import { SpotifyService } from '../services/spotify.js';
import { SPOTIFY_HOSTS, spotifyLinks } from '../shared/spotify.js';
import { AppBus } from '../services/bus.js';
import { StatsStore } from '../services/stats.js';
import { NotificationService } from '../services/notifications.js';
import { ShortcutService } from '../services/shortcuts.js';
import { ReminderService } from '../services/reminders.js';
import { ModesService } from '../services/modes.js';
import { Recurrence } from '../services/recurrence.js';

// Argument ajouté au démarrage avec Windows : pas de fenêtre principale, seulement l'icône et le bureau.
const HIDDEN_ARGUMENT = '--hidden';
const testing = process.env.WIDGET_WINDOWS_TEST === '1';
// Identité de la version publique. Elle doit rester DIFFÉRENTE de toute autre version installée :
// nom, identifiant Windows, entrée de démarrage et dossier de données en dépendent.
// APP_ID doit être égal à build.appId dans package.json (raccourci créé par l'installateur).
const APP_NAME = 'widget_MMI';
const APP_ID = 'fr.arthurvannier.widgetmmi';
// Une fin de session constatée plus de 2 minutes après coup (veille) est comptée sans notification.
const LATE_NOTICE = 2 * 60000;
// Horloge du minuteur Focus. En test seulement, elle peut être avancée (voir phase7TestHooks).
let testClockOffset = 0;
const clock = () => Date.now() + testClockOffset;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// Données : %APPDATA%\<APP_NAME> (le dossier d'une app installée n'est pas modifiable).
// En test : data/test-profile du projet, jamais le vrai profil.
const dataDirectory = testing ? path.join(root, 'data', 'test-profile') : path.join(app.getPath('appData'), APP_NAME);
const page = path.join(root, 'src/renderer/index.html');
const pageUrl = pathToFileURL(page).href;
const desktopPage = path.join(root, 'src/renderer/desktop.html');
const quickNotePage = path.join(root, 'src/renderer/quick-note.html');
const tasksGraphPage = path.join(root, 'src/renderer/tasks-graph.html');
const legacyRoot = path.join(root, 'src/legacy');
const editorPage = path.join(legacyRoot, 'commun/editeur.html');
const boardPage = path.join(legacyRoot, 'compte_a_rebours/tableau.html');
const calendarPages = [path.join(legacyRoot, 'calendrier/calendrier.html'), path.join(legacyRoot, 'compte_a_rebours/compte_a_rebours.html')];
/*
 * Calendrier intégré : les événements sont dans data/events.json. Au premier lancement, ceux de
 * l'ancienne application Calendrier (dossier voisin) sont COPIÉS ici, avec la place des widgets
 * du bureau et les rappels déjà envoyés. L'ancien dossier n'est jamais modifié.
 * En test, l'ancien dossier n'est lu que s'il est fourni par le scénario (copie fictive).
 */
// Version publique : aucune reprise d'une ancienne app (seuls les tests fournissent une copie fictive).
const legacyDirectory = testing ? process.env.WIDGET_WINDOWS_LEGACY_DIR || null : null;
let migrationError = null;
let eventFile = path.join(dataDirectory, 'events.json');
setDataDirectory(dataDirectory);
try { migrateCalendar({ dataDirectory, legacyDirectory }); }
catch {
  // Reprise impossible : on continue d'utiliser l'ancien fichier plutôt que de partir d'une liste vide.
  migrationError = 'Les événements de l’ancienne application Calendrier n’ont pas pu être repris : ils restent lus depuis son dossier.';
  if (!fs.existsSync(eventFile) && legacyDirectory) eventFile = path.join(legacyDirectory, 'data/events.json');
}

app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId(testing ? `${APP_ID}.Test` : APP_ID);
for (const [name, folder] of Object.entries({ userData: 'runtime', sessionData: 'runtime', crashDumps: 'crashes' })) {
  const directory = path.join(dataDirectory, folder);
  fs.mkdirSync(directory, { recursive: true });
  app.setPath(name, directory);
}
app.setAppLogsPath(path.join(dataDirectory, 'logs'));

let window;
let editorWindow;
let boardWindow;
let quickNoteWindow;
let tasksGraphWindow;
let endTimeout;
let appearanceTimeout;
let mainHiddenByShortcut = false;
const settings = new SettingsStore(dataDirectory);
const initial = settings.read();
const focus = new FocusTimer(clock, initial.focusMinutes * 60000, { short: initial.focusBreakMinutes * 60000, long: initial.focusLongBreakMinutes * 60000 });
const events = new EventsStore(eventFile);
const bus = new AppBus();
const stats = new StatsStore(path.join(dataDirectory, 'stats.json'));
let notifications = null; // créés quand Electron est prêt
let shortcuts = null;
let reminders = null;
let modes = null;
const monitor = new MonitorService();
const desktop = new DesktopWidgets({ page: desktopPage, preload: path.join(root, 'src/main/preload.cjs'), settings,
  notify: () => publishDesktop() });
// Widgets Calendrier et Compte à rebours collés au bureau (repris de l'ancienne application).
const calendarStore = new CalendarStore(path.join(dataDirectory, 'calendar.json'));
const calendarDesktop = new CalendarDesktop({
  store: calendarStore, legacyRoot, preload: path.join(root, 'src/main/preload.cjs'), helper: desktop.sharedHelper(),
  appearance: () => settings.read(), onChange: () => { publishDesktop(); applyBackground(); },
});
// Interface utilisée par les modes et le bouton « Bureau » des cartes.
const legacyDesktop = { state: () => calendarDesktop.state(), toggle: async (id) => calendarDesktop.toggle(id) };
let calendarReminders = null;
const notes = new NotesStore(path.join(dataDirectory, 'notes.json'));
const tasks = new TasksStore(path.join(dataDirectory, 'tasks.json'));
const control = new ControlCenter();
let clipboardService = null; // créé quand Electron est prêt (chiffrement Windows disponible)
let spotify = null;          // service Spotify unique, créé quand Electron est prêt
// Scénarios automatiques : faux serveur Spotify local ; aucun navigateur ni Spotify réel n'est ouvert.
const spotifyMock = testing ? process.env.WIDGET_WINDOWS_SPOTIFY_MOCK || null : null;
const spotifyOpened = []; // adresses qui auraient été ouvertes pendant un test
let tray = null;
let trayMenu = null;

function allWindows() {
  return [window, editorWindow, boardWindow, quickNoteWindow, tasksGraphWindow, ...desktop.allWindows(), ...calendarDesktop.allWindows()].filter((item) => item && !item.isDestroyed());
}
const sendAll = (channel, value) => { for (const item of allWindows()) item.webContents.send(channel, value); };
function desktopState() {
  const saved = settings.read().desktop;
  return { ...Object.fromEntries(DESKTOP_WIDGETS.map((id) => [id, saved[id].visible])), ...legacyDesktop.state() };
}
notes.subscribe((state) => { for (const item of allWindows()) item.webContents.send('notes:changed', state); });
tasks.subscribe((list) => { for (const item of allWindows()) item.webContents.send('tasks:changed', list); });

function clipboardState() {
  return { ...clipboardService.snapshot(), shortcut: shortcuts?.label('clipboard') || null };
}
function publishClipboard() {
  if (!clipboardService) return;
  const state = clipboardState();
  for (const item of allWindows()) item.webContents.send('clipboard:changed', state);
}
function publishSettings(value = settings.read()) {
  for (const item of allWindows()) item.webContents.send('settings:changed', value);
}

/*
 * Spotify : seule partie de l'application autorisée à utiliser Internet.
 * Les appels passent par une session Electron dédiée, en mémoire (sans cache ni cookie sur le
 * disque), qui n'accepte que HTTPS vers les domaines de Spotify. La session par défaut des
 * pages reste entièrement hors ligne ; les pages ne font jamais d'appel réseau elles-mêmes.
 */
function createSpotify() {
  const network = session.fromPartition('spotify', { cache: false });
  const mockOrigin = spotifyMock ? new URL(spotifyMock).origin : null;
  network.webRequest.onBeforeRequest((details, callback) => {
    let url;
    try { url = new URL(details.url); } catch { callback({ cancel: true }); return; }
    const allowed = (url.protocol === 'https:' && SPOTIFY_HOSTS.includes(url.hostname)) || (mockOrigin && url.origin === mockOrigin);
    callback({ cancel: !allowed });
  });
  network.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  network.setPermissionCheckHandler(() => false);
  // Test : les images de Spotify sont servies par le faux serveur local.
  const fetchImpl = (url, init) => network.fetch(mockOrigin && url.startsWith('https://i.scdn.co/image/') ? `${mockOrigin}/image/${url.split('/').pop()}` : url, init);
  spotify = new SpotifyService({
    directory: dataDirectory,
    clientId: () => settings.read().spotifyClientId,
    fetch: fetchImpl,
    secure: { available: () => safeStorage.isEncryptionAvailable(), encrypt: (text) => safeStorage.encryptString(text), decrypt: (buffer) => safeStorage.decryptString(buffer) },
    openExternal: (url) => (testing ? spotifyOpened.push(url) : shell.openExternal(url)),
    notify: (state) => { for (const item of allWindows()) item.webContents.send('spotify:changed', state); },
    // Un affichage compte seulement si sa fenêtre est visible et non réduite.
    isViewerVisible: (contents) => {
      if (contents.isDestroyed()) return false;
      const owner = BrowserWindow.fromWebContents(contents);
      return Boolean(owner && owner.isVisible() && !owner.isMinimized());
    },
    ...(spotifyMock ? { accountsUrl: spotifyMock, apiUrl: spotifyMock, redirectUri: process.env.WIDGET_WINDOWS_SPOTIFY_REDIRECT } : {}),
  });
  // Session Windows verrouillée ou en veille : aucun appel.
  powerMonitor.on('lock-screen', () => spotify.setSystemActive(false));
  powerMonitor.on('suspend', () => spotify.setSystemActive(false));
  powerMonitor.on('unlock-screen', () => spotify.setSystemActive(true));
  powerMonitor.on('resume', () => spotify.setSystemActive(true));
  spotify.start();
}
// Une fenêtre réduite, masquée ou rouverte change le nombre d'affichages visibles.
function watchSpotifyVisibility(win) {
  for (const name of ['minimize', 'restore', 'show', 'hide', 'closed']) win.on(name, () => spotify?.refresh());
}
// Ouvre le morceau dans l'application Spotify si elle est installée, sinon dans le navigateur.
async function openInSpotify() {
  const links = spotifyLinks(spotify?.playback?.link);
  if (!links) return { ok: false, error: 'Ce contenu ne peut pas être ouvert dans Spotify.' };
  const target = app.getApplicationNameForProtocol('spotify:') ? links.app : links.web;
  if (testing) { spotifyOpened.push(target); return { ok: true }; }
  try { await shell.openExternal(target); return { ok: true }; }
  catch { return { ok: false, error: 'Impossible d’ouvrir Spotify.' }; }
}
export const spotifyTestHooks = testing ? { opened: spotifyOpened, service: () => spotify } : null;

/*
 * Arrière-plan : la surveillance du presse-papiers tourne tant que l'application est ouverte,
 * sauf pause volontaire depuis l'icône près de l'horloge. L'icône reste présente quand la
 * fenêtre principale est fermée : l'application continue jusqu'à « Quitter ».
 */
function applyBackground() {
  const current = settings.read();
  const paused = current.clipboardPaused;
  clipboardService?.setEnabled(!paused);
  if (!tray) {
    const image = nativeImage.createFromPath(path.join(legacyRoot, 'assets/icon.png')).resize({ width: 16, height: 16 });
    tray = new Tray(image);
    tray.on('click', openMainWindow);
  }
  tray.setToolTip(paused ? 'widget_MMI · surveillance du presse-papiers en pause' : 'widget_MMI · surveillance du presse-papiers active');
  const calendarShown = calendarDesktop.state();
  trayMenu = Menu.buildFromTemplate(trayTemplate({
    shortcutLabel: (id) => shortcuts?.label(id), modes: current.modes, activeMode: current.activeMode,
    calendar: calendarShown.calendar, countdown: calendarShown.countdown, calendarLocked: calendarDesktop.allLocked(), clipboardPaused: paused,
  }, {
    openMain: openMainWindow, quickNote: openQuickNote, showClipboard: () => desktop.reveal('clipboard'), applyMode,
    newEvent: () => openEditor({ mode: 'new', date: todayIso() }), openBoard,
    showCalendar: (id, shown) => calendarDesktop.setVisible(id, shown), lockCalendar: (locked) => calendarDesktop.setAllLocked(locked),
    resetCalendar: () => calendarDesktop.resetPositions(), pauseClipboard: setClipboardPaused, quit: () => app.quit(),
  }));
  tray.setContextMenu(trayMenu);
  publishClipboard();
}
function setClipboardPaused(paused) {
  const saved = settings.save({ ...settings.read(), clipboardPaused: Boolean(paused) });
  applyBackground();
  publishSettings(saved);
  return clipboardState();
}

// Démarrage avec Windows : lance Electron sur ce dossier, sans fenêtre principale.
// Jamais modifié pendant les tests automatiques.
function applyAutoStart() {
  if (testing || process.platform !== 'win32') return;
  try {
    app.setLoginItemSettings({ openAtLogin: settings.read().autoStart, path: process.execPath, args: app.isPackaged ? [HIDDEN_ARGUMENT] : [root, HIDDEN_ARGUMENT], name: APP_NAME });
  } catch { /* registre inaccessible : réglage conservé, réessayé au prochain lancement */ }
}
function openMainWindow() {
  if (!window || window.isDestroyed()) createWindow();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}
function publishDesktop() {
  const state = desktopState();
  for (const item of allWindows()) item.webContents.send('desktop:changed', state);
}
// Thème et accent de widget_MMI appliqués aux widgets du Calendrier posés sur le bureau.
function scheduleLegacyAppearance() {
  clearTimeout(appearanceTimeout);
  appearanceTimeout = setTimeout(() => calendarDesktop.applyAppearance(), 50);
}
// Un événement a changé (ici ou dans le fichier) : toutes les vues se rechargent, rappels revus.
function publishEvents() {
  for (const item of allWindows()) item.webContents.send('legacy:changed');
  calendarReminders?.changed();
}
events.subscribe(publishEvents);

function publishFocus() {
  // Fins de session ou de pause survenues depuis le dernier passage, avec leur heure réelle.
  for (const event of focus.drain()) bus.emit(event.type === 'work-finished' ? 'focus:work-finished' : 'focus:break-finished', event);
  const state = focus.snapshot();
  sendAll('focus:changed', state);
  return state;
}
function controlFocus(action) {
  focus[action]();
  scheduleEnd();
  return publishFocus();
}

/*
 * Écouteurs du bus : statistiques et notifications réagissent aux événements des widgets,
 * sans rien changer à leur logique.
 */
bus.on('focus:work-finished', ({ at }) => {
  stats.record('focus', new Date(at));
  if (clock() - at > LATE_NOTICE) return;
  const next = focus.snapshot();
  const pause = next.phase === 'longBreak' ? `Pause longue de ${Math.round(next.duration / 60000)} minutes.` : `Pause de ${Math.round(next.duration / 60000)} minutes.`;
  notifications?.show({ kind: 'focusEnd', key: `focus|${at}`, title: 'Session Focus terminée', body: pause, sound: 'session', target: 'focus' });
});
bus.on('focus:break-finished', ({ at }) => {
  if (clock() - at > LATE_NOTICE) return;
  notifications?.show({ kind: 'breakEnd', key: `break|${at}`, title: 'Pause terminée', body: 'La session suivante attend votre signal.', sound: 'break', target: 'focus' });
});
bus.on('notes:finished', ({ at }) => stats.record('notes', new Date(at)));
stats.subscribe((summary) => sendAll('stats:changed', summary));
function scheduleEnd() {
  clearTimeout(endTimeout);
  const state = focus.snapshot();
  if (state.status === 'running') {
    endTimeout = setTimeout(() => { publishFocus(); scheduleEnd(); }, state.remaining);
  }
}

/*
 * Test seulement (WIDGET_WINDOWS_TEST=1) : notifications enregistrées au lieu d'être affichées,
 * horloge Focus avançable pour simuler une session terminée ou une veille. Absent de l'application réelle.
 */
const testNotifications = [];
class TestNotification {
  static isSupported() { return true; }
  constructor(options) { this.options = options; this.handlers = {}; }
  on(name, handler) { this.handlers[name] = handler; }
  show() { testNotifications.push(this); }
}
export const phase7TestHooks = testing ? {
  notifications: testNotifications,
  clickNotification: (index) => testNotifications[index]?.handlers.click?.(),
  advanceClock(ms) { testClockOffset += ms; publishFocus(); scheduleEnd(); return focus.snapshot(); },
  shortcutStatus: () => shortcuts?.status,
  checkReminders: (at) => { const saved = reminders.now; reminders.now = () => at; try { return reminders.check(); } finally { reminders.now = saved; } },
  startReminders: (at) => { reminders.from = at; },
  quickNoteWindow: () => quickNoteWindow,
  openQuickNote: () => openQuickNote(),
  nextMode: () => modes.next(),
} : null;
// Test seulement : widgets du Calendrier sur le bureau et rappels d'origine à une heure choisie.
export const calendarTestHooks = testing ? {
  desktop: () => calendarDesktop,
  store: () => calendarStore,
  remind(at, wake = false) {
    const saved = calendarReminders.now;
    calendarReminders.now = () => at;
    try { return { reminders: calendarReminders.checkReminders(), urgent: calendarReminders.checkUrgent(wake) }; }
    finally { calendarReminders.now = saved; }
  },
  editorWindow: () => editorWindow,
  openEditor: (payload) => openEditor(payload),
  boardWindow: () => boardWindow,
  trayItems: () => trayMenu?.items.map((item) => item.label) || [],
  applyBackground: () => applyBackground(),
} : null;

function isAllowedSender(event) {
  const owner = allWindows().find((item) => item.webContents === event.sender);
  // Windows ignore la casse des chemins : lancée depuis « c:\… » (terminal VS Code), l'application
  // charge ses pages en « C:/… ». Sans cette normalisation, toutes les pages seraient refusées.
  const same = process.platform === 'win32' ? (url) => url.toLowerCase() : (url) => url;
  const allowed = [page, editorPage, boardPage, quickNotePage, tasksGraphPage, ...calendarPages].map((file) => same(pathToFileURL(file).href));
  const desktopUrl = same(pathToFileURL(desktopPage).href);
  const url = same(event.senderFrame.url);
  // Les pages du Calendrier du bureau peuvent recevoir « ?acrylic=1 » : on compare le fichier, sans paramètres.
  const file = url.split(/[?#]/)[0];
  return Boolean(owner && event.senderFrame === event.sender.mainFrame &&
    (allowed.includes(file) || url.startsWith(desktopUrl + '?')));
}
function registerHandler(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isAllowedSender(event)) throw new Error('Accès refusé.');
    return handler(event, ...args);
  });
}

function createWindow() {
  window = new BrowserWindow({
    title: 'widget_MMI', width: 1120, height: 800, minWidth: 620, minHeight: 540,
    show: false, autoHideMenuBar: true,
    backgroundColor: settings.read().theme === 'dark' ? '#111214' : '#e4e5e1',
    webPreferences: {
      preload: path.join(root, 'src/main/preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      spellcheck: false,
    },
  });
  window.setMenu(null);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.loadFile(page);
  window.once('ready-to-show', () => window.show());
  window.on('restore', publishFocus);
  watchSpotifyVisibility(window);
  window.on('closed', () => { window = null; });
}

function createLegacyWindow(title, file, minWidth = 740, minHeight = 550) {
  const owner = window && !window.isDestroyed() && window.isVisible() ? window : null;
  let size;
  if (owner) {
    const bounds = owner.getBounds();
    size = { width: Math.max(minWidth, Math.round(bounds.width * .8)), height: Math.max(minHeight, Math.round(bounds.height * .85)) };
  } else {
    // Ouverte depuis le bureau (fenêtre principale fermée) : 70 % de l'écran du Calendrier, centrée.
    const area = (calendarDesktop.displayFor() || screen.getDisplayNearestPoint(screen.getCursorScreenPoint())).workArea;
    const width = Math.max(Math.round(area.width * .7), Math.min(minWidth, area.width));
    const height = Math.max(Math.round(area.height * .7), Math.min(minHeight, area.height));
    size = { width, height, x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2) };
  }
  const child = new BrowserWindow({
    title, parent: owner || undefined, ...size,
    minWidth, minHeight, show: false, backgroundColor: '#ecede9',
    webPreferences: {
      preload: path.join(root, 'src/main/preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  });
  child.setMenu(null);
  child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  child.webContents.on('will-navigate', (event) => event.preventDefault());
  child.loadFile(file);
  child.once('ready-to-show', () => { child.show(); child.focus(); });
  return child;
}

function openEditor(payload) {
  if (!payload || !['new', 'detail', 'edit'].includes(payload.mode)) return;
  if (!editorWindow || editorWindow.isDestroyed()) {
    editorWindow = createLegacyWindow('Événement', editorPage);
    const target = editorWindow;
    target.webContents.once('did-finish-load', () => target.webContents.send('legacy:editor-load', payload));
    target.on('closed', () => { if (editorWindow === target) editorWindow = null; });
  } else {
    editorWindow.webContents.send('legacy:editor-load', payload);
    editorWindow.show();
    editorWindow.focus();
  }
}

// Vue graphique des tâches : une seule fenêtre, ramenée devant si elle est déjà ouverte.
function openTasksGraph() {
  if (tasksGraphWindow && !tasksGraphWindow.isDestroyed()) { tasksGraphWindow.show(); tasksGraphWindow.focus(); return; }
  const target = createLegacyWindow('Vue graphique des tâches', tasksGraphPage, 620, 440);
  tasksGraphWindow = target;
  target.on('closed', () => { if (tasksGraphWindow === target) tasksGraphWindow = null; });
}

function openBoard() {
  if (!boardWindow || boardWindow.isDestroyed()) {
    boardWindow = createLegacyWindow('Tous les événements', boardPage);
    const target = boardWindow;
    target.on('closed', () => { if (boardWindow === target) boardWindow = null; });
  } else { boardWindow.show(); boardWindow.focus(); }
}

/*
 * Note rapide : petite fenêtre au premier plan, sur l'écran de la souris, prête à écrire.
 * Elle utilise le même brouillon que le widget Notes (aucune copie des données).
 */
function openQuickNote() {
  if (quickNoteWindow && !quickNoteWindow.isDestroyed()) {
    quickNoteWindow.show();
    quickNoteWindow.focus();
    quickNoteWindow.webContents.send('quick-note:focus');
    return;
  }
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const size = { width: 420, height: 330 };
  const target = new BrowserWindow({
    ...size, x: Math.round(area.x + (area.width - size.width) / 2), y: Math.round(area.y + (area.height - size.height) / 3),
    minWidth: 340, minHeight: 260, frame: false, alwaysOnTop: true, skipTaskbar: true, show: false,
    minimizable: false, maximizable: false, fullscreenable: false, title: 'Note rapide',
    backgroundColor: settings.read().theme === 'dark' ? '#1b1d20' : '#f6f6f3',
    webPreferences: { preload: path.join(root, 'src/main/preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  quickNoteWindow = target;
  target.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  target.webContents.on('will-navigate', (event) => event.preventDefault());
  target.loadFile(quickNotePage);
  target.once('ready-to-show', () => { target.show(); target.focus(); });
  target.on('closed', () => { if (quickNoteWindow === target) quickNoteWindow = null; });
}

// Raccourci « tout afficher / masquer » : fenêtre principale et widgets de bureau de widget_MMI.
function toggleAllWindows() {
  const mainVisible = Boolean(window && !window.isDestroyed() && window.isVisible() && !window.isMinimized());
  if (mainVisible || desktop.anyVisible()) {
    mainHiddenByShortcut = mainVisible;
    if (mainVisible) window.hide();
    desktop.setAllHidden(true);
    return;
  }
  const hadDesktop = desktop.hiddenIds().length > 0;
  desktop.setAllHidden(false);
  if (mainHiddenByShortcut || !hadDesktop) openMainWindow();
  mainHiddenByShortcut = false;
}

// Clic sur une notification : le widget concerné revient au premier plan.
function revealWidget(id) {
  if (id && settings.read().desktop[id]?.visible) { desktop.reveal(id); return; }
  openMainWindow();
  if (!id) return;
  const send = () => window?.webContents.send('app:reveal-widget', id);
  if (window.webContents.isLoading()) window.webContents.once('did-finish-load', send); else send();
}

function publishModes(saved, change) {
  sendAll('modes:changed', { modes: saved.modes, activeMode: saved.activeMode, applied: change === 'apply' ? saved : null });
  if (change === 'apply') {
    focus.snapshot();
    sendAll('settings:changed', saved);
    sendAll('legacy:theme-changed', saved.theme);
    scheduleLegacyAppearance();
    publishDesktop();
  }
  applyBackground();
}
async function applyMode(id) {
  const result = await modes.apply(id);
  if (!result.ok || result.warning) window?.webContents.send('app:message', result.error || result.warning);
  return result;
}

/*
 * Raccourci du menu Démarrer portant l'identité Windows de l'application : sans lui, Windows
 * n'affiche pas les notifications d'une application non installée sous le bon nom.
 */
function ensureStartMenuShortcut() {
  // Version installée : l'installateur crée déjà ce raccourci avec la bonne identité.
  if (testing || app.isPackaged || process.platform !== 'win32') return;
  const link = path.join(app.getPath('appData'), `Microsoft/Windows/Start Menu/Programs/${APP_NAME}.lnk`);
  try {
    shell.writeShortcutLink(link, fs.existsSync(link) ? 'update' : 'create', {
      target: process.execPath, args: `"${root}"`, cwd: root, appUserModelId: APP_ID,
      icon: path.join(legacyRoot, 'assets/icon.ico'), iconIndex: 0, description: 'Widgets Windows locaux et personnalisables.',
    });
  } catch { /* menu Démarrer inaccessible : notifications sous le nom générique */ }
}

/*
 * Tâche liée à un événement : la cocher marque l'événement « fait » (la fois de sa date pour un
 * événement répété), la décocher le remet « à faire ». Modifier ou supprimer l'événement ne
 * touche jamais la tâche. Écriture par le même chemin que la fenêtre Événement (events.save).
 */
function syncEventDone(task) {
  if (!task?.eventId) return;
  try {
    const current = events.read();
    const ev = current.find((item) => item.id === task.eventId);
    if (!ev) return; // événement supprimé : la tâche reste seule
    const start = Recurrence.repeatOf(ev) ? (task.date || ev.date) : ev.date;
    if (Recurrence.isDone(ev, start) === task.done) return;
    const now = new Date().toISOString();
    events.save(current.map((item) => (item.id === ev.id ? { ...Recurrence.withDone(item, start, task.done), updatedAt: now } : item)), current);
  } catch { /* fichier d'événements illisible : la tâche est quand même enregistrée */ }
}

function setTheme(theme) {
  if (!['light', 'dark'].includes(theme)) return settings.read().theme;
  settings.save({ ...settings.read(), theme });
  scheduleLegacyAppearance();
  for (const item of allWindows()) {
    item.webContents.send('legacy:theme-changed', theme);
    item.webContents.send('settings:changed', settings.read());
  }
  return theme;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) createWindow();
    if (window?.isMinimized()) window.restore();
    window?.show();
    window?.focus();
  });
  app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !['file:', 'data:', 'devtools:'].includes(new URL(details.url).protocol) });
    });
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);

    registerHandler('settings:get', () => ({ value: settings.read(), warning: settings.warning }));
    registerHandler('settings:save', (_event, value) => {
      try {
        const previous = settings.read();
        // Bureau, pause du presse-papiers et modes ont leurs propres commandes : jamais écrasés ici.
        const saved = settings.save({ ...value, desktop: previous.desktop, clipboardPaused: previous.clipboardPaused, modes: previous.modes, activeMode: previous.activeMode });
        if (saved.theme !== previous.theme || saved.accent !== previous.accent) scheduleLegacyAppearance();
        if (saved.autoStart !== previous.autoStart) applyAutoStart();
        if (saved.spotifyClientId !== previous.spotifyClientId) spotify?.clientChanged();
        if (JSON.stringify(saved.shortcuts) !== JSON.stringify(previous.shortcuts)) { shortcuts.apply(); applyBackground(); }
        if (saved.focusBreakMinutes !== previous.focusBreakMinutes || saved.focusLongBreakMinutes !== previous.focusLongBreakMinutes) {
          focus.setBreaks(saved.focusBreakMinutes, saved.focusLongBreakMinutes);
          publishFocus();
        }
        reminders.update();
        // Le mode actif a suivi la disposition : la liste des modes est rediffusée.
        if (saved.activeMode) sendAll('modes:changed', { modes: saved.modes, activeMode: saved.activeMode, applied: null });
        desktop.updateConstraints(saved);
        for (const item of allWindows()) {
          item.webContents.send('legacy:theme-changed', saved.theme);
          item.webContents.send('settings:changed', saved);
        }
        return { ok: true, value: saved };
      } catch {
        return { ok: false, error: 'Impossible d’enregistrer les paramètres.' };
      }
    });
    registerHandler('focus:get', () => focus.snapshot());
    registerHandler('focus:control', (_event, action) => {
      if (!['start', 'pause', 'reset'].includes(action)) throw new Error('Action inconnue.');
      return controlFocus(action);
    });
    registerHandler('focus:duration', (_event, minutes) => {
      const state = focus.setDuration(minutes);
      if (state.duration !== minutes * 60000) return state;
      settings.save({ ...settings.read(), focusMinutes: minutes });
      for (const item of allWindows()) item.webContents.send('settings:changed', settings.read());
      return publishFocus();
    });
    registerHandler('desktop:get', () => desktopState());
    registerHandler('desktop:toggle', async (_event, id) => {
      const legacy = ['calendar', 'countdown'].includes(id);
      const result = legacy ? await legacyDesktop.toggle(id) : desktop.toggle(id);
      if (result.ok && result.visible && legacy) scheduleLegacyAppearance();
      // Le mode actif retient aussi l'affichage du Calendrier et du Compte à rebours du bureau.
      if (result.ok && legacy && settings.read().activeMode) settings.save(settings.read(), legacyDesktop.state());
      publishDesktop();
      return result;
    });
    registerHandler('desktop:close', (event) => BrowserWindow.fromWebContents(event.sender)?.close());
    // Commandes propres à une fenêtre de bureau : la fenêtre est identifiée par l'expéditeur.
    registerHandler('desktop:window-state', (event) => desktop.windowState(event.sender));
    registerHandler('desktop:lock', (event, locked) => {
      if (typeof locked !== 'boolean') throw new Error('Valeur invalide.');
      return desktop.setLocked(event.sender, locked);
    });
    registerHandler('desktop:resize-begin', (event) => desktop.resizeBegin(event.sender));
    registerHandler('desktop:resize', (event, size) => {
      if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height)) throw new Error('Taille invalide.');
      return desktop.resizeTo(event.sender, size);
    });
    registerHandler('desktop:resize-end', (event) => desktop.resizeEnd(event.sender));

    // Notes : chaque action renvoie un résultat ; l'état complet est diffusé à toutes les fenêtres.
    const noteAction = (action) => (_event, ...args) => {
      try { return { ok: true, ...action(...args) }; }
      catch (error) { return { ok: false, error: error.message || 'Action impossible sur les notes.' }; }
    };
    registerHandler('notes:get', () => ({ ...notes.state(), warning: notes.warning }));
    registerHandler('notes:draft', noteAction((input) => ({ draft: notes.saveDraft(input) })));
    registerHandler('notes:finish', (_event, input, revision) => {
      try {
        const result = notes.finish(input, revision);
        if (result.ok) bus.emit('notes:finished', { at: Date.now() });
        return result;
      } catch (error) { return { ok: false, error: error.message }; }
    });
    registerHandler('notes:update', noteAction((note) => ({ note: notes.update(note) })));
    registerHandler('notes:reorder', noteAction((ids) => ({ notes: notes.reorder(ids) })));
    registerHandler('notes:delete', noteAction((ids) => ({ removed: notes.remove(ids) })));
    registerHandler('notes:restore', noteAction((entries) => ({ notes: notes.restore(entries) })));
    registerHandler('notes:resume', (_event, id, mode) => {
      if (mode !== null && mode !== 'finish-draft') throw new Error('Choix invalide.');
      try {
        const { draft } = notes.state();
        const draftWritten = Boolean(draft.title.trim() || draft.text.trim());
        const result = notes.resume(id, mode);
        // « Terminer ce brouillon » range le brouillon parmi les notes terminées : il compte.
        if (result.ok && mode === 'finish-draft' && draftWritten) bus.emit('notes:finished', { at: Date.now() });
        return result;
      } catch (error) { return { ok: false, error: error.message }; }
    });
    // Liste de tâches : même principe que les notes (résultat par action, état diffusé à tous).
    registerHandler('tasks:get', () => ({ tasks: tasks.list(), warning: tasks.warning }));
    registerHandler('tasks:add', noteAction((title, parentId = null) => ({ task: tasks.add(title, { parentId }) })));
    registerHandler('tasks:update', noteAction((id, patch) => {
      const task = tasks.update(id, patch);
      if (patch && 'done' in patch) syncEventDone(task);
      return { task };
    }));
    // « Enregistrer + tâche » (fenêtre Événement) : la tâche reprend le titre et la date de
    // l'événement tel qu'il est ENREGISTRÉ. Une seule tâche par événement.
    const eventId = (value) => { if (typeof value !== 'string' || !/^[\w-]{1,64}$/.test(value)) throw new Error('Événement invalide.'); return value; };
    registerHandler('tasks:from-event', noteAction((id) => {
      const ev = events.read().find((item) => item.id === eventId(id));
      if (!ev) throw new Error('Cet événement n’existe plus.');
      const existing = tasks.byEvent(ev.id);
      return existing ? { task: existing, existing: true } : { task: tasks.add(ev.title, { date: ev.date, eventId: ev.id }) };
    }));
    registerHandler('tasks:for-event', (_event, id) => ({ linked: Boolean(tasks.byEvent(eventId(id))) }));
    registerHandler('tasks:move', noteAction((id, parentId, index) => ({ tasks: tasks.move(id, parentId, index) })));
    registerHandler('tasks:position', noteAction((id, pos) => ({ tasks: tasks.position(id, pos) })));
    registerHandler('tasks:graph', () => { openTasksGraph(); return { ok: true }; });
    registerHandler('tasks:delete', noteAction((id) => ({ removed: tasks.remove(id) })));
    registerHandler('tasks:restore', noteAction((entries) => ({ tasks: tasks.restore(entries) })));
    // Centre de contrôle : volumes, luminosité, pages des Paramètres Windows (liste fermée).
    const controlAction = (action) => async (_event, ...args) => {
      try { return { ok: true, state: await action(...args) }; }
      catch (error) { return { ok: false, error: error.message || 'Réglage impossible.' }; }
    };
    registerHandler('control:get', controlAction(() => control.state()));
    registerHandler('control:set', controlAction((action, ...args) => control.set(action, ...args)));
    registerHandler('control:open', async (_event, key) => {
      if (!Object.hasOwn(WINDOWS_SETTINGS, key)) throw new Error('Page inconnue.');
      await shell.openExternal(WINDOWS_SETTINGS[key]);
      return { ok: true };
    });
    registerHandler('clipboard:get', () => clipboardState());
    registerHandler('clipboard:copy', (_event, id) => clipboardService.copy(id));
    registerHandler('clipboard:remove', (_event, id) => { clipboardService.remove(id); return { ok: true }; });
    registerHandler('clipboard:clear', () => { clipboardService.clear(); return { ok: true }; });
    // Pause : commandée par le menu de l'icône ; exposée aussi pour les scénarios de test.
    registerHandler('clipboard:pause', (_event, paused) => {
      if (typeof paused !== 'boolean') throw new Error('Valeur invalide.');
      return setClipboardPaused(paused);
    });
    // Spotify : chaque affichage s'inscrit ; une seule boucle d'appels pour toute l'application.
    registerHandler('spotify:get', () => spotify.snapshot());
    // Abonnements comptés par fenêtre : au rechargement d'une page, le désabonnement de l'ancienne
    // vue peut arriver après l'abonnement de la nouvelle ; la fenêtre reste alors bien inscrite.
    const spotifyViewers = new Map();
    const watchedContents = new WeakSet();
    registerHandler('spotify:subscribe', (event) => {
      const contents = event.sender;
      spotifyViewers.set(contents, (spotifyViewers.get(contents) || 0) + 1);
      if (!watchedContents.has(contents)) {
        watchedContents.add(contents);
        contents.once('destroyed', () => { spotifyViewers.delete(contents); spotify.removeViewer(contents); });
      }
      spotify.addViewer(contents);
      return spotify.snapshot();
    });
    registerHandler('spotify:unsubscribe', (event) => {
      const count = (spotifyViewers.get(event.sender) || 0) - 1;
      if (count > 0) spotifyViewers.set(event.sender, count);
      else { spotifyViewers.delete(event.sender); spotify.removeViewer(event.sender); }
      return { ok: true };
    });
    registerHandler('spotify:login', () => spotify.startLogin());
    registerHandler('spotify:cancel-login', () => spotify.cancelLogin());
    registerHandler('spotify:logout', () => spotify.logout());
    registerHandler('spotify:command', (_event, action) => {
      if (!['play', 'pause', 'next', 'previous'].includes(action)) throw new Error('Commande inconnue.');
      return spotify.command(action);
    });
    registerHandler('spotify:open', () => openInSpotify());
    registerHandler('spotify:cover', (_event, key) => (typeof key === 'string' ? spotify.cover(key) : null));
    // Modes : chaque commande renvoie la liste à jour ; toutes les fenêtres sont prévenues.
    const text = (value) => (typeof value === 'string' ? value : '');
    registerHandler('modes:get', () => modes.list());
    registerHandler('modes:create', (_event, name, withAppearance) => modes.create(text(name), withAppearance === true));
    registerHandler('modes:rename', (_event, id, name) => modes.rename(text(id), text(name)));
    registerHandler('modes:duplicate', (_event, id) => modes.duplicate(text(id)));
    registerHandler('modes:delete', (_event, id) => modes.remove(text(id)));
    registerHandler('modes:appearance', (_event, id, enabled) => modes.setAppearance(text(id), enabled === true));
    registerHandler('modes:apply', (_event, id) => modes.apply(text(id)));
    // Statistiques : nombres seulement.
    registerHandler('stats:get', () => ({ ...stats.summary(), warning: stats.warning }));
    registerHandler('stats:reset', () => { try { stats.reset(); return { ok: true }; } catch { return { ok: false, error: 'Impossible d’effacer les statistiques.' }; } });
    registerHandler('stats:export', async (event) => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const result = await dialog.showSaveDialog(owner, { title: 'Exporter les statistiques', defaultPath: 'statistiques-widget-mmi.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] });
      if (result.canceled || !result.filePath) return { ok: false, canceled: true };
      try { fs.writeFileSync(result.filePath, '﻿' + stats.csv(), 'utf8'); return { ok: true }; }
      catch { return { ok: false, error: 'Le fichier n’a pas pu être écrit.' }; }
    });
    registerHandler('shortcuts:status', () => shortcuts.status);
    // Note rapide : fermeture de sa propre fenêtre seulement.
    registerHandler('quick-note:close', (event) => { if (quickNoteWindow?.webContents === event.sender) quickNoteWindow.close(); });
    registerHandler('monitor:subscribe', (event) => monitor.subscribe(event.sender));
    registerHandler('monitor:unsubscribe', (event) => monitor.unsubscribe(event.sender));
    registerHandler('legacy:load', () => events.read());
    registerHandler('legacy:save', (_event, next, base) => events.save(next, base));
    registerHandler('legacy:editor', (_event, payload) => openEditor(payload));
    registerHandler('legacy:editor-close', () => editorWindow?.close());
    registerHandler('legacy:board', () => openBoard());
    registerHandler('legacy:settings', (event) => ({ theme: settings.read().theme, ...calendarDesktop.settingsFor(event.sender) }));
    // Commandes propres à un widget du Calendrier posé sur le bureau (identifié par l'expéditeur).
    registerHandler('legacy:lock', (event, locked) => {
      const name = calendarDesktop.nameOf(event.sender);
      return name ? calendarDesktop.setLocked(name, locked === true) : false;
    });
    registerHandler('legacy:compact', (event, compact) => {
      const name = calendarDesktop.nameOf(event.sender);
      return name ? calendarDesktop.setCompact(name, compact === true) : false;
    });
    registerHandler('legacy:mode', (event, mode) => {
      const name = calendarDesktop.nameOf(event.sender);
      if (name && typeof mode === 'string') calendarDesktop.setMode(name, mode);
    });
    registerHandler('legacy:theme', (_event, theme) => setTheme(theme));
    registerHandler('legacy:folder-pick', async (event) => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const result = await dialog.showOpenDialog(owner, {
        properties: ['openDirectory'], title: 'Choisir un dossier de travail',
      });
      return result.canceled ? null : result.filePaths[0];
    });
    registerHandler('legacy:folder-open', async (_event, folder) => {
      if (typeof folder !== 'string' || !fs.existsSync(folder)) return { ok: false, error: 'Dossier introuvable.' };
      const error = await shell.openPath(folder);
      return error ? { ok: false, error } : { ok: true };
    });
    // Applications ajoutées par l'utilisateur : même liste pour l'éditeur d'événements et le Lanceur.
    // Toute modification est diffusée pour que chaque Lanceur affiché se mette à jour.
    const changedApps = (list) => { if (list) sendAll('apps:changed', list); return list; };
    const owner = (event) => BrowserWindow.fromWebContents(event.sender);
    registerHandler('legacy:apps-list', () => listApps());
    registerHandler('legacy:apps-launch', (_event, id, folder) => launchApp(id, folder));
    registerHandler('legacy:apps-pick', async (event, id) => changedApps(await pickApp(owner(event), id)));
    registerHandler('legacy:apps-add', async (event) => changedApps(await addApp(owner(event))));
    registerHandler('launcher:list', () => listApps());
    registerHandler('launcher:launch', (_event, id) => launchApp(id));
    registerHandler('launcher:pick', async (event, id) => changedApps(await pickApp(owner(event), id)));
    registerHandler('launcher:add', async (event) => changedApps(await addApp(owner(event))));
    registerHandler('launcher:remove', async (_event, id) => changedApps(await removeApp(id)));
    registerHandler('legacy:export', (event, ids, target) => exportEvents(BrowserWindow.fromWebContents(event.sender), events.read(), ids, target));

    powerMonitor.on('resume', () => { publishFocus(); scheduleEnd(); publishEvents(); calendarReminders?.wake(); });
    powerMonitor.on('unlock-screen', () => calendarReminders?.wake());
    clipboardService = new ClipboardService({ file: path.join(dataDirectory, 'clipboard.dat'), notify: publishClipboard,
      excludedApps: () => settings.read().clipboardExcludedApps });
    notifications = new NotificationService({
      Notification: testing ? TestNotification : Notification, enabled: (kind) => settings.read().notifications[kind] !== false,
      icon: path.join(legacyRoot, 'assets/icon.png'), onClick: revealWidget,
    });
    reminders = new ReminderService({
      events: () => events.read(), offsets: () => settings.read().reminderOffsets, recurrence: Recurrence,
      notify: ({ key, title, body }) => notifications.show({ kind: 'reminders', key: `reminder|${key}`, title, body, sound: 'reminder', target: 'calendar' }),
    });
    // Rappels d'origine du Calendrier (veille, matin, 1 h avant, dernier jour, tâches urgentes).
    const CalendarNotification = testing ? TestNotification : Notification;
    calendarReminders = new CalendarReminders({
      events: () => events.read(), recurrence: Recurrence, store: calendarStore,
      notify: ({ event, body, occurrence }) => {
        if (!CalendarNotification.isSupported()) return null;
        try {
          const notification = new CalendarNotification({ title: event.title, body, icon: path.join(legacyRoot, 'assets/icon.png') });
          notification.on('click', () => openEditor({ mode: 'detail', id: event.id, occurrence }));
          notification.show();
          return notification;
        } catch { return null; } // notifications bloquées : l'application continue
      },
    });
    modes = new ModesService({ settings, desktop, bus, publish: publishModes, legacy: legacyDesktop });
    shortcuts = new ShortcutService({
      globalShortcut, read: () => settings.read().shortcuts,
      notify: (status) => sendAll('shortcuts:changed', status),
      handlers: {
        toggleAll: toggleAllWindows,
        notes: openQuickNote,
        clipboard: () => desktop.reveal('clipboard'),
        nextMode: async () => { const result = await modes.next(); if (!result.ok) window?.webContents.send('app:message', result.error); },
        focus: () => controlFocus(focus.snapshot().status === 'running' ? 'pause' : 'start'),
      },
    });
    shortcuts.apply();
    reminders.start();
    ensureStartMenuShortcut();
    applyBackground();
    applyAutoStart();
    createSpotify();
    if (!process.argv.includes(HIDDEN_ARGUMENT)) createWindow();
    desktop.start();
    calendarDesktop.start();
    calendarReminders.start();
    if (migrationError || calendarStore.warning) {
      const message = migrationError || calendarStore.warning;
      const send = () => window?.webContents.send('app:message', message);
      if (window?.webContents.isLoading()) window.webContents.once('did-finish-load', send); else send();
    }
  });
  // L'application reste disponible près de l'horloge : seule « Quitter » la ferme.
  app.on('window-all-closed', () => { if (!tray) app.quit(); });
  // Raccourcis libérés proprement à la fermeture.
  app.on('will-quit', () => { shortcuts?.close(); globalShortcut.unregisterAll(); });
  app.on('before-quit', () => { clearTimeout(endTimeout); clearTimeout(appearanceTimeout); events.close(); monitor.close(); calendarDesktop.close(); calendarReminders?.close(); desktop.close(); clipboardService?.close(); spotify?.close(); control.stop(); reminders?.close(); tray?.destroy(); });
}

