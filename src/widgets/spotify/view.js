import { el } from '../../renderer/components/dom.js';
import { icon } from '../../renderer/components/icons.js';
import { progressAt, formatTime } from '../../shared/spotify.js';
import { motionAllowed } from '../../renderer/theme.js';

/*
 * Widget Spotify : lecture en cours sur n'importe quel appareil du compte.
 * Toutes les données viennent du service unique du processus principal (src/services/spotify.js) :
 * ce widget ne contacte jamais Internet. Il s'inscrit comme affichage tant qu'il est monté ;
 * le service n'appelle Spotify que si au moins un affichage est visible.
 * Entre deux réponses, la barre avance seule (transition CSS linéaire), puis se recale.
 */
// Avance continue seulement si les transitions sont permises (réglage de l'application ou de Windows).
const still = () => !motionAllowed();
const LOGO = { light: 'assets/spotify/spotify-logo-black.svg', dark: 'assets/spotify/spotify-logo-white.svg' };

function logo() {
  // Logo officiel complet (icône + nom), noir sur fond clair, blanc sur fond sombre (charte Spotify).
  return el('span', { className: 'spotify-logo' }, [
    el('img', { className: 'spotify-logo-light', src: LOGO.light, alt: 'Spotify', draggable: false }),
    el('img', { className: 'spotify-logo-dark', src: LOGO.dark, alt: 'Spotify', draggable: false }),
  ]);
}

export function mountSpotify(container, { api }) {
  let disposed = false;
  let state = { status: 'disconnected', playback: null, configured: true, canControl: false, message: '' };
  let coverKey = null;
  let coverUrl = null;
  let flash = '';
  let flashTimer = null;
  let clock = null;
  let busy = false;

  container.classList.add('spotify-card');
  const panel = el('div', { className: 'spotify-panel' });
  const cover = el('div', { className: 'spotify-cover' });
  const meta = el('div', { className: 'spotify-meta' });
  const fill = el('div', { className: 'spotify-fill' });
  const bar = el('div', { className: 'spotify-bar', role: 'progressbar', 'aria-label': 'Progression', 'aria-valuemin': '0' }, [fill]);
  const elapsed = el('span', { className: 'spotify-elapsed' });
  const playState = el('span', { className: 'spotify-state' });
  const total = el('span', { className: 'spotify-total' });
  const progress = el('div', { className: 'spotify-progress' }, [bar, el('div', { className: 'spotify-times' }, [elapsed, playState, total])]);
  const control = (name, label, action) => el('button', { type: 'button', className: 'spotify-control', title: label, 'aria-label': label, onclick: () => send(action()) }, [icon(name)]);
  const previous = control('previous', 'Morceau précédent', () => 'previous');
  const toggle = control('play', 'Lecture', () => (state.playback?.isPlaying ? 'pause' : 'play'));
  toggle.classList.add('is-main');
  const next = control('next', 'Morceau suivant', () => 'next');
  const controls = el('div', { className: 'spotify-controls', role: 'group', 'aria-label': 'Commandes de lecture' }, [previous, toggle, next]);
  const player = el('div', { className: 'spotify-player' }, [el('div', { className: 'spotify-now' }, [cover, meta]), progress]);
  const message = el('p', { className: 'spotify-message', role: 'status' });
  const footer = el('div', { className: 'spotify-footer' }, [controls, logo()]);
  container.append(panel, player, message, footer);

  async function send(action) {
    if (busy) return;
    busy = true;
    try {
      const result = await api.controlSpotify(action);
      if (!result.ok) showFlash(result.error);
    } catch { showFlash('Commande impossible.'); }
    finally { busy = false; }
  }
  function showFlash(text) {
    flash = text;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { flash = ''; paintMessage(); }, 6000);
    paintMessage();
  }
  function paintMessage() {
    const text = flash || (state.status === 'connected' ? state.message : '');
    message.textContent = text;
    message.hidden = !text;
  }

  async function login() {
    try {
      const result = await api.loginSpotify();
      if (!result.ok) showFlash(result.error);
    } catch { showFlash('Connexion impossible.'); }
  }

  // Les éléments ne sont reconstruits que si leur contenu change : un bouton qui a le focus
  // clavier (ou que l'on est en train de cliquer) n'est pas remplacé à chaque réponse de Spotify.
  const painted = { panel: null, cover: null, meta: null, toggle: null };
  const unchanged = (part, value) => {
    const key = JSON.stringify(value);
    if (painted[part] === key) return true;
    painted[part] = key;
    return false;
  };

  // États sans lecture : non connecté, connexion en cours, reconnexion, rien ne joue.
  function paintPanel() {
    if (unchanged('panel', [state.status, state.configured, state.message, Boolean(state.playback), Boolean(state.problem)])) return;
    const children = [];
    if (state.status === 'disconnected' || state.status === 'reconnect') {
      const reconnect = state.status === 'reconnect';
      children.push(el('strong', { text: reconnect ? 'Connexion à renouveler' : 'Non connecté' }));
      children.push(el('p', { text: !state.configured
        ? 'Ajoutez le Client ID de votre application Spotify dans les paramètres de widget_MMI.'
        : state.message || 'Connectez votre compte pour afficher ce que vous écoutez sur votre PC, votre téléphone ou un autre appareil.' }));
      children.push(el('button', { type: 'button', className: 'button spotify-connect', text: reconnect ? 'Se reconnecter' : 'Se connecter à Spotify', disabled: !state.configured, onclick: login }));
    } else if (state.status === 'connecting') {
      children.push(el('strong', { text: 'Connexion en cours' }));
      children.push(el('p', { text: 'Terminez la connexion dans votre navigateur, puis revenez ici.' }));
      children.push(el('div', { className: 'spotify-actions' }, [
        el('button', { type: 'button', className: 'button', text: 'Rouvrir la page', onclick: login }),
        el('button', { type: 'button', className: 'button', text: 'Annuler', onclick: () => api.cancelSpotifyLogin() }),
      ]));
    } else if (!state.playback) {
      children.push(el('strong', { text: state.problem ? 'Lecture indisponible' : 'Chargement…' }));
    } else {
      children.push(el('strong', { text: 'Rien ne joue' }));
      children.push(el('p', { text: 'Lancez la lecture sur l’un de vos appareils.' }));
    }
    panel.replaceChildren(...children);
  }

  // Pochette : non recadrée (carrée, comme fournie par Spotify) ; emplacement réservé si absente.
  // Cliquable seulement si le contenu a une page Spotify (pas un fichier local ni une publicité).
  function paintCover(playback) {
    if (unchanged('cover', [coverUrl, playback.link, playback.title])) return;
    const label = playback.link ? `Ouvrir « ${playback.title} » dans Spotify` : null;
    const image = coverUrl ? el('img', { src: coverUrl, alt: '', draggable: false }) : el('span', { className: 'spotify-cover-empty' }, [icon('music')]);
    const node = label
      ? el('button', { type: 'button', className: 'spotify-cover', title: label, 'aria-label': label, onclick: open }, [image])
      : el('div', { className: 'spotify-cover', 'aria-hidden': 'true' }, [image]);
    container.querySelector('.spotify-cover').replaceWith(node);
  }
  async function open() {
    try { const result = await api.openInSpotify(); if (!result.ok) showFlash(result.error); }
    catch { showFlash('Impossible d’ouvrir Spotify.'); }
  }

  function paintMeta(playback) {
    if (unchanged('meta', [playback.kind, playback.title, playback.artists, playback.album, playback.isLocal, playback.link])) return;
    const title = playback.kind === 'ad' ? 'Publicité' : playback.title || 'Lecture en cours';
    const titleNode = playback.link
      ? el('button', { type: 'button', className: 'spotify-title', text: title, title: `${title} · ouvrir dans Spotify`, onclick: open })
      : el('span', { className: 'spotify-title', text: title, title });
    const lines = [titleNode];
    if (playback.artists) lines.push(el('span', { className: 'spotify-artist', text: playback.artists, title: playback.artists }));
    if (playback.album) lines.push(el('span', { className: 'spotify-album', text: playback.album, title: playback.album }));
    if (playback.isLocal) lines.push(el('span', { className: 'spotify-album', text: 'Fichier local' }));
    meta.replaceChildren(...lines);
  }

  // Barre : position réelle, puis avance seule jusqu'à la fin du morceau (recalée à chaque réponse).
  function paintProgress() {
    const playback = state.playback;
    const duration = playback?.durationMs;
    const now = Date.now();
    const position = progressAt(playback, localReceivedAt, now);
    const known = Number.isFinite(duration) && duration > 0;
    elapsed.textContent = known ? formatTime(position) : '';
    total.textContent = known ? formatTime(duration) : '';
    bar.hidden = !known;
    if (known) {
      bar.setAttribute('aria-valuemax', String(Math.round(duration / 1000)));
      bar.setAttribute('aria-valuenow', String(Math.round(position / 1000)));
      bar.setAttribute('aria-valuetext', `${formatTime(position)} sur ${formatTime(duration)}`);
    }
    return { position, duration, known };
  }
  function animateProgress() {
    const { position, duration, known } = paintProgress();
    fill.style.transition = 'none';
    fill.style.transform = `scaleX(${known ? Math.min(1, position / duration) : 0})`;
    if (!known || !state.playback?.isPlaying || still() || document.hidden) return;
    void fill.offsetWidth; // applique la position avant de lancer l'avance continue
    fill.style.transition = `transform ${Math.max(0, duration - position)}ms linear`;
    fill.style.transform = 'scaleX(1)';
  }
  function tick() {
    if (!state.playback?.isPlaying) return;
    const { position, duration, known } = paintProgress();
    // Mouvement réduit : la barre avance par pas d'une seconde, sans animation continue.
    if (known && (still() || document.hidden)) { fill.style.transition = 'none'; fill.style.transform = `scaleX(${Math.min(1, position / duration)})`; }
  }

  // Le serveur et cette fenêtre n'ont pas forcément la même horloge : la réception locale sert de référence.
  let localReceivedAt = Date.now();
  // Changement rapide de morceau : seule la dernière pochette demandée est affichée.
  async function loadCover(requested) {
    try {
      const url = await api.getSpotifyCover(requested);
      if (requested !== coverKey || disposed) return;
      coverUrl = url;
      if (state.playback && state.playback.kind !== 'none') paintCover(state.playback);
    } catch { /* pochette indisponible : emplacement vide */ }
  }
  function draw(next) {
    if (disposed || !next) return;
    const changed = next.receivedAt !== state.receivedAt || next.playback?.isPlaying !== state.playback?.isPlaying;
    state = next;
    if (changed) localReceivedAt = Date.now();
    const playback = state.playback;
    const playing = state.status === 'connected' && playback && playback.kind !== 'none';
    container.classList.toggle('is-playing', Boolean(playing));
    panel.hidden = Boolean(playing);
    player.hidden = !playing;
    controls.hidden = !playing || !state.canControl;
    if (!playing) paintPanel();
    else {
      if (state.coverKey !== coverKey) {
        coverKey = state.coverKey;
        coverUrl = null;
        if (coverKey) loadCover(coverKey);
      }
      paintCover(playback);
      paintMeta(playback);
      const device = playback.device?.name ? ` · ${playback.device.name}` : '';
      playState.textContent = (playback.isPlaying ? 'Lecture' : 'En pause') + device;
      playState.title = playState.textContent;
      if (!unchanged('toggle', playback.isPlaying)) toggle.replaceChildren(icon(playback.isPlaying ? 'pause' : 'play'));
      toggle.title = playback.isPlaying ? 'Pause' : 'Lecture';
      toggle.setAttribute('aria-label', toggle.title);
      toggle.disabled = playback.isPlaying ? !playback.actions?.pause : !playback.actions?.resume;
      previous.disabled = !playback.actions?.previous;
      next.disabled = !playback.actions?.next;
      if (changed) animateProgress(); else paintProgress();
    }
    paintMessage();
  }
  clock = setInterval(tick, 1000);
  const onVisibility = () => { if (!document.hidden) animateProgress(); };
  document.addEventListener('visibilitychange', onVisibility);
  // Le réglage des transitions change data-motion sur la racine : la barre se recale aussitôt.
  const motionWatch = new MutationObserver(animateProgress);
  motionWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });
  const unsubscribe = api.onSpotifyChanged(draw);
  api.subscribeSpotify().then(draw).catch(() => showFlash('Impossible de lire l’état de Spotify.'));
  draw(state);

  return () => {
    disposed = true;
    clearInterval(clock);
    clearTimeout(flashTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    motionWatch.disconnect();
    unsubscribe();
    api.unsubscribeSpotify().catch(() => {});
  };
}
