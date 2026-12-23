const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('widgetsApi', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (value) => ipcRenderer.invoke('settings:save', value),
  getFocus: () => ipcRenderer.invoke('focus:get'),
  controlFocus: (action) => ipcRenderer.invoke('focus:control', action),
  setFocusDuration: (minutes) => ipcRenderer.invoke('focus:duration', minutes),
  onFocusChanged: (callback) => subscribe('focus:changed', callback),
  getDesktopState: () => ipcRenderer.invoke('desktop:get'),
  toggleDesktop: (id) => ipcRenderer.invoke('desktop:toggle', id),
  closeDesktop: () => ipcRenderer.invoke('desktop:close'),
  onDesktopChanged: (callback) => subscribe('desktop:changed', callback),
  // Fenêtre de bureau courante : verrou et poignée de redimensionnement.
  getDesktopWindowState: () => ipcRenderer.invoke('desktop:window-state'),
  setDesktopLocked: (locked) => ipcRenderer.invoke('desktop:lock', locked),
  beginDesktopResize: () => ipcRenderer.invoke('desktop:resize-begin'),
  resizeDesktop: (size) => ipcRenderer.invoke('desktop:resize', size),
  endDesktopResize: () => ipcRenderer.invoke('desktop:resize-end'),
  onDesktopWindowState: (callback) => subscribe('desktop:window-state', callback),
  onSettingsChanged: (callback) => subscribe('settings:changed', callback),
  subscribeMonitor: () => ipcRenderer.invoke('monitor:subscribe'),
  unsubscribeMonitor: () => ipcRenderer.invoke('monitor:unsubscribe'),
  onMonitorData: (callback) => subscribe('monitor:data', callback),
  getNotes: () => ipcRenderer.invoke('notes:get'),
  saveDraft: (draft) => ipcRenderer.invoke('notes:draft', draft),
  finishDraft: (draft, revision) => ipcRenderer.invoke('notes:finish', draft, revision),
  updateNote: (note) => ipcRenderer.invoke('notes:update', note),
  reorderNotes: (ids) => ipcRenderer.invoke('notes:reorder', ids),
  deleteNotes: (ids) => ipcRenderer.invoke('notes:delete', ids),
  restoreNotes: (entries) => ipcRenderer.invoke('notes:restore', entries),
  resumeNote: (id, mode) => ipcRenderer.invoke('notes:resume', id, mode ?? null),
  onNotesChanged: (callback) => subscribe('notes:changed', callback),
  // Liste de tâches (data/tasks.json).
  getTasks: () => ipcRenderer.invoke('tasks:get'),
  addTask: (title, parentId = null) => ipcRenderer.invoke('tasks:add', title, parentId),
  updateTask: (id, patch) => ipcRenderer.invoke('tasks:update', id, patch),
  moveTask: (id, parentId, index) => ipcRenderer.invoke('tasks:move', id, parentId, index),
  positionTask: (id, pos) => ipcRenderer.invoke('tasks:position', id, pos),
  openTasksGraph: () => ipcRenderer.invoke('tasks:graph'),
  deleteTask: (id) => ipcRenderer.invoke('tasks:delete', id),
  restoreTask: (entries) => ipcRenderer.invoke('tasks:restore', entries),
  onTasksChanged: (callback) => subscribe('tasks:changed', callback),
  getClipboard: () => ipcRenderer.invoke('clipboard:get'),
  copyClipboardItem: (id) => ipcRenderer.invoke('clipboard:copy', id),
  removeClipboardItem: (id) => ipcRenderer.invoke('clipboard:remove', id),
  clearClipboard: () => ipcRenderer.invoke('clipboard:clear'),
  setClipboardPaused: (paused) => ipcRenderer.invoke('clipboard:pause', paused),
  onClipboardChanged: (callback) => subscribe('clipboard:changed', callback),
  // Spotify : état partagé, connexion, commandes de lecture. Aucun jeton n'est exposé aux pages.
  getSpotify: () => ipcRenderer.invoke('spotify:get'),
  subscribeSpotify: () => ipcRenderer.invoke('spotify:subscribe'),
  unsubscribeSpotify: () => ipcRenderer.invoke('spotify:unsubscribe'),
  loginSpotify: () => ipcRenderer.invoke('spotify:login'),
  cancelSpotifyLogin: () => ipcRenderer.invoke('spotify:cancel-login'),
  logoutSpotify: () => ipcRenderer.invoke('spotify:logout'),
  controlSpotify: (action) => ipcRenderer.invoke('spotify:command', action),
  openInSpotify: () => ipcRenderer.invoke('spotify:open'),
  getSpotifyCover: (key) => ipcRenderer.invoke('spotify:cover', key),
  onSpotifyChanged: (callback) => subscribe('spotify:changed', callback),
  // Modes : dispositions enregistrées.
  getModes: () => ipcRenderer.invoke('modes:get'),
  createMode: (name, withAppearance) => ipcRenderer.invoke('modes:create', name, withAppearance),
  renameMode: (id, name) => ipcRenderer.invoke('modes:rename', id, name),
  duplicateMode: (id) => ipcRenderer.invoke('modes:duplicate', id),
  deleteMode: (id) => ipcRenderer.invoke('modes:delete', id),
  setModeAppearance: (id, enabled) => ipcRenderer.invoke('modes:appearance', id, enabled),
  applyMode: (id) => ipcRenderer.invoke('modes:apply', id),
  onModesChanged: (callback) => subscribe('modes:changed', callback),
  // Lanceur d'applications : applications ajoutées par l'utilisateur (nom, icône, trouvée ou non).
  listLauncherApps: () => ipcRenderer.invoke('launcher:list'),
  launchLauncherApp: (id) => ipcRenderer.invoke('launcher:launch', id),
  pickLauncherApp: (id) => ipcRenderer.invoke('launcher:pick', id),
  addLauncherApp: () => ipcRenderer.invoke('launcher:add'),
  removeLauncherApp: (id) => ipcRenderer.invoke('launcher:remove', id),
  onAppsChanged: (callback) => subscribe('apps:changed', callback),
  // Centre de contrôle : état (volumes, applications, luminosité), réglage, page des Paramètres Windows.
  getControl: () => ipcRenderer.invoke('control:get'),
  setControl: (action, ...args) => ipcRenderer.invoke('control:set', action, ...args),
  openWindowsSettings: (key) => ipcRenderer.invoke('control:open', key),
  // Statistiques (nombres uniquement).
  getStats: () => ipcRenderer.invoke('stats:get'),
  resetStats: () => ipcRenderer.invoke('stats:reset'),
  exportStats: () => ipcRenderer.invoke('stats:export'),
  onStatsChanged: (callback) => subscribe('stats:changed', callback),
  // Raccourcis : état d'enregistrement (combinaison prise par une autre application).
  getShortcutStatus: () => ipcRenderer.invoke('shortcuts:status'),
  onShortcutStatus: (callback) => subscribe('shortcuts:changed', callback),
  closeQuickNote: () => ipcRenderer.invoke('quick-note:close'),
  onQuickNoteFocus: (callback) => subscribe('quick-note:focus', callback),
  onRevealWidget: (callback) => subscribe('app:reveal-widget', callback),
  onAppMessage: (callback) => subscribe('app:message', callback),
  loadEvents: () => ipcRenderer.invoke('legacy:load'),
  saveEvents: (events, base) => ipcRenderer.invoke('legacy:save', events, base),
  onEventsChanged: (callback) => subscribe('legacy:changed', callback),
  openEditor: (payload) => ipcRenderer.invoke('legacy:editor', payload),
  openBoard: () => ipcRenderer.invoke('legacy:board'),
});

let eventsBaseline = [];
contextBridge.exposeInMainWorld('api', {
  loadEvents: async () => {
    eventsBaseline = await ipcRenderer.invoke('legacy:load');
    return eventsBaseline;
  },
  saveEvents: async (events) => {
    const result = await ipcRenderer.invoke('legacy:save', events, eventsBaseline);
    if (result.ok) eventsBaseline = result.events;
    return result;
  },
  onEventsChanged: (callback) => subscribe('legacy:changed', callback),
  getSettings: () => ipcRenderer.invoke('legacy:settings'),
  // Widgets Calendrier et Compte à rebours du bureau : cadenas, mode compact, vue choisie.
  setLocked: (locked) => ipcRenderer.invoke('legacy:lock', locked),
  onLockChanged: (callback) => subscribe('legacy:lock-changed', callback),
  setCompact: (compact) => ipcRenderer.invoke('legacy:compact', compact),
  onCompactChanged: (callback) => subscribe('legacy:compact-changed', callback),
  setMode: (mode) => ipcRenderer.invoke('legacy:mode', mode),
  setTheme: (theme) => ipcRenderer.invoke('legacy:theme', theme),
  onThemeChanged: (callback) => subscribe('legacy:theme-changed', callback),
  openEditor: (payload) => ipcRenderer.invoke('legacy:editor', payload),
  closeEditor: () => ipcRenderer.invoke('legacy:editor-close'),
  openBoard: () => ipcRenderer.invoke('legacy:board'),
  onEditorLoad: (callback) => subscribe('legacy:editor-load', callback),
  exportEvents: (ids, target) => ipcRenderer.invoke('legacy:export', ids, target),
  listApps: () => ipcRenderer.invoke('legacy:apps-list'),
  launchApp: (id, folder) => ipcRenderer.invoke('legacy:apps-launch', id, folder),
  pickApp: (id) => ipcRenderer.invoke('legacy:apps-pick', id),
  addApp: () => ipcRenderer.invoke('legacy:apps-add'),
  // « Enregistrer + tâche » : crée la tâche liée à un événement enregistré ; savoir si elle existe déjà.
  taskFromEvent: (eventId) => ipcRenderer.invoke('tasks:from-event', eventId),
  isEventLinked: (eventId) => ipcRenderer.invoke('tasks:for-event', eventId),
  pickFolder: () => ipcRenderer.invoke('legacy:folder-pick'),
  openFolder: (folder) => ipcRenderer.invoke('legacy:folder-open', folder),
});
