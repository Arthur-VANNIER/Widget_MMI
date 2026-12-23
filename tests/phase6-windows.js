import { spotifyTestHooks } from '../src/main/main.js';
import { app, BrowserWindow, session } from 'electron';
import { defaultSettings } from '../src/shared/settings.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/*
 * Scénario réel de la phase 6 : widget Spotify dans l'application et sur le bureau.
 * Toutes les réponses de Spotify viennent d'un FAUX serveur local (tests/spotify-mock.js),
 * démarré par scripts/test-phase6.js. Aucun vrai compte, aucun vrai jeton, aucun appel à Spotify.
 * Le navigateur n'est jamais ouvert : l'adresse de connexion est suivie par le test.
 */
// Test seulement : session Windows verrouillée = fenêtres jugées « cachées » par Chromium, clics simulés ignorés.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
// Test seulement : pas de ralentissement des pages en arrière-plan (sinon la barre de progression se fige).
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
const output = path.resolve('tests/results');
const profile = path.resolve('data/test-profile');
const tokenFile = path.join(profile, 'spotify-token.dat');
const cacheDirectory = path.join(profile, 'spotify-cache');
const restore = process.argv.includes('--restore');
const mockUrl = process.env.WIDGET_WINDOWS_SPOTIFY_MOCK;
const checks = [];
const errors = [];
let allowCspError = false;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let main;
const card = '[data-widget=spotify]';
const evaluate = (code, win = main) => win.webContents.executeJavaScript(code, true);
async function waitFor(test, timeout = 12000) {
  const until = Date.now() + timeout;
  let last;
  while (Date.now() < until) {
    try { if (await test()) return; } catch (error) { last = error; }
    await delay(100);
  }
  throw new Error('Délai dépassé : ' + String(test) + (last ? ' / ' + last.message : ''));
}
const pass = (label) => checks.push(label);
const findDesktop = () => BrowserWindow.getAllWindows().find((win) => win !== main && !win.isDestroyed() && win.getTitle() === 'Spotify');
const settingsNow = () => evaluate('window.widgetsApi.getSettings().then(r => r.value)');
const watchError = (win) => win.webContents.on('console-message', (event) => {
  if (event.level !== 'error') return;
  if (allowCspError && /Refused to connect|Failed to fetch/.test(event.message)) return;
  errors.push(event.message);
});
const mock = async (patch) => (await fetch(`${mockUrl}/__mock`, patch ? { method: 'POST', body: JSON.stringify(patch) } : undefined)).json();
const text = (selector, win = main) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`, win);

async function reload() {
  await new Promise((resolve) => { main.webContents.once('did-finish-load', resolve); main.webContents.reload(); });
  await waitFor(() => evaluate('document.querySelector("#save-status").textContent.startsWith("Paramètres enregistrés")'));
}
async function saveSettings(patch) {
  const next = { ...(await settingsNow()), ...patch };
  const result = await evaluate(`window.widgetsApi.saveSettings(${JSON.stringify(next)})`);
  assert.equal(result.ok, true, result.error);
  return result.value;
}
async function click(selector, win = main) {
  win.focus();
  win.webContents.focus();
  const point = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`, win);
  win.webContents.sendInputEvent({ type: 'mouseMove', ...point });
  win.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
  await delay(150);
}
async function capture(name, win = main, selector = null) {
  let rect;
  if (selector) rect = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`, win);
  const image = await win.webContents.capturePage(rect);
  fs.writeFileSync(path.join(output, name), image.toPNG());
}
// « Navigateur » du test : suit la page d'autorisation du faux serveur jusqu'au serveur local de rappel.
async function browse(url) {
  assert.ok(url.startsWith(`${mockUrl}/authorize?`), 'connexion vers le serveur de comptes configuré');
  const answer = await fetch(url, { redirect: 'manual' });
  const page = await fetch(answer.headers.get('location'));
  return page.status;
}
async function connect(buttonSelector) {
  const before = spotifyTestHooks.opened.length;
  await click(buttonSelector);
  await waitFor(() => spotifyTestHooks.opened.length > before);
  const url = spotifyTestHooks.opened.at(-1);
  await waitFor(async () => (await text(`${card} .spotify-panel strong`)) === 'Connexion en cours');
  assert.equal(await browse(url), 200);
  return new URL(url);
}
const scale = (win = main) => evaluate(`(() => { const m = new DOMMatrix(getComputedStyle(document.querySelector('.spotify-fill')).transform); return m.a; })()`, win);
const LONG = {
  name: 'Titre de morceau extrêmement long pour vérifier la troncature propre dans le widget Spotify',
  artists: [{ name: 'Premier artiste au nom particulièrement long' }, { name: 'Deuxième artiste invité' }],
  album: 'Album fictif au titre très long, édition spéciale remastérisée',
};
const longTrack = (over = {}) => ({
  is_playing: true, progress_ms: 61000, currently_playing_type: 'track',
  device: { id: 'd1', name: 'iPhone de test', type: 'Smartphone', is_active: true },
  actions: { disallows: { resuming: true } },
  item: { type: 'track', id: '4uLU6hMCjMI75M1A2tKUQC', name: LONG.name, duration_ms: 200000, is_local: false, artists: LONG.artists,
    album: { name: LONG.album, images: [{ url: 'https://i.scdn.co/image/aaa300', width: 300 }] } },
  ...over,
});

// ---------------------------------------------------------------------------------------------
async function setup() {
  const settings = defaultSettings();
  settings.spotifyClientId = '0123456789abcdef0123456789abcdef'; // Client ID fictif : la version publique n'en fournit aucun
  for (const id of Object.keys(settings.widgets)) settings.widgets[id] = ['spotify', 'notes'].includes(id);
  settings.layout.spotify = { x: 0, y: 0, width: 360, height: 240, order: 0, locked: false };
  settings.layout.notes = { x: 380, y: 0, width: 360, height: 420, order: 1, locked: false };
  await evaluate(`window.widgetsApi.saveSettings(${JSON.stringify(settings)})`);
  // Un passage précédent interrompu peut avoir laissé le widget sur le bureau : départ toujours sans lui.
  if (findDesktop()) {
    assert.equal((await evaluate('window.widgetsApi.toggleDesktop("spotify")')).visible, false);
    await waitFor(() => !findDesktop());
  }
  await reload();
}

async function networkIsolation() {
  allowCspError = true;
  assert.equal(await evaluate(`fetch('https://api.spotify.com/v1/me').then(() => 'ouvert', () => 'bloqué')`), 'bloqué');
  allowCspError = false;
  const blocked = (promise) => promise.then(() => 'ouvert', () => 'bloqué');
  assert.equal(await blocked(session.fromPartition('spotify').fetch('https://example.com/')), 'bloqué');
  assert.equal(await blocked(session.fromPartition('spotify').fetch('http://api.spotify.com/')), 'bloqué', 'HTTP non chiffré refusé');
  assert.equal(await blocked(session.defaultSession.fetch('https://api.spotify.com/')), 'bloqué');
  pass('Réseau : pages sans accès Internet ; session Spotify limitée à HTTPS vers les domaines Spotify (autres domaines bloqués avant toute connexion)');
}

async function firstRun() {
  await waitFor(() => evaluate(`Boolean(document.querySelector('${card} .spotify-connect'))`));
  assert.equal(await text(`${card} .spotify-panel strong`), 'Non connecté');
  assert.equal(await evaluate(`document.querySelector('${card} .spotify-connect').disabled`), false, 'Client ID renseigné : connexion possible tout de suite');
  await waitFor(() => evaluate(`[...document.querySelectorAll('${card} .spotify-logo img')].some((i) => i.complete && i.naturalWidth > 0 && getComputedStyle(i).display !== 'none' && Math.round(i.getBoundingClientRect().width) === 70)`));
  pass('Non connecté : message clair, bouton « Se connecter à Spotify » actif, logo officiel affiché (70 px)');
  await capture('phase6-non-connecte.png', main, card);

  await mock({ player: [{ status: 200, body: longTrack() }], reset: true });
  const url = await connect(`${card} .spotify-connect`);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('scope'), 'user-read-currently-playing user-read-playback-state user-modify-playback-state');
  assert.equal(url.searchParams.get('client_id'), '0123456789abcdef0123456789abcdef');
  assert.ok(url.searchParams.get('state')?.length >= 40);
  assert.equal(url.searchParams.has('client_secret'), false);
  await waitFor(async () => (await text(`${card} .spotify-title`)) === LONG.name);
  const raw = fs.readFileSync(tokenFile);
  assert.equal(raw.includes(Buffer.from('fake-refresh')) || raw.includes(Buffer.from('fake-access')), false);
  pass('Connexion PKCE (S256, state aléatoire, sans secret) ; serveur local de rappel ; jeton chiffré par Windows (DPAPI), jamais en clair');
}

async function display() {
  const info = await evaluate(`(() => {
    const q = (s) => document.querySelector('${card} ' + s);
    const t = q('.spotify-title');
    return { title: t.textContent, tip: t.title, cut: t.scrollWidth > t.clientWidth, artist: q('.spotify-artist').textContent, artistCut: q('.spotify-artist').scrollWidth > q('.spotify-artist').clientWidth,
      album: q('.spotify-album').textContent, state: q('.spotify-state').textContent, elapsed: q('.spotify-elapsed').textContent, total: q('.spotify-total').textContent,
      overflow: q('.spotify-now').scrollWidth > q('.spotify-now').clientWidth + 1 || document.querySelector('${card}').scrollWidth > document.querySelector('${card}').clientWidth + 1,
      toolbar: document.querySelector('${card} .card-toolbar').getBoundingClientRect().height };
  })()`);
  assert.equal(info.title, LONG.name, 'texte complet conservé');
  assert.ok(info.tip.startsWith(LONG.name), 'texte complet au survol');
  assert.equal(info.cut, true);
  assert.equal(info.artist, 'Premier artiste au nom particulièrement long, Deuxième artiste invité');
  assert.equal(info.artistCut, true);
  assert.equal(info.album, LONG.album);
  assert.equal(info.state, 'Lecture · iPhone de test');
  assert.match(info.elapsed, /^1:0\d$/);
  assert.equal(info.total, '3:20');
  assert.equal(info.overflow, false, 'aucun débordement horizontal');
  assert.equal(info.toolbar, 54, 'barre de la carte intacte');
  pass('Lecture en cours : titre, artistes, album, appareil, état « Lecture », temps écoulé et durée ; textes longs tronqués proprement, texte complet au survol');
  await waitFor(() => evaluate(`document.querySelector('${card} .spotify-cover img')?.src.startsWith('data:image/png') && document.querySelector('${card} .spotify-cover img').naturalWidth > 0`));
  assert.equal(await evaluate(`document.querySelector('${card} .spotify-cover').getAttribute('aria-label')`), `Ouvrir « ${LONG.name} » dans Spotify`);
  pass('Pochette téléchargée par le service, mise en cache et affichée sans appel réseau depuis la page');
  await click(`${card} .spotify-cover`);
  await waitFor(() => /^(spotify:track:|https:\/\/open\.spotify\.com\/track\/)4uLU6hMCjMI75M1A2tKUQC$/.test(spotifyTestHooks.opened.at(-1)));
  pass('Clic sur la pochette : ouverture du morceau dans Spotify (application si installée, sinon page web) ; rien n’est réellement ouvert pendant le test');

  // Progression fluide entre deux réponses, puis recalage sur la valeur réelle.
  const a = await scale();
  const elapsedA = await text(`${card} .spotify-elapsed`);
  await delay(1600);
  const b = await scale();
  assert.ok(b > a, `la barre avance seule (${a} → ${b})`);
  assert.notEqual(await text(`${card} .spotify-elapsed`), elapsedA);
  await mock({ player: [{ status: 200, body: longTrack({ progress_ms: 10000 }) }] });
  await waitFor(async () => /^0:1\d$/.test(await text(`${card} .spotify-elapsed`)), 8000);
  assert.ok((await scale()) < a, 'recalée en arrière après un retour dans le morceau');
  pass('Barre de progression fluide entre deux appels, puis recalée sur la position réelle');
}

async function pauseAndControls() {
  await mock({ player: [{ status: 200, body: longTrack({ is_playing: false, progress_ms: 30000, actions: { disallows: { pausing: true } } }) }] });
  await waitFor(async () => (await text(`${card} .spotify-state`)) === 'En pause · iPhone de test', 8000);
  const a = await scale();
  await delay(1300);
  assert.equal(await scale(), a, 'barre figée en pause');
  assert.equal(await evaluate(`document.querySelector('${card} .spotify-control.is-main').getAttribute('aria-label')`), 'Lecture');
  pass('Pause : état « En pause », barre figée, bouton « Lecture »');
  await mock({ reset: true, player: [{ status: 200, body: longTrack({ is_playing: false, progress_ms: 30000, actions: { disallows: { pausing: true } } }) }] });
  await click(`${card} .spotify-control.is-main`);
  await waitFor(async () => (await mock()).commands.includes('PUT /v1/me/player/play'));
  await waitFor(async () => (await text(`${card} .spotify-state`)) === 'Lecture · iPhone de test');
  await mock({ player: [{ status: 200, body: longTrack() }] });
  await click(`${card} .spotify-control[aria-label="Morceau suivant"]`);
  await click(`${card} .spotify-control[aria-label="Morceau précédent"]`);
  await waitFor(async () => { const { commands } = await mock(); return commands.includes('POST /v1/me/player/next') && commands.includes('POST /v1/me/player/previous'); });
  pass('Commandes précédent, lecture/pause et suivant envoyées à Spotify ; affichage mis à jour aussitôt');
  await mock({ commandStatus: 404 });
  await click(`${card} .spotify-control[aria-label="Morceau suivant"]`);
  await waitFor(async () => /Aucun appareil Spotify actif/.test(await text(`${card} .spotify-message`)));
  await mock({ commandStatus: 204 });
  pass('Commande sans appareil actif : message discret dans le widget, sans fenêtre');
}

async function desktopAndSingleLoop() {
  assert.equal((await evaluate('window.widgetsApi.toggleDesktop("spotify")')).visible, true);
  await waitFor(() => Boolean(findDesktop()));
  const desk = findDesktop();
  watchError(desk);
  await waitFor(async () => (await text('.spotify-title', desk)) === LONG.name);
  await waitFor(() => evaluate('document.querySelector(".spotify-cover img")?.naturalWidth > 0', desk));
  pass('Bureau Windows : même lecture en cours que dans l’application (titre, pochette)');
  await mock({ player: [{ status: 200, body: longTrack({ is_playing: false, progress_ms: 90000, actions: { disallows: { pausing: true } } }) }] });
  await waitFor(async () => (await text('.spotify-state', desk)) === 'En pause · iPhone de test' && (await text(`${card} .spotify-state`)) === 'En pause · iPhone de test', 25000);
  await mock({ player: [{ status: 200, body: longTrack() }] });
  await waitFor(async () => (await text('.spotify-state', desk)) === 'Lecture · iPhone de test' && (await text(`${card} .spotify-state`)) === 'Lecture · iPhone de test', 25000);
  pass('Synchronisation : pause et reprise visibles en même temps dans l’application et sur le bureau');

  await mock({ reset: true });
  await delay(11500);
  const { playerCalls, playerTimes } = await mock();
  const gaps = playerTimes.slice(1).map((time, index) => time - playerTimes[index]);
  assert.ok(playerCalls >= 2 && playerCalls <= 3, `appels en 11,5 s : ${playerCalls}`);
  assert.ok(gaps.every((gap) => gap >= 4000), `écarts : ${gaps.join(', ')}`);
  checks.push(`Une seule boucle d’appels pour deux affichages : ${playerCalls} appels en 11,5 s, écarts ${gaps.map((gap) => (gap / 1000).toFixed(1)).join(' s, ')} s`);
  await capture('phase6-bureau-clair.png', desk);
  return desk;
}

async function hiddenStopsCalls(desk) {
  desk.close();
  await waitFor(() => !findDesktop());
  main.minimize();
  await delay(600);
  await mock({ reset: true });
  await delay(7000);
  assert.equal((await mock()).playerCalls, 0);
  main.restore();
  main.focus();
  await waitFor(async () => (await mock()).playerCalls > 0, 4000);
  pass('Aucun appel quand aucun affichage n’est visible (fenêtre réduite, pas de widget sur le bureau) ; reprise immédiate au retour');
}

async function states() {
  await mock({ player: [{ status: 204 }] });
  await waitFor(async () => (await text(`${card} .spotify-panel strong`)) === 'Rien ne joue', 8000);
  pass('Rien ne joue (réponse 204) : état clair');
  await mock({ player: [{ status: 200, body: { is_playing: true, progress_ms: 120000, currently_playing_type: 'episode', device: { name: 'PC de bureau', type: 'Computer' },
    item: { type: 'episode', id: '512ojhOuo1ktJprKbVcKyQ', name: 'Épisode fictif', duration_ms: 3600000, images: [], show: { name: 'Podcast fictif', publisher: 'Éditeur fictif', images: [{ url: 'https://i.scdn.co/image/show640', width: 640 }] } } } }] });
  await waitFor(async () => (await text(`${card} .spotify-title`)) === 'Épisode fictif', 25000);
  assert.equal(await text(`${card} .spotify-artist`), 'Éditeur fictif');
  assert.equal(await text(`${card} .spotify-state`), 'Lecture · PC de bureau');
  assert.equal(await text(`${card} .spotify-total`), '1:00:00');
  pass('Podcast : titre de l’épisode, éditeur, émission ; changement d’appareil affiché (PC de bureau)');
  await mock({ player: [{ status: 200, body: { is_playing: true, progress_ms: 3000, currently_playing_type: 'ad', item: null, device: { name: 'PC de bureau' } } }] });
  await waitFor(async () => (await text(`${card} .spotify-title`)) === 'Publicité', 25000);
  assert.equal(await evaluate(`document.querySelector('${card} .spotify-cover').tagName`), 'DIV', 'pas de lien pour une publicité');
  assert.equal(await evaluate(`Boolean(document.querySelector('${card} .spotify-cover-empty'))`), true);
  pass('Publicité : libellé « Publicité », emplacement de pochette vide, aucun lien');
  // Changement rapide de morceau : le dernier morceau s'affiche avec sa pochette.
  await mock({ player: [{ status: 200, body: longTrack({ progress_ms: 199500 }) }, { status: 200, body: longTrack({ progress_ms: 1000, item: { ...longTrack().item, id: '3n3Ppam7vgaVa1iaRUc9Lp', name: 'Morceau suivant fictif', album: { name: 'Autre album', images: [{ url: 'https://i.scdn.co/image/bbb300', width: 300 }] } } }) }] });
  await waitFor(async () => (await text(`${card} .spotify-title`)) === 'Morceau suivant fictif', 25000);
  await waitFor(() => evaluate(`document.querySelector('${card} .spotify-cover img')?.naturalWidth > 0`));
  pass('Fin de morceau : appel juste après la fin prévue, morceau suivant et sa pochette affichés');
}

async function failures() {
  await mock({ reset: true, player: [{ status: 429, body: { error: { status: 429 } }, headers: { 'Retry-After': '3' } }, { status: 200, body: longTrack() }] });
  await waitFor(async () => /patienter/.test(await text(`${card} .spotify-message`) || ''), 25000);
  await waitFor(async () => (await mock()).playerCalls >= 2, 10000);
  const { playerTimes } = await mock();
  assert.ok(playerTimes[1] - playerTimes[0] >= 2900, `attente après 429 : ${playerTimes[1] - playerTimes[0]} ms`);
  await waitFor(async () => (await text(`${card} .spotify-message`)) === '');
  pass(`Erreur 429 : message discret, attente du Retry-After (${((playerTimes[1] - playerTimes[0]) / 1000).toFixed(1)} s) avant le prochain appel`);

  await mock({ down: true });
  await waitFor(async () => /Hors ligne/.test(await text(`${card} .spotify-message`) || ''), 12000);
  assert.equal(await text(`${card} .spotify-title`), LONG.name, 'dernière lecture connue gardée');
  await mock({ down: false });
  await waitFor(async () => (await text(`${card} .spotify-message`)) === '', 25000);
  pass('Réseau coupé : « Hors ligne » discret, dernière lecture gardée ; retour automatique quand le réseau revient');

  await mock({ refresh: 'rotate', player: [{ status: 200, body: longTrack(), expectToken: 'fake-access-2' }] });
  const before = (await mock()).refreshes;
  await waitFor(async () => (await mock()).refreshes > before, 15000);
  await delay(500);
  assert.equal(await text(`${card} .spotify-message`), '');
  assert.equal(await text(`${card} .spotify-title`), LONG.name);
  pass('Jeton expiré : renouvelé automatiquement, sans action ni message');

  await mock({ refresh: 'invalid_grant', player: [{ status: 401, body: { error: { status: 401 } } }] });
  await waitFor(async () => (await text(`${card} .spotify-panel strong`)) === 'Connexion à renouveler', 15000);
  assert.match(await text(`${card} .spotify-panel p`), /expiré ou a été révoquée/);
  assert.equal(fs.existsSync(tokenFile), false);
  pass('Accès révoqué : état « Connexion à renouveler », jeton effacé, bouton « Se reconnecter »');
  await mock({ refresh: 'ok', player: [{ status: 200, body: longTrack() }] });
  await connect(`${card} .spotify-connect`);
  await waitFor(async () => (await text(`${card} .spotify-title`)) === LONG.name);
  pass('Reconnexion depuis le widget');
}

async function themesAndSizes() {
  await capture('phase6-carte-clair.png', main, card);
  await saveSettings({ theme: 'dark' });
  await waitFor(() => evaluate(`getComputedStyle(document.querySelector('${card} .spotify-logo-dark')).display === 'block' && getComputedStyle(document.querySelector('${card} .spotify-logo-light')).display === 'none'`));
  await delay(300);
  await capture('phase6-carte-sombre.png', main, card);
  pass('Thème sombre : logo blanc officiel ; thème clair : logo noir (captures)');

  await saveSettings({ layout: { ...(await settingsNow()).layout, spotify: { x: 0, y: 0, width: 330, height: 210, order: 0, locked: false } } });
  await reload();
  await waitFor(async () => (await text(`${card} .spotify-title`)) === LONG.name);
  await delay(400);
  const fit = await evaluate(`(() => {
    const body = document.querySelector('${card} .spotify-card');
    const box = body.getBoundingClientRect();
    const inside = (s) => { const r = document.querySelector('${card} ' + s).getBoundingClientRect(); return r.width > 0 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.left >= box.left - 1 && r.right <= box.right + 1; };
    return { card: [document.querySelector('${card}').offsetWidth, document.querySelector('${card}').offsetHeight], overflow: body.scrollHeight > body.clientHeight + 1,
      parts: ['.spotify-cover', '.spotify-title', '.spotify-progress', '.spotify-control.is-main', '.spotify-control[aria-label="Morceau suivant"]', '.spotify-logo'].map(inside) };
  })()`);
  assert.deepEqual(fit.card, [330, 210]);
  assert.equal(fit.overflow, false, 'rien ne déborde à la taille minimale');
  assert.deepEqual(fit.parts, [true, true, true, true, true, true]);
  await capture('phase6-carte-minimum-sombre.png', main, card);
  pass('Taille minimale 330 × 210 : pochette, titre, progression, commandes et logo visibles, sans débordement');

  await saveSettings({ theme: 'light', layout: { ...(await settingsNow()).layout, spotify: { x: 0, y: 0, width: 360, height: 460, order: 0, locked: false } } });
  await reload();
  await waitFor(async () => (await text(`${card} .spotify-title`)) === LONG.name);
  await delay(400);
  const large = await evaluate(`(() => { const c = document.querySelector('${card} .spotify-cover').getBoundingClientRect(); const t = document.querySelector('${card} .spotify-title').getBoundingClientRect(); const body = document.querySelector('${card} .spotify-card'); return { cover: Math.round(c.width), square: Math.abs(c.width - c.height) < 1, above: c.bottom <= t.top, overflow: body.scrollHeight > body.clientHeight + 1 }; })()`);
  assert.ok(large.cover >= 200, `grande pochette : ${large.cover} px`);
  assert.equal(large.square, true);
  assert.equal(large.above, true);
  assert.equal(large.overflow, false);
  await capture('phase6-carte-grande-clair.png', main, card);
  pass(`Widget haut (460 px, barre de carte de 54 px comprise) : grande pochette carrée de ${large.cover} px au-dessus des informations, sans débordement`);
  await saveSettings({ layout: { ...(await settingsNow()).layout, spotify: { x: 0, y: 0, width: 360, height: 240, order: 0, locked: false } } });
  await reload();
  await waitFor(async () => (await text(`${card} .spotify-title`)) === LONG.name);
}

async function desktopMinimum() {
  assert.equal((await evaluate('window.widgetsApi.toggleDesktop("spotify")')).visible, true);
  await waitFor(() => Boolean(findDesktop()));
  const desk = findDesktop();
  watchError(desk);
  await waitFor(async () => (await text('.spotify-title', desk)) === LONG.name);
  assert.deepEqual(desk.getMinimumSize(), [330, 210]);
  desk.setBounds({ ...desk.getBounds(), width: 330, height: 210 });
  await delay(500);
  const fit = await evaluate(`(() => { const b = document.querySelector('#desktop-body'); const l = document.querySelector('.spotify-logo').getBoundingClientRect(); const g = document.querySelector('#desktop-grip').getBoundingClientRect(); return { overflow: b.scrollHeight > b.clientHeight + 1, logoClear: l.right <= g.left || l.bottom <= g.top }; })()`, desk);
  assert.equal(fit.overflow, false);
  assert.equal(fit.logoClear, true, 'logo non recouvert par la poignée');
  await capture('phase6-bureau-minimum.png', desk);
  pass('Bureau : minimum 330 × 210 commun au mécanisme générique ; contenu lisible, logo dégagé de la poignée');
  return desk;
}

async function settingsLogout() {
  await click('#open-settings');
  await waitFor(() => evaluate('document.querySelector("#settings-dialog").open'));
  await waitFor(() => evaluate('document.querySelector(".spotify-settings-status").textContent === "Connecté à Spotify."'));
  assert.equal(await evaluate('document.querySelector("#spotify-client-id").value'), '0123456789abcdef0123456789abcdef');
  await evaluate('document.querySelector("#spotify-client-id").closest("section").scrollIntoView({ block: "start" })');
  await delay(200);
  await capture('phase6-parametres.png', main, '#settings-dialog');
  await evaluate('[...document.querySelectorAll(".spotify-settings-row .button")].find((b) => b.textContent === "Se déconnecter").click()');
  await waitFor(async () => (await text(`${card} .spotify-panel strong`)) === 'Non connecté');
  assert.equal(fs.existsSync(tokenFile), false);
  assert.equal(fs.existsSync(cacheDirectory), false);
  await evaluate('document.querySelector("#settings-dialog").close()');
  pass('Paramètres : Client ID pré-rempli ; « Se déconnecter » efface le jeton chiffré et les pochettes ; widget « Non connecté »');
  // Client ID invalide refusé, sans rien enregistrer.
  const result = await evaluate(`window.widgetsApi.getSettings().then((r) => window.widgetsApi.saveSettings({ ...r.value, spotifyClientId: 'pas-un-id' }))`);
  assert.equal(result.ok, false);
  pass('Client ID invalide refusé');
}

function noSecrets() {
  const leaks = [];
  const scan = (label, content) => { if (/fake-(access|refresh)|code-fictif/.test(content)) leaks.push(label); };
  const logs = path.join(profile, 'logs');
  if (fs.existsSync(logs)) for (const name of fs.readdirSync(logs, { recursive: true })) {
    const file = path.join(logs, name);
    if (fs.statSync(file).isFile()) scan(file, fs.readFileSync(file, 'utf8'));
  }
  scan('settings.json', fs.readFileSync(path.join(profile, 'settings.json'), 'utf8'));
  if (fs.existsSync(tokenFile)) scan('spotify-token.dat', fs.readFileSync(tokenFile).toString('latin1'));
  return leaks;
}
async function noSecretsInPages() {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    const html = await evaluate('document.documentElement.outerHTML', win);
    assert.equal(/fake-(access|refresh)|code-fictif/.test(html), false, 'jeton dans une page : ' + win.getTitle());
  }
  const leaks = noSecrets();
  assert.deepEqual(leaks, []);
  pass('Aucun jeton ni code dans les pages, les paramètres, les journaux ou le fichier chiffré');
}

async function restored() {
  await waitFor(async () => (await text(`${card} .spotify-title`)) === LONG.name, 20000);
  assert.equal(spotifyTestHooks.opened.length, 0, 'aucune nouvelle connexion demandée');
  pass('Après redémarrage : connexion retrouvée (jeton chiffré relu), lecture affichée sans se reconnecter');
  await waitFor(() => Boolean(findDesktop()));
  const desk = findDesktop();
  watchError(desk);
  await waitFor(async () => (await text('.spotify-title', desk)) === LONG.name);
  pass('Après redémarrage : widget Spotify du bureau restauré et synchronisé');
  await noSecretsInPages();
  assert.equal((await evaluate('window.widgetsApi.logoutSpotify()')).ok, true);
  assert.equal(fs.existsSync(tokenFile), false);
  // Retrait enregistré (et pas une simple fermeture) : les autres scénarios démarrent sans fenêtre Spotify.
  assert.equal((await evaluate('window.widgetsApi.toggleDesktop("spotify")')).visible, false);
  await waitFor(() => !findDesktop());
  pass('Nettoyage : déconnexion, jeton supprimé, widget retiré du bureau');
}

app.whenReady().then(async () => {
  fs.mkdirSync(output, { recursive: true });
  const report = path.join(output, restore ? 'phase6-restore.json' : 'phase6.json');
  try {
    assert.equal(process.env.WIDGET_WINDOWS_TEST, '1');
    assert.ok(mockUrl?.startsWith('http://127.0.0.1:'), 'faux serveur Spotify local requis');
    session.defaultSession.enableNetworkEmulation({ offline: true });
    await waitFor(() => Boolean(BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'widget_MMI')));
    main = BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'widget_MMI');
    watchError(main);
    main.setContentSize(1280, 1000);
    // Session verrouillée : Windows peut retarder le premier affichage ; la fenêtre est montrée explicitement.
    main.show();
    await waitFor(() => evaluate('Boolean(window.widgetsApi)'));
    if (restore) {
      await mock({ player: [{ status: 200, body: longTrack() }] });
      await restored();
    } else {
      await setup();
      await networkIsolation();
      await firstRun();
      await display();
      await pauseAndControls();
      (await desktopAndSingleLoop()).close();
      await waitFor(() => !findDesktop());
      await states();
      await failures();
      await themesAndSizes();
      const desk = await desktopMinimum();
      await settingsLogout();
      await mock({ player: [{ status: 200, body: longTrack() }] });
      await connect(`${card} .spotify-connect`);
      await waitFor(async () => (await text(`${card} .spotify-title`)) === LONG.name);
      // En dernier : une fenêtre réduite pendant que Windows est verrouillé ne reçoit plus les clics simulés.
      await hiddenStopsCalls(desk);
      assert.equal((await evaluate('window.widgetsApi.toggleDesktop("spotify")')).visible, true);
      await waitFor(async () => findDesktop() && (await text('.spotify-title', findDesktop())) === LONG.name);
      await noSecretsInPages();
    }
    // Le blocage volontaire vérifié plus haut (page → api.spotify.com) est journalisé par Electron 45 : attendu.
    assert.deepEqual(errors.filter((message) => !(message.includes("'https://api.spotify.com/v1/me'") && message.includes("connect-src 'none'"))), []);
    pass('Aucune erreur JavaScript ou CSP');
    fs.writeFileSync(report, JSON.stringify({ ok: true, checks }, null, 2));
  } catch (error) {
    // Diagnostic : état diffusé par le service (sans jeton) et compteurs du faux serveur.
    let diagnostic = null;
    try {
      const { playerCalls, refreshes, tokens, commands } = await mock();
      const service = spotifyTestHooks.service();
      diagnostic = { loop: service && { viewers: [...service.viewers].map((viewer) => service.isViewerVisible(viewer)), system: service.systemActive, timer: Boolean(service.timer), inFlight: service.inFlight, blockedFor: service.blockedUntil - Date.now(), next: service.nextDelay, calls: service.calls },
        spotify: service?.snapshot(), panel: await text(`${card} .spotify-card`), mock: { playerCalls, refreshes, tokens, commands } };
    } catch { /* diagnostic indisponible */ }
    fs.writeFileSync(report, JSON.stringify({ ok: false, checks, errors, error: error.stack || String(error), diagnostic }, null, 2));
  }
  app.quit();
});
