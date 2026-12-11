// ---------------------------------------------------------------------------
// tableau.js — la fenêtre « Tous les événements », façon tableau Kanban.
// Une carte par événement, rangée dans une colonne selon le regroupement choisi :
//   - Statut     : Urgent / À faire / En retard / Fait
//   - Importance : Critique → Faible
//   - Tag        : une colonne par tag
// On peut sélectionner plusieurs cartes (case en haut à gauche, Ctrl+clic,
// Maj+clic ; dès qu'une carte est sélectionnée, un simple clic en ajoute) pour les marquer comme faites, changer leur importance ou les
// supprimer, et glisser une carte dans une autre colonne pour la changer.
// Un clic (ou double-clic pendant une sélection) ouvre l'événement.
// ---------------------------------------------------------------------------

const state = {
  events: [],
  group: 'status',        // 'status' | 'importance' | 'tag'
  search: '',
  showDone: true,
  selected: new Set(),    // id des événements sélectionnés
  lastClicked: null,      // pour Maj+clic (sélection d'une plage)
  confirmDelete: false,
  history: [],            // pour Annuler / Ctrl+Z : [{ events, label }] (avant chaque modif)
  lastSaved: '',          // dernière liste enregistrée ici (pour reconnaître nos propres changements)
};
const HISTORY_MAX = 30;   // nombre de modifications qu'on peut annuler

const STATUSES = [
  { id: 'urgent', label: 'Urgent', hint: 'moins de 24 h' },
  { id: 'todo', label: 'À faire' },
  { id: 'late', label: 'En retard', hint: 'échéance passée' },
  { id: 'done', label: 'Fait' },
];

// --- Statut d'un événement ----------------------------------------------------
// Pour un événement récurrent, on regarde la prochaine fois pas encore faite ;
// s'il n'y en a plus, la dernière fois passée.
function cardInfo(ev) {
  const now = new Date();
  let start;
  let status;
  if (!isRecurring(ev)) {
    start = ev.date;
    const done = Rec.isDone(ev, start);
    if (done) status = 'done';
    else if (deadlineOf(ev, start) < now) status = 'late';
    else status = isUrgent(ev, start, false) ? 'urgent' : 'todo';
  } else {
    const next = Rec.nextOpen(ev, now);
    if (next) {
      start = next.start;
      status = isUrgent(ev, start, false) ? 'urgent' : 'todo';
    } else {
      const past = Rec.occurrences(ev, ev.date, todayIso());
      start = past.length ? past[past.length - 1].start : ev.date;
      status = Rec.isDone(ev, start) ? 'done' : 'late';
    }
  }
  return { ev, start, status, deadline: deadlineOf(ev, start), level: effectiveImportance(ev, start, status === 'done') };
}

// --- Colonnes ------------------------------------------------------------------
function columns(cards) {
  if (state.group === 'importance') {
    return [5, 4, 3, 2, 1].map((level) => ({
      key: `imp-${level}`,
      label: IMPORTANCE_LABELS[level],
      marker: importanceMeter(level),
      drop: { importance: level },
      cards: cards.filter((c) => c.level === level),
    }));
  }
  if (state.group === 'tag') {
    const cols = TAGS.map((t) => ({
      key: `tag-${t.name}`,
      label: t.name,
      color: t.color,
      drop: { tag: t.name },
      cards: cards.filter((c) => (c.ev.tags || []).includes(t.name)),
    }));
    cols.push({
      key: 'tag-none',
      label: 'Sans tag',
      color: NO_TAG_COLOR,
      drop: { tag: null },
      cards: cards.filter((c) => !(c.ev.tags || []).length),
    });
    return cols;
  }
  return STATUSES
    .filter((s) => state.showDone || s.id !== 'done')
    .map((s) => ({
      key: `status-${s.id}`,
      label: s.label,
      hint: s.hint,
      status: s.id,
      // On ne peut glisser que vers « À faire » ou « Fait » :
      // « Urgent » et « En retard » dépendent de la date.
      drop: s.id === 'todo' || s.id === 'done' ? { done: s.id === 'done' } : null,
      cards: cards.filter((c) => c.status === s.id),
    }));
}

// Urgent d'abord, puis à faire, en retard, fait ; ensuite par échéance.
const STATUS_ORDER = { urgent: 0, todo: 1, late: 2, done: 3 };
function sortCards(a, b) {
  return STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
    || (a.status === 'done' ? b.deadline - a.deadline : a.deadline - b.deadline)
    || a.ev.title.localeCompare(b.ev.title);
}

function visibleCards() {
  const q = state.search.trim().toLowerCase();
  return state.events
    .map(cardInfo)
    .filter((c) => state.showDone || c.status !== 'done')
    .filter((c) => !q || [c.ev.title, c.ev.description, c.ev.notes, ...(c.ev.tags || [])]
      .some((t) => typeof t === 'string' && t.toLowerCase().includes(q)))
    .sort(sortCards);
}

// --- Affichage -------------------------------------------------------------------
function render() {
  document.querySelectorAll('.group-by button').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.group === state.group));
  });

  // On oublie la sélection des événements qui n'existent plus.
  const ids = new Set(state.events.map((e) => e.id));
  state.selected.forEach((id) => { if (!ids.has(id)) state.selected.delete(id); });

  const cards = visibleCards();
  const board = $('board');
  const scroll = board.scrollLeft;

  if (!state.events.length) {
    board.replaceChildren(el('div', { class: 'empty' }, [
      el('p', { text: 'Aucun événement pour le moment.' }),
      el('button', { class: 'btn primary', text: 'Créer un événement', onclick: newEvent }),
    ]));
  } else {
    board.replaceChildren(...columns(cards).map(columnEl));
    board.scrollLeft = scroll;
  }
  renderSelectionBar();
  renderUndo();
}

function columnEl(col) {
  let marker = col.marker || null;
  if (!marker && col.color) marker = el('span', { class: 'dot', style: { background: col.color } });
  if (!marker && col.status) marker = el('span', { class: `status-dot ${col.status}` });

  const allSelected = col.cards.length && col.cards.every((c) => state.selected.has(c.ev.id));
  const section = el('section', {
    class: `column${col.status ? ` col-${col.status}` : ''}`,
    'aria-label': `${col.label}, ${col.cards.length} événement${col.cards.length > 1 ? 's' : ''}`,
  }, [
    el('header', { class: 'col-head' }, [
      marker,
      el('h2', { text: col.label }),
      el('span', { class: 'col-count', text: String(col.cards.length) }),
      col.hint ? el('span', { class: 'col-hint', text: col.hint }) : null,
      col.cards.length ? el('button', {
        class: 'col-select',
        text: allSelected ? 'Aucun' : 'Tout',
        title: allSelected ? 'Désélectionner cette colonne' : 'Sélectionner cette colonne',
        onclick: () => {
          col.cards.forEach((c) => (allSelected ? state.selected.delete(c.ev.id) : state.selected.add(c.ev.id)));
          render();
        },
      }) : null,
    ]),
    el('div', { class: 'col-cards' }, col.cards.length
      ? col.cards.map(cardEl)
      : [el('p', { class: 'col-empty', text: col.drop ? 'Glisse une carte ici' : 'Rien ici' })]),
  ]);

  // Glisser-déposer : on change l'événement selon la colonne d'arrivée.
  if (col.drop) {
    section.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/event-id')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      section.classList.add('drop-over');
    });
    section.addEventListener('dragleave', (e) => {
      if (!section.contains(e.relatedTarget)) section.classList.remove('drop-over');
    });
    section.addEventListener('drop', (e) => {
      e.preventDefault();
      section.classList.remove('drop-over');
      const id = e.dataTransfer.getData('text/event-id');
      const from = e.dataTransfer.getData('text/from-tag');
      // Si on glisse une carte sélectionnée, toute la sélection suit.
      const moved = state.selected.has(id) ? [...state.selected] : [id];
      applyDrop(moved, col.drop, from || null);
    });
  }
  return section;
}

function cardEl(c) {
  const { ev, start, status } = c;
  const selected = state.selected.has(ev.id);
  const level = c.level;
  const urgent = status === 'urgent';

  let left = '';
  if (status === 'urgent' || status === 'todo') left = formatCountdown(c.deadline - Date.now());
  else if (status === 'late') left = 'en retard';

  const sub = [whenText(ev, false, start)];
  if (isRecurring(ev)) sub.push(Rec.REPEATS[ev.repeat.freq].short);

  const card = el('article', {
    class: `card ${status}${selected ? ' selected' : ''}`,
    draggable: 'true',
    tabindex: '0',
    'aria-selected': String(selected),
    vars: { '--c': eventColor(ev) },
  }, [
    el('div', { class: 'card-top' }, [
      el('button', {
        class: 'select-box',
        role: 'checkbox',
        'aria-checked': String(selected),
        'aria-label': `Sélectionner « ${ev.title} »`,
        onclick: (e) => { e.stopPropagation(); toggleSelect(ev.id, e.shiftKey); },
      }, [svgIcon('m4 8.5 2.8 2.8L12 5.5')]),
      el('span', { class: 'card-title', text: ev.title }),
      urgent ? el('span', { class: 'urgent-badge', text: 'Urgent' }) : null,
    ]),
    el('p', { class: 'card-when', text: sub.join(', ') }),
    (ev.tags || []).length ? el('div', { class: 'card-tags' }, ev.tags.map((t) =>
      el('span', { class: 'mini-tag', vars: { '--c': tagColor(t) }, text: t }))) : null,
    el('div', { class: 'card-foot' }, [
      importanceMeter(level),
      left ? el('span', { class: `card-left ${status}`, text: left }) : null,
      el('button', {
        class: 'card-done',
        title: status === 'done' ? 'Remettre à faire' : 'Marquer comme fait',
        'aria-label': `${ev.title} : ${status === 'done' ? 'remettre à faire' : 'marquer comme fait'}`,
        onclick: (e) => { e.stopPropagation(); setDone([ev.id], status !== 'done'); },
      }, [status === 'done' ? 'Fait' : 'Valider']),
    ]),
  ]);

  // Clic : ouvre l'événement. Ctrl+clic : (dé)sélectionne. Maj+clic : plage.
  card.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || state.selected.size) {
      toggleSelect(ev.id, e.shiftKey);
      return;
    }
    window.api.openEditor({ mode: 'detail', id: ev.id, occurrence: start });
  });
  // Double-clic : ouvre toujours l'événement, même pendant une sélection.
  card.addEventListener('dblclick', (e) => {
    if (e.target.closest('button')) return;
    window.api.openEditor({ mode: 'detail', id: ev.id, occurrence: start });
  });
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') window.api.openEditor({ mode: 'detail', id: ev.id, occurrence: start });
    if (e.key === ' ') { e.preventDefault(); toggleSelect(ev.id, e.shiftKey); }
  });
  card.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/event-id', ev.id);
    if (state.group === 'tag') {
      const col = card.closest('.column');
      const tag = col && col.querySelector('h2').textContent;
      if (TAGS.some((t) => t.name === tag)) e.dataTransfer.setData('text/from-tag', tag);
    }
    e.dataTransfer.effectAllowed = 'move';
    card.classList.add('dragging');
  });
  card.addEventListener('dragend', () => card.classList.remove('dragging'));
  return card;
}

// --- Sélection ---------------------------------------------------------------------
function toggleSelect(id, range) {
  if (range && state.lastClicked) {
    // Maj+clic : sélectionne toutes les cartes entre la dernière cliquée et celle-ci.
    const ids = visibleIds();
    const a = ids.indexOf(state.lastClicked);
    const b = ids.indexOf(id);
    if (a >= 0 && b >= 0) {
      ids.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((x) => state.selected.add(x));
      render();
      return;
    }
  }
  if (state.selected.has(id)) state.selected.delete(id);
  else state.selected.add(id);
  state.lastClicked = id;
  render();
}

// Ids des cartes dans l'ordre où elles sont affichées (colonne par colonne).
function visibleIds() {
  return columns(visibleCards()).flatMap((col) => col.cards.map((c) => c.ev.id));
}

function renderSelectionBar() {
  const n = state.selected.size;
  $('selection-bar').hidden = n === 0;
  document.body.classList.toggle('has-selection', n > 0);
  $('sel-count').textContent = `${n} sélectionné${n > 1 ? 's' : ''}`;
  $('btn-select-all').textContent = n && n === visibleCards().length ? 'Tout désélectionner' : 'Tout sélectionner';
  if (!n) resetDelete();
  $('sel-importance').value = '';
}

function resetDelete() {
  state.confirmDelete = false;
  $('btn-delete').classList.remove('confirm');
  $('btn-delete').textContent = 'Supprimer';
}

// --- Modifications ------------------------------------------------------------------
// label : texte du message affiché après la modification (avec « Annuler »).
async function save(next, label) {
  const before = state.events;
  state.lastSaved = JSON.stringify(next);
  const result = await window.api.saveEvents(next);
  if (!result || !result.ok) {
    showError((result && result.error) || 'Enregistrement impossible.');
    return false;
  }
  state.history.push({ events: before, label });
  if (state.history.length > HISTORY_MAX) state.history.shift();
  state.events = next;
  render();
  showToast(label, true);
  return true;
}

// Annuler (bouton ou Ctrl+Z) : remet la liste d'avant la dernière modification.
async function undo() {
  const last = state.history.pop();
  if (!last) return;
  state.lastSaved = JSON.stringify(last.events);
  const result = await window.api.saveEvents(last.events);
  if (!result || !result.ok) {
    state.history.push(last);
    showError((result && result.error) || 'Annulation impossible.');
    return;
  }
  state.events = last.events;
  render();
  showToast(`Annulé : ${last.label}`, false);
}

function renderUndo() {
  const last = state.history[state.history.length - 1];
  $('btn-undo').disabled = !last;
  $('btn-undo').title = last ? `Annuler : ${last.label} (Ctrl+Z)` : 'Rien à annuler';
}

function showToast(message, withUndo) {
  $('toast-text').textContent = message;
  $('toast-undo').hidden = !withUndo;
  $('toast').hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = false;
  clearTimeout(showError.timer);
  showError.timer = setTimeout(() => { $('error').hidden = true; }, 5000);
}

// Fait / à faire. Pour un événement récurrent : la fois affichée sur la carte.
async function setDone(ids, done) {
  const infos = new Map(state.events.map((e) => [e.id, cardInfo(e)]));
  const now = new Date().toISOString();
  return save(state.events.map((e) => {
    if (!ids.includes(e.id)) return e;
    let start = infos.get(e.id).start;
    // Remettre à faire un récurrent : on décoche la dernière fois cochée.
    if (!done && isRecurring(e) && !Rec.isDone(e, start)) {
      const dates = (e.doneDates || []).filter(Rec.isIso).sort();
      if (!dates.length) return e;
      start = dates[dates.length - 1];
    }
    return { ...Rec.withDone(e, start, done), updatedAt: now };
  }), `${plural(ids.length, 'événement')} ${done ? 'fait' : 'à faire'}${ids.length > 1 && done ? 's' : ''}`);
}

async function setImportance(ids, level) {
  const now = new Date().toISOString();
  const raised = state.events.filter((e) => ids.includes(e.id)).some((e) => cardInfo({ ...e, importance: level }).level > level);
  if (raised) showError('Importance enregistrée. Échéance proche : elle reste montée automatiquement pour l\'instant.');
  return save(state.events.map((e) => (ids.includes(e.id) ? { ...e, importance: level, updatedAt: now } : e)),
    `Importance ${level} pour ${plural(ids.length, 'événement')}`);
}

// Glisser vers un tag : l'événement quitte le tag de départ et prend celui d'arrivée.
// Vers « Sans tag » : il perd le tag de départ (ou tous s'il n'en avait qu'un).
async function moveTag(ids, toTag, fromTag) {
  const now = new Date().toISOString();
  return save(state.events.map((e) => {
    if (!ids.includes(e.id)) return e;
    let tags = (e.tags || []).filter((t) => t !== fromTag);
    if (toTag === null && !fromTag) tags = [];
    if (toTag && !tags.includes(toTag)) tags.push(toTag);
    tags = TAGS.map((t) => t.name).filter((n) => tags.includes(n));
    return { ...e, tags, updatedAt: now };
  }), `Tag changé pour ${plural(ids.length, 'événement')}`);
}

function applyDrop(ids, drop, fromTag) {
  if ('done' in drop) return setDone(ids, drop.done);
  if ('importance' in drop) return setImportance(ids, drop.importance);
  if ('tag' in drop) return moveTag(ids, drop.tag, fromTag);
  return null;
}

async function deleteSelected() {
  if (!state.confirmDelete) {
    state.confirmDelete = true;
    const n = state.selected.size;
    $('btn-delete').classList.add('confirm');
    $('btn-delete').textContent = `Confirmer la suppression (${n})`;
    clearTimeout(deleteSelected.timer);
    deleteSelected.timer = setTimeout(resetDelete, 4000);
    return;
  }
  resetDelete();
  const ids = new Set(state.selected);
  const label = `${plural(ids.size, 'événement')} supprimé${ids.size > 1 ? 's' : ''}`;
  if (await save(state.events.filter((e) => !ids.has(e.id)), label)) state.selected.clear();
  render();
}

function newEvent() {
  window.api.openEditor({ mode: 'new', date: todayIso() });
}

// --- Export (Google Agenda / Outlook) --------------------------------------------------
// On exporte la sélection, sinon tout ce qui est affiché (recherche comprise).
const exportIds = () => (state.selected.size ? [...state.selected] : visibleCards().map((c) => c.ev.id));

function toggleExportMenu(open) {
  const menu = $('export-menu');
  const show = open === undefined ? menu.hidden : open;
  if (show) {
    const n = exportIds().length;
    $('export-hint').textContent = state.selected.size
      ? `${plural(n, 'événement')} sélectionné${n > 1 ? 's' : ''}`
      : `${plural(n, 'événement')} affiché${n > 1 ? 's' : ''}`;
  }
  menu.hidden = !show;
  $('btn-export').setAttribute('aria-expanded', String(show));
}

async function exportTo(target) {
  toggleExportMenu(false);
  const result = await window.api.exportEvents(exportIds(), target);
  if (!result || result.canceled) return;
  if (!result.ok) showError(result.error || 'Export impossible.');
  else showToast(result.message, false);
}

// --- Démarrage ------------------------------------------------------------------------
async function reload() {
  const loaded = cleanEvents(await window.api.loadEvents());
  // Changement venu d'ailleurs (éditeur, widget) : l'historique ne colle plus,
  // Annuler risquerait d'effacer ce changement. On l'oublie.
  const json = JSON.stringify(loaded);
  if (json !== state.lastSaved && json !== JSON.stringify(state.events)) state.history = [];
  state.events = loaded;
  render();
}

function setGroup(group) {
  state.group = ['status', 'importance', 'tag'].includes(group) ? group : 'status';
  render();
}

async function init() {
  const tabs = [...document.querySelectorAll('.group-by button')];
  tabs.forEach((b, i) => {
    b.addEventListener('click', () => setGroup(b.dataset.group));
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      setGroup(next.dataset.group);
      next.focus();
    });
  });

  $('search').addEventListener('input', (e) => { state.search = e.target.value; render(); });
  $('show-done').addEventListener('change', (e) => { state.showDone = e.target.checked; render(); });
  $('btn-new').addEventListener('click', newEvent);
  $('btn-select-all').addEventListener('click', () => {
    const ids = visibleCards().map((c) => c.ev.id);
    if (state.selected.size && state.selected.size === ids.length) state.selected.clear();
    else ids.forEach((id) => state.selected.add(id));
    render();
  });
  $('btn-clear').addEventListener('click', () => { state.selected.clear(); render(); });
  $('btn-done').addEventListener('click', () => setDone([...state.selected], true));
  $('btn-undone').addEventListener('click', () => setDone([...state.selected], false));
  $('btn-delete').addEventListener('click', deleteSelected);
  $('sel-importance').addEventListener('change', (e) => {
    const level = Number(e.target.value);
    if (level) setImportance([...state.selected], level);
  });

  $('btn-undo').addEventListener('click', undo);
  $('toast-undo').addEventListener('click', () => { $('toast').hidden = true; undo(); });
  $('btn-export').addEventListener('click', () => toggleExportMenu());
  document.querySelectorAll('#export-menu [data-target]').forEach((b) => {
    b.addEventListener('click', () => exportTo(b.dataset.target));
  });
  // Clic ailleurs : le menu Exporter se ferme.
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.export')) toggleExportMenu(false);
  });

  // Raccourcis : Ctrl+Z annuler, Ctrl+F rechercher, Ctrl+A tout sélectionner,
  // Suppr supprimer, Échap fermer le menu / désélectionner.
  document.addEventListener('keydown', (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); $('search').focus(); $('search').select(); return; }
    if (e.key === 'Escape' && !$('export-menu').hidden) { toggleExportMenu(false); $('btn-export').focus(); return; }
    if (e.target.matches('input, select, textarea')) return; // Ctrl+Z normal dans la recherche
    if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
    } else if (ctrl && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      visibleCards().forEach((c) => state.selected.add(c.ev.id));
      render();
    } else if (e.key === 'Delete' && state.selected.size) {
      deleteSelected();
    } else if (e.key === 'Escape' && state.selected.size) {
      state.selected.clear();
      render();
    }
  });

  window.api.onEventsChanged(reload);
  everyMinute(render);   // statut Urgent / En retard et temps restant à jour
  await reload();
}

init();
