import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// Scénario Windows de la phase 9 (profil de test isolé, voir tests/phase9-windows.js).
const root = path.resolve(import.meta.dirname, '..');
const executable = createRequire(import.meta.url)('electron');
const env = { ...process.env, WIDGET_WINDOWS_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
// Rapport précédent effacé : un ancien « ok » ne doit pas passer pour le résultat de ce lancement.
fs.rmSync(path.join(root, 'tests/results/phase9.json'), { force: true });
const result = spawnSync(executable, ['tests/phase9-windows.js'], { cwd: root, env, windowsHide: true, timeout: 180000, encoding: 'utf8' });
const file = path.join(root, 'tests/results/phase9.json');
const report = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
if (result.error || result.status !== 0 || !report?.ok) {
  console.error(result.error?.message || result.stderr || report?.error || 'Test Windows en échec.');
  console.error(report);
  process.exit(1);
}
for (const check of report.checks) console.log('✓ ' + check);
console.log('Tests de la phase 9 terminés. Captures et rapports dans tests/results/.');
for (const note of report.notes || []) console.log('  ' + note);
