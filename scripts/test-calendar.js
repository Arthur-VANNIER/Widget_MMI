import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/*
 * Calendrier intégré : reprise des données d'une FAUSSE ancienne application Calendrier (dossier
 * créé ici avec des événements fictifs), widgets du bureau, rappels, puis relancement.
 * Profil de test isolé : ni les vrais événements ni l'ancienne application réelle ne sont lus.
 */
const root = path.resolve(import.meta.dirname, '..');
const executable = createRequire(import.meta.url)('electron');
const profile = path.join(root, 'data/test-profile');
const legacy = path.join(root, 'tests/results/calendar-legacy/calendrier+compte_a_rebours');
const env = { ...process.env, WIDGET_WINDOWS_TEST: '1', WIDGET_WINDOWS_LEGACY_DIR: legacy };
delete env.ELECTRON_RUN_AS_NODE;

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const now = new Date();
const soon = new Date(now.getTime() + 5 * 3600 * 1000);
const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
const events = [
  { id: 'urgent-1', title: 'Rendu urgent fictif', date: iso(soon), time: hm(soon), endDate: '', endTime: '', importance: 3, repeat: null, tags: ['Rendu cours'], apps: [], description: '', notes: '', folder: '', done: false, createdAt: 1, updatedAt: 1 },
  { id: 'fait-1', title: 'Tâche faite fictive', date: iso(soon), time: hm(soon), endDate: '', endTime: '', importance: 3, repeat: null, tags: [], apps: [], done: true, doneAt: 1, createdAt: 1, updatedAt: 1 },
  { id: 'soiree-1', title: 'Soirée fictive', date: iso(tomorrow), time: '20:30', endDate: '', endTime: '', importance: 2, repeat: null, tags: ['Personnel'], apps: [], createdAt: 1, updatedAt: 1 },
  { id: 'examen-1', title: 'Examen fictif', date: '2027-01-15', time: '10:00', endDate: '', endTime: '', importance: 4, repeat: null, tags: ['Cours'], apps: [], createdAt: 1, updatedAt: 1 },
  { id: 'sejour-1', title: 'Séjour fictif', date: '2027-02-01', time: '', endDate: '2027-02-03', endTime: '18:00', importance: 2, repeat: null, tags: [], apps: [], createdAt: 1, updatedAt: 1 },
  { id: 'td-1', title: 'TD fictif', date: '2026-09-07', time: '08:00', endDate: '', endTime: '', importance: 3, repeat: { freq: 'weekly', until: '' }, tags: ['Rendu cours'], apps: [], doneDates: [], createdAt: 1, updatedAt: 1 },
];
const settings = {
  autostart: true, theme: 'dark', accent: '#ad7628',
  widgets: {
    calendar: { bounds: { x: 200, y: 120, width: 360, height: 540 }, locked: false, visible: true, compact: false, fullHeight: 540 },
    countdown: { bounds: { x: 600, y: 120, width: 600, height: 260 }, locked: false, visible: true, compact: false, fullHeight: 260, mode: 'tag', layout: 2 },
  },
  notified: { [`soiree-1|${iso(tomorrow)}|20:30|||veille`]: Date.now() },
  appPaths: {}, desktopShortcut: true,
};
const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

fs.rmSync(path.dirname(legacy), { recursive: true, force: true });
fs.mkdirSync(path.join(legacy, 'data'), { recursive: true });
fs.writeFileSync(path.join(legacy, 'data/events.json'), JSON.stringify(events, null, 2));
fs.writeFileSync(path.join(legacy, 'data/settings.json'), JSON.stringify(settings, null, 2));
// Premier lancement : rien n'existe encore dans le profil de test, la reprise doit avoir lieu.
for (const name of ['events.json', 'calendar.json']) fs.rmSync(path.join(profile, name), { force: true });
const before = { events: hash(path.join(legacy, 'data/events.json')), settings: hash(path.join(legacy, 'data/settings.json')) };

for (const restore of [false, true]) {
  const reportFile = path.join(root, 'tests/results', restore ? 'calendar-restore.json' : 'calendar.json');
  fs.rmSync(reportFile, { force: true });
  const result = await new Promise((resolve) => {
    const child = spawn(executable, ['tests/calendar-windows.js', ...(restore ? ['--restore'] : [])], { cwd: root, env, windowsHide: true });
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
  console.log(restore ? 'Passage 2 (relancement)' : 'Passage 1 (reprise des données)');
  for (const check of report.checks) console.log('✓ ' + check);
  for (const note of report.notes) console.log('! ' + note);
  if (!restore) {
    if (hash(path.join(legacy, 'data/events.json')) !== before.events || hash(path.join(legacy, 'data/settings.json')) !== before.settings) {
      console.error('L’ancien dossier a été modifié.');
      process.exit(1);
    }
    console.log('✓ Ancien dossier Calendrier intact (empreintes identiques)');
    // Un événement ajouté APRÈS la reprise dans l'ancien dossier ne doit pas être recopié.
    fs.writeFileSync(path.join(legacy, 'data/events.json'), JSON.stringify([...events, { ...events[3], id: 'tardif-1', title: 'Ajout tardif fictif' }], null, 2));
  }
}
console.log('Tests du Calendrier intégré terminés. Captures et rapports dans tests/results/.');
