// Test seulement : un AUTRE processus garde une combinaison globale, comme le ferait une autre
// application. Lancé et arrêté par tests/phase7-windows.js. Rien d'autre n'est enregistré.
const { app, globalShortcut } = require('electron');

const accelerator = process.argv.at(-1);
app.whenReady().then(() => {
  const held = globalShortcut.register(accelerator, () => {});
  process.stdout.write(held ? 'held\n' : 'refused\n');
});
app.on('will-quit', () => globalShortcut.unregisterAll());
