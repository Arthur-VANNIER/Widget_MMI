import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

// Phase 7 : direction artistique, transitions, modes, statistiques, raccourcis, notifications et
// note rapide, puis relancement. Profil de test isolé ; notifications et Calendrier de bureau simulés.
const root = path.resolve(import.meta.dirname, '..');
const executable = createRequire(import.meta.url)('electron');
const env = { ...process.env, WIDGET_WINDOWS_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;

for (const restore of [false, true]) {
  const reportFile = path.join(root, 'tests/results', restore ? 'phase7-restore.json' : 'phase7.json');
  fs.rmSync(reportFile, { force: true });
  const result = await new Promise((resolve) => {
    const child = spawn(executable, ['tests/phase7-windows.js', ...(restore ? ['--restore'] : [])], { cwd: root, env, windowsHide: true });
    let printed = '';
    child.stdout.on('data', (data) => { printed += data; });
    child.stderr.on('data', (data) => { printed += data; });
    const timer = setTimeout(() => child.kill(), 300000);
    child.on('exit', (status) => { clearTimeout(timer); resolve({ status, printed }); });
  });
  const report = fs.existsSync(reportFile) ? JSON.parse(fs.readFileSync(reportFile, 'utf8')) : null;
  if (result.status !== 0 || !report?.ok) {
    console.error(report?.error || result.printed);
    console.error(report);
    process.exit(1);
  }
  console.log(restore ? 'Passage 2 (relancement)' : 'Passage 1');
  for (const check of report.checks) console.log('✓ ' + check);
  for (const note of report.notes) console.log('! ' + note);
}
console.log('Tests de la phase 7 terminés. Captures et rapports dans tests/results/.');
