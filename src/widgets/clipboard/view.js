import { el } from '../../renderer/components/dom.js';
import { icon } from '../../renderer/components/icons.js';

const TYPES = {
  text: ['text', 'Texte'], rich: ['text', 'Texte enrichi'], link: ['link', 'Lien'],
  image: ['image', 'Image'], files: ['file', 'Fichiers'],
};

function ago(time) {
  const minutes = Math.floor((Date.now() - time) / 60000);
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return `il y a ${minutes} min`;
  return `il y a ${Math.floor(minutes / 60)} h`;
}

/*
 * Historique du presse-papiers : 5 dernières copies, 24 h au plus. Un clic recopie l'élément.
 * La surveillance est permanente et ne dépend pas de ce widget : elle tourne dans le processus
 * principal, une seule fois pour toute l'application. Seul le menu de l'icône près de
 * l'horloge permet de la mettre en pause. Toutes les fenêtres affichent le même historique.
 */
export function mountClipboard(container, { api, reportError }) {
  let disposed = false;
  let state = { monitoring: true, paused: false, persistent: true, items: [], shortcut: null };
  let copiedId = null;
  let copiedTimer = null;
  let confirmTimer = null;

  container.classList.add('clipboard-card');
  const status = el('span', { className: 'clipboard-status', role: 'status' });
  const clear = el('button', { type: 'button', className: 'clipboard-clear', text: 'Vider', title: 'Supprimer tout l’historique' });
  const list = el('div', { className: 'clipboard-list', role: 'list', 'aria-label': 'Dernières copies' });
  const footer = el('p', { className: 'clipboard-footer' });
  container.append(el('div', { className: 'clipboard-bar' }, [status, clear]), list, footer);
  // Suppression complète confirmée par un deuxième clic.
  clear.addEventListener('click', async () => {
    if (clear.dataset.confirm !== 'true') {
      clear.dataset.confirm = 'true';
      clear.textContent = 'Confirmer';
      clearTimeout(confirmTimer);
      confirmTimer = setTimeout(resetClear, 3000);
      return;
    }
    resetClear();
    try { await api.clearClipboard(); } catch { reportError('Impossible de vider l’historique.'); }
  });
  function resetClear() { clearTimeout(confirmTimer); clear.dataset.confirm = 'false'; clear.textContent = 'Vider'; }

  async function copy(item) {
    try {
      const result = await api.copyClipboardItem(item.id);
      if (!result.ok) throw new Error(result.error);
      copiedId = item.id;
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => { copiedId = null; draw(state); }, 1500);
      draw(state);
    } catch (error) { reportError(error.message || 'Impossible de recopier cet élément.'); }
  }

  function row(item) {
    const [symbol, label] = TYPES[item.type] || TYPES.text;
    const meta = copiedId === item.id ? 'Copié dans le presse-papiers' : [ago(item.time), label, item.detail].filter(Boolean).join(' · ');
    return el('div', { className: 'clipboard-row', role: 'listitem' }, [
      el('button', { type: 'button', className: 'clipboard-item', title: 'Copier', 'aria-label': `Copier : ${label}, ${item.preview}`, onclick: () => copy(item) }, [
        el('span', { className: 'clipboard-icon' }, [icon(symbol)]),
        el('span', { className: 'clipboard-main' }, [
          el('span', { className: 'clipboard-preview', text: item.preview }),
          el('span', { className: 'clipboard-meta' + (copiedId === item.id ? ' is-copied' : ''), text: meta }),
        ]),
      ]),
      el('button', { type: 'button', className: 'card-tool', title: 'Supprimer de l’historique', 'aria-label': 'Supprimer de l’historique : ' + item.preview.slice(0, 40),
        onclick: () => api.removeClipboardItem(item.id).catch(() => reportError('Impossible de supprimer cet élément.')) }, [icon('close')]),
    ]);
  }

  function draw(next) {
    if (disposed || !next) return;
    state = next;
    status.textContent = state.paused ? 'Surveillance en pause' : 'Surveillance active';
    status.title = state.paused ? 'Reprendre : menu de l’icône widget_MMI près de l’horloge' : 'Les copies sensibles reconnues ne sont jamais gardées';
    container.classList.toggle('is-paused', Boolean(state.paused));
    clear.disabled = !state.items.length;
    if (!state.items.length) resetClear();
    if (state.items.length) list.replaceChildren(...state.items.map(row));
    else list.replaceChildren(el('p', { className: 'clipboard-empty', text: state.paused
      ? 'Surveillance en pause : rien n’est enregistré. Reprenez-la depuis le menu de l’icône près de l’horloge.'
      : 'Copiez un texte, un lien, une image ou un fichier : il apparaîtra ici.' }));
    const parts = ['5 dernières copies, gardées 24 h'];
    if (!state.persistent) parts.push('non conservées après fermeture');
    if (state.shortcut) parts.push(state.shortcut);
    footer.textContent = parts.join(' · ');
  }

  // Les durées relatives sont rafraîchies chaque minute, seulement si la page est visible.
  const clock = setInterval(() => { if (!document.hidden && state.items.length) draw(state); }, 60000);
  const unsubscribe = api.onClipboardChanged(draw);
  api.getClipboard().then(draw).catch(() => reportError('Impossible de lire l’historique du presse-papiers.'));
  draw(state);

  return () => {
    disposed = true;
    clearInterval(clock);
    clearTimeout(copiedTimer);
    clearTimeout(confirmTimer);
    unsubscribe();
  };
}
