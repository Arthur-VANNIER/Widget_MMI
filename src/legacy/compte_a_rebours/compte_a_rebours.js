// ---------------------------------------------------------------------------
// compte_a_rebours.js — le widget compte à rebours.
// Affiche le temps restant avant l'échéance de chaque événement pas encore fait.
// Trois vues :
//   - Importance : une catégorie par niveau, de 5 (Critique) à 1 (Faible)
//   - Tag        : une catégorie par tag
//   - Temps      : de la plus proche à la plus lointaine, sans tenir compte
//                  de l'importance (Moins de 3 jours, Cette semaine…)
// Dans les deux, une tâche à moins de 24 h de son échéance est « urgente » :
// elle quitte sa catégorie et rejoint la catégorie « Urgent », tout en haut,
// en rouge avec un halo animé. Les catégories sont empilées et défilent
// de haut en bas.
// L'échéance d'un événement sur plusieurs jours, c'est son dernier jour.
// Pour un événement récurrent, seule la prochaine fois pas encore faite apparaît.
// ---------------------------------------------------------------------------

const SOON_MS = 48 * 3600 * 1000;   // moins de 48 h : le temps restant passe en bleu

const state = {
  events: [],
  mode: 'importance',  // 'importance' | 'tag' | 'time'
  undo: null,          // { id, start, title, timer } : dernière coche, pour "Annuler"
};

// Une ligne par événement : sa prochaine fois pas encore faite.
function upcoming() {
  const now = new Date();
  return state.events
    .map((ev) => {
      const occ = Rec.nextOpen(ev, now);
      if (!occ) return null;
      return { ev, start: occ.start, deadline: deadlineOf(ev, occ.start), urgent: isUrgent(ev, occ.start, false) };
    })
    .filter(Boolean)
    .sort(byUrgency);
}

// Les urgentes d'abord, puis l'échéance la plus proche.
const byUrgency = (a, b) => Number(b.urgent) - Number(a.urgent) || a.deadline - b.deadline;

// Catégories, de haut en bas : « Urgent » d'abord, puis les importances
// (ou les tags). Une tâche urgente n'apparaît que dans « Urgent ».
function groups(allItems) {
  const urgent = allItems.filter((x) => x.urgent);
  const items = allItems.filter((x) => !x.urgent);
  const head = urgent.length ? [{ urgent: true, label: 'Urgent', items: urgent }] : [];
  return [...head, ...categories(items)];
}

// Vue « Par temps » : tranches de temps restant (jusqu'à `days` jours).
const DAY_MS = 24 * 3600 * 1000;
const TIME_RANGES = [
  { days: 3, label: 'Moins de 3 jours' },
  { days: 7, label: 'Cette semaine' },
  { days: 30, label: 'Ce mois-ci' },
  { days: Infinity, label: 'Plus tard' },
];
const VIEWS = ['importance', 'tag', 'time'];

function categories(items) {
  if (state.mode === 'time') {
    // items est déjà trié par échéance : la plus proche en premier.
    const now = Date.now();
    let prev = -Infinity;
    return TIME_RANGES.map((r, i) => {
      const from = prev;
      prev = r.days * DAY_MS;
      return {
        time: true,
        soonest: i === 0,
        label: r.label,
        items: items.filter((x) => x.deadline - now > from && x.deadline - now <= prev),
      };
    }).filter((g) => g.items.length);
  }
  if (state.mode === 'tag') {
    const list = TAGS.map((t) => ({
      label: t.name,
      color: t.color,
      items: items.filter((x) => (x.ev.tags || []).includes(t.name)),
    }));
    list.push({ label: 'Sans tag', color: NO_TAG_COLOR, items: items.filter((x) => !(x.ev.tags || []).length) });
    return list.filter((g) => g.items.length);
  }
  return [5, 4, 3, 2, 1].map((level) => ({
    level,
    label: IMPORTANCE_LABELS[level],
    items: items.filter((x) => effectiveImportance(x.ev, x.start, false) === level),
  })).filter((g) => g.items.length);
}

function deadlineText(ev, deadline) {
  const day = deadline.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  const time = isMultiDay(ev) ? ev.endTime : ev.time;
  return time ? `${day}, ${formatTime(time)}` : day;
}

function leftEl(ms, urgent) {
  let cls = 'left';
  if (urgent) cls += ' urgent';
  else if (ms < 3600 * 1000) cls += ' now';
  else if (ms < SOON_MS) cls += ' soon';
  return el('span', { class: cls, text: formatCountdown(ms) });
}

// Case ronde pour cocher « Fait ».
function checkButton(item) {
  return el('button', {
    class: 'check-btn',
    role: 'checkbox',
    'aria-checked': 'false',
    'aria-label': `Marquer « ${item.ev.title} » comme fait`,
    title: 'Marquer comme fait',
    onclick: (e) => { e.stopPropagation(); markDone(item); },
  }, [svgIcon(CHECK_PATH)]);
}

const openItem = (item) => window.api.openEditor({ mode: 'detail', id: item.ev.id, occurrence: item.start });

// Une ligne dans une colonne (vues Importance et Tag).
function row(item, color) {
  const { ev, start, deadline, urgent } = item;
  const ms = deadline - Date.now();
  const started = isMultiDay(ev) && start <= todayIso();

  const sub = [];
  if (state.mode !== 'importance') sub.push(importanceMeter(effectiveImportance(ev, start, false)));
  sub.push(el('span', { text: (started ? 'en cours, fin ' : '') + deadlineText(ev, deadline) }));

  return el('div', { class: `row${urgent ? ' urgent' : ''}`, vars: { '--c': color || eventColor(ev) } }, [
    checkButton(item),
    el('button', {
      class: 'row-main',
      'aria-label': `${urgent ? 'Urgent : ' : ''}${ev.title}, il reste ${formatCountdown(ms)}`,
      onclick: () => openItem(item),
    }, [
      el('span', { style: { minWidth: '0' } }, [
        el('span', { class: 'row-title', text: ev.title }),
        el('span', { class: 'row-sub' }, sub),
      ]),
      leftEl(ms, urgent),
    ]),
  ]);
}

function emptyState() {
  return el('div', { class: 'empty' }, [
    el('div', { text: 'Rien à venir pour le moment.' }),
    el('button', {
      text: 'Ajouter un événement',
      onclick: () => window.api.openEditor({ mode: 'new', date: todayIso() }),
    }),
  ]);
}

function render() {
  document.querySelectorAll('.modes button').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.mode === state.mode));
  });

  const list = $('list');
  const items = upcoming();

  if (!items.length) {
    list.replaceChildren(emptyState());
  } else {
    // Une section par catégorie, empilées ; dans chaque section les tâches
    // sont rangées en grille pour profiter de la largeur du widget.
    list.replaceChildren(...groups(items).map((g) => {
      let cls = 'group';
      if (g.urgent) cls += ' urgent';
      else if (g.level === 5 || g.soonest) cls += ' top';
      let marker;
      if (g.urgent) marker = el('span', { class: 'urgent-dot' });
      else if (g.time) marker = svgIcon('M8 4.5V8l2.5 1.5M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0z');
      else if (g.color) marker = el('span', { class: 'dot', style: { background: g.color } });
      else marker = importanceMeter(g.level);
      return el('section', { class: cls }, [
        el('h2', { class: 'group-head' }, [
          marker,
          el('span', { text: g.label }),
          el('span', { class: 'count', text: String(g.items.length) }),
        ]),
        el('div', { class: 'rows' }, g.items.map((item) => row(item, g.urgent ? null : g.color))),
      ]);
    }));
  }

  renderCompact(items);
}

// --- Mode compact : une ligne avec les 3 prochaines (urgentes d'abord) ------
function renderCompact(items) {
  const top = items.slice(0, 3);
  const box = $('c-items');
  if (!top.length) {
    box.replaceChildren(el('span', { class: 'c-muted', text: 'Rien à venir' }));
    return;
  }
  box.replaceChildren(...top.map((item) => el('button', {
    class: `chip${item.urgent ? ' urgent' : ''}`,
    vars: { '--c': eventColor(item.ev) },
    title: item.ev.title,
    onclick: () => openItem(item),
  }, [
    el('span', { class: 'chip-title', text: item.ev.title }),
    leftEl(item.deadline - Date.now(), item.urgent),
  ])));
}

// --- Cocher « Fait » avec possibilité d'annuler ------------------------------
async function markDone(item) {
  const result = await saveDone(item.ev.id, item.start, true);
  if (!result.ok) { showToast(result.error); return; }
  showToast(`« ${item.ev.title} » est fait.`, { id: item.ev.id, start: item.start });
}

function showToast(message, undo) {
  clearTimeout(state.undo && state.undo.timer);
  $('toast-text').textContent = message;
  $('toast-undo').hidden = !undo;
  $('toast').hidden = false;
  state.undo = {
    ...(undo || {}),
    timer: setTimeout(() => { $('toast').hidden = true; state.undo = null; }, 6000),
  };
}

async function undoDone() {
  const u = state.undo;
  if (!u || !u.id) return;
  clearTimeout(u.timer);
  $('toast').hidden = true;
  state.undo = null;
  const result = await saveDone(u.id, u.start, false);
  if (!result.ok) showToast(result.error);
}

function setMode(mode) {
  state.mode = VIEWS.includes(mode) ? mode : 'importance';
  render();
  window.api.setMode(state.mode);
}

async function reloadEvents() {
  state.events = cleanEvents(await window.api.loadEvents());
  render();
}

// --- Démarrage ---------------------------------------------------------------
async function init() {
  const modeButtons = [...document.querySelectorAll('.modes button')];
  modeButtons.forEach((b, i) => {
    b.addEventListener('click', () => setMode(b.dataset.mode));
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const next = modeButtons[(i + (e.key === 'ArrowRight' ? 1 : modeButtons.length - 1)) % modeButtons.length];
      setMode(next.dataset.mode);
      next.focus();
    });
  });

  $('btn-board').addEventListener('click', () => window.api.openBoard());
  $('toast-undo').addEventListener('click', undoDone);
  // Ctrl+Z : décoche la dernière tâche cochée (tant que le message est là).
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undoDone(); }
  });
  window.api.onEventsChanged(reloadEvents);

  // Le temps restant se met à jour au début de chaque minute.
  everyMinute(render);

  const settings = await window.api.getSettings();
  setupWidget(settings);
  state.mode = settings && VIEWS.includes(settings.mode) ? settings.mode : 'importance';
  await reloadEvents();
}

init();
