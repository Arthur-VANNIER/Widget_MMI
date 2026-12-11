import { el } from '../../renderer/components/dom.js';
import { icon } from '../../renderer/components/icons.js';
import { NOTE_COLOR_CHOICES as COLORS } from '../../shared/colors.js';

const UNDO_DELAY = 6000;
const SAVE_DELAY = 400;
const STATUS_DELAY = 4000;

const normalize = (value) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const isBlank = (value) => !value.title.trim() && !value.text.trim();
const sameDay = (a, b) => a.toDateString() === b.toDateString();
const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
// Sans titre, la première ligne du texte sert de titre ; l'aperçu est alors la ligne suivante.
export function noteLabel(note) {
  const title = note.title.trim();
  const content = lines(note.text);
  return title ? { name: title, first: content[0] || '' } : { name: content[0] || 'Sans titre', first: content[1] || '' };
}
function when(time) {
  const date = new Date(time);
  return sameDay(date, new Date())
    ? date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}
const short = (name) => name.length > 28 ? name.slice(0, 27) + '…' : name;
function dot(color) {
  const node = el('span', { className: 'note-dot' + (color ? '' : ' is-empty'), 'aria-hidden': 'true' });
  if (color) node.style.setProperty('--note', color);
  return node;
}
function tool(name, label, onClick) {
  return el('button', { type: 'button', className: 'card-tool', title: label, 'aria-label': label, onclick: onClick }, [icon(name)]);
}

/*
 * Notes rapides, trois vues :
 *  - Rédaction (par défaut) : titre, texte et « Terminer ». Le brouillon est enregistré automatiquement ;
 *  - Notes terminées : liste compacte (titre + première ligne), recherche, sélection, ordre manuel ;
 *  - Note : consultation et modification directe d'une note terminée.
 * Le brouillon et les notes appartiennent au processus principal : l'application et le bureau
 * affichent le même état. Changer de vue ne touche jamais au brouillon.
 */
export function mountNotes(container, { api, reportError }) {
  let disposed = false;
  let notes = [];
  let draftRevision = 0;
  let draftDirty = false;
  let draftTimer = null;
  let saving = Promise.resolve();
  let finishing = false;
  let view = 'compose';
  let current = null;          // note ouverte (copie locale)
  let noteTimer = null;
  let query = '';
  let selecting = false;
  const selected = new Set();
  let anchor = null;           // point de départ d'une sélection avec Maj
  let dragging = false;
  let deleted = null;
  let undoTimer = null;
  let statusTimer = null;

  container.classList.add('notes-card');

  // ---- Rédaction -------------------------------------------------------------------------
  const archiveCount = el('span', { className: 'notes-archive-count' });
  const archive = el('button', { type: 'button', className: 'notes-archive', onclick: () => show('list') }, [icon('archive'), archiveCount]);
  const draftTitle = el('input', { type: 'text', className: 'note-title', placeholder: 'Titre (facultatif)', 'aria-label': 'Titre de la note', maxLength: 200 });
  const draftText = el('textarea', { className: 'note-text', placeholder: 'Écrivez votre note…', 'aria-label': 'Texte de la note' });
  const draftStatus = el('span', { className: 'note-status', role: 'status' });
  const finish = el('button', { type: 'button', className: 'button primary notes-finish', text: 'Terminer', title: 'Ranger la note dans les notes terminées (Ctrl+Entrée)', onclick: finishDraft });
  const composeView = el('div', { className: 'notes-view notes-compose' }, [
    el('div', { className: 'notes-bar' }, [el('span', { className: 'notes-heading', text: 'Nouvelle note' }), archive]),
    draftTitle, draftText,
    el('div', { className: 'notes-footer' }, [draftStatus, finish]),
  ]);

  // ---- Notes terminées -------------------------------------------------------------------
  const search = el('input', { type: 'search', className: 'notes-search', placeholder: 'Rechercher', 'aria-label': 'Rechercher dans les notes terminées', spellcheck: false });
  const selectToggle = el('button', { type: 'button', className: 'notes-text-button', text: 'Sélectionner', onclick: () => setSelecting(!selecting) });
  const list = el('div', { className: 'notes-list', role: 'listbox', 'aria-label': 'Notes terminées', 'aria-multiselectable': 'true' });
  const selectionCount = el('span', { className: 'notes-selection-count', role: 'status' });
  const moveUp = tool('up', 'Monter la note', () => moveSelected(-1));
  const moveDown = tool('down', 'Descendre la note', () => moveSelected(1));
  const deleteSelected = el('button', { type: 'button', className: 'notes-text-button is-danger', text: 'Supprimer', onclick: () => removeNotes([...selected]) });
  const selectionBar = el('div', { className: 'notes-selection-bar' }, [selectionCount, el('span', { className: 'notes-selection-actions' }, [moveUp, moveDown, deleteSelected])]);
  const listView = el('div', { className: 'notes-view notes-storage' }, [
    el('div', { className: 'notes-bar' }, [
      el('button', { type: 'button', className: 'note-back', title: 'Revenir à la rédaction', onclick: () => show('compose') }, [icon('back'), el('span', { text: 'Rédaction' })]),
      selectToggle,
    ]),
    el('label', { className: 'notes-search-field' }, [icon('search'), search]),
    list, selectionBar,
  ]);

  // ---- Note terminée ---------------------------------------------------------------------
  const noteTitle = el('input', { type: 'text', className: 'note-title', placeholder: 'Titre (facultatif)', 'aria-label': 'Titre de la note', maxLength: 200 });
  const noteText = el('textarea', { className: 'note-text', placeholder: 'Écrivez votre note…', 'aria-label': 'Texte de la note' });
  const noteStatus = el('span', { className: 'note-status', role: 'status' });
  const pin = tool('pin', 'Épingler', () => updateCurrent({ pinned: !current.pinned }, true));
  const colorButton = tool('color', 'Couleur de la note', () => { palette.hidden = !palette.hidden; colorButton.setAttribute('aria-expanded', String(!palette.hidden)); });
  colorButton.setAttribute('aria-expanded', 'false');
  const swatches = COLORS.map(([value, name]) => [value, el('button', { type: 'button', className: 'note-swatch', title: name, 'aria-label': name,
    onclick: () => { updateCurrent({ color: value }, true); palette.hidden = true; colorButton.setAttribute('aria-expanded', 'false'); } }, [dot(value)])]);
  const palette = el('div', { className: 'note-palette', role: 'group', 'aria-label': 'Couleur de la note' }, swatches.map(([, button]) => button));
  palette.hidden = true;
  const confirmText = el('p', { text: 'Un brouillon est déjà en cours de rédaction.' });
  const confirm = el('div', { className: 'notes-confirm', role: 'alertdialog', 'aria-label': 'Reprendre la note' }, [
    confirmText,
    el('div', { className: 'notes-confirm-actions' }, [
      el('button', { type: 'button', className: 'button primary', text: 'Terminer le brouillon et reprendre', onclick: () => resume('finish-draft') }),
      el('button', { type: 'button', className: 'button', text: 'Annuler', onclick: () => { confirm.hidden = true; } }),
    ]),
  ]);
  confirm.hidden = true;
  const noteView = el('div', { className: 'notes-view notes-note' }, [
    el('div', { className: 'notes-bar' }, [
      el('button', { type: 'button', className: 'note-back', title: 'Revenir aux notes terminées', onclick: () => show('list') }, [icon('back'), el('span', { text: 'Notes' })]),
      el('div', { className: 'card-actions' }, [pin, colorButton, tool('compose', 'Reprendre dans la rédaction', () => resume(null)), tool('remove', 'Supprimer la note', () => removeNotes([current.id]))]),
    ]),
    confirm, palette, noteTitle, noteText, noteStatus,
  ]);

  const toastText = el('span', { className: 'notes-toast-text' });
  const toast = el('div', { className: 'notes-toast', role: 'status' }, [toastText, el('button', { type: 'button', className: 'notes-undo', text: 'Annuler', onclick: undo })]);
  toast.hidden = true;
  const views = { compose: composeView, list: listView, note: noteView };
  container.append(composeView, toast);

  // ---- Navigation ------------------------------------------------------------------------
  function show(next, focus = true) {
    if (view === 'note' && next !== 'note') closeNote();
    if (next !== 'list') setSelecting(false, false);
    views[view].replaceWith(views[next]);
    view = next;
    if (next === 'list') renderList();
    if (next === 'compose') paintCompose();
    if (!focus) return;
    if (next === 'compose') (draftTitle.value || draftText.value ? draftText : draftTitle).focus();
    if (next === 'list') (list.querySelector('.note-row') || search).focus();
  }
  container.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (view === 'note') { event.preventDefault(); show('list'); }
      else if (view === 'list') { event.preventDefault(); if (selecting) setSelecting(false); else show('compose'); }
    }
    if (view === 'compose' && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); finishDraft(); }
  });

  // ---- Brouillon -------------------------------------------------------------------------
  function paintCompose() {
    archiveCount.textContent = String(notes.length);
    archive.title = `Notes terminées (${notes.length})`;
    archive.setAttribute('aria-label', archive.title);
    finish.disabled = finishing || isBlank({ title: draftTitle.value, text: draftText.value });
  }
  function setStatus(message, temporary = false) {
    clearTimeout(statusTimer);
    draftStatus.textContent = message;
    if (temporary) statusTimer = setTimeout(() => { if (!draftDirty) draftStatus.textContent = ''; }, STATUS_DELAY);
  }
  function onDraftInput() {
    draftDirty = true;
    paintCompose();
    clearTimeout(draftTimer);
    draftTimer = setTimeout(flushDraft, SAVE_DELAY);
  }
  // Envoie le brouillon s'il a changé ; les envois sont mis en file pour garder l'ordre.
  function flushDraft() {
    clearTimeout(draftTimer);
    if (!draftDirty) return saving;
    draftDirty = false;
    const content = { title: draftTitle.value, text: draftText.value };
    saving = saving.then(async () => {
      try {
        const result = await api.saveDraft(content);
        if (!result.ok) throw new Error(result.error);
        draftRevision = result.draft.revision;
        if (!draftDirty && !finishing) setStatus(isBlank(content) ? '' : 'Brouillon enregistré');
      } catch (error) {
        draftDirty = true;
        setStatus('Brouillon non enregistré. Continuez à écrire pour réessayer.');
        reportError(error.message || 'Impossible d’enregistrer le brouillon.');
      }
    });
    return saving;
  }

  // « Terminer » : le brouillon devient une note terminée ; les champs ne sont vidés qu'après succès.
  async function finishDraft() {
    const content = { title: draftTitle.value, text: draftText.value };
    if (finishing || isBlank(content)) return;
    finishing = true;
    paintCompose();
    try {
      await flushDraft();
      const result = await api.finishDraft({ title: draftTitle.value, text: draftText.value }, draftRevision);
      if (result.ok) {
        draftRevision = result.draft.revision;
        draftTitle.value = '';
        draftText.value = '';
        draftDirty = false;
        setStatus(`« ${short(noteLabel(result.note).name)} » rangée dans les notes terminées`, true);
        draftTitle.focus();
      } else if (result.reason === 'stale') {
        await reloadDraft();
        setStatus('Le brouillon a changé dans une autre fenêtre. Vérifiez-le puis cliquez de nouveau sur Terminer.');
      } else if (result.error) throw new Error(result.error);
    } catch (error) {
      setStatus('Note non enregistrée. Votre texte est conservé.');
      reportError(error.message || 'Impossible d’enregistrer la note.');
    } finally {
      finishing = false;
      paintCompose();
    }
  }
  async function reloadDraft() {
    const state = await api.getNotes();
    draftTitle.value = state.draft.title;
    draftText.value = state.draft.text;
    draftRevision = state.draft.revision;
    draftDirty = false;
  }
  draftTitle.addEventListener('input', onDraftInput);
  draftText.addEventListener('input', onDraftInput);

  // ---- Liste des notes terminées ---------------------------------------------------------
  // Épinglées d'abord ; dans chaque groupe, l'ordre choisi par l'utilisateur.
  const ordered = () => [...notes.filter((note) => note.pinned), ...notes.filter((note) => !note.pinned)];
  function visible() {
    const words = normalize(query.trim());
    return ordered().filter((note) => !words || normalize(note.title + ' ' + note.text).includes(words));
  }
  const canReorder = () => !query.trim();

  function renderList() {
    const items = visible();
    for (const id of [...selected]) if (!notes.some((note) => note.id === id)) selected.delete(id);
    listView.classList.toggle('is-selecting', selecting);
    listView.classList.toggle('can-reorder', canReorder());
    list.replaceChildren(...items.map(row));
    if (!items.length) {
      list.append(el('p', { className: 'notes-empty', text: query.trim()
        ? `Aucune note ne contient « ${query.trim()} ». Essayez un autre mot.`
        : 'Aucune note terminée. Cliquez sur « Terminer » dans la rédaction pour en ranger une ici.' }));
    }
    paintSelection();
  }

  function row(note) {
    const { name, first } = noteLabel(note);
    const isSelected = selected.has(note.id);
    const node = el('div', { className: 'note-row' + (isSelected ? ' is-selected' : ''), role: 'option', tabIndex: 0,
      'aria-selected': String(isSelected), 'aria-label': `${name}${note.pinned ? ', épinglée' : ''}`, 'data-id': note.id }, [
      el('span', { className: 'note-handle', title: 'Glisser pour déplacer', 'aria-hidden': 'true' }, [icon('drag')]),
      el('span', { className: 'note-check', 'aria-hidden': 'true' }),
      dot(note.color),
      el('span', { className: 'note-row-main' }, [el('strong', { text: name }), el('span', { text: first || when(note.updatedAt) })]),
      ...(note.pinned ? [el('span', { className: 'note-pin', title: 'Épinglée' }, [icon('pin')])] : []),
    ]);
    node.addEventListener('click', (event) => activate(note, event));
    node.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(note, event); }
      if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) { event.preventDefault(); moveNote(note.id, event.key === 'ArrowUp' ? -1 : 1); }
      else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        (event.key === 'ArrowUp' ? node.previousElementSibling : node.nextElementSibling)?.focus();
      }
    });
    const handle = node.querySelector('.note-handle');
    handle.addEventListener('pointerdown', (event) => startDrag(event, note, node));
    handle.addEventListener('click', (event) => event.stopPropagation()); // un glisser n'ouvre pas la note
    return node;
  }

  // Clic : ouvre la note. Ctrl+clic ou Maj+clic (ou mode Sélectionner) : sélection.
  function activate(note, event) {
    if (event.shiftKey && (selecting || anchor)) { selectRange(note.id); return; }
    if (selecting || event.ctrlKey || event.metaKey) {
      if (!selecting) setSelecting(true, false);
      if (selected.has(note.id)) selected.delete(note.id); else selected.add(note.id);
      anchor = note.id;
      renderList();
      list.querySelector(`[data-id="${CSS.escape(note.id)}"]`)?.focus();
      return;
    }
    openNote(note);
  }
  function selectRange(id) {
    const ids = visible().map((note) => note.id);
    const [from, to] = [ids.indexOf(anchor), ids.indexOf(id)].sort((a, b) => a - b);
    if (from < 0) { selected.add(id); anchor = id; }
    else for (const item of ids.slice(from, to + 1)) selected.add(item);
    if (!selecting) setSelecting(true, false);
    renderList();
    list.querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus();
  }
  function setSelecting(next, render = true) {
    selecting = next;
    if (!next) { selected.clear(); anchor = null; }
    selectToggle.textContent = next ? 'Terminé' : 'Sélectionner';
    selectToggle.setAttribute('aria-pressed', String(next));
    if (render && view === 'list') renderList();
  }
  function paintSelection() {
    const count = selected.size;
    selectionCount.textContent = count ? `${count} sélectionnée${count > 1 ? 's' : ''}` : 'Cliquez sur les notes à sélectionner';
    deleteSelected.disabled = !count;
    const single = count === 1 && canReorder();
    moveUp.disabled = !single;
    moveDown.disabled = !single;
  }
  search.addEventListener('input', () => { query = search.value; renderList(); });

  // ---- Ordre manuel ----------------------------------------------------------------------
  async function saveOrder(ids) {
    const previous = notes;
    const byId = new Map(notes.map((note) => [note.id, note]));
    notes = ids.map((id) => byId.get(id));
    renderList();
    try {
      const result = await api.reorderNotes(ids);
      if (!result.ok) throw new Error(result.error);
    } catch (error) {
      notes = previous;
      renderList();
      reportError(error.message || 'Impossible de déplacer la note.');
    }
  }
  // Déplacement d'une case vers le haut ou le bas, dans son groupe (épinglées / autres).
  async function moveNote(id, step) {
    if (!canReorder()) return;
    const order = ordered();
    const index = order.findIndex((note) => note.id === id);
    const target = index + step;
    if (target < 0 || target >= order.length || order[target].pinned !== order[index].pinned) return;
    [order[index], order[target]] = [order[target], order[index]];
    await saveOrder(order.map((note) => note.id));
    list.querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus();
  }
  function moveSelected(step) { if (selected.size === 1) moveNote([...selected][0], step); }

  // Glisser-déposer par la poignée : un trait indique la place d'arrivée.
  function startDrag(event, note, node) {
    if (event.button !== 0 || !canReorder() || selecting) return;
    event.preventDefault();
    const handle = event.currentTarget;
    try { handle.setPointerCapture(event.pointerId); } catch { /* pointeur déjà relâché */ }
    const rows = [...list.querySelectorAll('.note-row')].filter((item) => {
      const other = notes.find((entry) => entry.id === item.dataset.id);
      return other && other.pinned === note.pinned;
    });
    const marker = el('div', { className: 'note-drop-marker', 'aria-hidden': 'true' });
    node.classList.add('is-dragging');
    dragging = true;
    let target = rows.indexOf(node);
    const move = (next) => {
      const y = next.clientY;
      target = rows.length;
      for (let index = 0; index < rows.length; index++) {
        const box = rows[index].getBoundingClientRect();
        if (y < box.top + box.height / 2) { target = index; break; }
      }
      const reference = rows[target] || rows[rows.length - 1].nextSibling;
      list.insertBefore(marker, reference || null);
      const box = list.getBoundingClientRect();
      if (y < box.top + 24) list.scrollTop -= 8;
      else if (y > box.bottom - 24) list.scrollTop += 8;
    };
    const end = async (finished) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      marker.remove();
      node.classList.remove('is-dragging');
      dragging = false;
      if (!finished) { renderList(); return; }
      const from = rows.indexOf(node);
      const to = target > from ? target - 1 : target;
      if (to === from) { renderList(); return; }
      const group = rows.map((item) => item.dataset.id);
      group.splice(to, 0, group.splice(from, 1)[0]);
      const others = ordered().filter((entry) => entry.pinned !== note.pinned).map((entry) => entry.id);
      await saveOrder(note.pinned ? [...group, ...others] : [...others, ...group]);
    };
    const onUp = () => end(true);
    const onCancel = () => end(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }

  // ---- Note ouverte ----------------------------------------------------------------------
  function openNote(note) {
    hideToast();
    current = structuredClone(note);
    confirm.hidden = true;
    palette.hidden = true;
    show('note', false);
    noteTitle.value = current.title;
    noteText.value = current.text;
    paintNote();
    noteText.focus();
  }
  function paintNote() {
    pin.setAttribute('aria-pressed', String(current.pinned));
    pin.title = current.pinned ? 'Désépingler' : 'Épingler';
    pin.setAttribute('aria-label', pin.title);
    colorButton.replaceChildren(current.color ? dot(current.color) : icon('color'));
    for (const [value, button] of swatches) button.setAttribute('aria-pressed', String(value === current.color));
    noteStatus.textContent = 'Modifiée ' + (sameDay(new Date(current.updatedAt), new Date()) ? 'à ' : 'le ') + when(current.updatedAt);
  }
  // Modification directe, enregistrée automatiquement (immédiatement pour couleur et épingle).
  function updateCurrent(patch, now = false) {
    Object.assign(current, patch);
    paintNote();
    clearTimeout(noteTimer);
    if (isBlank(current)) { noteStatus.textContent = 'Note vide : elle sera retirée en quittant.'; return; }
    noteStatus.textContent = 'Enregistrement…';
    const note = structuredClone(current);
    noteTimer = setTimeout(() => persistNote(note), now ? 0 : SAVE_DELAY);
  }
  async function persistNote(note) {
    try {
      const result = await api.updateNote(note);
      if (!result.ok) throw new Error(result.error);
      if (current?.id === note.id) { current.updatedAt = result.note.updatedAt; paintNote(); }
    } catch (error) {
      if (current?.id === note.id) noteStatus.textContent = 'Non enregistrée. Modifiez la note pour réessayer.';
      reportError(error.message || 'Impossible d’enregistrer la note.');
    }
  }
  // En quittant la note : enregistrement immédiat ; une note vidée est retirée (rien à récupérer).
  function closeNote() {
    if (!current) return;
    clearTimeout(noteTimer);
    const note = current;
    current = null;
    if (isBlank(note)) api.deleteNotes([note.id]).catch(() => reportError('Impossible de retirer la note vide.'));
    else {
      const saved = notes.find((item) => item.id === note.id);
      if (saved && (saved.title !== note.title || saved.text !== note.text || saved.pinned !== note.pinned || saved.color !== note.color)) persistNote(note);
    }
  }
  noteTitle.addEventListener('input', () => updateCurrent({ title: noteTitle.value }));
  noteText.addEventListener('input', () => updateCurrent({ text: noteText.value }));

  // Remettre la note dans la rédaction ; si un brouillon existe, la question est posée à chaque fois.
  async function resume(mode) {
    if (!current) return;
    clearTimeout(noteTimer);
    if (!isBlank(current)) await persistNote(structuredClone(current));
    await flushDraft();
    try {
      const result = await api.resumeNote(current.id, mode);
      if (result.ok) {
        current = null;
        confirm.hidden = true;
        draftTitle.value = result.draft.title;
        draftText.value = result.draft.text;
        draftRevision = result.draft.revision;
        draftDirty = false;
        show('compose');
        setStatus(mode ? 'Brouillon précédent rangé dans les notes terminées' : 'Note reprise dans la rédaction', true);
      } else if (result.reason === 'draft') {
        confirm.hidden = false;
        confirm.querySelector('.button.primary').focus();
      } else throw new Error(result.error || 'Cette note n’existe plus.');
    } catch (error) { reportError(error.message || 'Impossible de reprendre la note.'); }
  }

  // ---- Suppression et annulation ---------------------------------------------------------
  async function removeNotes(ids) {
    if (!ids.length) return;
    if (current && ids.includes(current.id)) { clearTimeout(noteTimer); current = null; show('list'); }
    try {
      const result = await api.deleteNotes(ids);
      if (!result.ok) throw new Error(result.error);
      setSelecting(false, false);
      if (view === 'list') renderList();
      if (!result.removed.length) return;
      deleted = result.removed;
      toastText.textContent = deleted.length === 1 ? `« ${short(noteLabel(deleted[0].note).name)} » supprimée` : `${deleted.length} notes supprimées`;
      toast.hidden = false;
      clearTimeout(undoTimer);
      undoTimer = setTimeout(hideToast, UNDO_DELAY);
    } catch (error) { reportError(error.message || 'Impossible de supprimer la note.'); }
  }
  async function undo() {
    if (!deleted) return;
    const entries = deleted;
    hideToast();
    const result = await api.restoreNotes(entries);
    if (!result.ok) reportError(result.error || 'Impossible de restaurer la note.');
  }
  function hideToast() { clearTimeout(undoTimer); toast.hidden = true; deleted = null; }

  // ---- Synchronisation -------------------------------------------------------------------
  // Une autre fenêtre a changé l'état : chaque vue suit, sans écraser le champ en cours de saisie.
  // « En cours de saisie » = champ actif dans la fenêtre qui a réellement le clavier.
  const typingIn = (fields) => document.hasFocus() && fields.includes(document.activeElement);
  function receive(state) {
    if (disposed || !state) return;
    notes = state.notes;
    const typingDraft = typingIn([draftTitle, draftText]);
    if (state.draft.revision !== draftRevision && !typingDraft && !draftDirty && !finishing) {
      draftTitle.value = state.draft.title;
      draftText.value = state.draft.text;
      draftRevision = state.draft.revision;
    } else if (state.draft.revision > draftRevision && !finishing) draftRevision = state.draft.revision;
    if (current) {
      const remote = notes.find((note) => note.id === current.id);
      if (!remote) { current = null; if (view === 'note') show('list', false); }
      else if (!typingIn([noteTitle, noteText]) && remote.updatedAt > current.updatedAt) {
        current = structuredClone(remote);
        noteTitle.value = current.title;
        noteText.value = current.text;
        paintNote();
      }
    }
    if (view === 'list' && !dragging) renderList();
    paintCompose();
  }

  const unsubscribe = api.onNotesChanged(receive);
  api.getNotes().then((state) => {
    if (state.warning) reportError(state.warning);
    draftRevision = -1; // force la première lecture du brouillon enregistré
    receive(state);
  }).catch(() => reportError('Impossible de lire les notes.'));
  paintCompose();

  return () => {
    disposed = true;
    flushDraft();
    if (current && !isBlank(current)) { clearTimeout(noteTimer); api.updateNote(current); }
    clearTimeout(undoTimer);
    clearTimeout(statusTimer);
    unsubscribe();
  };
}
