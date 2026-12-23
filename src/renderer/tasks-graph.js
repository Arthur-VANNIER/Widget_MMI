import { applyTheme } from './theme.js';
import { setupMagnetic } from './magnetic.js';
import { el } from './components/dom.js';
import { icon } from './components/icons.js';
import { GRAPH, canNest, graphLayout } from '../shared/task-tree.js';
import { dateTag } from '../widgets/tasks/view.js';

/*
 * Vue graphique des tâches : une boîte par tâche, une flèche A → B quand B est une sous-tâche de A.
 * C'est le même lien que l'imbrication de la liste : les deux vues se suivent en direct.
 *   - Glisser une boîte (ou flèches du clavier) : sa place est gardée.
 *   - Tirer le rond d'une boîte A jusqu'à une boîte B : B devient une sous-tâche de A.
 *   - Cliquer une flèche, puis une seconde fois pour confirmer : B redevient une tâche principale.
 */
const api = window.widgetsApi;
const $ = (selector) => document.querySelector(selector);
const canvas = $('#graph-canvas');
const status = $('#graph-status');
const HELP = 'Tirez le rond d’une boîte jusqu’à une autre pour en faire sa sous-tâche. Cliquez une flèche pour la retirer.';
const CONFIRM_DELAY = 4000;
const KEY_STEP = 16;
const DRAG_START = 4; // en dessous, le geste reste un simple clic
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

let tasks = [];
let places = {};
let busy = false;       // geste en cours : redessin reporté à la fin
let confirming = null;  // sous-tâche dont la flèche attend le second clic
let confirmTimer = null;
let movedByKey = null;  // boîte déplacée au clavier, enregistrée au relâchement de la touche
let waiting = null;     // liste reçue pendant un geste

const svg = (tag, attributes = {}, children = []) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children);
  return node;
};
const say = (text = HELP, warning = false) => { status.textContent = text; status.classList.toggle('is-warning', warning); };
const find = (id) => tasks.find((task) => task.id === id);
const short = (text) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);

async function run(action, fallback) {
  try {
    const result = await action();
    if (!result?.ok) throw new Error(result?.error);
    say();
  } catch (error) { say(error.message || fallback, true); render(); }
}

// ---- Dessin ---------------------------------------------------------------------------------
const exit = (id) => ({ x: places[id].x + GRAPH.width, y: places[id].y + GRAPH.height / 2 });
const entry = (id) => ({ x: places[id].x, y: places[id].y + GRAPH.height / 2 });
function curve(from, to) {
  const bend = Math.max(36, Math.abs(to.x - from.x) / 2);
  return `M${from.x} ${from.y}C${from.x + bend} ${from.y} ${to.x - bend} ${to.y} ${to.x - 3} ${to.y}`;
}

const links = svg('svg', { class: 'graph-links' });
const boxes = el('div', { className: 'graph-boxes' });
const arrow = svg('marker', { id: 'graph-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 9, markerHeight: 9, markerUnits: 'userSpaceOnUse', orient: 'auto' },
  [svg('path', { d: 'M0 0L10 5L0 10z', class: 'graph-arrow' })]);
canvas.append(links, boxes);

function link(task) {
  const parent = find(task.parentId);
  const armed = confirming === task.id;
  const path = curve(exit(parent.id), entry(task.id));
  const from = exit(parent.id);
  const to = entry(task.id);
  const label = svg('text', { class: 'graph-link-label', x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 - 8 });
  label.textContent = armed ? 'Retirer ?' : '';
  const node = svg('g', { class: `graph-link${armed ? ' is-confirming' : ''}`, 'data-id': task.id, tabindex: 0, role: 'button',
    'aria-label': armed ? `Confirmer : retirer la flèche de ${parent.title} vers ${task.title}` : `Retirer la flèche de ${parent.title} vers ${task.title}` },
  [svg('path', { class: 'graph-link-hit', d: path }), svg('path', { class: 'graph-link-line', d: path, 'marker-end': 'url(#graph-arrow)' }), label]);
  node.addEventListener('click', () => unlink(task));
  node.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); unlink(task); } });
  return node;
}

function box(task) {
  const { x, y } = places[task.id];
  const port = el('span', { className: 'graph-port', 'aria-hidden': 'true', title: 'Tirer une flèche vers la tâche à ranger dessous' });
  port.addEventListener('pointerdown', (event) => pullArrow(event, task));
  const node = el('div', { className: `graph-box${task.done ? ' is-done' : ''}${task.parentId === null ? ' is-main' : ''}`, 'data-id': task.id, tabIndex: 0, role: 'group',
    title: task.title, 'aria-label': `${task.title}, ${task.parentId === null ? 'tâche principale' : `sous-tâche de ${find(task.parentId).title}`}${task.done ? ', faite' : ''}. Flèches du clavier pour déplacer.` }, [
    el('span', { className: 'graph-box-title' }, [...(task.done ? [icon('tick')] : []), el('span', { text: task.title })]),
    ...(task.date ? [dateTag(task)] : []),
    port,
  ]);
  node.style.left = `${x}px`;
  node.style.top = `${y}px`;
  node.addEventListener('pointerdown', (event) => moveBox(event, task.id, node));
  node.addEventListener('keydown', (event) => {
    const step = ARROWS[event.key];
    if (!step || event.target !== node) return;
    event.preventDefault();
    shift(task.id, node, places[task.id].x + step[0] * KEY_STEP, places[task.id].y + step[1] * KEY_STEP);
    movedByKey = task.id;
    node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  node.addEventListener('keyup', saveKeyMove);
  node.addEventListener('blur', saveKeyMove);
  return node;
}

function paintLinks(extra = []) {
  const size = { width: 0, height: 0 };
  for (const { x, y } of Object.values(places)) {
    size.width = Math.max(size.width, x + GRAPH.width + GRAPH.margin);
    size.height = Math.max(size.height, y + GRAPH.height + GRAPH.margin);
  }
  canvas.style.width = `${size.width}px`;
  canvas.style.height = `${size.height}px`;
  links.replaceChildren(svg('defs', {}, [arrow]), ...tasks.filter((task) => task.parentId !== null).map(link), ...extra);
}

const takeWaiting = () => { if (waiting) tasks = waiting; waiting = null; };
function render() {
  if (busy || movedByKey) return;
  takeWaiting();
  const active = document.activeElement;
  const focused = active?.dataset?.id && { id: active.dataset.id, kind: active.classList.contains('graph-box') ? 'graph-box' : 'graph-link' };
  if (confirming && !find(confirming)?.parentId) confirming = null;
  places = graphLayout(tasks);
  boxes.replaceChildren(...tasks.map(box));
  paintLinks();
  $('#graph-empty').hidden = tasks.length > 0;
  $('#graph-auto').disabled = !tasks.some((task) => task.pos);
  if (focused) canvas.querySelector(`.${focused.kind}[data-id="${CSS.escape(focused.id)}"]`)?.focus({ preventScroll: true });
}

// ---- Déplacer une boîte ----------------------------------------------------------------------
function shift(id, node, x, y) {
  places[id] = { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) };
  node.style.left = `${places[id].x}px`;
  node.style.top = `${places[id].y}px`;
  paintLinks();
}
const savePlace = (id) => run(() => api.positionTask(id, places[id]), 'Impossible de garder la place de la boîte.');
function saveKeyMove() {
  if (!movedByKey) return;
  const id = movedByKey;
  movedByKey = null;
  savePlace(id);
}

// Suit la souris jusqu'au relâchement ; `finish(true)` si le geste va au bout.
function track(event, onMove, finish) {
  busy = true;
  const move = (next) => onMove(next);
  const end = (dropped) => (next) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    busy = false;
    takeWaiting();
    finish(dropped, next);
  };
  const up = end(true);
  const cancel = end(false);
  try { event.target.setPointerCapture(event.pointerId); } catch { /* pointeur déjà relâché */ }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}
const onCanvas = (event) => { const area = canvas.getBoundingClientRect(); return { x: event.clientX - area.left, y: event.clientY - area.top }; };

function moveBox(event, id, node) {
  if (event.button !== 0 || busy) return;
  const start = onCanvas(event);
  const origin = places[id];
  let moved = false;
  track(event, (next) => {
    const { x, y } = onCanvas(next);
    if (!moved && Math.hypot(x - start.x, y - start.y) < DRAG_START) return;
    moved = true;
    node.classList.add('is-dragging');
    shift(id, node, origin.x + x - start.x, origin.y + y - start.y);
  }, (dropped) => {
    node.classList.remove('is-dragging');
    if (dropped && moved && find(id)) savePlace(id); else render();
  });
}

// ---- Tirer une flèche --------------------------------------------------------------------------
function pullArrow(event, parent) {
  if (event.button !== 0 || busy) return;
  event.preventDefault();
  event.stopPropagation();
  let target = null;
  const under = (next) => {
    const node = document.elementFromPoint(next.clientX, next.clientY)?.closest('.graph-box');
    return node && node.dataset.id !== parent.id ? node : null;
  };
  const mark = (node) => {
    target?.classList.remove('is-target', 'is-refused');
    target = node;
    target?.classList.add(canNest(tasks, target.dataset.id, parent.id) ? 'is-target' : 'is-refused');
  };
  track(event, (next) => {
    mark(under(next));
    paintLinks([svg('path', { class: 'graph-link-line is-pulled', d: curve(exit(parent.id), onCanvas(next)), 'marker-end': 'url(#graph-arrow)' })]);
  }, (dropped) => {
    const child = dropped && target && find(target.dataset.id);
    mark(null);
    render();
    if (!child || !find(parent.id) || child.parentId === parent.id) return;
    if (!canNest(tasks, child.id, parent.id)) {
      say(`Impossible : « ${short(parent.title)} » est déjà rangée sous « ${short(child.title)} ».`, true);
      return;
    }
    run(() => api.moveTask(child.id, parent.id), 'Impossible de créer la flèche.');
  });
}

// ---- Retirer une flèche : deux clics -------------------------------------------------------------
function disarm() {
  clearTimeout(confirmTimer);
  if (!confirming) return;
  confirming = null;
  say();
  render();
}
function unlink(task) {
  if (confirming === task.id) {
    clearTimeout(confirmTimer);
    confirming = null;
    run(() => api.moveTask(task.id, null), 'Impossible de retirer la flèche.');
    return;
  }
  confirming = task.id;
  say(`Cliquez encore pour retirer la flèche : « ${short(task.title)} » redeviendra une tâche principale.`);
  render();
  clearTimeout(confirmTimer);
  confirmTimer = setTimeout(disarm, CONFIRM_DELAY);
}
document.addEventListener('pointerdown', (event) => { if (!event.target.closest?.('.graph-link')) disarm(); }, true);
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') disarm(); });

$('#graph-auto').addEventListener('click', () => run(() => api.positionTask(null, null), 'Impossible de replacer les boîtes.'));
api.onTasksChanged((next) => { waiting = next; render(); });
api.onSettingsChanged((next) => applyTheme(next));
setupMagnetic();
say();

(async () => {
  try { applyTheme((await api.getSettings()).value); } catch { /* thème par défaut */ }
  try {
    const state = await api.getTasks();
    tasks = state.tasks;
    if (state.warning) say(state.warning, true);
    render();
  } catch { say('Impossible de lire les tâches.', true); }
})();
