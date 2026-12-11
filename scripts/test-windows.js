import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const executable = require('electron');
const env = { ...process.env, WIDGET_WINDOWS_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
for (const phase of ['', '--restore', '--legacy', '--phase2', '--phase2-restore']) {
  if (phase === '--legacy') {
    fs.writeFileSync(path.join(root, 'data/test-profile/events.json'), '[]', 'utf8');
  }
  const script = phase === '--legacy' ? 'tests/legacy-integration.js' : phase.startsWith('--phase2') ? 'tests/phase2-windows.js' : 'tests/electron-smoke.js';
  const result = spawnSync(executable, [script, ...(['--restore', '--phase2-restore'].includes(phase) ? ['--restore'] : [])], {
    cwd: root, env, windowsHide: true, timeout: 60000, encoding: 'utf8',
  });
  const reportPath = path.join(root, 'tests/results', phase === '--restore' ? 'restore.json' : phase === '--legacy' ? 'legacy.json' : phase === '--phase2' ? 'phase2.json' : phase === '--phase2-restore' ? 'phase2-restore.json' : 'smoke.json');
  if (result.error || result.status !== 0) {
    console.error(result.error?.message || result.stderr || 'Échec du test Windows.');
    if (fs.existsSync(reportPath)) console.error(fs.readFileSync(reportPath, 'utf8'));
    process.exit(1);
  }
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  if (!report.ok) { console.error(report); process.exit(1); }
  for (const check of report.checks) console.log('✓ ' + check);
}
console.log('Tests Windows terminés. Captures et rapports dans tests/results/.');

