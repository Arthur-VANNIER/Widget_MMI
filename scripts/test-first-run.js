import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// Premier lancement sur un profil vierge : le profil de TEST de ce dossier est supprimé avant le lancement.
const root = path.resolve(import.meta.dirname, '..');
const executable = createRequire(import.meta.url)('electron');
const env = { ...process.env, WIDGET_WINDOWS_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
fs.rmSync(path.join(root, 'data/test-profile'), { recursive: true, force: true });
const file = path.join(root, 'tests/results/first-run.json');
fs.rmSync(file, { force: true });
const result = spawnSync(executable, ['tests/first-run-windows.js'], { cwd: root, env, windowsHide: true, timeout: 90000, encoding: 'utf8' });
const report = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
if (result.error || result.status !== 0 || !report?.ok) {
  console.error(result.error?.message || result.stderr || report?.error || 'Test Windows en échec.');
  console.error(report);
  process.exit(1);
}
for (const check of report.checks) console.log('✓ ' + check);
