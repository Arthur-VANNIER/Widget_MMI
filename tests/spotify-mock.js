import http from 'node:http';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

/*
 * Faux serveur Spotify local (comptes, API de lecture, images) pour les tests.
 * Aucune connexion à Spotify ; jetons et codes FICTIFS (préfixe « fake- »).
 * Pilotage : propriétés de l'objet renvoyé (tests unitaires) ou POST /__mock (scénario Electron).
 */
export const MOCK_CLIENT_ID = '0123456789abcdef0123456789abcdef';

// Vraie image PNG carrée (deux teintes en diagonale), pour vérifier l'affichage des pochettes.
function png(size, [r1, g1, b1], [r2, g2, b2]) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = table[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    for (let x = 0; x < size; x++) row.set(x > y ? [r1, g1, b1] : [r2, g2, b2], 1 + x * 3);
    rows.push(row);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
export const MOCK_IMAGE = png(300, [64, 96, 120], [196, 170, 120]);
const MOCK_IMAGE_B = png(300, [120, 64, 80], [90, 150, 110]);

export function fakeTrack(over = {}) {
  return {
    is_playing: true, progress_ms: 61000, currently_playing_type: 'track',
    device: { id: 'd1', name: 'iPhone de test', type: 'Smartphone', is_active: true },
    actions: { disallows: { resuming: true } },
    item: {
      type: 'track', id: '4uLU6hMCjMI75M1A2tKUQC', name: 'Morceau fictif', duration_ms: 200000, is_local: false,
      artists: [{ name: 'Artiste A' }, { name: 'Artiste B' }],
      album: { name: 'Album fictif', images: [{ url: 'https://i.scdn.co/image/aaa640', width: 640 }, { url: 'https://i.scdn.co/image/aaa300', width: 300 }, { url: 'https://i.scdn.co/image/aaa64', width: 64 }] },
    },
    ...over,
  };
}

export async function mockSpotify({ clientId = MOCK_CLIENT_ID, port = 0 } = {}) {
  const mock = {
    player: [],            // réponses successives de /v1/me/player : { status, body, headers, expectToken }
    refresh: 'ok',         // 'ok' | 'invalid_grant' | 'rotate'
    down: false,           // réseau coupé : connexions fermées sans réponse
    commandStatus: 204,
    tokens: 0, refreshes: 0, playerCalls: 0, playerTimes: [], commands: [], images: 0, accessIssued: 0,
    challenge: null, lastAuthorize: null, authorizeMode: 'ok',
  };
  const control = (patch) => {
    for (const key of ['player', 'refresh', 'down', 'commandStatus', 'authorizeMode']) if (key in patch) mock[key] = patch[key];
    if (patch.reset) Object.assign(mock, { playerCalls: 0, playerTimes: [], commands: [], images: 0 });
  };
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    let body = '';
    for await (const chunk of request) body += chunk;
    const send = (status, json, headers = {}) => {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      response.end(json === undefined ? '' : JSON.stringify(json));
    };
    if (url.pathname === '/__mock') {
      if (request.method === 'POST') control(JSON.parse(body || '{}'));
      const { player, ...rest } = mock;
      return send(200, { ...rest, close: undefined, base: undefined });
    }
    if (mock.down && (url.pathname.startsWith('/v1/') || url.pathname.startsWith('/api/') || url.pathname.startsWith('/image/'))) {
      request.socket.destroy();
      return undefined;
    }
    if (url.pathname === '/authorize') {
      mock.lastAuthorize = Object.fromEntries(url.searchParams);
      mock.challenge = url.searchParams.get('code_challenge');
      const target = new URL(url.searchParams.get('redirect_uri'));
      if (mock.authorizeMode === 'deny') target.searchParams.set('error', 'access_denied');
      else target.searchParams.set('code', 'code-fictif');
      target.searchParams.set('state', mock.authorizeMode === 'bad-state' ? 'etat-pirate' : url.searchParams.get('state'));
      response.writeHead(302, { Location: target.href });
      response.end();
      return undefined;
    }
    if (url.pathname === '/api/token' && request.method === 'POST') {
      mock.tokens++;
      const form = new URLSearchParams(body);
      if (form.get('client_id') !== clientId) return send(400, { error: 'invalid_client' });
      if (form.get('grant_type') === 'authorization_code') {
        const expected = createHash('sha256').update(form.get('code_verifier') || '').digest('base64url');
        if (form.get('code') !== 'code-fictif' || expected !== mock.challenge) return send(400, { error: 'invalid_grant' });
        mock.accessIssued++;
        return send(200, { access_token: `fake-access-${mock.accessIssued}`, token_type: 'Bearer', expires_in: 3600, refresh_token: 'fake-refresh-1', scope: 'user-read-currently-playing user-read-playback-state user-modify-playback-state' });
      }
      if (form.get('grant_type') === 'refresh_token') {
        mock.refreshes++;
        if (mock.refresh === 'invalid_grant') return send(400, { error: 'invalid_grant', error_description: 'Refresh token revoked' });
        mock.accessIssued++;
        return send(200, { access_token: `fake-access-${mock.accessIssued}`, token_type: 'Bearer', expires_in: 3600, ...(mock.refresh === 'rotate' ? { refresh_token: 'fake-refresh-2' } : {}) });
      }
      return send(400, { error: 'unsupported_grant_type' });
    }
    if (url.pathname === '/v1/me/player' && request.method === 'GET') {
      mock.playerCalls++;
      mock.playerTimes.push(Date.now());
      const next = mock.player.length > 1 ? mock.player.shift() : mock.player[0] || { status: 204 };
      if (next.expectToken && request.headers.authorization !== `Bearer ${next.expectToken}`) return send(401, { error: { status: 401, message: 'The access token expired' } });
      return send(next.status, next.body, next.headers);
    }
    if (url.pathname.startsWith('/v1/me/player/')) {
      mock.commands.push(`${request.method} ${url.pathname}`);
      const status = mock.commandStatus || 204;
      return send(status, status === 204 ? undefined : { error: { status } });
    }
    if (url.pathname.startsWith('/image/')) {
      mock.images++;
      response.writeHead(200, { 'Content-Type': 'image/png' });
      response.end(url.pathname.includes('bbb') ? MOCK_IMAGE_B : MOCK_IMAGE);
      return undefined;
    }
    return send(404, { error: 'not found' });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  mock.base = `http://127.0.0.1:${server.address().port}`;
  mock.close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  return mock;
}
