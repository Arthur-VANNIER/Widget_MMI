import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { mockSpotify } from '../tests/spotify-mock.js';

// Phase 6 : widget Spotify avec un FAUX serveur Spotify local (aucune connexion à Spotify), puis relancement.
const root = path.resolve(import.meta.dirname, '..');
const executable = createRequire(import.meta.url)('electron');
const profile = path.join(root, 'data/test-profile');
// Jeton fictif et pochettes retirés avant ET après : les autres scénarios ne doivent jamais tenter de joindre Spotify.
const cleanSpotify = () => {
  fs.rmSync(path.join(profile, 'spotify-token.dat'), { force: true });
  fs.rmSync(path.join(profile, 'spotify-cache'), { recursive: true, force: true });
};
cleanSpotify();

const mock = await mockSpotify(); // Client ID fictif MOCK_CLIENT_ID, le même que celui du scénario
const free = await new Promise((resolve) => { const server = http.createServer(); server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); }); });
const env = { ...process.env, WIDGET_WINDOWS_TEST: '1', WIDGET_WINDOWS_SPOTIFY_MOCK: mock.base, WIDGET_WINDOWS_SPOTIFY_REDIRECT: `http://127.0.0.1:${free}/callback` };
delete env.ELECTRON_RUN_AS_NODE;

let failed = false;
for (const restore of [false, true]) {
  const reportFile = path.join(root, 'tests/results', restore ? 'phase6-restore.json' : 'phase6.json');
  fs.rmSync(reportFile, { force: true });
  // Lancement asynchrone : le faux serveur, dans ce processus, doit rester disponible.
  const result = await new Promise((resolve) => {
    const child = spawn(executable, ['tests/phase6-windows.js', ...(restore ? ['--restore'] : [])], { cwd: root, env, windowsHide: true });
    let printed = '';
    child.stdout.on('data', (data) => { printed += data; });
    child.stderr.on('data', (data) => { printed += data; });
    const timer = setTimeout(() => child.kill(), 420000);
    child.on('exit', (status) => { clearTimeout(timer); resolve({ status, printed }); });
  });
  const report = fs.existsSync(reportFile) ? JSON.parse(fs.readFileSync(reportFile, 'utf8')) : null;
  const leaked = /fake-(access|refresh)|code-fictif/.test(result.printed);
  if (result.status !== 0 || !report?.ok || leaked) {
    console.error(report?.error || result.printed);
    if (leaked) console.error('Jeton fictif trouvé dans la sortie du processus.');
    console.error(report);
    failed = true;
    break;
  }
  console.log(restore ? 'Passage 2 (relancement)' : 'Passage 1');
  for (const check of report.checks) console.log('✓ ' + check);
}
await mock.close();
cleanSpotify();
if (failed) process.exit(1);
console.log('✓ Aucun jeton fictif dans la sortie des processus');
console.log('Tests de la phase 6 terminés (faux serveur Spotify local). Captures et rapports dans tests/results/.');
