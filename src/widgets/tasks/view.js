import { el } from '../../renderer/components/dom.js';
import { icon } from '../../renderer/components/icons.js';
import { childrenOf, canNest, place } from '../../shared/task-tree.js';

/*
 * Liste de tâches (data/tasks.json, à part des événements du Calendrier) avec des sous-tâches
 * imbriquées sur autant de niveaux que voulu. Cocher, renommer (champ du titre), supprimer avec
 * « Annuler » pendant 6 s. Déplacer par la poignée : au milieu d'une tâche = la ranger dessous,
 * près d'un bord = la placer avant ou après. Au clavier : Alt + flèches. Les autres fenêtres suivent par la diffusion du processus principal ;
 * un champ en cours de saisie n'est jamais écrasé (redessin reporté à la sortie du champ).
 */
const UNDO_DELAY = 6000;
const MAX_INDENT = 5; // au-delà, le retrait n'augmente plus : le titre reste lisible dans une carte étroite
const DATE_FORMAT = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
// Date d'une tâche en pilule (« ven. 20 déc. ») ; jaune si elle vient d'un événement du Calendrier.
export function dateTag(task) {
  const [year, month, day] = task.date.split('-').map(Number);
  const text = DATE_FORMAT.format(new Date(year, month - 1, day));
  return el('span', { className: `task-date tabular${task.eventId ? ' is-linked' : ''}`, text,
    title: task.eventId ? 'Créée depuis le Calendrier : la cocher marque l’événement comme fait' : '' });
}
const short = (text) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);

export function mountTasks(container, { api, reportError }) {
  let tasks = [];
  let disposed = false;
  let dragging = false;
  let pending = false;
  let deleted = null;
  let undoTimer = null;
  const open = new Set(); // tâches dont les sous-tâches sont dépliées
  container.classList.add('tasks-card');

  const addInput = el('input', { type: 'text', className: 'tasks-input', placeholder: 'Ajouter une tâche', 'aria-label': 'Nouvelle tâche', maxLength: 300, spellcheck: true });
  const addButton = el('button', { type: 'button', className: 'card-tool', title: 'Ajouter', 'aria-label': 'Ajouter la tâche' }, [icon('plus')]);
  const list = el('ul', { className: 'tasks-list', 'aria-label': 'Tâches' });
  const empty = el('p', { className: 'tasks-empty', text: 'Aucune tâche. Écrivez-en une ci-dessus, puis Entrée.' });
  const footer = el('p', { className: 'tasks-footer', role: 'status' });
  const graphButton = el('button', { type: 'button', className: 'button small tasks-graph', title: 'Voir les tâches et leurs sous-tâches reliées par des flèches' }, [icon('tree'), 'Vue graphique']);
  const toastText = el('span', { className: 'tasks-toast-text' });
  const toast = el('div', { className: 'tasks-toast', role: 'status', hidden: true }, [toastText, el('button', { type: 'button', className: 'tasks-undo', text: 'Annuler', onclick: undo })]);
  container.append(el('div', { className: 'tasks-add' }, [addInput, addButton]), list, empty, el('div', { className: 'tasks-bottom' }, [graphButton, footer]), toast);
  // Élément propre à une tâche, sans confondre avec ceux de ses sous-tâches.
  const part = (id, selector) => list.querySelector(`[data-id="${CSS.escape(id)}"] > ${selector}`);

  // Envoie une action au processus principal ; en cas d'échec, message et retour à l'état connu.
  async function run(action, fallback) {
    try {
      const result = await action();
      if (!result?.ok) throw new Error(result?.error);
      return result;
    } catch (error) {
      if (!disposed) { reportError(error.message || fallback); render(); }
      return null;
    }
  }

  async function add() {
    const title = addInput.value.trim();
    if (!title) return;
    addInput.value = '';
    await run(() => api.addTask(title), 'Impossible d’ajouter la tâche.');
  }
  graphButton.addEventListener('click', () => run(() => api.openTasksGraph(), 'Impossible d’ouvrir la vue graphique.'));
  addButton.addEventListener('click', add);
  addInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } });

  const update = (task, patch) => run(() => api.updateTask(task.id, patch), 'Impossible d’enregistrer la tâche.');

  // Champ de titre : enregistré à la sortie ou sur Entrée ; vide, l'ancien titre revient ; Échap annule.
  function titleField(value, label, save, className) {
    const input = el('input', { type: 'text', className, value, maxLength: 300, 'aria-label': label, spellcheck: true });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
      if (event.key === 'Escape') { input.value = value; input.blur(); }
    });
    input.addEventListener('change', () => {
      const next = input.value.trim();
      if (!next) { input.value = value; return; }
      if (next !== value) save(next);
    });
    return input;
  }

  const checkbox = (checked, label, onchange) => {
    const box = el('input', { type: 'checkbox', className: 'task-check', checked, 'aria-label': label });
    box.addEventListener('change', () => onchange(box.checked));
    return box;
  };

  function subtaskList(task, children, depth) {
    const input = el('input', { type: 'text', className: 'tasks-input is-sub', placeholder: 'Ajouter une sous-tâche', 'aria-label': `Nouvelle sous-tâche de ${task.title}`, maxLength: 300, spellcheck: true });
    input.addEventListener('keydown', async (event) => {
      if (event.key !== 'Enter' || !input.value.trim()) return;
      event.preventDefault();
      const title = input.value.trim();
      input.value = '';
      if (await run(() => api.addTask(title, task.id), 'Impossible d’ajouter la sous-tâche.')) part(task.id, '.subtask-list > .subtask-add input')?.focus();
    });
    return el('ul', { className: `subtask-list${depth >= MAX_INDENT ? ' is-deep' : ''}`, 'aria-label': `Sous-tâches de ${task.title}` },
      [...children.map((child) => row(child, depth + 1)), el('li', { className: 'subtask-add' }, [input])]);
  }

  function row(task, depth = 0) {
    const children = childrenOf(tasks, task.id);
    const done = children.filter((child) => child.done).length;
    const expanded = open.has(task.id);
    const node = el('li', { className: `task-row${task.done ? ' is-done' : ''}`, 'data-id': task.id });
    const handle = el('span', { className: 'task-handle', title: 'Glisser pour déplacer, ou sur une autre tâche pour la ranger dessous (clavier : Alt + flèches)', 'aria-hidden': 'true' }, [icon('drag')]);
    handle.addEventListener('pointerdown', (event) => startDrag(event, task, node));
    const toggle = el('button', { type: 'button', className: 'task-subtoggle', 'aria-expanded': String(expanded),
      'aria-label': `${expanded ? 'Masquer' : 'Afficher'} les sous-tâches de ${task.title}`, title: 'Sous-tâches',
      onclick: () => { if (expanded) open.delete(task.id); else open.add(task.id); render(); part(task.id, '.task-line > .task-subtoggle')?.focus(); } },
    [...(children.length ? [el('span', { className: 'tabular', text: `${done}/${children.length}` })] : []), icon(children.length ? 'chevron' : 'plus')]);
    node.append(el('div', { className: 'task-line' }, [
      handle,
      checkbox(task.done, `Tâche faite : ${task.title}`, (value) => update(task, { done: value })),
      titleField(task.title, `Tâche : ${task.title}`, (title) => update(task, { title }), 'task-title'),
      ...(task.date ? [dateTag(task)] : []),
      toggle,
      el('button', { type: 'button', className: 'card-tool', title: children.length ? 'Supprimer avec ses sous-tâches' : 'Supprimer', 'aria-label': `Supprimer la tâche ${task.title}`, onclick: () => remove(task) }, [icon('remove')]),
    ]));
    if (expanded) node.append(subtaskList(task, children, depth));
    // Alt + haut / bas : change l'ordre. Alt + droite : range sous la tâche du dessus. Alt + gauche : remonte d'un niveau.
    node.addEventListener('keydown', (event) => {
      if (!event.altKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      moveByKey(task, event.key);
    });
    return node;
  }

  function render() {
    if (disposed) return;
    // Saisie en cours dans cette fenêtre : redessin reporté pour ne pas effacer le texte.
    // (Un champ d'ajout vide peut être redessiné : la vue lui rend le clavier après l'ajout.)
    const active = document.activeElement;
    const typing = list.contains(active) && active.type === 'text' && (!active.classList.contains('tasks-input') || active.value) && document.hasFocus();
    if (typing) { pending = true; return; }
    pending = false;
    for (const id of open) if (!tasks.some((task) => task.id === id)) open.delete(id);
    list.replaceChildren(...childrenOf(tasks).map((task) => row(task)));
    empty.hidden = tasks.length > 0;
    const left = tasks.filter((task) => !task.done).length;
    footer.textContent = tasks.length ? (left ? `${left} à faire sur ${tasks.length}` : 'Tout est fait.') : '';
  }
  list.addEventListener('focusout', () => { if (pending) setTimeout(render); });

  // ---- Ordre et imbrication ------------------------------------------------------------------
  async function moveTo(id, parentId, index) {
    const previous = tasks;
    if (parentId !== null) open.add(parentId);
    const moved = await run(() => {
      tasks = place(tasks, id, parentId, index);
      render();
      return api.moveTask(id, parentId, index);
    }, 'Impossible de déplacer la tâche.');
    if (!moved) { tasks = previous; render(); }
  }
  async function moveByKey(task, key) {
    const siblings = childrenOf(tasks, task.parentId);
    const rank = siblings.findIndex((item) => item.id === task.id);
    if (key === 'ArrowRight') {
      if (rank < 1) return;
      const parent = siblings[rank - 1];
      await moveTo(task.id, parent.id, childrenOf(tasks, parent.id).length);
    } else if (key === 'ArrowLeft') {
      const parent = tasks.find((item) => item.id === task.parentId);
      if (!parent) return;
      await moveTo(task.id, parent.parentId, childrenOf(tasks, parent.parentId).indexOf(parent) + 1);
    } else {
      const target = rank + (key === 'ArrowUp' ? -1 : 1);
      if (target < 0 || target >= siblings.length) return;
      await moveTo(task.id, task.parentId, target);
    }
    part(task.id, '.task-line > .task-check')?.focus();
  }

  // Place visée par la souris : sous une tâche (milieu de sa ligne), ou avant / après elle (bords).
  function dropTarget(y, node) {
    const lines = [...list.querySelectorAll('.task-line')].filter((line) => !node.contains(line));
    if (!lines.length) return null;
    // Sous la dernière ligne : fin de la liste, en tâche principale.
    const last = list.lastElementChild;
    if (y > last.getBoundingClientRect().bottom) return { parentId: null, index: Infinity, after: last };
    const line = lines.findLast((item) => item.getBoundingClientRect().top <= y) || lines[0];
    const box = line.getBoundingClientRect();
    const ratio = (y - box.top) / box.height;
    const over = tasks.find((task) => task.id === line.parentElement.dataset.id);
    if (!over) return null;
    if (ratio >= .28 && ratio <= .72) return { parentId: over.id, index: Infinity, line };
    // Bord bas d'une tâche dépliée : le trait est au-dessus de sa première sous-tâche.
    const first = ratio > .72 && ratio <= 1 && line.parentElement.querySelector(':scope > .subtask-list > .task-row');
    if (first && first !== node) return { parentId: over.id, index: 0, before: first };
    const siblings = childrenOf(tasks, over.parentId).filter((task) => task.id !== node.dataset.id);
    const rank = siblings.indexOf(over);
    return ratio < .28 ? { parentId: over.parentId, index: rank, before: line.parentElement } : { parentId: over.parentId, index: rank + 1, after: line.parentElement };
  }

  // Glisser par la poignée : la tâche visée est entourée (ranger dessous) ou un trait montre la place d'arrivée.
  function startDrag(event, task, node) {
    if (event.button !== 0 || dragging) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* pointeur déjà relâché */ }
    const marker = el('li', { className: 'task-drop-marker', 'aria-hidden': 'true' });
    node.classList.add('is-dragging');
    dragging = true;
    let target = null;
    const onMove = (next) => {
      marker.remove();
      target?.line?.classList.remove('is-target');
      target = node.querySelector(':scope > .task-line').getBoundingClientRect();
      // Sur sa propre ligne : rien ne change.
      target = next.clientY >= target.top && next.clientY <= target.bottom ? null : dropTarget(next.clientY, node);
      target?.line?.classList.add('is-target');
      target?.before?.before(marker);
      target?.after?.after(marker);
      const box = list.getBoundingClientRect();
      if (next.clientY < box.top + 24) list.scrollTop -= 8;
      else if (next.clientY > box.bottom - 24) list.scrollTop += 8;
    };
    const finish = (dropped) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      marker.remove();
      target?.line?.classList.remove('is-target');
      node.classList.remove('is-dragging');
      dragging = false;
      // La tâche a pu être supprimée ou déplacée ailleurs pendant le geste.
      const current = tasks.find((item) => item.id === task.id);
      if (!dropped || !target || !current || !canNest(tasks, task.id, target.parentId)) { render(); return; }
      const rank = childrenOf(tasks, current.parentId).indexOf(current);
      const index = Math.min(target.index, childrenOf(tasks, target.parentId).filter((item) => item !== current).length);
      if (target.parentId === current.parentId && index === rank) { render(); return; }
      moveTo(task.id, target.parentId, index);
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }

  // ---- Suppression et annulation ------------------------------------------------------------
  async function remove(task) {
    const result = await run(() => api.deleteTask(task.id), 'Impossible de supprimer la tâche.');
    if (!result || disposed) return;
    deleted = result.removed;
    const below = deleted.length - 1;
    toastText.textContent = `« ${short(task.title)} » supprimée${below ? `, avec ${below} sous-tâche${below > 1 ? 's' : ''}` : ''}`;
    toast.hidden = false;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(hideToast, UNDO_DELAY);
  }
  async function undo() {
    if (!deleted) return;
    const entry = deleted;
    hideToast();
    await run(() => api.restoreTask(entry), 'Impossible de restaurer la tâche.');
  }
  function hideToast() { clearTimeout(undoTimer); toast.hidden = true; deleted = null; }

  // ---- Synchronisation ----------------------------------------------------------------------
  const unsubscribe = api.onTasksChanged((next) => { tasks = next; if (!dragging) render(); });
  api.getTasks().then((state) => {
    if (disposed) return;
    tasks = state.tasks;
    render();
    if (state.warning) reportError(state.warning);
  }).catch(() => { if (!disposed) reportError('Impossible de lire les tâches.'); });

  return () => { disposed = true; clearTimeout(undoTimer); unsubscribe(); };
}
