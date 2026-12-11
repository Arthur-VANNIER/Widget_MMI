import { SHORTCUT_ACTIONS, displayAccelerator } from '../shared/shortcuts.js';

/*
 * Raccourcis globaux, par l'enregistrement officiel d'Electron (RegisterHotKey de Windows).
 * Aucune lecture des touches tapées : Windows prévient l'application seulement quand la
 * combinaison enregistrée est pressée, même si l'application est réduite ou en arrière-plan.
 *
 * Une combinaison déjà prise par une autre application ne peut pas être enregistrée : l'état
 * indique alors l'échec pour que l'utilisateur en choisisse une autre.
 */
export class ShortcutService {
  constructor({ globalShortcut, handlers, read, notify = () => {} }) {
    this.globalShortcut = globalShortcut;
    this.handlers = handlers;
    this.read = read;
    this.notify = notify;
    this.registered = new Map(); // action → combinaison enregistrée par ce service
    this.status = {};
  }

  apply() {
    const wanted = this.read();
    for (const [id, accelerator] of this.registered) {
      if (wanted[id] === accelerator) continue;
      try { this.globalShortcut.unregister(accelerator); } catch { /* déjà libéré */ }
      this.registered.delete(id);
    }
    const status = {};
    for (const { id } of SHORTCUT_ACTIONS) {
      const accelerator = wanted[id];
      if (!accelerator) { status[id] = { accelerator: '', state: 'off' }; continue; }
      if (this.registered.get(id) === accelerator) { status[id] = { accelerator, state: 'ok' }; continue; }
      let ok = false;
      try { ok = this.globalShortcut.register(accelerator, () => this.handlers[id]?.()); } catch { ok = false; }
      if (ok) this.registered.set(id, accelerator);
      status[id] = ok ? { accelerator, state: 'ok' }
        : { accelerator, state: 'taken', message: `${displayAccelerator(accelerator)} est déjà utilisé par une autre application. Choisissez une autre combinaison.` };
    }
    this.status = status;
    this.notify(status);
    return status;
  }

  label(id) {
    const entry = this.status[id];
    return entry?.state === 'ok' ? displayAccelerator(entry.accelerator) : '';
  }

  // Libère uniquement les combinaisons de ce service.
  close() {
    for (const accelerator of this.registered.values()) { try { this.globalShortcut.unregister(accelerator); } catch { /* déjà libéré */ } }
    this.registered.clear();
  }
}
