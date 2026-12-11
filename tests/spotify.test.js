import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {
  parsePlayback, nextPollDelay, progressAt, backoff, retryAfterMs, formatTime, spotifyLinks, pickImage, POLL, BACKOFF,
} from '../src/shared/spotify.js';
import { SpotifyService } from '../src/services/spotify.js';
import { mockSpotify, fakeTrack, MOCK_CLIENT_ID, MOCK_IMAGE } from './spotify-mock.js';

/*
 * Faux serveur Spotify local (comptes + API + images) : aucune connexion à Spotify,
 * aucun vrai jeton. Les jetons sont des valeurs FICTIVES reconnaissables.
 */
const CLIENT_ID = MOCK_CLIENT_ID;
const IMAGE = MOCK_IMAGE;
const track = fakeTrack;

// Chiffrement factice (le vrai utilise DPAPI) : le contenu écrit n'est jamais lisible en clair.
const fakeSecure = {
  available: () => true,
  encrypt: (text) => Buffer.from(text, 'utf8').map((byte) => byte ^ 0x5a),
  decrypt: (buffer) => Buffer.from(buffer).map((byte) => byte ^ 0x5a).toString('utf8'),
};

async function freePort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function setup(options = {}) {
  const mock = await mockSpotify();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'spotify-test-'));
  const clock = { now: Date.now() };
  const timers = { pending: new Map(), next: 1,
    set(fn, delay) { const id = this.next++; this.pending.set(id, { fn, delay }); return id; },
    clear(id) { this.pending.delete(id); } };
  const redirectUri = `http://127.0.0.1:${await freePort()}/callback`;
  let offline = false;
  // Le « navigateur » suit la redirection de la fausse page d'autorisation vers le serveur local.
  const browser = async (url) => {
    const answer = await fetch(url, { redirect: 'manual' });
    const page = await fetch(answer.headers.get('location'));
    browser.last = { status: page.status, text: await page.text() };
  };
  const fetchImpl = (url, init) => {
    if (offline) return Promise.reject(new TypeError('fetch failed'));
    const target = url.startsWith('https://i.scdn.co/image/') ? `${mock.base}/image/${url.split('/').pop()}` : url;
    return fetch(target, init);
  };
  const published = [];
  const service = new SpotifyService({
    directory, clientId: () => options.clientId ?? CLIENT_ID, fetch: fetchImpl, secure: fakeSecure,
    openExternal: options.openExternal || browser, notify: (state) => published.push(state),
    accountsUrl: mock.base, apiUrl: mock.base, redirectUri, now: () => clock.now, timers,
  });
  const cleanup = async () => { service.close(); await mock.close(); fs.rmSync(directory, { recursive: true, force: true }); };
  const loginDone = async () => { for (let i = 0; i < 100 && service.login; i++) await new Promise((resolve) => setTimeout(resolve, 10)); };
  return { mock, service, directory, clock, timers, browser, published, cleanup, loginDone, setOffline: (value) => { offline = value; } };
}

async function connected(options) {
  const context = await setup(options);
  assert.equal((await context.service.startLogin()).ok, true);
  await context.loginDone();
  assert.equal(context.service.status, 'connected');
  context.service.addViewer('app');
  return context;
}

// ------------------------------------------------------------------ fonctions pures
test('Spotify : lecture des réponses (morceau, pause, rien, podcast, publicité, local)', () => {
  const playing = parsePlayback(track());
  assert.equal(playing.kind, 'track');
  assert.equal(playing.isPlaying, true);
  assert.equal(playing.title, 'Morceau fictif');
  assert.equal(playing.artists, 'Artiste A, Artiste B');
  assert.equal(playing.album, 'Album fictif');
  assert.deepEqual(playing.device, { name: 'iPhone de test', type: 'Smartphone' });
  assert.equal(playing.image, 'https://i.scdn.co/image/aaa300');
  assert.deepEqual(playing.actions, { previous: true, next: true, pause: true, resume: false });
  assert.equal(parsePlayback(track({ is_playing: false })).isPlaying, false);
  assert.deepEqual(parsePlayback(null), { kind: 'none' });
  assert.equal(parsePlayback({ is_playing: false, item: null, device: { name: 'PC' } }).kind, 'none');

  const episode = parsePlayback({ is_playing: true, progress_ms: 5, currently_playing_type: 'episode',
    item: { type: 'episode', id: '512ojhOuo1ktJprKbVcKyQ', name: 'Épisode fictif', duration_ms: 3600000, images: [], show: { name: 'Podcast fictif', publisher: 'Éditeur', images: [{ url: 'https://i.scdn.co/image/show', width: 640 }] } } });
  assert.deepEqual([episode.kind, episode.title, episode.artists, episode.album, episode.image], ['episode', 'Épisode fictif', 'Éditeur', 'Podcast fictif', 'https://i.scdn.co/image/show']);
  const ad = parsePlayback({ is_playing: true, progress_ms: 1000, currently_playing_type: 'ad', item: null });
  assert.deepEqual([ad.kind, ad.title, ad.image, ad.link], ['ad', '', null, null]);
  const local = parsePlayback(track({ item: { ...track().item, id: null, is_local: true, album: { name: 'Local', images: [] } } }));
  assert.deepEqual([local.kind, local.isLocal, local.image, local.link], ['track', true, null, null]);
  // Image hors du domaine d'images de Spotify : refusée.
  assert.equal(pickImage([{ url: 'https://exemple.test/a.jpg', width: 640 }]), null);
  assert.equal(pickImage([{ url: 'http://i.scdn.co/image/x', width: 640 }]), null);
});

test('Spotify : rythme des appels, progression estimée, attentes et liens', () => {
  assert.equal(nextPollDelay(parsePlayback(track())), POLL.playing);
  assert.equal(nextPollDelay(parsePlayback(track({ is_playing: false }))), POLL.idle);
  assert.equal(nextPollDelay({ kind: 'none' }), POLL.idle);
  // Fin du morceau dans 2 s : appel juste après la fin prévue plutôt qu'à 5 s.
  assert.equal(nextPollDelay(parsePlayback(track({ progress_ms: 198000 }))), 2000 + POLL.afterTrackEnd);
  assert.equal(nextPollDelay(parsePlayback(track({ progress_ms: 200000 }))), POLL.minimum);

  const playing = parsePlayback(track());
  assert.equal(progressAt(playing, 1000, 4500), 64500);
  assert.equal(progressAt(playing, 0, 10_000_000), 200000, 'jamais au-delà de la durée');
  assert.equal(progressAt({ ...playing, isPlaying: false }, 0, 50000), 61000, 'figée en pause');

  assert.deepEqual([1, 2, 3, 6, 9].map((n) => backoff(n, BACKOFF.rateLimit)), [30000, 60000, 120000, 600000, 600000]);
  assert.deepEqual([1, 2, 3, 4].map((n) => backoff(n, BACKOFF.network)), [15000, 30000, 60000, 120000]);
  assert.equal(retryAfterMs('7'), 7000);
  assert.equal(retryAfterMs('999999'), BACKOFF.retryAfterMax);
  assert.equal(retryAfterMs(new Date(60_000).toUTCString(), 0), 60000);
  assert.equal(retryAfterMs(null), null);
  assert.equal(retryAfterMs('n’importe quoi'), null);

  assert.deepEqual([formatTime(0), formatTime(61000), formatTime(3725000)], ['0:00', '1:01', '1:02:05']);
  assert.deepEqual(spotifyLinks({ type: 'track', id: '4uLU6hMCjMI75M1A2tKUQC' }),
    { app: 'spotify:track:4uLU6hMCjMI75M1A2tKUQC', web: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC' });
  assert.equal(spotifyLinks({ type: 'track', id: '../../x' }), null);
  assert.equal(spotifyLinks({ type: 'artist', id: '4uLU6hMCjMI75M1A2tKUQC' }), null);
});

// ------------------------------------------------------------------ connexion et jetons
test('Spotify : connexion PKCE, state vérifié, jeton chiffré, serveur local arrêté', async () => {
  const context = await setup();
  try {
    const { service, mock, directory } = context;
    assert.equal(service.snapshot().status, 'disconnected');
    assert.equal((await service.startLogin()).ok, true);
    await context.loginDone();
    assert.equal(context.published[0].status, 'connecting', 'état « connexion en cours » affiché pendant la connexion');
    assert.equal(service.status, 'connected');
    assert.equal(mock.lastAuthorize.code_challenge_method, 'S256');
    assert.equal(mock.lastAuthorize.response_type, 'code');
    assert.equal(mock.lastAuthorize.client_id, CLIENT_ID);
    assert.equal(mock.lastAuthorize.scope, 'user-read-currently-playing user-read-playback-state user-modify-playback-state');
    assert.ok(!('client_secret' in mock.lastAuthorize));
    assert.match(context.browser.last.text, /connecté à Spotify/);
    // Jeton d'actualisation stocké chiffré, jamais en clair.
    const raw = fs.readFileSync(path.join(directory, 'spotify-token.dat'));
    assert.equal(raw.includes(Buffer.from('fake-refresh-1')), false);
    assert.equal(raw.includes(Buffer.from('fake-access')), false);
    // Serveur local fermé dès la fin de la connexion.
    const port = new URL(service.redirectUri).port;
    await assert.rejects(fetch(`http://127.0.0.1:${port}/callback`));
    // Rien de secret dans l'état diffusé.
    const shown = JSON.stringify([service.snapshot(), context.published]);
    assert.equal(/fake-(access|refresh)|code-fictif/.test(shown), false);
    assert.equal(service.snapshot().canControl, true);

    // Relancement : la connexion est retrouvée depuis le fichier chiffré.
    const again = new SpotifyService({ directory, clientId: () => CLIENT_ID, fetch, secure: fakeSecure, openExternal: () => {} });
    assert.equal(again.status, 'connected');
    // Autre Client ID : l'ancien jeton n'est pas utilisé.
    const other = new SpotifyService({ directory, clientId: () => 'ffffffffffffffffffffffffffffffff', fetch, secure: fakeSecure, openExternal: () => {} });
    assert.equal(other.status, 'disconnected');
  } finally { await context.cleanup(); }
});

test('Spotify : state incorrect refusé, refus de l’utilisateur, Client ID manquant, port occupé', async () => {
  const bad = await setup();
  try {
    bad.mock.authorizeMode = 'bad-state';
    await bad.service.startLogin();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(bad.browser.last.status, 400);
    assert.equal(bad.service.status, 'connecting', 'la connexion légitime continue d’attendre');
    assert.equal(bad.mock.tokens, 0, 'aucun échange de code avec un state inconnu');
    bad.service.cancelLogin();
    assert.equal(bad.service.status, 'disconnected');
  } finally { await bad.cleanup(); }

  const denied = await setup();
  try {
    denied.mock.authorizeMode = 'deny';
    await denied.service.startLogin();
    await denied.loginDone();
    assert.equal(denied.service.status, 'disconnected');
    assert.match(denied.service.snapshot().message, /refusée/);
  } finally { await denied.cleanup(); }

  const missing = await setup({ clientId: '' });
  try {
    const result = await missing.service.startLogin();
    assert.equal(result.ok, false);
    assert.match(result.error, /Client ID/);
    assert.equal(missing.service.snapshot().configured, false);
  } finally { await missing.cleanup(); }

  const busy = await setup();
  const blocker = http.createServer();
  try {
    await new Promise((resolve) => blocker.listen(Number(new URL(busy.service.redirectUri).port), '127.0.0.1', resolve));
    const result = await busy.service.startLogin();
    assert.equal(result.ok, false);
    assert.match(result.error, /déjà utilisé/);
  } finally { blocker.close(); await busy.cleanup(); }
});

// ------------------------------------------------------------------ lecture en cours
test('Spotify : lecture, pause, rien ne joue, podcast et publicité', async () => {
  const context = await connected();
  try {
    const { service, mock } = context;
    mock.player = [{ status: 200, body: track() }];
    await service.poll();
    let state = service.snapshot();
    assert.deepEqual([state.playback.kind, state.playback.isPlaying, state.playback.title, state.problem], ['track', true, 'Morceau fictif', null]);
    assert.equal(service.nextDelay, POLL.playing);
    assert.equal(state.playback.image, undefined, 'l’adresse de l’image n’est pas diffusée aux pages');

    mock.player = [{ status: 200, body: track({ is_playing: false }) }];
    await service.poll();
    assert.equal(service.snapshot().playback.isPlaying, false);
    assert.equal(service.nextDelay, POLL.idle);

    mock.player = [{ status: 204 }];
    await service.poll();
    assert.equal(service.snapshot().playback.kind, 'none');
    assert.equal(service.nextDelay, POLL.idle);

    mock.player = [{ status: 200, body: { is_playing: true, progress_ms: 3000, currently_playing_type: 'ad', item: null } }];
    await service.poll();
    assert.equal(service.snapshot().playback.kind, 'ad');

    // Changement d'appareil : l'appareil affiché suit la réponse.
    mock.player = [{ status: 200, body: track({ device: { name: 'PC de bureau', type: 'Computer' } }) }];
    await service.poll();
    assert.equal(service.snapshot().playback.device.name, 'PC de bureau');
  } finally { await context.cleanup(); }
});

test('Spotify : jeton expiré renouvelé automatiquement, un seul renouvellement pour des appels simultanés', async () => {
  const context = await connected();
  try {
    const { service, mock } = context;
    mock.refresh = 'rotate';
    // Le serveur n'accepte plus que le jeton suivant : 401, renouvellement, nouvel essai.
    mock.player = [{ status: 200, body: track(), expectToken: 'fake-access-2' }];
    await service.poll();
    assert.equal(mock.refreshes, 1);
    assert.equal(service.snapshot().playback.title, 'Morceau fictif');
    assert.equal(service.status, 'connected');
    // Nouveau jeton d'actualisation enregistré (chiffré).
    const stored = JSON.parse(fakeSecure.decrypt(fs.readFileSync(path.join(context.directory, 'spotify-token.dat'))));
    assert.equal(stored.refreshToken, 'fake-refresh-2');

    // Jeton proche de l'expiration : renouvelé avant l'appel, une seule fois pour trois appels.
    context.clock.now += 3600 * 1000;
    mock.player = [{ status: 200, body: track() }];
    await Promise.all([service.accessToken(), service.accessToken(), service.accessToken()]);
    assert.equal(mock.refreshes, 2);
  } finally { await context.cleanup(); }
});

test('Spotify : accès révoqué → état « se reconnecter », jetons effacés', async () => {
  const context = await connected();
  try {
    const { service, mock, directory } = context;
    mock.refresh = 'invalid_grant';
    mock.player = [{ status: 401, body: { error: { status: 401 } } }];
    await service.poll();
    const state = service.snapshot();
    assert.equal(state.status, 'reconnect');
    assert.match(state.message, /expiré ou a été révoquée/);
    assert.equal(fs.existsSync(path.join(directory, 'spotify-token.dat')), false);
    assert.equal(context.timers.pending.size, 0, 'plus aucun appel programmé');
    assert.equal(JSON.stringify(context.published).includes('fake-'), false);
  } finally { await context.cleanup(); }
});

test('Spotify : 429 (Retry-After, attente croissante, quota), erreurs serveur et 403', async () => {
  const context = await connected();
  try {
    const { service, mock } = context;
    mock.player = [{ status: 429, body: { error: { status: 429 } }, headers: { 'Retry-After': '7' } }];
    await service.poll();
    assert.equal(service.nextDelay, 7000);
    assert.equal(service.snapshot().problem, 'rate');
    mock.player = [{ status: 429, body: { error: { status: 429 } } }];
    await service.poll();
    assert.equal(service.nextDelay, 60000, 'sans Retry-After : attente croissante');
    await service.poll();
    assert.equal(service.nextDelay, 120000);
    mock.player = [{ status: 429, body: { error: { status: 429, message: 'Too many requests', reason: 'QUOTA_EXCEEDED' } } }];
    await service.poll();
    assert.equal(service.nextDelay, BACKOFF.quota);
    assert.equal(service.snapshot().problem, 'quota');
    // Un affichage qui revient pendant l'attente ne provoque pas d'appel anticipé.
    service.stopTimer();
    service.refresh();
    assert.equal(service.nextDelay, BACKOFF.quota);
    // Une commande est refusée sans appel pendant l'attente.
    assert.equal((await service.command('pause')).ok, false);
    assert.equal(mock.commands.length, 0);

    mock.player = [{ status: 503, body: { error: { status: 503 } } }];
    await service.poll();
    assert.equal(service.snapshot().problem, 'server');
    mock.player = [{ status: 403, body: { error: { status: 403 } } }];
    await service.poll();
    assert.equal(service.snapshot().problem, 'forbidden');
    mock.player = [{ status: 200, body: track() }];
    await service.poll();
    assert.equal(service.snapshot().problem, null);
    assert.equal(service.nextDelay, POLL.playing);
  } finally { await context.cleanup(); }
});

test('Spotify : réseau absent puis retour, reprise immédiate au réveil du PC', async () => {
  const context = await connected();
  try {
    const { service, mock } = context;
    mock.player = [{ status: 200, body: track() }];
    context.setOffline(true);
    await service.poll();
    assert.equal(service.snapshot().problem, 'offline');
    assert.match(service.snapshot().message, /Hors ligne/);
    assert.equal(service.nextDelay, 15000);
    await service.poll();
    assert.equal(service.nextDelay, 30000);
    // Veille puis réveil : appel immédiat au lieu d'attendre.
    service.setSystemActive(false);
    assert.equal(context.timers.pending.size, 0);
    context.setOffline(false);
    service.setSystemActive(true);
    assert.equal(service.nextDelay, 0);
    await service.poll();
    assert.equal(service.snapshot().problem, null);
    assert.equal(service.snapshot().playback.title, 'Morceau fictif');
  } finally { await context.cleanup(); }
});

test('Spotify : une seule boucle d’appels, quel que soit le nombre d’affichages', async () => {
  const context = await connected();
  try {
    const { service, timers } = context;
    const visible = new Set(['app', 'desktop', 'third']);
    service.isViewerVisible = (viewer) => visible.has(viewer);
    service.addViewer('desktop');
    service.addViewer('third');
    assert.equal(timers.pending.size, 1, 'une seule minuterie');
    // Appels simultanés : le deuxième est ignoré tant que le premier est en cours.
    context.mock.player = [{ status: 200, body: track() }];
    await Promise.all([service.poll(), service.poll(), service.poll()]);
    assert.equal(context.mock.playerCalls, 1);
    assert.equal(timers.pending.size, 1);
    // Plus aucun affichage visible (fenêtre réduite, widget masqué) : aucun appel programmé.
    visible.clear();
    service.refresh();
    assert.equal(timers.pending.size, 0);
    visible.add('desktop');
    service.refresh();
    assert.equal(timers.pending.size, 1);
    service.removeViewer('app');
    service.removeViewer('desktop');
    service.removeViewer('third');
    assert.equal(timers.pending.size, 0);
    // Session Windows verrouillée : aucun appel.
    service.addViewer('app');
    visible.add('app');
    service.setSystemActive(false);
    assert.equal(timers.pending.size, 0);
  } finally { await context.cleanup(); }
});

test('Spotify : commandes précédent, lecture, pause, suivant', async () => {
  const context = await connected();
  try {
    const { service, mock } = context;
    mock.player = [{ status: 200, body: track() }];
    await service.poll();
    assert.equal((await service.command('pause')).ok, true);
    assert.equal(service.snapshot().playback.isPlaying, false, 'affichage immédiat de la pause');
    assert.equal(service.nextDelay, POLL.afterCommand, 'vérification rapide auprès de Spotify');
    assert.equal((await service.command('play')).ok, true);
    assert.equal((await service.command('next')).ok, true);
    assert.equal((await service.command('previous')).ok, true);
    assert.deepEqual(mock.commands, ['PUT /v1/me/player/pause', 'PUT /v1/me/player/play', 'POST /v1/me/player/next', 'POST /v1/me/player/previous']);
    mock.commandStatus = 404;
    const result = await service.command('next');
    assert.equal(result.ok, false);
    assert.match(result.error, /Aucun appareil/);
    assert.equal((await service.command('shuffle')).ok, false);
    // Droit de commande absent (ancienne connexion) : rien n'est envoyé.
    service.scope = ['user-read-playback-state'];
    assert.match((await service.command('play')).error, /Reconnectez-vous/);
  } finally { await context.cleanup(); }
});

test('Spotify : pochettes en cache limité, dernière pochette seulement, déconnexion propre', async () => {
  const context = await connected();
  try {
    const { service, mock, directory } = context;
    mock.player = [{ status: 200, body: track() }];
    await service.poll();
    for (let i = 0; i < 50 && !service.coverKey; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    const key = service.snapshot().coverKey;
    assert.match(key, /^[0-9a-f]{32}$/);
    assert.match(service.cover(key), /^data:image\/png;base64,/);
    assert.equal(service.cover('../settings'), null);
    // Même pochette : pas de nouveau téléchargement.
    await service.poll();
    assert.equal(mock.images, 1);

    // Nettoyage : 50 images au plus, celles de plus de 30 jours retirées.
    const cache = path.join(directory, 'spotify-cache');
    for (let i = 0; i < 60; i++) {
      const file = path.join(cache, `${String(i).padStart(32, '0')}.jpg`);
      fs.writeFileSync(file, IMAGE);
      const time = new Date(context.clock.now - (i < 5 ? 40 : 1) * 24 * 3600 * 1000 - i * 1000);
      fs.utimesSync(file, time, time);
    }
    service.pruneCovers();
    assert.equal(fs.readdirSync(cache).length, 50);

    // Déconnexion : jeton et pochettes supprimés, plus d'appel programmé.
    assert.equal(service.logout().ok, true);
    assert.equal(fs.existsSync(path.join(directory, 'spotify-token.dat')), false);
    assert.equal(fs.existsSync(cache), false);
    assert.equal(service.snapshot().status, 'disconnected');
    assert.equal(context.timers.pending.size, 0);
  } finally { await context.cleanup(); }
});
