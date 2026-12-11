// Pont des vues copiées vers le processus principal de la nouvelle application.
// Dans une carte, l'iframe demande les opérations au parent. Dans une fenêtre
// autonome, le preload fournit directement la même API limitée.
// Chargé dans <head> : la page sait avant son premier affichage si elle est dans une carte.
if (window.parent !== window) {
  document.documentElement.dataset.embedded = '';
  let serial = 0;
  const pending = new Map();
  const listeners = new Map();
  const invoke = (method, ...args) => new Promise((resolve, reject) => {
    const id = ++serial;
    pending.set(id, { resolve, reject });
    window.parent.postMessage({ source: 'widget-windows-legacy', id, method, args }, '*');
  });
  const subscribe = (name, callback) => {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(callback);
  };
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.data?.source !== 'widget-windows-parent') return;
    const { id, event: name, value, error } = event.data;
    if (name) for (const listener of listeners.get(name) || []) listener(value);
    if (!id) return;
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    if (error) request.reject(new Error(error));
    else request.resolve(value);
  });
  window.api = {
    loadEvents: () => invoke('loadEvents'),
    saveEvents: (events) => invoke('saveEvents', events),
    onEventsChanged: (callback) => subscribe('events', callback),
    getSettings: () => invoke('getSettings'),
    setLocked: (locked) => invoke('setLocked', locked),
    onLockChanged: (callback) => subscribe('lock', callback),
    setCompact: (compact) => invoke('setCompact', compact),
    onCompactChanged: (callback) => subscribe('compact', callback),
    setMode: (mode) => invoke('setMode', mode),
    setTheme: (theme) => invoke('setTheme', theme),
    onThemeChanged: (callback) => subscribe('theme', callback),
    openEditor: (payload) => invoke('openEditor', payload),
    openBoard: () => invoke('openBoard'),
  };
}
