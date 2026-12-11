import { MODES_MAX, MODE_NAME_MAX, LEGACY_DESKTOP, cleanModeName, newModeId, captureLayout, applyModeTo, nextModeId } from '../shared/modes.js';

/*
 * Modes : seul point d'entrée pour créer, renommer, dupliquer, supprimer et charger un mode.
 * Charger un mode ne change que la disposition (et le thème si le mode le prévoit) : notes,
 * minuteur Focus, presse-papiers et Spotify continuent sans interruption.
 *
 * Dépendances : réglages, fenêtres du bureau (`desktop.applyAll`), fenêtres du Calendrier de
 * bureau (`legacy.state`, `legacy.toggle`, commande locale existante) et diffusion aux pages.
 */
export class ModesService {
  constructor({ settings, desktop, legacy, publish, bus }) {
    Object.assign(this, { settings, desktop, legacy, publish, bus });
    this.applying = null;
  }

  list() { const { modes, activeMode } = this.settings.read(); return { modes, activeMode }; }

  error(message) { return { ok: false, error: message }; }

  checkName(name, exceptId = null) {
    const clean = cleanModeName(name);
    if (!clean) return { error: 'Donnez un nom au mode.' };
    if (clean.length > MODE_NAME_MAX) return { error: `${MODE_NAME_MAX} caractères au maximum.` };
    if (this.settings.read().modes.some((mode) => mode.id !== exceptId && mode.name.toLocaleLowerCase('fr') === clean.toLocaleLowerCase('fr'))) return { error: `Un mode s’appelle déjà « ${clean} ».` };
    return { name: clean };
  }

  save(next, change = 'list') {
    const saved = this.settings.save(next);
    this.publish(saved, change);
    return { ok: true, ...this.list() };
  }

  // Nouveau mode : la disposition actuelle, qui devient le mode actif.
  create(name, withAppearance = false) {
    const current = this.settings.read();
    if (current.modes.length >= MODES_MAX) return this.error(`${MODES_MAX} modes au maximum.`);
    const checked = this.checkName(name);
    if (checked.error) return this.error(checked.error);
    const mode = { id: newModeId(current.modes), name: checked.name, ...captureLayout(current, this.legacy.state()),
      appearance: withAppearance ? { theme: current.theme, accent: current.accent } : null };
    return this.save({ ...current, modes: [...current.modes, mode], activeMode: mode.id });
  }

  rename(id, name) {
    const current = this.settings.read();
    if (!current.modes.some((mode) => mode.id === id)) return this.error('Ce mode n’existe plus.');
    const checked = this.checkName(name, id);
    if (checked.error) return this.error(checked.error);
    return this.save({ ...current, modes: current.modes.map((mode) => (mode.id === id ? { ...mode, name: checked.name } : mode)) });
  }

  duplicate(id) {
    const current = this.settings.read();
    const source = current.modes.find((mode) => mode.id === id);
    if (!source) return this.error('Ce mode n’existe plus.');
    if (current.modes.length >= MODES_MAX) return this.error(`${MODES_MAX} modes au maximum.`);
    let name = `${source.name} (copie)`.slice(0, MODE_NAME_MAX);
    for (let index = 2; this.checkName(name).error; index++) name = `${source.name} (copie ${index})`.slice(0, MODE_NAME_MAX);
    const copy = { ...structuredClone(source), id: newModeId(current.modes), name };
    const index = current.modes.indexOf(source);
    return this.save({ ...current, modes: [...current.modes.slice(0, index + 1), copy, ...current.modes.slice(index + 1)] });
  }

  // Supprimer le mode actif laisse la disposition telle quelle, sans mode actif.
  remove(id) {
    const current = this.settings.read();
    if (!current.modes.some((mode) => mode.id === id)) return this.error('Ce mode n’existe plus.');
    return this.save({ ...current, modes: current.modes.filter((mode) => mode.id !== id), activeMode: current.activeMode === id ? null : current.activeMode });
  }

  // Le mode retient (ou non) le thème et la couleur d'accentuation actuels.
  setAppearance(id, enabled) {
    const current = this.settings.read();
    if (!current.modes.some((mode) => mode.id === id)) return this.error('Ce mode n’existe plus.');
    return this.save({ ...current, modes: current.modes.map((mode) => (mode.id === id ? { ...mode, appearance: enabled ? { theme: current.theme, accent: current.accent } : null } : mode)) });
  }

  // Charger un mode. Les fenêtres du Calendrier de bureau suivent par leur commande locale.
  async apply(id) {
    const current = this.settings.read();
    const mode = current.modes.find((item) => item.id === id);
    if (!mode) return this.error('Ce mode n’existe plus.');
    if (this.applying) await this.applying;
    let done;
    this.applying = new Promise((resolve) => { done = resolve; });
    try {
      const saved = this.settings.save(applyModeTo(current, mode));
      this.desktop.applyAll();
      this.publish(saved, 'apply');
      const legacyNow = this.legacy.state();
      const warnings = [];
      for (const key of LEGACY_DESKTOP) {
        if (legacyNow[key] === mode.legacy[key]) continue;
        const result = await this.legacy.toggle(key);
        if (!result.ok) warnings.push(result.error);
      }
      this.bus?.emit('mode:applied', { id });
      return { ok: true, ...this.list(), warning: warnings[0] || '' };
    } finally { done(); this.applying = null; }
  }

  async next() {
    const id = nextModeId(this.settings.read());
    return id ? this.apply(id) : this.error('Aucun mode enregistré.');
  }
}
