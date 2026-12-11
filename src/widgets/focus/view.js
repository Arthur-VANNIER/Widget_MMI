import { el } from '../../renderer/components/dom.js';
import { icon } from '../../renderer/components/icons.js';

const PHASES = {
  work: 'Session de travail',
  break: 'Pause courte',
  longBreak: 'Pause longue',
};

// Textes d'état neutres : ils décrivent ce qui se passe, sans encouragement décoratif.
function statusText(next) {
  if (next.phase === 'work') {
    if (next.status === 'running') return 'Session en cours.';
    if (next.status === 'paused') return 'Session en pause.';
    return next.completed > 0 ? 'Pause terminée. Démarrez la session suivante.' : 'Prêt à démarrer.';
  }
  return next.status === 'paused' ? 'Pause suspendue.' : 'Pause en cours. Elle se termine seule.';
}

export function mountFocus(container, { api, reportError }) {
  let disposed = false;
  let timeout;
  let busy = false;
  let state;
  const time = el('div', { className: 'focus-time', text: '25:00', 'aria-label': 'Temps restant', role: 'timer' });
  const phase = el('span', { className: 'focus-phase', text: PHASES.work });
  const cycle = el('span', { className: 'focus-cycle', 'aria-label': 'Sessions du cycle' });
  const steps = [0, 1, 2, 3].map(() => el('span', { className: 'focus-step' }));
  cycle.append(...steps);
  const status = el('p', { className: 'focus-status', text: 'Prêt à démarrer.', role: 'status' });
  const fill = el('div', { className: 'meter-fill' });
  const progress = el('div', {
    className: 'meter focus-meter', role: 'progressbar', 'aria-label': 'Progression de la phase',
    'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0',
  }, [fill]);
  const startLabel = el('span', { text: 'Démarrer' });
  const startIcon = el('span', { className: 'focus-action-icon' }, [icon('play')]);
  const start = el('button', { type: 'button', className: 'button primary', onclick: () => control(state?.status === 'running' ? 'pause' : 'start') }, [startIcon, startLabel]);
  const resetLabel = el('span', { text: 'Réinitialiser' });
  const reset = el('button', { type: 'button', className: 'button', onclick: () => control('reset') }, [icon('reset'), resetLabel]);
  const durationLabel = el('span', { className: 'focus-duration-value tabular', text: '25 min' });
  const decrease = el('button', { type: 'button', className: 'focus-duration-button', 'aria-label': 'Diminuer la durée de 5 minutes', title: 'Diminuer de 5 minutes', onclick: () => adjust(-5) }, ['−']);
  const increase = el('button', { type: 'button', className: 'focus-duration-button', 'aria-label': 'Augmenter la durée de 5 minutes', title: 'Augmenter de 5 minutes', onclick: () => adjust(5) }, ['+']);

  container.classList.add('focus-card');
  container.append(
    // Le nom du widget est déjà dans la barre de la carte : ici, seulement la phase et le cycle.
    el('div', { className: 'focus-top' }, [phase, cycle]),
    el('div', { className: 'focus-display' }, [time, status]),
    progress,
    el('div', { className: 'focus-controls' }, [start, reset]),
    el('div', { className: 'focus-duration' }, [decrease, el('span', { text: 'Durée de travail' }), durationLabel, increase]),
  );

  function draw(next) {
    if (disposed) return;
    state = next;
    const onBreak = next.phase && next.phase !== 'work';
    const seconds = Math.max(0, Math.ceil(next.remaining / 1000));
    time.textContent = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
    phase.textContent = PHASES[next.phase] || PHASES.work;
    container.dataset.phase = next.phase || 'work';
    const text = statusText({ phase: 'work', completed: 0, ...next });
    if (status.textContent !== text) status.textContent = text;
    const done = Math.max(0, Math.min(4, next.completed || 0));
    steps.forEach((step, index) => step.classList.toggle('is-done', index < done));
    cycle.setAttribute('aria-label', `${done} session${done > 1 ? 's' : ''} sur 4 avant la pause longue`);
    cycle.title = cycle.getAttribute('aria-label');
    startLabel.textContent = next.status === 'running' ? 'Pause' : next.status === 'paused' ? 'Reprendre' : 'Démarrer';
    startIcon.replaceChildren(icon(next.status === 'running' ? 'pause' : 'play'));
    resetLabel.textContent = onBreak ? 'Passer la pause' : 'Réinitialiser';
    start.disabled = busy;
    reset.disabled = busy || (!onBreak && next.status === 'idle');
    const work = next.workDuration ?? next.duration;
    durationLabel.textContent = `${Math.round(work / 60000)} min`;
    const locked = busy || onBreak || ['running', 'paused'].includes(next.status);
    decrease.disabled = locked || work <= 5 * 60000;
    increase.disabled = locked || work >= 180 * 60000;
    const ratio = next.duration > 0 ? Math.max(0, Math.min(1, 1 - next.remaining / next.duration)) : 0;
    fill.style.transform = `scaleX(${ratio})`;
    progress.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  }

  async function adjust(delta) {
    if (busy || !state || state.status !== 'idle' || (state.phase && state.phase !== 'work')) return;
    const work = state.workDuration ?? state.duration;
    busy = true;
    draw(state);
    try { draw(await api.setFocusDuration(work / 60000 + delta)); }
    catch { reportError('Impossible de modifier la durée de Focus.'); }
    finally { busy = false; if (state) draw(state); }
  }

  async function control(action) {
    if (busy) return;
    busy = true;
    if (state) draw(state);
    try { draw(await api.controlFocus(action)); }
    catch { reportError('Le minuteur n’a pas pu être mis à jour. Réessayez.'); }
    finally {
      busy = false;
      if (state) draw(state);
      schedule();
    }
  }

  function schedule() {
    clearTimeout(timeout);
    if (!disposed && !document.hidden && state?.status === 'running') {
      timeout = setTimeout(refresh, 1000);
    }
  }

  async function refresh() {
    try { draw(await api.getFocus()); }
    catch { if (!disposed) reportError('Impossible de lire le minuteur.'); }
    finally { schedule(); }
  }

  function visibilityChanged() {
    clearTimeout(timeout);
    if (!document.hidden) refresh();
  }
  const unsubscribe = api.onFocusChanged((next) => { draw(next); schedule(); });
  document.addEventListener('visibilitychange', visibilityChanged);
  refresh();
  return () => {
    disposed = true;
    clearTimeout(timeout);
    unsubscribe();
    document.removeEventListener('visibilitychange', visibilityChanged);
  };
}
