import { mountFocus } from '../widgets/focus/view.js';
import { mountSystem } from '../widgets/system/view.js';
import { mountNotes } from '../widgets/notes/view.js';
import { mountClipboard } from '../widgets/clipboard/view.js';
import { mountSpotify } from '../widgets/spotify/view.js';
import { mountStats } from '../widgets/stats/view.js';
import { mountClock } from '../widgets/clock/view.js';
import { mountLauncher } from '../widgets/launcher/view.js';
import { mountTasks } from '../widgets/tasks/view.js';
import { mountControl } from '../widgets/control/view.js';
import { applyTheme } from './theme.js';
import { icon } from './components/icons.js';
import { WIDGETS } from '../shared/widgets.js';
import { setupMagnetic } from './magnetic.js';

const api = window.widgetsApi;
const id = new URLSearchParams(location.search).get('widget');
// Fenêtre en verre (Windows 11) : le fond de la page devient translucide.
if (new URLSearchParams(location.search).get('acrylic')) document.documentElement.classList.add('is-acrylic');
const mounts = { focus: mountFocus, system: mountSystem, notes: mountNotes, clipboard: mountClipboard, spotify: mountSpotify, stats: mountStats, clock: mountClock, launcher: mountLauncher, tasks: mountTasks, control: mountControl };
const titles = Object.fromEntries(WIDGETS.map((widget) => [widget.id, widget.title]));
const lock = document.querySelector('#desktop-lock');
const grip = document.querySelector('#desktop-grip');
const KEY_STEP = 20;
let settings;
let locked = false;

document.querySelector('#desktop-title').textContent = titles[id] || 'widget_MMI';
document.title = titles[id] || 'widget_MMI';
document.querySelector('#desktop-close').addEventListener('click', () => api.closeDesktop());

// Verrou commun à tous les widgets de bureau : seule la fenêtre est figée, pas son contenu.
function paintLock(next) {
  locked = Boolean(next);
  document.body.classList.toggle('is-locked', locked);
  lock.replaceChildren(icon(locked ? 'lock' : 'unlock'));
  lock.title = locked ? 'Déverrouiller la position et la taille' : 'Verrouiller la position et la taille';
  lock.setAttribute('aria-label', lock.title);
  lock.setAttribute('aria-pressed', String(locked));
  grip.tabIndex = locked ? -1 : 0;
}
lock.addEventListener('click', async () => {
  try {
    const result = await api.setDesktopLocked(!locked);
    if (result.ok) paintLock(result.locked);
  } catch { document.querySelector('#desktop-error').textContent = 'Impossible de modifier le verrou.'; }
});

// Poignée du coin : suit le pointeur en coordonnées d'écran (pixels logiques, comme Electron).
grip.addEventListener('pointerdown', async (event) => {
  if (event.button !== 0 || locked) return;
  event.preventDefault();
  grip.setPointerCapture(event.pointerId);
  const start = { x: event.screenX, y: event.screenY };
  const begin = await api.beginDesktopResize();
  if (!begin.ok) return;
  const origin = begin.bounds;
  let frame = 0;
  let latest = null;
  document.body.classList.add('is-resizing');
  const move = (next) => {
    latest = { width: origin.width + next.screenX - start.x, height: origin.height + next.screenY - start.y };
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; api.resizeDesktop(latest); });
  };
  const end = async () => {
    grip.removeEventListener('pointermove', move);
    cancelAnimationFrame(frame);
    if (latest) await api.resizeDesktop(latest);
    await api.endDesktopResize();
    document.body.classList.remove('is-resizing');
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', end, { once: true });
  grip.addEventListener('pointercancel', end, { once: true });
});
// Alternative au glisser : flèches du clavier sur la poignée (20 pixels par appui).
grip.addEventListener('keydown', async (event) => {
  const delta = { ArrowRight: [KEY_STEP, 0], ArrowLeft: [-KEY_STEP, 0], ArrowDown: [0, KEY_STEP], ArrowUp: [0, -KEY_STEP] }[event.key];
  if (!delta || locked) return;
  event.preventDefault();
  const begin = await api.beginDesktopResize();
  if (!begin.ok) return;
  await api.resizeDesktop({ width: begin.bounds.width + delta[0], height: begin.bounds.height + delta[1] });
  await api.endDesktopResize();
});

async function initialize() {
  if (!mounts[id]) return;
  settings = (await api.getSettings()).value;
  applyTheme(settings);
  paintLock((await api.getDesktopWindowState())?.locked);
  const dispose = mounts[id](document.querySelector('#desktop-body'), {
    api, desktop: true, getSettings: () => settings,
    reportError: (message) => { document.querySelector('#desktop-error').textContent = message; },
  });
  const unsubscribe = api.onSettingsChanged((next) => { settings = next; applyTheme(settings); });
  const unsubscribeState = api.onDesktopWindowState((state) => paintLock(state.locked));
  window.addEventListener('beforeunload', () => { unsubscribe(); unsubscribeState(); dispose(); });
}
initialize();
setupMagnetic();
