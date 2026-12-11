import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const executable = createRequire(import.meta.url)('electron');
for (const scale of ['1', '1.25', '1.5']) {
  const env = { ...process.env, WIDGET_WINDOWS_TEST: '1', PLACEMENT_SCALE: scale };
  delete env.ELECTRON_RUN_AS_NODE;
  const reportFile = path.join(root, 'tests/results', `placement-${scale}.json`);
  fs.rmSync(reportFile, { force: true });
  const result = spawnSync(executable, ['tests/placement-windows.js', `--force-device-scale-factor=${scale}`], {
    cwd: root, env, windowsHide: true, timeout: 90000, encoding: 'utf8',
  });
  const report = fs.existsSync(reportFile) ? JSON.parse(fs.readFileSync(reportFile, 'utf8')) : null;
  if (result.error || result.status !== 0 || !report?.ok) {
    console.error(result.error?.message || report?.error || result.stderr);
    console.error(report);
    process.exit(1);
  }
  console.log(`Échelle Electron : ${Number(scale) * 100} %`);
  for (const check of report.checks) console.log('✓ ' + check);
}
