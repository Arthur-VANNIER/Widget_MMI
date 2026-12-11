import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

// Phase 4 : prise de place, Performances sur le bureau et thème dans le profil de test, puis relancement.
const root = path.resolve(import.meta.dirname, '..');
const executable = createRequire(import.meta.url)('electron');
const env = { ...process.env, WIDGET_WINDOWS_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
for (const restore of [false, true]) {
  const reportFile = path.join(root, 'tests/results', restore ? 'phase4-restore.json' : 'phase4.json');
  fs.rmSync(reportFile, { force: true });
  const result = spawnSync(executable, ['tests/phase4-windows.js', ...(restore ? ['--restore'] : [])], {
    cwd: root, env, windowsHide: true, timeout: 180000, encoding: 'utf8',
  });
  const report = fs.existsSync(reportFile) ? JSON.parse(fs.readFileSync(reportFile, 'utf8')) : null;
  if (result.error || result.status !== 0 || !report?.ok) {
    console.error(result.error?.message || report?.error || result.stderr);
    console.error(report);
    process.exit(1);
  }
  for (const check of report.checks) console.log('✓ ' + check);
}
console.log('Tests de la phase 4 terminés. Captures et rapports dans tests/results/.');
