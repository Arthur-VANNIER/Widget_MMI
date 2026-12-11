// ---------------------------------------------------------------------------
// calendrier.js — le widget calendrier (vue du mois + événements du jour).
// Créer, voir ou modifier un événement ouvre la grande fenêtre (commun/editeur.html).
// Les tags et outils de dates viennent de commun/common.js.
// ---------------------------------------------------------------------------

const state = {
  events: [],
  viewYear: 0,
  viewMonth: 0,   // 0 = janvier
  selected: '',   // "AAAA-MM-JJ"
};

// Les fois qui ont lieu ce jour-là (événements sur plusieurs jours et
// récurrents compris). Ordre : urgent d'abord, puis à faire, puis fait ;
// ensuite importance, puis heure.
function eventsOn(iso) {
  const timeOn = (x) => (x.start === iso ? x.ev.time || '' : '');
  const rank = (x) => (x.urgent ? 0 : x.done ? 2 : 1);
  return instancesOn(state.events, iso)
    .map((x) => ({ ...x, urgent: isUrgent(x.ev, x.start, x.done) }))
    .sort((a, b) => rank(a) - rank(b)
      || effectiveImportance(b.ev, b.start, b.done) - effectiveImportance(a.ev, a.start, a.done)
      || (timeOn(a) || '99:99').localeCompare(timeOn(b) || '99:99')
      || a.ev.title.localeCompare(b.ev.title));
}

// Heure affichée dans la liste du jour.
function timeLabel({ ev, start, end }, iso) {
  if (!isMultiDay(ev)) return formatTime(ev.time);
  if (iso === start) return ev.time ? formatTime(ev.time) : 'début';
  if (iso === end) return ev.endTime ? `fin ${formatTime(ev.endTime)}` : 'fin';
  return '';
}

const openNew = (date) => window.api.openEditor({ mode: 'new', date: date || state.selected });
const openDetail = (id, occurrence) => window.api.openEditor({ mode: 'detail', id, occurrence });

// --- Vue du mois -------------------------------------------------------------
function renderMonth() {
  $('month-name').textContent = capitalize(MONTHS[state.viewMonth]);
  $('month-year').textContent = String(state.viewYear);

  const grid = $('grid');
  grid.replaceChildren();

  const first = new Date(state.viewYear, state.viewMonth, 1);
  const offset = (first.getDay() + 6) % 7; // lundi = 0
  const today = todayIso();

  // Les 42 jours affichés, et leurs événements (calculés une seule fois).
  const days = [];
  for (let i = 0; i < 42; i++) {
    const day = new Date(state.viewYear, state.viewMonth, 1 - offset + i);
    const iso = toIso(day);
    days.push({ day, iso, events: eventsOn(iso) });
  }
  const lanes = spanLanes(days);

  days.forEach(({ day, iso, events: dayEvents }, i) => {
    const col = i % 7;
    const weekLanes = lanes[Math.floor(i / 7)];
    const onBar = new Set();   // fois déjà dessinées en barre ce jour-là

    // Barres continues des événements sur plusieurs jours (une ligne chacun).
    const spans = weekLanes.map((lane) => {
      const s = lane.find((x) => x.from <= col && col <= x.to);
      if (!s) return el('span', { class: 'span empty' });
      onBar.add(s.key);
      const cls = ['span'];
      if (iso === s.start) cls.push('start');
      if (iso === s.end) cls.push('end');
      if (col === 0) cls.push('row-start');
      if (col === 6) cls.push('row-end');
      if (s.done) cls.push('done');
      return el('span', { class: cls.join(' '), style: { background: s.color } });
    });

    // Une petite barre par tag différent pour le reste (4 max).
    // Les événements déjà faits donnent une barre pâle.
    const marks = [];
    dayEvents.filter((x) => !onBar.has(`${x.ev.id}|${x.start}`)).forEach(({ ev, done }) => {
      (ev.tags && ev.tags.length ? ev.tags : [null]).forEach((t) => {
        const c = t ? tagColor(t) : NO_TAG_COLOR;
        const existing = marks.find((m) => m.c === c);
        if (!existing) marks.push({ c, done });
        else if (!done) existing.done = false;
      });
    });

    const classes = ['cell'];
    if (day.getMonth() !== state.viewMonth) classes.push('other');
    if (iso === today) classes.push('today');
    if (iso === state.selected) classes.push('selected');
    if (day.getDay() === 0 || day.getDay() === 6) classes.push('weekend');

    const count = dayEvents.length;
    grid.append(el('button', {
      class: classes.join(' '),
      role: 'gridcell',
      'aria-label': `${longDate(iso)}${count ? `, ${count} événement${count > 1 ? 's' : ''}` : ''}`,
      'aria-selected': String(iso === state.selected),
      onclick: () => selectDay(iso),
      ondblclick: () => openNew(iso),
    }, [
      el('span', { class: 'num', text: String(day.getDate()) }),
      spans.length ? el('span', { class: 'spans' }, spans) : null,
      el('span', { class: 'marks' }, marks.slice(0, 4).map((m) =>
        el('span', { class: `mark${m.done ? ' done' : ''}`, style: { background: m.c } }))),
    ]));
  });
}

// Range les événements sur plusieurs jours en lignes (« voies »), semaine par
// semaine : un même événement garde la même ligne toute la semaine, et deux
// événements qui se chevauchent prennent deux lignes. MAX_SPAN_LANES lignes
// au plus ; au-delà, l'événement redevient une petite barre.
const MAX_SPAN_LANES = 2;
function spanLanes(days) {
  const weeks = [];
  for (let w = 0; w < 6; w++) {
    const found = new Map();   // "id|début" -> { key, start, end, from, to, color, done }
    for (let c = 0; c < 7; c++) {
      days[w * 7 + c].events.forEach(({ ev, start, end, done }) => {
        if (!isMultiDay(ev)) return;
        const key = `${ev.id}|${start}`;
        const s = found.get(key);
        if (s) s.to = c;
        else found.set(key, { key, start, end, from: c, to: c, color: eventColor(ev), done });
      });
    }
    // Le plus tôt d'abord, puis le plus long.
    const list = [...found.values()].sort((a, b) => a.from - b.from || (b.to - b.from) - (a.to - a.from));
    const lanes = [];
    list.forEach((s) => {
      const lane = lanes.find((l) => l[l.length - 1].to < s.from);
      if (lane) lane.push(s);
      else if (lanes.length < MAX_SPAN_LANES) lanes.push([s]);
    });
    weeks.push(lanes);
  }
  return weeks;
}

// --- Événements du jour ----------------------------------------------------
function renderDay() {
  const iso = state.selected;
  const isToday = iso === todayIso();
  $('day-title').textContent = isToday ? `Aujourd'hui, ${longDate(iso)}` : longDate(iso);
  $('day-title').classList.toggle('is-today', isToday);

  const list = $('day-list');
  list.replaceChildren();
  const dayEvents = eventsOn(iso);

  if (!dayEvents.length) {
    list.append(el('li', { class: 'empty' }, [
      el('div', { text: 'Rien de prévu ce jour-là.' }),
      el('button', { text: 'Ajouter un événement', onclick: () => openNew(iso) }),
    ]));
    return;
  }

  dayEvents.forEach((inst) => {
    const { ev, start, done, urgent } = inst;
    const parts = [];
    if (isMultiDay(ev)) parts.push(`jour ${dayIndex(start, iso)} sur ${dayCount(ev)}`);
    if (isRecurring(ev)) parts.push(Rec.REPEATS[ev.repeat.freq].short);
    if (ev.tags && ev.tags.length) parts.push(ev.tags.join(', '));
    const sub = parts.join(' – ');
    const level = effectiveImportance(ev, start, done);
    list.append(el('li', { class: `item${done ? ' done' : ''}${urgent ? ' urgent' : ''}` }, [
      checkButton(inst),
      el('button', {
        class: `event${level === 5 && !done ? ' critical' : ''}`,
        onclick: () => openDetail(ev.id, start),
      }, [
        el('span', { class: 'event-bar', style: { background: eventColor(ev) } }),
        el('span', {}, [
          el('span', { class: 'event-title' }, [
            // Badge retiré (trop de rouge) : le mot reste pour les lecteurs d'écran.
            urgent ? el('span', { class: 'sr-only', text: 'Urgent : ' }) : null,
            el('span', { text: ev.title }),
          ]),
          sub ? el('span', { class: 'event-sub', text: sub }) : null,
        ]),
        el('span', { class: 'event-side' }, [
          el('span', {
            class: 'event-time',
            text: urgent ? `${formatCountdown(deadlineOf(ev, start) - Date.now())}` : timeLabel(inst, iso),
          }),
          importanceMeter(level),
        ]),
      ]),
    ]));
  });
}

// Case ronde pour cocher « Fait ».
function checkButton({ ev, start, done }) {
  return el('button', {
    class: 'check-btn',
    role: 'checkbox',
    'aria-checked': String(done),
    'aria-label': `${ev.title} : ${done ? 'fait, cliquer pour décocher' : 'marquer comme fait'}`,
    title: done ? 'Fait (cliquer pour décocher)' : 'Marquer comme fait',
    onclick: async () => {
      const result = await saveDone(ev.id, start, !done);
      if (!result.ok) console.error(result.error);
    },
  }, [svgIcon(CHECK_PATH)]);
}

// --- Mode compact : une seule ligne -----------------------------------------
// Date du jour + prochain événement à faire.
function renderCompact() {
  const now = new Date();
  $('c-date').textContent = capitalize(now.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }));

  const next = state.events
    .map((ev) => ({ ev, occ: Rec.nextOpen(ev, now) }))
    .filter((x) => x.occ)
    .map((x) => ({ ...x, at: x.occ.start === todayIso() && x.ev.time ? atTime(x.occ.start, x.ev.time) : deadlineOf(x.ev, x.occ.start) }))
    .map((x) => ({ ...x, urgent: isUrgent(x.ev, x.occ.start, false) }))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.at - b.at)[0];

  const box = $('c-next');
  if (!next) {
    box.classList.remove('urgent');
    box.replaceChildren(el('span', { class: 'c-muted', text: 'Rien à venir' }));
    box.onclick = null;
    return;
  }
  let when;
  if (next.urgent) when = `encore ${formatCountdown(deadlineOf(next.ev, next.occ.start) - Date.now())}`;
  else if (next.occ.start === todayIso()) when = next.ev.time ? formatTime(next.ev.time) : 'aujourd\'hui';
  else when = relativeDay(next.occ.start);
  box.classList.toggle('urgent', next.urgent);
  box.replaceChildren(...[
    el('span', { class: 'c-bar', style: { background: eventColor(next.ev) } }),
    el('span', { class: 'c-title', text: next.ev.title }),
    el('span', { class: 'c-when', text: when }),
  ].filter(Boolean));
  box.onclick = () => openDetail(next.ev.id, next.occ.start);
}

function render() {
  renderMonth();
  renderDay();
  renderCompact();
}

function selectDay(iso) {
  state.selected = iso;
  const d = fromIso(iso);
  state.viewYear = d.getFullYear();
  state.viewMonth = d.getMonth();
  render();
}

function shiftMonth(delta) {
  const d = new Date(state.viewYear, state.viewMonth + delta, 1);
  state.viewYear = d.getFullYear();
  state.viewMonth = d.getMonth();
  renderMonth();
  // Petite glissade : le nouveau mois arrive par le bas (suivant) ou par le haut (précédent).
  const grid = $('grid');
  grid.classList.remove('slide-next', 'slide-prev');
  void grid.offsetWidth; // relance l'animation
  grid.classList.add(delta > 0 ? 'slide-next' : 'slide-prev');
}

// --- Changer de mois en glissant de haut en bas ------------------------------
// Glisser vers le haut = mois suivant, vers le bas = mois précédent
// (comme quand on fait défiler une page). La molette et le pavé tactile
// font la même chose.
const SWIPE_START = 8;    // px avant de considérer que c'est un glissement
const SWIPE_CHANGE = 45;  // px pour changer de mois

function setupMonthSwipe() {
  const grid = $('grid');
  let drag = null;        // { id, x, y, dy, active }
  let justSwiped = false;

  grid.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dy: 0, active: false };
  });

  grid.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    drag.dy = e.clientY - drag.y;
    if (!drag.active) {
      if (Math.abs(drag.dy) < SWIPE_START || Math.abs(drag.dy) < Math.abs(dx)) return;
      drag.active = true;
      grid.setPointerCapture(e.pointerId);
      grid.classList.add('dragging');
    }
    // La grille suit le doigt / la souris, en freinant un peu.
    const dy = Math.max(-80, Math.min(80, drag.dy * 0.5));
    grid.style.transform = `translateY(${dy}px)`;
    grid.style.opacity = String(1 - Math.min(Math.abs(dy) / 160, 0.5));
  });

  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { active, dy } = drag;
    drag = null;
    grid.classList.remove('dragging');
    grid.style.transform = '';
    grid.style.opacity = '';
    if (!active) return;
    justSwiped = true;
    setTimeout(() => { justSwiped = false; }, 0);
    if (Math.abs(dy) >= SWIPE_CHANGE) shiftMonth(dy < 0 ? 1 : -1);
  };
  grid.addEventListener('pointerup', end);
  grid.addEventListener('pointercancel', end);

  // Après un glissement, on ignore le clic qui suit (pas de jour sélectionné par erreur).
  grid.addEventListener('click', (e) => {
    if (justSwiped) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  // Molette / pavé tactile : UN mois par geste.
  // Un geste au pavé tactile envoie des dizaines d'événements "wheel", puis
  // l'inertie en envoie encore, de plus en plus petits. Après un changement
  // de mois, on bloque jusqu'à :
  //   - WHEEL_QUIET ms de calme (geste fini), ou
  //   - un nouveau geste : les écarts remontent alors que l'inertie baissait,
  //     ou le sens s'inverse (l'inertie ne change jamais de sens).
  // Avant, seul le calme débloquait : un 2e geste lancé pendant l'inertie
  // était ignoré et le calendrier « ne bougeait pas ».
  const WHEEL_STEP = 30;      // distance à cumuler pour changer de mois
  const WHEEL_QUIET = 160;    // ms de calme = geste terminé
  const WHEEL_MIN_LOCK = 250; // ms minimum entre deux mois (pas de double saut)
  let wheelSum = 0;
  let lockedAt = 0;           // heure du dernier changement (0 = pas bloqué)
  let lockDir = 0;            // sens du dernier changement
  let lowest = Infinity;      // plus petit écart vu pendant le blocage
  let quietTimer = null;
  const unlock = () => { lockedAt = 0; wheelSum = 0; };

  // Toute la partie mois (en-tête, jours de la semaine, grille), mais pas
  // la liste du jour : elle garde son défilement normal.
  document.querySelector('.app').addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.target.closest('.day')) return; // Ctrl+molette / pincer = zoom
    e.preventDefault();
    // Certains pavés comptent en lignes ou en pages : on remet en pixels.
    const d = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? grid.clientHeight : 1);
    if (!d) return;
    clearTimeout(quietTimer);
    quietTimer = setTimeout(unlock, WHEEL_QUIET);

    if (lockedAt) {
      const size = Math.abs(d);
      const newGesture = Date.now() - lockedAt > WHEEL_MIN_LOCK
        && (Math.sign(d) !== lockDir || size > lowest * 2 + 4);
      if (!newGesture) { lowest = Math.min(lowest, size); return; }
      unlock();
    }
    wheelSum += d;
    if (Math.abs(wheelSum) >= WHEEL_STEP) {
      lockDir = wheelSum > 0 ? 1 : -1;
      shiftMonth(lockDir);
      wheelSum = 0;
      lockedAt = Date.now();
      lowest = Infinity;
    }
  }, { passive: false });
}

function updateThemeButton() {
  const dark = document.documentElement.dataset.theme === 'dark';
  const label = dark ? 'Passer en mode clair' : 'Passer en mode sombre';
  $('btn-theme').setAttribute('aria-label', label);
  $('btn-theme').title = label;
}

async function reloadEvents() {
  state.events = cleanEvents(await window.api.loadEvents());
  render();
}

// --- Démarrage ---------------------------------------------------------------
async function init() {
  const now = new Date();
  state.viewYear = now.getFullYear();
  state.viewMonth = now.getMonth();
  state.selected = todayIso();

  $('btn-prev').addEventListener('click', () => shiftMonth(-1));
  $('btn-next').addEventListener('click', () => shiftMonth(1));
  $('btn-today').addEventListener('click', () => selectDay(todayIso()));
  $('btn-add').addEventListener('click', () => openNew());

  document.addEventListener('keydown', (e) => {
    if (e.key === 'PageUp') shiftMonth(-1);
    if (e.key === 'PageDown') shiftMonth(1);
  });

  $('btn-theme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    window.api.setTheme(next);
  });
  // Met à jour le texte du bouton selon le thème affiché.
  new MutationObserver(updateThemeButton).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  updateThemeButton();

  $('c-add').addEventListener('click', () => openNew(todayIso()));

  setupMonthSwipe();
  window.api.onEventsChanged(reloadEvents);

  // Chaque minute : le temps restant des tâches urgentes se met à jour,
  // et quand minuit passe, "aujourd'hui" aussi.
  let lastDay = todayIso();
  everyMinute(() => {
    const t = todayIso();
    if (t !== lastDay) {
      if (state.selected === lastDay) state.selected = t;
      lastDay = t;
      render();
    } else {
      renderDay();
      renderCompact();
    }
  });

  setupWidget(await window.api.getSettings());
  await reloadEvents();
}

init();
