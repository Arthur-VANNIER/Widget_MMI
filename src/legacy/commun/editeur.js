// ---------------------------------------------------------------------------
// editeur.js — la grande fenêtre : voir, créer, modifier, supprimer un événement
// et lancer les applications liées. Les outils communs viennent de common.js.
// main.js envoie ce qu'il faut afficher via onEditorLoad :
//   { mode: 'new', date }  |  { mode: 'detail', id, occurrence? }  |  { mode: 'edit', id }
// occurrence = date de début de la fois regardée (pour un événement récurrent).
// ---------------------------------------------------------------------------

const state = {
  events: [],
  apps: [], // applications ajoutées par l'utilisateur, chargées au démarrage
  mode: null,        // rien d'affiché avant le premier contenu (sinon un changement d'événements à l'ouverture ferme la fenêtre)
  id: null,          // événement affiché / modifié (null = nouveau)
  occurrence: null,  // date de début de la fois regardée
  formTags: new Set(),
  formApps: new Set(),
  formImportance: 3,
};

const currentEvent = () => state.events.find((e) => e.id === state.id) || null;
const appInfo = (id) => state.apps.find((a) => a.id === id);

// Logo de l'app : la vraie icône installée sur le PC, sinon son initiale.
function logo(app) {
  if (app && app.icon) {
    return el('span', { class: 'logo' }, [el('img', { src: app.icon, alt: '' })]);
  }
  return el('span', { class: 'logo mono', 'aria-hidden': 'true', text: app ? app.name.charAt(0) : '?' });
}

// --- Changement de vue -------------------------------------------------------
function show(view) {
  $('view-detail').hidden = view !== 'detail';
  $('view-form').hidden = view !== 'form';
}

function setBarTitle(text) {
  $('bar-title').textContent = text;
  document.title = text;
}

// --- Vue détail ---------------------------------------------------------------
function renderDetail() {
  const ev = currentEvent();
  if (!ev) { window.api.closeEditor(); return; }
  state.mode = 'detail';
  setBarTitle(ev.title);

  const occ = state.occurrence || ev.date;
  const occEnd = Rec.addDays(occ, Rec.extraDays(ev));
  const done = Rec.isDone(ev, occ);

  $('d-when').textContent = whenText(ev, true, occ);
  const today = todayIso();
  const ongoing = isMultiDay(ev) && occ <= today && today <= occEnd;
  const finished = deadlineOf(ev, occ) < new Date();
  const urgent = isUrgent(ev, occ, done);
  let rel;
  if (done) rel = 'Fait';
  else if (urgent) rel = `Urgent : encore ${formatCountdown(deadlineOf(ev, occ) - Date.now())}`;
  else if (finished) rel = 'Terminé';
  else if (ongoing) rel = `En cours, jour ${dayIndex(occ, today)} sur ${dayCount(ev)}`;
  else rel = capitalize(relativeDay(occ));
  $('d-rel').textContent = rel;
  $('d-rel').classList.toggle('past', finished && !done);
  $('d-rel').classList.toggle('done', done);
  $('d-rel').classList.toggle('urgent', urgent);
  $('d-title').classList.toggle('urgent', urgent);

  $('d-repeat').textContent = repeatText(ev);
  $('d-repeat').hidden = !isRecurring(ev);

  $('d-title').textContent = ev.title;
  $('d-title').classList.toggle('done', done);

  $('d-done').setAttribute('aria-pressed', String(done));
  $('d-done-label').textContent = done ? 'Fait (décocher)' : 'Marquer comme fait';

  const chosen = importanceOf(ev);
  const level = effectiveImportance(ev, occ, done);
  const autoText = level > chosen ? ` (montée auto, échéance proche ; choisie : ${chosen})` : '';
  $('d-importance').replaceChildren(importanceMeter(level),
    el('span', { text: `Importance ${level}/5 : ${IMPORTANCE_LABELS[level].toLowerCase()}${autoText}` }));
  $('d-importance').classList.toggle('high', level >= 4);

  const tags = ev.tags || [];
  $('d-tags').replaceChildren(...tags.map((t) => el('span', { class: 'tag', vars: { '--c': tagColor(t) }, text: t })));
  $('d-tags').hidden = !tags.length;

  $('d-desc').textContent = ev.description || '';
  $('d-desc-block').hidden = !ev.description;
  $('d-notes').textContent = ev.notes || '';
  $('d-notes-block').hidden = !ev.notes;
  $('d-empty').hidden = Boolean(ev.description || ev.notes);

  $('d-folder').textContent = ev.folder || '';
  $('d-folder-wrap').hidden = !ev.folder;
  $('d-folder-none').hidden = Boolean(ev.folder);
  $('d-folder-error').hidden = true;

  renderLaunchers(ev);
  resetDelete('d-delete');
  show('detail');
}

function renderLaunchers(ev) {
  const ids = (ev.apps || []).filter((id) => appInfo(id));
  $('d-apps-none').hidden = ids.length > 0;
  $('d-apps-error').hidden = true;

  $('d-apps').replaceChildren(...ids.map((id) => {
    const a = appInfo(id);
    let sub = '';
    if (!a.found) sub = 'Introuvable : clique pour l\'indiquer';
    else if (a.opensFolder && ev.folder) sub = 'Ouvre le dossier de travail';

    return el('button', {
      class: 'launch',
      onclick: () => launch(a, ev),
    }, [
      logo(a),
      el('span', {}, [
        el('span', { class: 'launch-name', text: a.name }),
        sub ? el('span', { class: 'launch-sub', text: sub }) : null,
      ]),
      el('span', { class: 'launch-go', 'aria-hidden': 'true' }, [svgIcon('M6 3h7v7M13 3 4 12')]),
    ]);
  }));
}

async function launch(a, ev) {
  const errorBox = $('d-apps-error');
  errorBox.hidden = true;
  if (!a.found) {
    const updated = await window.api.pickApp(a.id);
    if (updated) { state.apps = updated; renderLaunchers(ev); }
    return;
  }
  const result = await window.api.launchApp(a.id, ev.folder || '');
  if (!result.ok) {
    errorBox.textContent = result.error;
    errorBox.hidden = false;
  }
}

// --- Vue formulaire -----------------------------------------------------------
function renderFormTags() {
  const box = $('f-tags');
  box.replaceChildren(...TAGS.map((t) => el('button', {
    type: 'button',
    class: 'tag',
    'aria-pressed': String(state.formTags.has(t.name)),
    'data-tag': t.name,
    vars: { '--c': t.color },
    text: t.name,
    onclick: () => {
      toggle(state.formTags, t.name);
      renderFormTags();
      box.querySelector(`[data-tag="${CSS.escape(t.name)}"]`).focus();
    },
  })));
}

function renderFormApps() {
  const box = $('f-apps');
  box.replaceChildren(...state.apps.map((a) => el('button', {
    type: 'button',
    class: 'app-pick',
    'aria-pressed': String(state.formApps.has(a.id)),
    'data-app': a.id,
    onclick: () => {
      toggle(state.formApps, a.id);
      renderFormApps();
      box.querySelector(`[data-app="${a.id}"]`).focus();
    },
  }, [
    logo(a),
    el('span', { style: { minWidth: '0' } }, [
      el('span', { class: 'app-pick-name', text: a.name }),
      !a.found ? el('span', { class: 'app-pick-sub', text: 'Introuvable' }) : null,
    ]),
  ])));

  // Toujours possible d'ajouter une application (liste vide au premier lancement).
  box.append(el('button', {
    type: 'button',
    class: 'app-pick app-add',
    onclick: async () => {
      try {
        const updated = await window.api.addApp();
        if (updated) { state.apps = updated; renderFormApps(); }
      } catch { /* boîte de choix fermée ou limite atteinte : rien ne change */ }
    },
  }, [el('span', { class: 'app-pick-name', text: 'Ajouter une application…' })]));

  // Proposer d'indiquer l'emplacement des apps non trouvées.
  const missing = state.apps.filter((a) => !a.found);
  const old = box.parentElement.querySelector('.missing');
  if (old) old.remove();
  if (missing.length) {
    const p = el('p', { class: 'missing' }, [el('span', { text: 'Pas trouvé automatiquement : ' })]);
    missing.forEach((a, i) => {
      if (i) p.append(', ');
      p.append(el('button', {
        type: 'button',
        text: `indiquer ${a.name}`,
        onclick: async () => {
          const updated = await window.api.pickApp(a.id);
          if (updated) { state.apps = updated; renderFormApps(); }
        },
      }));
    });
    box.parentElement.append(p);
  }
}

function renderImportance() {
  const box = $('f-importance');
  const level = state.formImportance;
  box.replaceChildren(...[1, 2, 3, 4, 5].map((n) => el('button', {
    type: 'button',
    role: 'radio',
    'aria-checked': String(n === level),
    'aria-label': `${n} : ${IMPORTANCE_LABELS[n]}`,
    title: IMPORTANCE_LABELS[n],
    tabindex: n === level ? '0' : '-1',
    class: n < level ? 'filled' : '',
    text: String(n),
    onclick: () => setImportance(n),
    onkeydown: (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); setImportance(Math.min(5, level + 1)); }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); setImportance(Math.max(1, level - 1)); }
    },
  })));
  $('f-importance-label').textContent = IMPORTANCE_LABELS[level];
  $('f-importance-label').classList.toggle('high', level >= 4);
}

function setImportance(n) {
  const hadFocus = $('f-importance').contains(document.activeElement);
  state.formImportance = n;
  renderImportance();
  if (hadFocus) $('f-importance').querySelector('[aria-checked="true"]').focus();
}

function updateRepeat() {
  $('until-field').hidden = !$('f-repeat').value;
  $('f-until').min = $('f-date').value || '';
}

function updateMultiDay() {
  const multi = $('f-multi').checked;
  $('end-row').hidden = !multi;
  $('l-date').textContent = multi ? 'Date de début' : 'Date';
  $('l-time').textContent = multi ? 'Heure de début' : 'Heure';
  if (multi && (!$('f-end-date').value || $('f-end-date').value <= $('f-date').value)) {
    const d = fromIso($('f-date').value || todayIso());
    d.setDate(d.getDate() + 1);
    $('f-end-date').value = toIso(d);
  }
  $('f-end-date').min = $('f-date').value || '';
}

function toggle(set, value) {
  if (set.has(value)) set.delete(value); else set.add(value);
}

function renderForm(dateIso) {
  const ev = state.id ? currentEvent() : null;
  state.mode = ev ? 'edit' : 'new';
  setBarTitle(ev ? `Modifier : ${ev.title}` : 'Nouvel événement');

  $('f-title').value = ev ? ev.title : '';
  $('f-date').value = ev ? ev.date : (isIsoDate(dateIso) ? dateIso : todayIso());
  $('f-time').value = ev ? (ev.time || '') : '';
  const rep = ev && Rec.repeatOf(ev);
  $('f-repeat').value = rep ? rep.freq : '';
  $('f-until').value = rep && Rec.isIso(rep.until) ? rep.until : '';
  updateRepeat();

  // « Fait » : seulement pour un événement qui existe déjà.
  const occ = ev ? (state.occurrence || ev.date) : null;
  $('done-field').hidden = !ev;
  $('f-done').checked = Boolean(ev && Rec.isDone(ev, occ));
  $('f-done-label').textContent = ev && rep ? `Fait pour le ${longDate(occ)}` : 'Fait';
  $('f-multi').checked = Boolean(ev && isMultiDay(ev));
  $('f-end-date').value = ev && isMultiDay(ev) ? ev.endDate : '';
  $('f-end-time').value = ev && isMultiDay(ev) ? (ev.endTime || '') : '';
  updateMultiDay();
  state.formImportance = ev ? importanceOf(ev) : 3;
  renderImportance();
  $('f-desc').value = ev ? (ev.description || '') : '';
  $('f-folder').value = ev ? (ev.folder || '') : '';
  $('f-notes').value = ev ? (ev.notes || '') : '';
  state.formTags = new Set(ev ? ev.tags || [] : []);
  state.formApps = new Set(ev ? ev.apps || [] : []);
  renderFormTags();
  renderFormApps();

  $('f-delete').hidden = !ev;
  resetDelete('f-delete');
  $('form-error').hidden = true;
  paintTaskButton(ev ? ev.id : null);

  show('form');
  $('f-title').focus();
}

// « Enregistrer + tâche » : désactivé si une tâche liée à cet événement existe déjà.
async function paintTaskButton(id) {
  const button = $('btn-save-task');
  button.disabled = false;
  button.textContent = 'Enregistrer + tâche';
  if (!id) return;
  try {
    const { linked } = await window.api.isEventLinked(id);
    if (linked && state.id === id) { button.disabled = true; button.textContent = 'Tâche déjà créée'; }
  } catch { /* vérification impossible : le bouton reste utilisable, la tâche n'est jamais créée deux fois */ }
}

function showFormError(message) {
  $('form-error').textContent = message;
  $('form-error').hidden = false;
}

async function persist(nextEvents) {
  const result = await window.api.saveEvents(nextEvents);
  if (!result || !result.ok) throw new Error(result ? result.error : 'Enregistrement impossible.');
  state.events = nextEvents;
}

async function saveForm(event) {
  event.preventDefault();
  const title = $('f-title').value.trim();
  const date = $('f-date').value;
  if (!title) { showFormError('Donne un titre à l\'événement.'); $('f-title').focus(); return; }
  if (!isIsoDate(date)) { showFormError('Choisis une date.'); $('f-date').focus(); return; }

  const multi = $('f-multi').checked;
  const endDate = $('f-end-date').value;
  if (multi && !isIsoDate(endDate)) { showFormError('Choisis la date de fin.'); $('f-end-date').focus(); return; }
  if (multi && endDate <= date) {
    showFormError('La date de fin doit être après la date de début.');
    $('f-end-date').focus();
    return;
  }

  // Répétition : un événement ne peut pas durer plus longtemps que l'écart entre deux fois.
  const freq = $('f-repeat').value;
  const until = $('f-until').value;
  if (freq) {
    const rule = Rec.REPEATS[freq];
    const span = multi ? Rec.diffDays(date, endDate) + 1 : 1;
    const gap = rule.days || 28;
    if (span > gap) {
      showFormError(`Un événement de ${span} jours ne peut pas se répéter ${rule.short}.`);
      $('f-repeat').focus();
      return;
    }
    if (until && until < date) {
      showFormError('La date « jusqu\'au » doit être après la date de début.');
      $('f-until').focus();
      return;
    }
  }

  const data = {
    title,
    date,
    time: $('f-time').value || '',
    endDate: multi ? endDate : '',
    endTime: multi ? ($('f-end-time').value || '') : '',
    importance: state.formImportance,
    repeat: freq ? { freq, until: until || '' } : null,
    tags: TAGS.map((t) => t.name).filter((n) => state.formTags.has(n)),
    apps: state.apps.map((a) => a.id).filter((id) => state.formApps.has(id)),
    description: $('f-desc').value.trim(),
    folder: $('f-folder').value.trim(),
    notes: $('f-notes').value.trim(),
  };

  const wasNew = !state.id;
  const now = new Date().toISOString();
  const id = state.id || crypto.randomUUID();
  const doneChecked = !wasNew && $('f-done').checked;
  const next = wasNew
    ? [...state.events, { id, ...data, createdAt: now }]
    : state.events.map((e) => {
      if (e.id !== id) return e;
      let updated = { ...e, ...data, updatedAt: now };
      // Plus de répétition : on oublie les dates cochées de la série.
      if (!data.repeat) delete updated.doneDates;
      // La case « Fait » s'applique à la fois regardée (ou à l'événement unique).
      const occ = data.repeat ? (state.occurrence || data.date) : data.date;
      return Rec.withDone(updated, occ, doneChecked);
    });

  // Bouton utilisé : « Enregistrer » seul, ou « Enregistrer + tâche ».
  const withTask = event.submitter?.id === 'btn-save-task';
  $('btn-save').disabled = true;
  $('btn-save-task').disabled = true;
  try {
    await persist(next);
  } catch (err) {
    showFormError(err.message);
    $('btn-save-task').disabled = false;
    return;
  } finally {
    $('btn-save').disabled = false;
  }
  // L'événement est enregistré. La tâche est créée ensuite : si elle échoue, l'événement reste.
  if (withTask) {
    try {
      const result = await window.api.taskFromEvent(id);
      if (!result.ok) throw new Error(result.error);
    } catch (err) {
      // On reste sur le formulaire, devenu celui d'un événement existant : un nouvel essai le modifie.
      state.id = id;
      state.mode = 'edit';
      $('btn-save-task').disabled = false;
      showFormError(`Événement enregistré, mais la tâche n’a pas pu être créée : ${err.message || 'erreur inconnue'}. Réessaie avec « Enregistrer + tâche ».`);
      return;
    }
  }
  $('btn-save-task').disabled = false;

  // Nouvel événement : la fenêtre se ferme. Modification : retour au détail.
  if (wasNew) window.api.closeEditor();
  else {
    state.occurrence = pickOccurrence(currentEvent(), state.occurrence);
    renderDetail();
  }
}

function cancelForm() {
  if (state.id && currentEvent()) renderDetail();
  else window.api.closeEditor();
}

// --- Suppression (deux clics pour éviter les accidents) --------------------
const armed = {};
function resetDelete(btnId) {
  armed[btnId] = false;
  $(btnId).textContent = 'Supprimer';
  $(btnId).classList.remove('confirm');
}

async function deleteEvent(btnId) {
  if (!armed[btnId]) {
    armed[btnId] = true;
    $(btnId).textContent = 'Confirmer la suppression';
    $(btnId).classList.add('confirm');
    return;
  }
  try {
    await persist(state.events.filter((e) => e.id !== state.id));
  } catch (err) {
    if (btnId === 'f-delete') showFormError(err.message);
    else { $('d-apps-error').textContent = err.message; $('d-apps-error').hidden = false; }
    return;
  }
  window.api.closeEditor();
}

// --- Chargement --------------------------------------------------------------
// Quelle fois afficher pour un événement récurrent : celle demandée,
// sinon la prochaine pas encore faite, sinon la première.
function pickOccurrence(ev, wanted) {
  if (!ev) return null;
  if (wanted && Rec.isIso(wanted) && Rec.occurrences(ev, wanted, wanted).some((o) => o.start === wanted)) return wanted;
  if (!isRecurring(ev)) return ev.date;
  const next = Rec.nextOpen(ev);
  return next ? next.start : ev.date;
}

async function toggleDoneFromDetail() {
  const ev = currentEvent();
  if (!ev) return;
  const occ = state.occurrence || ev.date;
  try {
    await persist(state.events.map((e) => (e.id === ev.id ? Rec.withDone(e, occ, !Rec.isDone(e, occ)) : e)));
  } catch (err) {
    $('d-apps-error').textContent = err.message;
    $('d-apps-error').hidden = false;
    return;
  }
  renderDetail();
}

async function load(payload) {
  state.events = cleanEvents(await window.api.loadEvents());
  const p = payload || {};
  state.id = p.id || null;
  state.occurrence = pickOccurrence(currentEvent(), p.occurrence);
  if (p.mode === 'new' || !state.id) renderForm(p.date);
  else if (p.mode === 'edit') renderForm();
  else renderDetail();
}

async function init() {
  $('view-form').addEventListener('submit', saveForm);
  $('f-multi').addEventListener('change', updateMultiDay);
  $('f-repeat').addEventListener('change', updateRepeat);
  $('d-done').addEventListener('click', toggleDoneFromDetail);
  $('f-date').addEventListener('change', () => { if ($('f-multi').checked) updateMultiDay(); updateRepeat(); });
  $('btn-cancel').addEventListener('click', cancelForm);
  $('btn-edit').addEventListener('click', () => renderForm());
  $('d-delete').addEventListener('click', () => deleteEvent('d-delete'));
  $('f-delete').addEventListener('click', () => deleteEvent('f-delete'));
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => window.api.closeEditor()));

  $('btn-pick-folder').addEventListener('click', async () => {
    const folder = await window.api.pickFolder();
    if (folder) $('f-folder').value = folder;
  });

  $('btn-open-folder').addEventListener('click', async () => {
    const ev = currentEvent();
    if (!ev) return;
    const result = await window.api.openFolder(ev.folder);
    $('d-folder-error').hidden = result.ok;
    if (!result.ok) $('d-folder-error').textContent = result.error;
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.mode === 'detail') window.api.closeEditor();
      else cancelForm();
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'Enter') && state.mode !== 'detail') {
      e.preventDefault();
      $('view-form').requestSubmit();
    }
  });

  // Si un événement change ailleurs pendant qu'on regarde son détail.
  window.api.onEventsChanged(async () => {
    if (state.mode !== 'detail') return;
    state.events = cleanEvents(await window.api.loadEvents());
    renderDetail();
  });

  window.api.onEditorLoad(load);

  // Le détail se met à jour chaque minute (temps restant, passage en urgent).
  everyMinute(() => { if (state.mode === 'detail' && !$('view-detail').hidden) renderDetail(); });

  // Les logos des apps arrivent un peu après (recherche sur le PC).
  window.api.listApps().then((apps) => {
    if (!Array.isArray(apps)) return;
    state.apps = apps;
    if (state.mode === 'detail' && currentEvent()) renderLaunchers(currentEvent());
    else if (!$('view-form').hidden) renderFormApps();
  });
}

init();
