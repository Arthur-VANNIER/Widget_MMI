import { clipboard, nativeImage, safeStorage } from 'electron';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { looksSensitive } from './sensitive.js';
import { outsideAsar } from '../shared/unpacked.js';

const script = outsideAsar(path.join(path.dirname(fileURLToPath(import.meta.url)), 'clipboard-watcher.ps1'));

// Règles validées : 5 éléments au plus, chacun gardé 24 heures.
export const CLIPBOARD_LIMITS = Object.freeze({
  count: 5, lifetime: 24 * 60 * 60 * 1000,
  text: 1_000_000, rich: 512_000, image: 8 * 1024 * 1024, preview: 300,
});

const hash = (...parts) => {
  const digest = createHash('sha256');
  for (const part of parts) digest.update(part);
  return digest.digest('hex');
};

/*
 * Historique du presse-papiers, unique pour toute l'application : l'application et
 * le bureau affichent les mêmes éléments, et un seul script d'écoute tourne (l'application
 * refuse une deuxième instance). Aucun contenu n'est journalisé ni envoyé ailleurs que
 * vers les fenêtres de l'application. Le fichier est chiffré avec la protection Windows
 * du compte (DPAPI, via safeStorage) ; sans elle, rien n'est écrit.
 *
 * Filtrage, dans l'ordre, avant tout ajout et toute écriture :
 *  1. marqueurs de confidentialité Windows (lus par le script d'écoute) ;
 *  2. application d'origine présente dans la liste d'exclusion ;
 *  3. repérage des secrets probables (sensitive.js).
 */
export class ClipboardService {
  constructor({ file, notify, excludedApps = () => [] }) {
    this.file = file;
    this.notify = notify;
    this.excludedApps = excludedApps;
    this.items = [];
    this.enabled = false;
    this.child = null;
    this.ready = false;
    this.buffer = '';
    this.selfSignature = null;
    this.expiryTimer = null;
    this.captureTimer = null;
    this.pending = null;
    this.load();
  }

  get persistent() { return safeStorage.isEncryptionAvailable(); }

  load() {
    try {
      if (!this.persistent || !fs.existsSync(this.file)) return;
      const saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(this.file)));
      this.items = (Array.isArray(saved) ? saved : []).map((item) => ({ ...item, png: item.png ? Buffer.from(item.png, 'base64') : undefined }));
    } catch {
      // Fichier illisible (autre compte Windows, fichier abîmé) : il est supprimé, jamais lu en clair.
      this.items = [];
      try { fs.rmSync(this.file, { force: true }); } catch { /* déjà absent */ }
    }
    this.purgeSensitive();
    this.expire();
  }

  // L'historique déjà enregistré est relu avec le filtre actuel : seuls les éléments
  // repérés sont retirés, le reste est conservé. Renvoie le nombre d'éléments retirés.
  purgeSensitive() {
    const before = this.items.length;
    this.items = this.items.filter((item) => typeof item.text !== 'string' || !looksSensitive(item.text));
    const removed = before - this.items.length;
    if (removed) this.save();
    return removed;
  }

  save() {
    try {
      if (!this.items.length) { fs.rmSync(this.file, { force: true }); return; }
      if (!this.persistent) return;
      const data = JSON.stringify(this.items.map((item) => ({ ...item, png: item.png?.toString('base64') })));
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.tmp`;
      fs.writeFileSync(temporary, safeStorage.encryptString(data));
      fs.renameSync(temporary, this.file);
    } catch { /* Échec silencieux volontaire : aucun contenu dans les messages d'erreur. */ }
  }

  // Retire les éléments de plus de 24 h, puis programme la prochaine expiration.
  expire() {
    clearTimeout(this.expiryTimer);
    const now = Date.now();
    const before = this.items.length;
    this.items = this.items.filter((item) => now - item.time < CLIPBOARD_LIMITS.lifetime);
    if (this.items.length !== before) { this.save(); this.notify(); }
    if (this.items.length) {
      const next = Math.min(...this.items.map((item) => item.time)) + CLIPBOARD_LIMITS.lifetime - now;
      this.expiryTimer = setTimeout(() => this.expire(), Math.max(1000, next + 50));
    }
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (this.enabled) this.start();
    else this.stop();
  }

  start() {
    if (this.child || process.platform !== 'win32') return;
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script], { windowsHide: true });
    this.child = child;
    this.ready = false;
    this.buffer = '';
    child.stdout.on('data', (data) => {
      this.buffer += data.toString();
      const lines = this.buffer.split(/\r?\n/);
      this.buffer = lines.pop();
      for (const line of lines) this.message(line.trim());
    });
    child.stderr.resume(); // Les erreurs du script ne sont ni affichées ni enregistrées.
    child.on('error', () => { if (this.child === child) this.child = null; });
    child.on('exit', () => {
      if (this.child !== child) return;
      this.child = null;
      this.ready = false;
      // Redémarrage unique et différé si la surveillance doit continuer.
      if (this.enabled) setTimeout(() => { if (this.enabled) this.start(); }, 3000);
    });
  }

  stop() {
    clearTimeout(this.captureTimer);
    const child = this.child;
    this.child = null;
    this.ready = false;
    if (child) { try { child.stdin.write('quit\n'); } catch { /* déjà fermé */ } setTimeout(() => child.kill(), 500); }
  }

  isExcluded(source) {
    if (!source || source === '-') return false;
    const name = source.toLowerCase().replace(/\.exe$/, '');
    return this.excludedApps().includes(name);
  }

  message(line) {
    if (line === 'ready') { this.ready = true; return; }
    const [kind, , state, source, files] = line.split(' ');
    if (kind !== 'change' || !this.enabled) return;
    // Copie confidentielle ou venant d'une application exclue : ignorée sans rien lire.
    if (state !== 'ok' || this.isExcluded(source)) { this.pending = null; clearTimeout(this.captureTimer); return; }
    // Certaines applications annoncent plusieurs fois la même copie : on attend la dernière.
    this.pending = { files };
    clearTimeout(this.captureTimer);
    this.captureTimer = setTimeout(() => { const next = this.pending; this.pending = null; if (next) this.capture(next.files); }, 80);
  }

  read(filesEncoded) {
    if (filesEncoded) {
      const files = Buffer.from(filesEncoded, 'base64').toString('utf8').split('\n').filter(Boolean);
      if (files.length) return { type: 'files', files, signature: hash('files', files.join('\n')) };
    }
    const text = clipboard.readText();
    if (text && text.trim()) {
      if (text.length > CLIPBOARD_LIMITS.text || looksSensitive(text)) return null;
      const html = clipboard.readHTML();
      const rtf = clipboard.readRTF();
      const rich = (html && html.length <= CLIPBOARD_LIMITS.rich) || (rtf && rtf.length <= CLIPBOARD_LIMITS.rich);
      const link = /^(https?:\/\/|www\.)\S+$/i.test(text.trim());
      const item = { type: link ? 'link' : rich ? 'rich' : 'text', text, signature: hash('text', text) };
      if (item.type === 'rich') {
        if (html && html.length <= CLIPBOARD_LIMITS.rich) item.html = html;
        if (rtf && rtf.length <= CLIPBOARD_LIMITS.rich) item.rtf = rtf;
      }
      return item;
    }
    const image = clipboard.readImage();
    if (!image.isEmpty()) {
      const png = image.toPNG();
      if (png.length > CLIPBOARD_LIMITS.image) return null;
      const { width, height } = image.getSize();
      return { type: 'image', png, width, height, signature: hash('image', png) };
    }
    return null;
  }

  capture(filesEncoded) {
    let item;
    try { item = this.read(filesEncoded); } catch { return; }
    if (!item) return;
    // Recopie faite par le widget lui-même : pas de nouvel élément, pas de boucle.
    if (item.signature === this.selfSignature) { this.selfSignature = null; return; }
    this.selfSignature = null;
    const existing = this.items.find((entry) => entry.signature === item.signature);
    this.items = this.items.filter((entry) => entry !== existing);
    this.items.unshift({ ...item, id: existing?.id || randomUUID(), time: Date.now() });
    this.items = this.items.slice(0, CLIPBOARD_LIMITS.count);
    this.save();
    this.expire();
    this.notify();
  }

  copy(id) {
    const item = this.items.find((entry) => entry.id === id);
    if (!item) return { ok: false, error: 'Élément introuvable.' };
    this.selfSignature = item.signature;
    if (item.type === 'files') {
      if (!this.child) return { ok: false, error: 'Reprenez la surveillance pour recopier des fichiers.' };
      this.child.stdin.write('files ' + Buffer.from(item.files.join('\n'), 'utf8').toString('base64') + '\n');
    } else if (item.type === 'image') {
      clipboard.writeImage(nativeImage.createFromBuffer(item.png));
    } else if (item.type === 'rich') {
      clipboard.write({ text: item.text, ...(item.html ? { html: item.html } : {}), ...(item.rtf ? { rtf: item.rtf } : {}) });
    } else {
      clipboard.writeText(item.text);
    }
    return { ok: true };
  }

  remove(id) {
    this.items = this.items.filter((entry) => entry.id !== id);
    this.save();
    this.expire();
    this.notify();
  }

  // Supprime tout l'historique, en mémoire et sur le disque.
  clear() {
    this.items = [];
    try { fs.rmSync(this.file, { force: true }); fs.rmSync(`${this.file}.tmp`, { force: true }); } catch { /* déjà absent */ }
    this.expire();
    this.notify();
  }

  // Vue envoyée aux fenêtres : aperçu court, jamais les images complètes.
  snapshot() {
    return {
      monitoring: this.enabled,
      paused: !this.enabled,
      persistent: this.persistent,
      items: this.items.map((item) => ({
        id: item.id, type: item.type, time: item.time,
        preview: item.type === 'files' ? item.files.map((file) => path.basename(file) || file).join(', ').slice(0, CLIPBOARD_LIMITS.preview)
          : item.type === 'image' ? `Image ${item.width} × ${item.height}`
            : item.text.slice(0, CLIPBOARD_LIMITS.preview),
        detail: item.type === 'files' ? (item.files.length > 1 ? `${item.files.length} fichiers` : item.files[0]) : null,
      })),
    };
  }

  close() { this.enabled = false; clearTimeout(this.expiryTimer); this.stop(); }
}
