import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  SPOTIFY_REDIRECT_URI, SPOTIFY_SCOPES, SPOTIFY_CLIENT_ID_PATTERN, POLL, BACKOFF,
  backoff, retryAfterMs, parsePlayback, nextPollDelay, progressAt,
} from '../shared/spotify.js';

/*
 * Service Spotify : unique propriétaire de la connexion, des jetons et des appels à l'API.
 *
 * - Connexion : Authorization Code + PKCE (sans secret client), dans le navigateur par défaut.
 *   Un petit serveur écoute sur 127.0.0.1 le temps de la connexion seulement (5 min au plus).
 * - Jetons : le jeton d'actualisation est chiffré par la protection Windows du compte (DPAPI,
 *   fournie par `secure`). Le jeton d'accès reste en mémoire. Aucun jeton n'est journalisé,
 *   affiché ni placé dans un message d'erreur.
 * - Appels : UNE seule boucle, quel que soit le nombre d'affichages. Elle ne tourne que si au
 *   moins un affichage est visible et que la session Windows est active.
 * - Erreurs : 429 (Retry-After ou attente croissante), quota atteint, hors ligne, serveur,
 *   jeton expiré (renouvelé automatiquement), accès révoqué (reconnexion proposée).
 *
 * Les dépendances externes sont injectées (fetch, chiffrement, ouverture du navigateur,
 * minuteries) : le service est testé sans Electron, avec un faux serveur Spotify local.
 */

const COVER_LIMITS = Object.freeze({ count: 50, bytes: 20 * 1024 * 1024, age: 30 * 24 * 3600 * 1000, file: 2 * 1024 * 1024 });
const REQUEST_TIMEOUT = 10000;
const LOGIN_TIMEOUT = 5 * 60 * 1000;
const base64url = (buffer) => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Messages destinés à l'interface : jamais de jeton, de code ni de réponse brute.
const MESSAGES = {
  offline: 'Hors ligne : Spotify est injoignable. Nouvel essai automatique.',
  server: 'Spotify ne répond pas correctement. Nouvel essai automatique.',
  rate: 'Spotify demande de patienter. Nouvel essai automatique.',
  quota: 'Limite d’utilisation Spotify atteinte. Nouvel essai dans une heure.',
  forbidden: 'Spotify refuse l’accès : vérifiez que votre compte figure parmi les utilisateurs autorisés de l’application Spotify et que l’abonnement Premium du propriétaire est actif.',
  error: 'Réponse inattendue de Spotify. Nouvel essai automatique.',
  expired: 'La connexion à Spotify a expiré ou a été révoquée. Reconnectez-vous.',
  client: 'Spotify ne reconnaît pas le Client ID. Vérifiez-le dans les paramètres, puis reconnectez-vous.',
};

class NetworkError extends Error { constructor() { super('network'); this.kind = 'network'; } }
class HttpError extends Error {
  constructor(status, retryAfter = null, reason = null) { super('http'); this.kind = 'http'; this.status = status; this.retryAfter = retryAfter; this.reason = reason; }
}
class AuthError extends Error { constructor(reason) { super('auth'); this.kind = 'auth'; this.reason = reason; } }

const imageType = (bytes) => {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return ['jpg', 'image/jpeg'];
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ['png', 'image/png'];
  if (bytes.length > 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return ['webp', 'image/webp'];
  return null;
};
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export class SpotifyService {
  constructor({
    directory, clientId, fetch, secure, openExternal, notify = () => {}, isViewerVisible = () => true,
    accountsUrl = 'https://accounts.spotify.com', apiUrl = 'https://api.spotify.com', redirectUri = SPOTIFY_REDIRECT_URI,
    now = Date.now, timers = { set: setTimeout, clear: clearTimeout }, loginTimeout = LOGIN_TIMEOUT,
  }) {
    this.tokenFile = path.join(directory, 'spotify-token.dat');
    this.cacheDirectory = path.join(directory, 'spotify-cache');
    this.clientId = clientId;
    this.fetchImpl = fetch;
    this.secure = secure;
    this.openExternal = openExternal;
    this.notify = notify;
    this.isViewerVisible = isViewerVisible;
    this.accountsUrl = accountsUrl;
    this.apiUrl = apiUrl;
    this.redirectUri = redirectUri;
    this.now = now;
    this.timers = timers;
    this.loginTimeout = loginTimeout;

    this.refreshToken = null;
    this.scope = [];
    this.access = null;           // { token, expiresAt } en mémoire seulement
    this.refreshing = null;       // renouvellement en cours (partagé entre appels simultanés)
    this.status = 'disconnected'; // disconnected | connecting | connected | reconnect
    this.problem = null;          // offline | server | rate | quota | forbidden | error | null
    this.message = '';
    this.playback = null;
    this.receivedAt = 0;
    this.coverKey = null;
    this.coverWanted = null;
    this.coverFailed = new Set();
    this.viewers = new Set();
    this.systemActive = true;
    this.timer = null;
    this.inFlight = false;
    this.blockedUntil = 0;
    this.failures = { network: 0, rate: 0 };
    this.login = null;            // { server, state, verifier, timeout }
    this.loginMessage = '';
    this.closed = false;
    this.calls = 0;               // appels à l'API de lecture (contrôlés par les tests)
    this.load();
  }

  // ------------------------------------------------------------------ jetons protégés
  get persistent() { try { return this.secure.available(); } catch { return false; } }

  load() {
    if (!this.persistent || !fs.existsSync(this.tokenFile)) return;
    try {
      const saved = JSON.parse(this.secure.decrypt(fs.readFileSync(this.tokenFile)));
      if (typeof saved.refreshToken !== 'string' || !saved.refreshToken) return;
      // Jeton obtenu avec un autre Client ID : inutilisable, une nouvelle connexion est nécessaire.
      if (saved.clientId !== this.clientId()) return;
      this.refreshToken = saved.refreshToken;
      this.scope = Array.isArray(saved.scope) ? saved.scope : [];
      this.status = 'connected';
    } catch { /* fichier illisible (autre compte Windows, fichier abîmé) : considéré comme déconnecté */ }
  }

  storeTokens() {
    if (!this.persistent) return; // sans chiffrement Windows : connexion gardée en mémoire seulement
    try {
      fs.mkdirSync(path.dirname(this.tokenFile), { recursive: true });
      const temporary = `${this.tokenFile}.tmp`;
      fs.writeFileSync(temporary, this.secure.encrypt(JSON.stringify({ refreshToken: this.refreshToken, scope: this.scope, clientId: this.clientId() })));
      fs.renameSync(temporary, this.tokenFile);
    } catch { /* échec d'écriture : la connexion reste valable pour cette session */ }
  }

  forgetTokens() {
    this.refreshToken = null;
    this.access = null;
    this.scope = [];
    try { fs.rmSync(this.tokenFile, { force: true }); fs.rmSync(`${this.tokenFile}.tmp`, { force: true }); } catch { /* déjà absent */ }
  }

  // ------------------------------------------------------------------ état diffusé
  snapshot() {
    return {
      status: this.status,
      problem: this.problem,
      message: this.status === 'connecting' ? '' : (this.loginMessage || this.message),
      playback: this.playback && { ...this.playback, image: undefined },
      receivedAt: this.receivedAt,
      coverKey: this.coverKey,
      canControl: this.scope.includes('user-modify-playback-state'),
      persistent: this.persistent,
      configured: SPOTIFY_CLIENT_ID_PATTERN.test(this.clientId() || ''),
    };
  }

  publish() { if (!this.closed) this.notify(this.snapshot()); }

  // ------------------------------------------------------------------ réseau
  async request(url, init = {}) {
    try {
      return await this.fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT) });
    } catch { throw new NetworkError(); }
  }

  async tokenRequest(fields) {
    const response = await this.request(`${this.accountsUrl}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...fields, client_id: this.clientId() }).toString(),
    });
    let body = null;
    try { body = await response.json(); } catch { body = null; }
    if (response.ok && body && typeof body.access_token === 'string' && body.access_token) return body;
    if (response.status === 400 || response.status === 401) {
      const code = body?.error;
      if (code === 'invalid_client') throw new AuthError('client');
      throw new AuthError('expired'); // invalid_grant : jeton expiré, révoqué ou invalide
    }
    if (response.status === 429) throw new HttpError(429, retryAfterMs(response.headers.get('retry-after'), this.now()));
    throw new HttpError(response.status || 500);
  }

  acceptTokens(body) {
    this.access = { token: body.access_token, expiresAt: this.now() + Math.max(60, Number(body.expires_in) || 3600) * 1000 };
    // Spotify ne renvoie pas toujours de nouveau jeton d'actualisation : l'ancien reste alors valable.
    if (typeof body.refresh_token === 'string' && body.refresh_token) this.refreshToken = body.refresh_token;
    if (typeof body.scope === 'string') this.scope = body.scope.split(' ').filter(Boolean);
    this.storeTokens();
  }

  // Jeton d'accès valide ; renouvelé 60 s avant son expiration, une seule fois même si plusieurs appels le demandent.
  async accessToken(force = false) {
    if (!force && this.access && this.access.expiresAt - 60000 > this.now()) return this.access.token;
    if (!this.refreshToken) throw new AuthError('expired');
    if (!this.refreshing) {
      const token = this.refreshToken;
      this.refreshing = this.tokenRequest({ grant_type: 'refresh_token', refresh_token: token })
        .then((body) => { this.acceptTokens(body); return this.access.token; })
        .finally(() => { this.refreshing = null; });
    }
    return this.refreshing;
  }

  // Appel authentifié ; un 401 déclenche un seul renouvellement puis un seul nouvel essai.
  async api(method, pathname) {
    let token = await this.accessToken();
    let response = await this.request(this.apiUrl + pathname, { method, headers: { Authorization: `Bearer ${token}` } });
    if (response.status === 401) {
      this.access = null;
      token = await this.accessToken(true);
      response = await this.request(this.apiUrl + pathname, { method, headers: { Authorization: `Bearer ${token}` } });
      if (response.status === 401) throw new AuthError('expired');
    }
    return response;
  }

  // ------------------------------------------------------------------ affichages et rythme
  addViewer(viewer) { this.viewers.add(viewer); this.refresh(); }
  removeViewer(viewer) { this.viewers.delete(viewer); this.refresh(); }
  setSystemActive(active) {
    this.systemActive = Boolean(active);
    // Retour de veille ou déverrouillage : un appel immédiat si le réseau manquait.
    if (this.systemActive && this.problem === 'offline') { this.blockedUntil = 0; this.failures.network = 0; }
    this.refresh();
  }

  active() {
    return !this.closed && this.systemActive && this.status === 'connected' && [...this.viewers].some((viewer) => this.isViewerVisible(viewer));
  }

  // Réévalue la boucle : arrêt complet sans affichage visible, reprise immédiate sinon.
  refresh() {
    if (!this.active()) { this.stopTimer(); return; }
    if (this.timer || this.inFlight) return;
    this.schedule(Math.max(0, this.blockedUntil - this.now()));
  }

  stopTimer() { if (this.timer) { this.timers.clear(this.timer); this.timer = null; } }

  schedule(delay) {
    this.stopTimer();
    if (!this.active()) return;
    this.nextDelay = delay;
    this.timer = this.timers.set(() => { this.timer = null; this.poll(); }, delay);
  }

  wait(delay, problem) {
    this.blockedUntil = this.now() + delay;
    this.problem = problem;
    this.message = MESSAGES[problem] || '';
    return delay;
  }

  async poll() {
    if (this.inFlight || !this.active()) return;
    this.inFlight = true;
    let delay = POLL.idle;
    try {
      this.calls++;
      const response = await this.api('GET', '/v1/me/player?additional_types=episode');
      if (response.status === 204 || response.status === 202) {
        this.accept(null);
        delay = nextPollDelay(this.playback);
      } else if (response.ok) {
        let json = null;
        try { json = await response.json(); } catch { json = null; }
        this.accept(json);
        delay = nextPollDelay(this.playback);
      } else {
        delay = await this.failure(new HttpError(response.status, retryAfterMs(response.headers.get('retry-after'), this.now()), await this.reasonOf(response)));
      }
    } catch (error) {
      delay = await this.failure(error);
    } finally {
      this.inFlight = false;
    }
    this.publish();
    if (this.status === 'connected') this.schedule(delay);
  }

  async reasonOf(response) {
    if (response.status !== 429) return null;
    try { return (await response.json())?.error?.reason || null; } catch { return null; }
  }

  accept(json) {
    const previous = this.playback;
    this.playback = parsePlayback(json);
    this.receivedAt = this.now();
    this.problem = null;
    this.message = '';
    this.loginMessage = '';
    this.blockedUntil = 0;
    this.failures = { network: 0, rate: 0 };
    if (previous?.image !== this.playback.image) this.updateCover(this.playback.image);
  }

  // Classe une erreur et renvoie l'attente avant le prochain appel.
  async failure(error) {
    if (error.kind === 'auth') {
      this.forgetTokens();
      this.status = 'reconnect';
      this.problem = null;
      this.message = MESSAGES[error.reason === 'client' ? 'client' : 'expired'];
      this.playback = null;
      this.stopTimer();
      return 0;
    }
    if (error.kind === 'network') return this.wait(backoff(++this.failures.network, BACKOFF.network), 'offline');
    if (error.kind === 'http') {
      if (error.status === 429) {
        if (error.reason === 'QUOTA_EXCEEDED') return this.wait(BACKOFF.quota, 'quota');
        const attempt = ++this.failures.rate;
        return this.wait(error.retryAfter ?? backoff(attempt, BACKOFF.rateLimit), 'rate');
      }
      if (error.status === 403) return this.wait(backoff(++this.failures.rate, BACKOFF.rateLimit), 'forbidden');
      if (error.status >= 500) return this.wait(backoff(++this.failures.network, BACKOFF.network), 'server');
    }
    return this.wait(backoff(++this.failures.network, BACKOFF.network), 'error');
  }

  // ------------------------------------------------------------------ commandes de lecture
  async command(action) {
    const routes = { play: ['PUT', '/v1/me/player/play'], pause: ['PUT', '/v1/me/player/pause'], next: ['POST', '/v1/me/player/next'], previous: ['POST', '/v1/me/player/previous'] };
    if (!routes[action]) return { ok: false, error: 'Commande inconnue.' };
    if (this.status !== 'connected') return { ok: false, error: 'Spotify n’est pas connecté.' };
    if (!this.scope.includes('user-modify-playback-state')) return { ok: false, error: 'Reconnectez-vous pour autoriser les commandes de lecture.' };
    if (this.blockedUntil > this.now() && ['rate', 'quota'].includes(this.problem)) return { ok: false, error: MESSAGES[this.problem] };
    let response;
    try {
      response = await this.api(...routes[action]);
    } catch (error) {
      if (error.kind === 'auth') { await this.failure(error); this.publish(); return { ok: false, error: this.message }; }
      return { ok: false, error: 'Spotify est injoignable. Réessayez dans un instant.' };
    }
    if (!response.ok) {
      if (response.status === 429) {
        const delay = retryAfterMs(response.headers.get('retry-after'), this.now());
        if (delay) this.wait(delay, 'rate');
        return { ok: false, error: 'Spotify demande de patienter avant la prochaine commande.' };
      }
      if (response.status === 404) return { ok: false, error: 'Aucun appareil Spotify actif. Lancez la lecture sur un appareil.' };
      if (response.status === 403) return { ok: false, error: 'Spotify a refusé la commande (publicité en cours ou commande indisponible sur cet appareil).' };
      return { ok: false, error: 'Spotify n’a pas pu exécuter la commande.' };
    }
    // Affichage immédiat du nouvel état, puis vérification auprès de Spotify.
    if ((action === 'play' || action === 'pause') && this.playback && this.playback.kind !== 'none') {
      const now = this.now();
      this.playback = { ...this.playback, progressMs: progressAt(this.playback, this.receivedAt, now), isPlaying: action === 'play' };
      this.receivedAt = now;
      this.publish();
    }
    if (this.active() && !this.inFlight) this.schedule(POLL.afterCommand);
    return { ok: true };
  }

  // ------------------------------------------------------------------ connexion PKCE
  async startLogin() {
    if (!SPOTIFY_CLIENT_ID_PATTERN.test(this.clientId() || '')) return { ok: false, error: 'Saisissez le Client ID de votre application Spotify dans les paramètres.' };
    if (this.login) {
      // Connexion déjà ouverte : la page de Spotify est simplement rouverte.
      await this.openBrowser(this.login.url);
      return { ok: true };
    }
    const verifier = base64url(randomBytes(64));
    const state = base64url(randomBytes(32));
    const challenge = base64url(createHash('sha256').update(verifier).digest());
    const redirect = new URL(this.redirectUri);
    const url = `${this.accountsUrl}/authorize?` + new URLSearchParams({
      client_id: this.clientId(), response_type: 'code', redirect_uri: this.redirectUri,
      code_challenge_method: 'S256', code_challenge: challenge, state, scope: SPOTIFY_SCOPES.join(' '),
    }).toString();
    const server = http.createServer((request, response) => this.callback(request, response));
    server.headersTimeout = 10000;
    server.requestTimeout = 10000;
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(Number(redirect.port), redirect.hostname, () => { server.off('error', reject); resolve(); });
      });
    } catch (error) {
      return { ok: false, error: error.code === 'EADDRINUSE'
        ? `Le port ${redirect.port} est déjà utilisé par un autre programme. Fermez-le, puis réessayez.`
        : 'Impossible de préparer la connexion locale.' };
    }
    const login = { server, state, verifier, url, path: redirect.pathname };
    login.timeout = this.timers.set(() => this.endLogin('Connexion non terminée après 5 minutes. Réessayez.'), this.loginTimeout);
    this.login = login;
    this.previousStatus = this.status;
    this.status = 'connecting';
    this.loginMessage = '';
    this.publish();
    if (!(await this.openBrowser(url))) {
      this.endLogin('Impossible d’ouvrir le navigateur.');
      return { ok: false, error: 'Impossible d’ouvrir le navigateur.' };
    }
    return { ok: true };
  }

  async openBrowser(url) {
    try { await this.openExternal(url); return true; } catch { return false; }
  }

  cancelLogin() { this.endLogin(''); return { ok: true }; }

  // Fin de la connexion (réussie ou non) : le serveur local s'arrête aussitôt.
  endLogin(message) {
    const login = this.login;
    if (!login) return;
    this.login = null;
    this.timers.clear(login.timeout);
    login.server.close();
    login.server.closeAllConnections?.();
    if (this.status === 'connecting') this.status = this.refreshToken ? 'connected' : (this.previousStatus === 'reconnect' ? 'reconnect' : 'disconnected');
    this.loginMessage = message;
    this.publish();
    this.refresh();
  }

  page(response, status, title, text) {
    const body = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1><p>${text}</p></body></html>`;
    response.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'", 'X-Content-Type-Options': 'nosniff', Connection: 'close',
    });
    response.end(body);
  }

  async callback(request, response) {
    const login = this.login;
    let url;
    try { url = new URL(request.url, this.redirectUri); } catch { url = null; }
    if (!login || request.method !== 'GET' || !url || url.pathname !== login.path) { this.page(response, 404, 'Introuvable', 'Cette adresse ne sert qu’à la connexion de widget_MMI.'); return; }
    // Le paramètre state doit être celui de cette connexion : sinon la requête est ignorée.
    const received = Buffer.from(url.searchParams.get('state') || '');
    const expected = Buffer.from(login.state);
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
      this.page(response, 400, 'Requête refusée', 'Cette réponse ne correspond pas à la connexion en cours. Retournez dans widget_MMI.');
      return;
    }
    if (url.searchParams.get('error')) {
      this.page(response, 200, 'Connexion annulée', 'widget_MMI n’a pas été connecté à Spotify. Vous pouvez fermer cet onglet.');
      this.endLogin(url.searchParams.get('error') === 'access_denied' ? 'Connexion refusée dans Spotify.' : 'Spotify a interrompu la connexion.');
      return;
    }
    const code = url.searchParams.get('code');
    if (!code) { this.page(response, 400, 'Requête refusée', 'Réponse incomplète. Retournez dans widget_MMI.'); return; }
    try {
      const body = await this.tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, code_verifier: login.verifier });
      if (typeof body.refresh_token !== 'string' || !body.refresh_token) throw new AuthError('expired');
      this.refreshToken = body.refresh_token;
      this.acceptTokens(body);
      this.status = 'connected';
      this.problem = null;
      this.message = '';
      this.blockedUntil = 0;
      this.failures = { network: 0, rate: 0 };
      this.page(response, 200, 'widget_MMI est connecté à Spotify', 'Vous pouvez fermer cet onglet.');
      this.endLogin('');
    } catch (error) {
      this.page(response, 200, 'Connexion impossible', 'widget_MMI n’a pas pu terminer la connexion. Retournez dans l’application pour réessayer.');
      this.endLogin(error.kind === 'network' ? 'Spotify est injoignable. Vérifiez la connexion Internet.' : error.reason === 'client' ? MESSAGES.client : 'Spotify a refusé la connexion. Réessayez.');
    }
  }

  // Déconnexion : jetons effacés du disque et de la mémoire, pochettes supprimées.
  logout() {
    if (this.login) this.endLogin('');
    this.stopTimer();
    this.forgetTokens();
    this.status = 'disconnected';
    this.problem = null;
    this.message = '';
    this.loginMessage = '';
    this.playback = null;
    this.coverKey = null;
    this.coverWanted = null;
    this.blockedUntil = 0;
    try { fs.rmSync(this.cacheDirectory, { recursive: true, force: true }); } catch { /* dossier verrouillé : vidé au prochain nettoyage */ }
    this.publish();
    return { ok: true };
  }

  // Client ID modifié : les jetons de l'ancienne application ne sont plus utilisables.
  clientChanged() {
    if (this.status === 'connected' || this.status === 'reconnect' || this.login) this.logout();
    else this.publish();
  }

  // ------------------------------------------------------------------ pochettes en cache
  coverPath(key) {
    if (!/^[0-9a-f]{32}$/.test(key || '')) return null;
    for (const extension of Object.keys(MIME)) {
      const file = path.join(this.cacheDirectory, `${key}.${extension}`);
      if (fs.existsSync(file)) return file;
    }
    return null;
  }

  async updateCover(url) {
    this.coverWanted = url;
    if (!url) { this.coverKey = null; return; }
    const key = createHash('sha256').update(url).digest('hex').slice(0, 32);
    const cached = this.coverPath(key);
    if (cached) {
      try { const time = new Date(); fs.utimesSync(cached, time, time); } catch { /* lecture seule */ }
      this.coverKey = key;
      return;
    }
    this.coverKey = null;
    if (this.coverFailed.has(url)) return;
    try {
      const host = new URL(url);
      if (host.protocol !== 'https:' || host.hostname !== 'i.scdn.co') throw new Error('host');
      const response = await this.request(url);
      if (!response.ok) throw new Error('status');
      const bytes = Buffer.from(await response.arrayBuffer());
      const type = imageType(bytes);
      if (!type || bytes.length > COVER_LIMITS.file) throw new Error('type');
      fs.mkdirSync(this.cacheDirectory, { recursive: true });
      fs.writeFileSync(path.join(this.cacheDirectory, `${key}.${type[0]}`), bytes);
      this.pruneCovers();
      // Changement rapide de morceau : seule la dernière pochette demandée est affichée.
      if (this.coverWanted === url && !this.closed) { this.coverKey = key; this.publish(); }
    } catch {
      this.coverFailed.add(url);
    }
  }

  // Nettoyage : plus de 30 jours sans usage, puis 50 images et 20 Mo au plus (les plus récentes restent).
  pruneCovers() {
    let files;
    try {
      files = fs.readdirSync(this.cacheDirectory).map((name) => {
        const file = path.join(this.cacheDirectory, name);
        const stat = fs.statSync(file);
        return { file, size: stat.size, time: stat.mtimeMs };
      }).sort((a, b) => b.time - a.time);
    } catch { return; }
    let count = 0;
    let bytes = 0;
    for (const entry of files) {
      count++;
      bytes += entry.size;
      if (this.now() - entry.time > COVER_LIMITS.age || count > COVER_LIMITS.count || bytes > COVER_LIMITS.bytes) {
        try { fs.rmSync(entry.file, { force: true }); } catch { /* fichier ouvert : retiré plus tard */ }
      }
    }
  }

  cover(key) {
    const file = this.coverPath(key);
    if (!file) return null;
    try { return `data:${MIME[path.extname(file).slice(1)]};base64,${fs.readFileSync(file).toString('base64')}`; } catch { return null; }
  }

  start() { this.pruneCovers(); this.refresh(); }

  close() {
    this.closed = true;
    this.stopTimer();
    if (this.login) { this.timers.clear(this.login.timeout); this.login.server.close(); this.login.server.closeAllConnections?.(); this.login = null; }
  }
}
