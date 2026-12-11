import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

// Phase 5 : bureau (verrou, taille, écrans), Notes et Presse-papiers, puis relancement à 125 %.
const root = path.resolve(import.meta.dirname, '..');
const executable = createRequire(import.meta.url)('electron');
const profile = path.join(root, 'data/test-profile');
for (const file of ['notes.json', 'clipboard.dat', 'phase5-state.json']) fs.rmSync(path.join(profile, file), { force: true });
const env = { ...process.env, WIDGET_WINDOWS_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
// Valeurs fictives contrôlées aussi dans la sortie du processus (aucun contenu copié ne doit y apparaître).
const secrets = ['sk-proj-FakeFake', 'ghp_0123456789', '4111 1111', 'Fictif!2024', '482913', 'motdepassefictif', 'X7#kL9!qP2', 'AncienSecretFictif1'];

for (const [restore, scale] of [[false, '1'], [true, '1.25']]) {
  const settingsFile = path.join(profile, 'settings.json');
  if (!restore && fs.existsSync(settingsFile)) {
    // Départ propre : aucune fenêtre de bureau ouverte, ni place, ni verrou hérités d'un passage précédent.
    const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    for (const id of Object.keys(settings.desktop || {})) settings.desktop[id] = { visible: false, locked: false, bounds: null };
    fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
  }
  if (restore) {
    // Simule un écran débranché : la place choisie de Performances est sur un écran absent.
    const file = path.join(profile, 'settings.json');
    const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
    settings.desktop.system = { visible: true, locked: false, bounds: { x: 6000, y: 200, width: 440, height: 420 } };
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
  }
  const reportFile = path.join(root, 'tests/results', restore ? 'phase5-restore.json' : 'phase5.json');
  fs.rmSync(reportFile, { force: true });
  const result = spawnSync(executable, ['tests/phase5-windows.js', `--force-device-scale-factor=${scale}`, ...(restore ? ['--restore'] : [])], {
    cwd: root, env, windowsHide: true, timeout: 300000, encoding: 'utf8',
  });
  const report = fs.existsSync(reportFile) ? JSON.parse(fs.readFileSync(reportFile, 'utf8')) : null;
  const printed = (result.stdout || '') + (result.stderr || '');
  const leaked = secrets.filter((secret) => printed.includes(secret));
  if (result.error || result.status !== 0 || !report?.ok || leaked.length) {
    console.error(result.error?.message || report?.error || result.stderr);
    if (leaked.length) console.error('Secret fictif trouvé dans la sortie du processus.');
    console.error(report);
    process.exit(1);
  }
  console.log(`Passage ${restore ? '2 (relancement, échelle 125 %)' : '1 (échelle 100 %)'}`);
  for (const check of report.checks) console.log('✓ ' + check);
}
console.log('✓ Aucun secret fictif dans la sortie des processus');
console.log('Tests de la phase 5 terminés. Captures et rapports dans tests/results/.');
