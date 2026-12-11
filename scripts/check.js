import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const files = [];
function visit(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) visit(file);
    else if (/\.(js|cjs)$/.test(file)) files.push(file);
  }
}
for (const directory of ['src', 'scripts', 'tests']) visit(directory);
let failures = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) { console.error(file, result.stderr); failures++; }
}
console.log(failures ? failures + ' fichier(s) en erreur.' : files.length + ' fichiers JavaScript vérifiés.');
process.exitCode = failures ? 1 : 0;

