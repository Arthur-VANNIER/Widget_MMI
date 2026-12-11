import { el } from '../../renderer/components/dom.js';
import { icon } from '../../renderer/components/icons.js';

/*
 * Liste de tâches (data/tasks.json, à part des événements du Calendrier) avec sous-tâches.
 * Cocher, renommer (champ du titre), déplacer (poignée ou Alt + flèches), supprimer avec
 * « Annuler » pendant 6 s. Les autres fenêtres suivent par la diffusion du processus principal ;
 * un champ en cours de saisie n'est jamais écrasé (redessin reporté à la sortie du champ).
 */
const UNDO_DELAY = 6000;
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
  const toastText = el('span', { className: 'tasks-toast-text' });
  const toast = el('div', { className: 'tasks-toast', role: 'status', hidden: true }, [toastText, el('button', { type: 'button', className: 'tasks-undo', text: 'Annuler', onclick: undo })]);
  container.append(el('div', { className: 'tasks-add' }, [addInput, addButton]), list, empty, footer, toast);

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

  function subtaskRows(task) {
    const rows = task.subtasks.map((sub) => el('li', { className: `subtask-row${sub.done ? ' is-done' : ''}` }, [
      checkbox(sub.done, `Sous-tâche faite : ${sub.title}`, (done) => update(task, { subtasks: task.subtasks.map((item) => item.id === sub.id ? { ...item, done } : item) })),
      titleField(sub.title, `Sous-tâche : ${sub.title}`, (title) => update(task, { subtasks: task.subtasks.map((item) => item.id === sub.id ? { ...item, title } : item) }), 'subtask-title'),
      el('button', { type: 'button', className: 'card-tool', title: 'Supprimer la sous-tâche', 'aria-label': `Supprimer la sous-tâche ${sub.title}`,
        onclick: () => update(task, { subtasks: task.subtasks.filter((item) => item.id !== sub.id) }) }, [icon('close')]),
    ]));
    const input = el('input', { type: 'text', className: 'tasks-input is-sub', placeholder: 'Ajouter une sous-tâche', 'aria-label': `Nouvelle sous-tâche de ${task.title}`, maxLength: 300 });
    input.addEventListener('keydown', async (event) => {
      if (event.key !== 'Enter' || !input.value.trim()) return;
      event.preventDefault();
      const title = input.value.trim();
      input.value = '';
      if (await update(task, { subtasks: [...task.subtasks, { title, done: false }] })) list.querySelector(`[data-id="${CSS.escape(task.id)}"] .tasks-input.is-sub`)?.focus();
    });
    return el('ul', { className: 'subtask-list', 'aria-label': `Sous-tâches de ${task.title}` }, [...rows, el('li', { className: 'subtask-add' }, [input])]);
  }

  function row(task) {
    const done = task.subtasks.filter((sub) => sub.done).length;
    const expanded = open.has(task.id);
    const node = el('li', { className: `task-row${task.done ? ' is-done' : ''}`, 'data-id': task.id });
    const handle = el('span', { className: 'task-handle', title: 'Glisser pour déplacer (ou Alt + flèches)', 'aria-hidden': 'true' }, [icon('drag')]);
    handle.addEventListener('pointerdown', (event) => startDrag(event, task, node));
    const toggle = el('button', { type: 'button', className: 'task-subtoggle', 'aria-expanded': String(expanded),
      'aria-label': `${expanded ? 'Masquer' : 'Afficher'} les sous-tâches de ${task.title}`, title: 'Sous-tâches',
      onclick: () => { if (expanded) open.delete(task.id); else open.add(task.id); render(); list.querySelector(`[data-id="${CSS.escape(task.id)}"] .task-subtoggle`)?.focus(); } },
    [...(task.subtasks.length ? [el('span', { className: 'tabular', text: `${done}/${task.subtasks.length}` })] : []), icon(task.subtasks.length ? 'chevron' : 'plus')]);
    node.append(el('div', { className: 'task-line' }, [
      handle,
      checkbox(task.done, `Tâche faite : ${task.title}`, (value) => update(task, { done: value })),
      titleField(task.title, `Tâche : ${task.title}`, (title) => update(task, { title }), 'task-title'),
      toggle,
      el('button', { type: 'button', className: 'card-tool', title: 'Supprimer', 'aria-label': `Supprimer la tâche ${task.title}`, onclick: () => remove(task) }, [icon('remove')]),
    ]));
    if (expanded) node.append(subtaskRows(task));
    // Alt + flèche haut / bas : déplace la tâche (accessible au clavier).
    node.addEventListener('keydown', (event) => {
      if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      move(task.id, event.key === 'ArrowUp' ? -1 : 1);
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
    list.replaceChildren(...tasks.map(row));
    empty.hidden = tasks.length > 0;
    const left = tasks.filter((task) => !task.done).length;
    footer.textContent = tasks.length ? (left ? `${left} à faire sur ${tasks.length}` : 'Tout est fait.') : '';
  }
  list.addEventListener('focusout', () => { if (pending) setTimeout(render); });

  // ---- Ordre ------------------------------------------------------------------------------
  async function saveOrder(ids) {
    const previous = tasks;
    const byId = new Map(tasks.map((task) => [task.id, task]));
    tasks = ids.map((id) => byId.get(id));
    render();
    if (!(await run(() => api.reorderTasks(ids), 'Impossible de déplacer la tâche.'))) { tasks = previous; render(); }
  }
  async function move(id, step) {
    const ids = tasks.map((task) => task.id);
    const index = ids.indexOf(id);
    const target = index + step;
    if (index < 0 || target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    await saveOrder(ids);
    list.querySelector(`[data-id="${CSS.escape(id)}"] .task-check`)?.focus();
  }

  // Glisser par la poignée : un trait montre la place d'arrivée (même geste que les notes).
  function startDrag(event, task, node) {
    if (event.button !== 0 || dragging) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* pointeur déjà relâché */ }
    const rows = [...list.querySelectorAll(':scope > .task-row')];
    const marker = el('li', { className: 'task-drop-marker', 'aria-hidden': 'true' });
    node.classList.add('is-dragging');
    dragging = true;
    let target = rows.indexOf(node);
    const onMove = (next) => {
      target = rows.length;
      for (let index = 0; index < rows.length; index++) {
        const box = rows[index].getBoundingClientRect();
        if (next.clientY < box.top + box.height / 2) { target = index; break; }
      }
      list.insertBefore(marker, rows[target] || null);
      const box = list.getBoundingClientRect();
      if (next.clientY < box.top + 24) list.scrollTop -= 8;
      else if (next.clientY > box.bottom - 24) list.scrollTop += 8;
    };
    const finish = (dropped) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      marker.remove();
      node.classList.remove('is-dragging');
      dragging = false;
      const from = rows.indexOf(node);
      const to = target > from ? target - 1 : target;
      if (!dropped || to === from) { render(); return; }
      const ids = tasks.map((item) => item.id);
      ids.splice(to, 0, ids.splice(from, 1)[0]);
      saveOrder(ids);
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
    toastText.textContent = `« ${short(task.title)} » supprimée`;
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
