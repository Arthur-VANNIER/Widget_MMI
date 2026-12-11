/*
 * Fonctions pures du widget Spotify : lecture des réponses de l'API, rythme des appels et
 * attente après une erreur. Aucune dépendance à Electron ni au réseau : testées directement.
 */

export const SPOTIFY_REDIRECT_URI = 'http://127.0.0.1:8888/callback';
// Aucun Client ID fourni : chaque personne crée sa propre application Spotify (voir README).
export const SPOTIFY_DEFAULT_CLIENT_ID = '';
export const SPOTIFY_CLIENT_ID_PATTERN = /^[0-9a-f]{32}$/i;
// Lecture seule + commandes précédent / lecture-pause / suivant (validé par l'utilisateur).
export const SPOTIFY_SCOPES = Object.freeze(['user-read-currently-playing', 'user-read-playback-state', 'user-modify-playback-state']);
// Seuls domaines contactés par l'application (exception réseau validée) ; tout le reste est bloqué.
export const SPOTIFY_HOSTS = Object.freeze(['accounts.spotify.com', 'api.spotify.com', 'i.scdn.co']);

// Rythme des appels (millisecondes).
export const POLL = Object.freeze({
  playing: 5000,        // lecture en cours
  idle: 20000,          // pause ou rien ne joue
  afterTrackEnd: 800,   // marge après la fin prévue du morceau
  minimum: 1000,        // jamais plus d'un appel par seconde
  afterCommand: 600,    // relecture après une commande (lecture, pause, suivant…)
});
export const BACKOFF = Object.freeze({
  rateLimit: { first: 30000, max: 600000 },   // 429 sans Retry-After : 30 s, 1 min… 10 min
  network: { first: 15000, max: 120000 },     // hors ligne ou erreur serveur : 15 s… 2 min
  quota: 3600000,                             // quota Spotify atteint : 1 h
  retryAfterMax: 3600000,                     // un Retry-After farfelu est plafonné à 1 h
});

const ID = /^[A-Za-z0-9]{22}$/;

// Attente exponentielle : first, 2×first, 4×first… plafonnée à max. `attempt` commence à 1.
export function backoff(attempt, { first, max }) {
  const step = Math.max(1, Math.floor(attempt));
  return Math.min(max, first * 2 ** Math.min(step - 1, 20));
}

// Retry-After en secondes (entier) ou date HTTP ; null si absent ou illisible.
export function retryAfterMs(value, now = Date.now()) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  if (/^\d+$/.test(text)) return Math.min(BACKOFF.retryAfterMax, Number(text) * 1000);
  const date = Date.parse(text);
  if (Number.isNaN(date)) return null;
  return Math.min(BACKOFF.retryAfterMax, Math.max(0, date - now));
}

const text = (value, limit = 500) => (typeof value === 'string' ? value.slice(0, limit) : '');
const duration = (value) => (Number.isFinite(value) && value >= 0 ? Math.round(value) : null);

// Pochette : seules les images servies par Spotify (i.scdn.co, en HTTPS) sont acceptées.
// La plus petite image d'au moins 300 px, sinon la plus grande disponible.
export function pickImage(images) {
  if (!Array.isArray(images)) return null;
  const valid = images.filter((image) => {
    try { const url = new URL(image?.url); return url.protocol === 'https:' && url.hostname === 'i.scdn.co'; } catch { return false; }
  });
  if (!valid.length) return null;
  const sized = [...valid].sort((a, b) => (a.width || 0) - (b.width || 0));
  return (sized.find((image) => (image.width || 0) >= 300) || sized[sized.length - 1]).url;
}

/*
 * Réponse de GET /v1/me/player (ou null pour 204) → état affichable.
 * kind : 'none' (rien ne joue), 'track', 'episode', 'ad', 'unknown'.
 */
export function parsePlayback(json) {
  if (!json || typeof json !== 'object') return { kind: 'none' };
  const item = json.item && typeof json.item === 'object' ? json.item : null;
  const type = ['track', 'episode', 'ad', 'unknown'].includes(json.currently_playing_type) ? json.currently_playing_type : (item?.type || 'unknown');
  const device = json.device && typeof json.device === 'object'
    ? { name: text(json.device.name, 120), type: text(json.device.type, 40) } : null;
  const disallows = json.actions?.disallows || {};
  const base = {
    isPlaying: json.is_playing === true,
    progressMs: duration(json.progress_ms) ?? 0,
    device,
    actions: {
      previous: disallows.skipping_prev !== true,
      next: disallows.skipping_next !== true,
      pause: disallows.pausing !== true,
      resume: disallows.resuming !== true,
    },
  };
  if (type === 'ad') return { ...base, kind: 'ad', title: '', artists: '', album: '', durationMs: null, image: null, link: null, isLocal: false };
  if (!item) {
    // Lecture sans élément (appareil actif mais rien de chargé, ou contenu inconnu).
    return json.is_playing ? { ...base, kind: 'unknown', title: '', artists: '', album: '', durationMs: null, image: null, link: null, isLocal: false } : { kind: 'none', device };
  }
  const isLocal = item.is_local === true;
  const id = typeof item.id === 'string' && ID.test(item.id) ? item.id : null;
  if (type === 'episode') {
    return {
      ...base, kind: 'episode',
      title: text(item.name),
      artists: text(item.show?.publisher) || text(item.show?.name),
      album: text(item.show?.name),
      durationMs: duration(item.duration_ms),
      image: pickImage(item.images) || pickImage(item.show?.images),
      link: id ? { type: 'episode', id } : null,
      isLocal: false,
    };
  }
  return {
    ...base, kind: type === 'track' ? 'track' : 'unknown',
    title: text(item.name),
    artists: Array.isArray(item.artists) ? item.artists.map((artist) => text(artist?.name, 200)).filter(Boolean).join(', ') : '',
    album: text(item.album?.name),
    durationMs: duration(item.duration_ms),
    image: isLocal ? null : pickImage(item.album?.images),
    // Un morceau local n'a pas de page Spotify ouvrable.
    link: id && !isLocal ? { type: 'track', id } : null,
    isLocal,
  };
}

// Liens vers Spotify : application (protocole spotify:) ou page web.
export function spotifyLinks(link) {
  if (!link || !['track', 'episode'].includes(link.type) || !ID.test(link.id || '')) return null;
  return { app: `spotify:${link.type}:${link.id}`, web: `https://open.spotify.com/${link.type}/${link.id}` };
}

// Délai avant le prochain appel quand tout va bien. `playback` : résultat de parsePlayback.
export function nextPollDelay(playback) {
  if (!playback || playback.kind === 'none' || !playback.isPlaying) return POLL.idle;
  if (Number.isFinite(playback.durationMs) && playback.durationMs > 0) {
    const remaining = playback.durationMs - playback.progressMs;
    // Un appel juste après la fin prévue : le morceau suivant s'affiche sans attendre 5 s.
    if (remaining + POLL.afterTrackEnd < POLL.playing) return Math.max(POLL.minimum, remaining + POLL.afterTrackEnd);
  }
  return POLL.playing;
}

// Position estimée entre deux appels : avance seule pendant la lecture, jamais au-delà de la durée.
export function progressAt(playback, receivedAt, now) {
  if (!playback || !Number.isFinite(playback.progressMs)) return 0;
  const elapsed = playback.isPlaying ? Math.max(0, now - receivedAt) : 0;
  const value = playback.progressMs + elapsed;
  return Number.isFinite(playback.durationMs) && playback.durationMs > 0 ? Math.min(value, playback.durationMs) : value;
}

// 3:07, 1:02:05
export function formatTime(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '0:00';
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}
