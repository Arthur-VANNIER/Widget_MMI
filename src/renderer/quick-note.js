import { applyTheme } from './theme.js';
import { icon } from './components/icons.js';

/*
 * Note rapide. Écrit dans le même brouillon que le widget Notes (un seul brouillon, géré par le
 * processus principal) : rien n'est dupliqué. Si une note est déjà en cours, l'utilisateur choisit
 * de la continuer ou de la ranger pour en commencer une nouvelle.
 */
const api = window.widgetsApi;
const SAVE_DELAY = 400;
const $ = (selector) => document.querySelector(selector);
const choice = $('#quick-choice');
const editor = $('#quick-editor');
const title = $('#quick-title');
const text = $('#quick-text');
const status = $('#quick-status');
const finishButton = $('#quick-finish');
let revision = 0;
let dirty = false;
let finishing = false;
let saveTimer = null;
let saving = Promise.resolve();

$('#quick-close').append(icon('close'));
const hasText = (draft) => Boolean(draft.title.trim() || draft.text.trim());

function showEditor(draft) {
  choice.hidden = true;
  editor.hidden = false;
  title.value = draft.title;
  text.value = draft.text;
  revision = draft.revision;
  dirty = false;
  status.textContent = '';
  text.focus();
  text.setSelectionRange(text.value.length, text.value.length);
}

function showChoice(draft) {
  editor.hidden = true;
  choice.hidden = false;
  $('#quick-preview').textContent = [draft.title.trim(), draft.text.trim()].filter(Boolean).join('\n').slice(0, 300);
  $('#quick-continue').onclick = () => showEditor(draft);
  $('#quick-new').onclick = () => startNew(draft);
  $('#quick-continue').focus();
}

async function start() {
  try {
    const state = await api.getNotes();
    if (hasText(state.draft)) showChoice(state.draft); else showEditor(state.draft);
  } catch { showEditor({ title: '', text: '', revision: 0 }); status.textContent = 'Notes illisibles : la note ne pourra pas être enregistrée.'; }
}

// « Nouvelle note » : le brouillon actuel devient une note terminée, puis la page se vide.
async function startNew(draft) {
  try {
    const result = await api.finishDraft({ title: draft.title, text: draft.text }, draft.revision);
    if (result.ok) { showEditor(result.draft); status.textContent = 'Brouillon rangé dans les notes terminées.'; return; }
    if (result.reason === 'stale') { start(); return; }
    showEditor({ title: '', text: '', revision: draft.revision });
  } catch { status.textContent = 'Le brouillon n’a pas pu être rangé.'; }
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!dirty) return saving;
  dirty = false;
  const content = { title: title.value, text: text.value };
  saving = saving.then(async () => {
    try {
      const result = await api.saveDraft(content);
      if (!result.ok) throw new Error(result.error);
      revision = result.draft.revision;
      if (!finishing) status.textContent = 'Brouillon enregistré.';
    } catch { dirty = true; status.textContent = 'Échec de l’enregistrement du brouillon.'; }
  });
  return saving;
}

function changed() {
  dirty = true;
  status.textContent = '';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, SAVE_DELAY);
}

async function finish() {
  if (finishing) return;
  finishing = true;
  finishButton.disabled = true;
  try {
    await save();
    const result = await api.finishDraft({ title: title.value, text: text.value }, revision);
    if (result.ok) { await api.closeQuickNote(); return; }
    if (result.reason === 'empty') status.textContent = 'La note est vide.';
    else if (result.reason === 'stale') { status.textContent = 'La note a changé ailleurs. Vérifiez puis recommencez.'; const state = await api.getNotes(); showEditor(state.draft); }
    else status.textContent = result.error || 'La note n’a pas pu être rangée.';
  } catch { status.textContent = 'La note n’a pas pu être rangée.'; }
  finally { finishing = false; finishButton.disabled = false; }
}

async function closeWindow() {
  if (!editor.hidden) await save();
  api.closeQuickNote();
}

title.addEventListener('input', changed);
text.addEventListener('input', changed);
title.addEventListener('blur', () => save());
text.addEventListener('blur', () => save());
editor.addEventListener('submit', (event) => { event.preventDefault(); finish(); });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { event.preventDefault(); closeWindow(); }
  else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !editor.hidden) { event.preventDefault(); finish(); }
});
$('#quick-close').addEventListener('click', closeWindow);

// Rouverte par le raccourci alors qu'elle est déjà ouverte : le curseur revient dans le texte.
api.onQuickNoteFocus(() => { if (!editor.hidden) text.focus(); else $('#quick-continue').focus(); });
// Brouillon modifié dans le widget Notes : repris ici si rien n'est en cours de frappe.
api.onNotesChanged((state) => {
  if (editor.hidden || finishing || dirty || saveTimer) return;
  if (state.draft.revision === revision) return;
  revision = state.draft.revision;
  // Même contenu (notre propre enregistrement) : le curseur reste où il est.
  if (state.draft.title === title.value && state.draft.text === text.value) return;
  title.value = state.draft.title;
  text.value = state.draft.text;
});
api.onSettingsChanged((next) => applyTheme(next));

(async () => {
  try { applyTheme((await api.getSettings()).value); } catch { /* thème par défaut */ }
  start();
})();
