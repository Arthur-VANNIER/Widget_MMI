import { el } from '../../renderer/components/dom.js';

/*
 * Statistiques : quatre relevés, calculés par le processus principal à partir de nombres
 * seulement (sessions Focus terminées et notes terminées, par jour). Aucun contenu.
 * Semaine du lundi au dimanche. Le widget se recale seul à minuit.
 */
const plural = (count, one, many) => `${count} ${count > 1 ? many : one}`;

export function mountStats(container, { api, reportError }) {
  let disposed = false;
  let midnight = null;
  container.classList.add('stats-card');

  const readout = (label) => {
    const value = el('strong', { className: 'stats-value tabular', text: '–' });
    const unit = el('span', { className: 'stats-unit' });
    const node = el('div', { className: 'stats-readout', role: 'group', 'aria-label': label }, [
      el('span', { className: 'stats-label', text: label }), el('span', { className: 'stats-figure' }, [value, unit]),
    ]);
    return { node, value, unit, label };
  };
  const today = readout('Focus aujourd’hui');
  const week = readout('Focus cette semaine');
  const streak = readout('Série en cours');
  const notes = readout('Notes cette semaine');
  const warning = el('p', { className: 'stats-warning', role: 'status' });
  // Semaine vide : une phrase qui dit quoi faire, au lieu de quatre zéros.
  const empty = el('p', { className: 'stats-empty', text: 'Rien cette semaine. Terminez une session Focus ou une note pour voir vos chiffres ici.' });
  container.append(el('div', { className: 'stats-grid' }, [today.node, week.node, streak.node, notes.node]), empty, warning);

  function set(item, count, one, many) {
    item.value.textContent = String(count);
    item.unit.textContent = count > 1 ? many : one;
    item.node.setAttribute('aria-label', `${item.label} : ${plural(count, one, many)}`);
  }

  function draw(summary) {
    if (disposed || !summary) return;
    set(today, summary.focusToday, 'session', 'sessions');
    set(week, summary.focusWeek, 'session', 'sessions');
    set(streak, summary.streak, 'jour', 'jours');
    set(notes, summary.notesWeek, 'note terminée', 'notes terminées');
    container.classList.toggle('is-empty', !summary.focusWeek && !summary.notesWeek && !summary.streak);
    warning.textContent = summary.warning || '';
  }

  async function refresh() {
    try { draw(await api.getStats()); }
    catch { if (!disposed) reportError('Impossible de lire les statistiques.'); }
  }

  // Nouveau jour : « aujourd'hui », la semaine et la série changent sans nouvelle session.
  function scheduleMidnight() {
    clearTimeout(midnight);
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2);
    midnight = setTimeout(() => { refresh(); scheduleMidnight(); }, Math.min(next - now, 2 ** 31 - 1));
  }
  // Retour de veille : la minuterie de minuit a pu être retardée.
  const visibility = () => { if (!document.hidden) { refresh(); scheduleMidnight(); } };

  const unsubscribe = api.onStatsChanged(draw);
  document.addEventListener('visibilitychange', visibility);
  refresh();
  scheduleMidnight();
  return () => {
    disposed = true;
    clearTimeout(midnight);
    unsubscribe();
    document.removeEventListener('visibilitychange', visibility);
  };
}
