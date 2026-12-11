import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.resolve(import.meta.dirname, '..');
const executable = createRequire(import.meta.url)('electron');
const env = { ...process.env, WIDGET_WINDOWS_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
for (const restore of [false, true]) {
  const result = spawnSync(executable, ['tests/phase2-windows.js', ...(restore ? ['--restore'] : [])], {
    cwd: root, env, windowsHide: true, timeout: 60000, encoding: 'utf8',
  });
  const file = path.join(root, 'tests/results', restore ? 'phase2-restore.json' : 'phase2.json');
  const report = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  if (result.error || result.status !== 0 || !report?.ok) {
    console.error(result.error?.message || result.stderr || report?.error || 'Test Windows en échec.');
    console.error(report);
    process.exit(1);
  }
  for (const check of report.checks) console.log('✓ ' + check);
}
