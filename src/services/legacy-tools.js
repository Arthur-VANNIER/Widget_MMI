import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { app, dialog, shell, nativeImage } from 'electron';
import { normalizeApps, withApp } from '../shared/apps.js';
import { outsideAsar } from '../shared/unpacked.js';

// Dossier des données de l'utilisateur, fourni par main.js (jamais le dossier de l'application).
let appsFile = null;
export function setDataDirectory(directory) { appsFile = path.join(directory, 'apps.json'); }
const iconScript = outsideAsar(path.join(import.meta.dirname, 'app-icon.ps1'));
/*
 * Applications ajoutées par l'utilisateur (data/apps.json), proposées par le widget Lanceur et
 * l'éditeur d'événements. Liste vide au départ. VS Code reçoit le dossier lié à l'événement.
 */
function readApps() {
  try { return normalizeApps(JSON.parse(fs.readFileSync(appsFile, 'utf8'))); }
  catch { return []; }
}
function writeApps(list) {
  // Écriture atomique : fichier temporaire puis renommage.
  fs.mkdirSync(path.dirname(appsFile), { recursive: true }); // premier lancement : dossier pas encore créé
  const temporary = `${appsFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(list, null, 2));
  fs.renameSync(temporary, appsFile);
  cache = null;
}
const definitionsOf = (list) => list.map((item) => ({ id: item.id, name: item.name, exe: item.exe, opensFolder: /\\code(-insiders)?\.exe$/i.test(item.exe) }));
let cache;
const isExe = (file) => { try { return typeof file === 'string' && file.toLowerCase().endsWith('.exe') && fs.existsSync(file); } catch { return false; } };
// Logo d'une application du Microsoft Store (lu dans son AppxManifest par app-icon.ps1).
function storeApp(appId, storeName, exePath) {
  if (process.platform !== 'win32' || (!appId && !storeName && !exePath)) return Promise.resolve(null);
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', iconScript];
  if (appId) args.push('-AppId', appId);
  if (storeName) args.push('-Name', storeName);
  if (exePath) args.push('-ExePath', exePath);
  return new Promise((resolve) => {
    execFile('powershell.exe', args, { windowsHide: true, timeout: 15000 }, (error, output) => {
      const [foundId, file] = String(output || '').trim().split(/\r?\n/).map((line) => line.trim());
      if (error || !foundId || !foundId.includes('!')) return resolve(null);
      const image = file ? nativeImage.createFromPath(file) : null;
      resolve({ appId: foundId, icon: image && !image.isEmpty() ? image.resize({ width: 64, height: 64, quality: 'best' }).toDataURL() : null });
    });
  });
}
// Logo d'un .exe : app.ico à côté (applications Squirrel : Claude, Figma…), sinon l'icône du fichier.
async function exeIcon(exe) {
  for (const directory of [path.dirname(exe), path.dirname(path.dirname(exe))]) {
    const ico = path.join(directory, 'app.ico');
    if (fs.existsSync(ico)) {
      const image = nativeImage.createFromPath(ico);
      if (!image.isEmpty()) return image.resize({ width: 64, height: 64, quality: 'best' }).toDataURL();
    }
  }
  try { const image = await app.getFileIcon(exe, { size: 'large' }); return image.isEmpty() ? null : image.toDataURL(); }
  catch { return null; }
}
// Comment lancer une application : { exe } ou { appId } (Microsoft Store), avec son logo.
async function resolveApp(definition) {
  if (!isExe(definition.exe)) return { target: null, icon: null };
  // Applications du Store : Windows ne donne qu'une icône générique pour leur .exe (dossier protégé).
  if (/\\WindowsApps\\/i.test(definition.exe)) {
    const store = await storeApp(null, null, definition.exe);
    if (store) return { target: { appId: store.appId }, icon: store.icon };
  }
  return { target: { exe: definition.exe }, icon: await exeIcon(definition.exe) };
}
export async function listApps(force = false) {
  const visible = () => cache.map(({ target, ...publicInfo }) => publicInfo);
  if (cache && !force) return visible();
  cache = await Promise.all(definitionsOf(readApps()).map(async (definition) => {
    const { target, icon } = await resolveApp(definition);
    return { id: definition.id, name: definition.name, opensFolder: definition.opensFolder, found: Boolean(target), icon, target };
  }));
  return visible();
}
export async function launchApp(id, folder) {
  await listApps();
  const entry = cache.find((item) => item.id === id);
  if (!entry) return { ok: false, error: 'Application inconnue.' };
  if (!entry.target) return { ok: false, notFound: true, error: 'Application introuvable.' };
  const args = entry.opensFolder && typeof folder === 'string' && fs.existsSync(folder) ? [folder] : [];
  try {
    if (entry.target.exe) {
      const child = spawn(entry.target.exe, args, { detached: true, stdio: 'ignore', cwd: path.dirname(entry.target.exe) });
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
      child.unref();
    } else {
      const child = spawn('explorer.exe', [`shell:AppsFolder\\${entry.target.appId}`], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
    }
    return { ok: true };
  } catch (error) { return { ok: false, error: error.message }; }
}
const chooseExe = async (owner, title) => {
  const result = await dialog.showOpenDialog(owner, { title, properties: ['openFile'], filters: [{ name: 'Application Windows', extensions: ['exe'] }] });
  return result.canceled ? null : result.filePaths[0];
};
// « Ajouter une application » : l'utilisateur choisit un .exe. Renvoie la liste à jour, ou null si annulé.
export async function addApp(owner) {
  const exe = await chooseExe(owner, 'Choisir une application');
  if (!exe) return null;
  writeApps(withApp(readApps(), exe, () => `app-${randomBytes(4).toString('hex')}`));
  return listApps(true);
}
export async function removeApp(id) {
  const list = readApps();
  if (list.some((item) => item.id === id)) writeApps(list.filter((item) => item.id !== id));
  return listApps(true);
}
// « Indiquer… » : nouvel emplacement d'une application déplacée ou réinstallée ailleurs.
export async function pickApp(owner, id) {
  const list = readApps();
  const item = list.find((entry) => entry.id === id);
  if (!item) return null;
  const exe = await chooseExe(owner, `Où se trouve ${item.name} ?`);
  if (!exe) return null;
  writeApps(list.map((entry) => (entry.id === id ? { ...entry, exe } : entry)));
  return listApps(true);
}

const pad = (number) => String(number).padStart(2, '0');
const date = (iso) => iso.replace(/-/g, '');
const dateTime = (iso, time) => `${date(iso)}T${time.replace(':', '')}00`;
const escapeText = (value) => String(value || '').replace(/[\\;,]/g, (character) => `\\${character}`).replace(/\r?\n/g, '\\n');
function addDays(iso, count) {
  const [year, month, day] = iso.split('-').map(Number);
  const next = new Date(year, month - 1, day + count);
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}`;
}
function fold(line) {
  const parts = [];
  let current = '';
  for (const char of line) {
    if (Buffer.byteLength(current + char) > (parts.length ? 74 : 75)) { parts.push(current); current = ''; }
    current += char;
  }
  return [...parts, current].join('\r\n ');
}
function buildIcs(events) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//widget_MMI//FR', 'CALSCALE:GREGORIAN'];
  for (const event of events) {
    const extra = event.endDate > event.date
      ? Math.round((new Date(event.endDate) - new Date(event.date)) / 86400000) : 0;
    const end = addDays(event.date, extra);
    const timed = Boolean(event.time || (extra && event.endTime));
    lines.push('BEGIN:VEVENT', `UID:${event.id}@mes-app`, `DTSTAMP:${stamp}`, `SUMMARY:${escapeText(event.title)}`);
    if (timed) {
      const start = event.time || '00:00';
      const [hour, minute] = start.split(':').map(Number);
      const endTime = extra ? (event.endTime || '23:59') : hour >= 23 ? '23:59' : `${pad(hour + 1)}:${pad(minute)}`;
      lines.push(`DTSTART:${dateTime(event.date, start)}`, `DTEND:${dateTime(end, endTime)}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${date(event.date)}`, `DTEND;VALUE=DATE:${date(addDays(end, 1))}`);
    }
    if (event.repeat?.freq) {
      const rule = { daily: 'FREQ=DAILY', weekly: 'FREQ=WEEKLY', biweekly: 'FREQ=WEEKLY;INTERVAL=2', monthly: 'FREQ=MONTHLY' }[event.repeat.freq];
      if (rule) lines.push(`RRULE:${rule}${event.repeat.until ? ';UNTIL=' + (timed ? dateTime(event.repeat.until, '23:59') : date(event.repeat.until)) : ''}`);
    }
    const detail = [event.description, event.notes].filter(Boolean).join('\n\n');
    if (detail) lines.push(`DESCRIPTION:${escapeText(detail)}`);
    if (event.tags?.length) lines.push(`CATEGORIES:${event.tags.map(escapeText).join(',')}`);
    lines.push('END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}
export async function exportEvents(owner, allEvents, ids, target) {
  const wanted = new Set(Array.isArray(ids) ? ids : []);
  const selected = allEvents.filter((event) => wanted.has(event.id) && /^\d{4}-\d{2}-\d{2}$/.test(event.date));
  if (!selected.length) return { ok: false, error: 'Aucun événement à exporter.' };
  const result = await dialog.showSaveDialog(owner, {
    title: 'Exporter les événements',
    defaultPath: path.join(app.getPath('downloads'), 'evenements.ics'),
    filters: [{ name: 'Calendrier', extensions: ['ics'] }],
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try { fs.writeFileSync(result.filePath, buildIcs(selected), 'utf8'); }
  catch (error) { return { ok: false, error: error.message }; }
  if (target === 'outlook') await shell.openPath(result.filePath);
  else shell.showItemInFolder(result.filePath);
  return { ok: true, message: `${selected.length} événement(s) exporté(s) dans ${result.filePath}.` };
}

