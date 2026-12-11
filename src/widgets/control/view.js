import { el } from '../../renderer/components/dom.js';
import { icon } from '../../renderer/components/icons.js';

/*
 * Centre de contrôle : volume général, volume de chaque application qui utilise le son
 * (mélangeur de volume de Windows), luminosité de l'écran intégré et raccourcis vers les
 * Paramètres Windows. Valeurs lues toutes les 2 s tant que le widget est visible, pour suivre
 * les changements faits ailleurs (touches du clavier, mélangeur de Windows).
 */
const REFRESH = 2000;
const SHORTCUTS = [
  ['wifi', 'Wi-Fi'], ['bluetooth', 'Bluetooth'], ['airplane', 'Mode avion'], ['sound', 'Son'],
  ['display', 'Affichage'], ['battery', 'Batterie'], ['notifications', 'Notifications'],
];
const percent = (value) => `${Math.round(value)} %`;

export function mountControl(container, { api, reportError }) {
  let disposed = false;
  let timer = null;
  let state = null;
  const sliders = new Map(); // clé → { row, range, value, mute }
  container.classList.add('control-card');

  const volumes = el('div', { className: 'control-list', role: 'group', 'aria-label': 'Volumes' });
  const brightness = el('div', { className: 'control-list', role: 'group', 'aria-label': 'Luminosité' });
  const status = el('p', { className: 'control-status', role: 'status', text: 'Lecture des réglages Windows…' });
  const shortcuts = el('div', { className: 'control-shortcuts', role: 'group', 'aria-label': 'Paramètres Windows' }, SHORTCUTS.map(([key, label]) =>
    el('button', { type: 'button', className: 'control-shortcut', text: label, title: `Ouvrir ${label} dans les Paramètres Windows`,
      onclick: async () => {
        try { await api.openWindowsSettings(key); } catch { reportError(`Impossible d’ouvrir ${label}.`); }
      } })));
  container.append(volumes, brightness, el('p', { className: 'control-heading', text: 'Paramètres Windows' }), shortcuts, status);

  async function apply(call) {
    try {
      const result = await call();
      if (!result.ok) throw new Error(result.error);
      if (!disposed) draw(result.state);
    } catch (error) { if (!disposed) status.textContent = error.message || 'Réglage impossible.'; }
  }

  // Une ligne : bouton muet (facultatif), nom, curseur, valeur. Envoi limité pendant le glissement.
  function slider(key, { label, mutable, onLevel, onMute, iconName }) {
    const range = el('input', { type: 'range', min: 0, max: 100, step: 1, className: 'control-range', 'aria-label': `Volume : ${label}` });
    const value = el('span', { className: 'control-value tabular' });
    const mute = mutable
      ? el('button', { type: 'button', className: 'card-tool control-mute', onclick: () => onMute(row.dataset.muted !== 'true') }, [icon('volume')])
      : el('span', { className: 'control-icon', 'aria-hidden': 'true' }, [icon(iconName)]);
    const row = el('div', { className: 'control-row' }, [mute, el('span', { className: 'control-name', text: label, title: label }), range, value]);
    let last = 0;
    let pending = null;
    range.addEventListener('input', () => {
      value.textContent = percent(range.value);
      clearTimeout(pending);
      const wait = Math.max(0, 120 - (Date.now() - last));
      pending = setTimeout(() => { last = Date.now(); onLevel(Number(range.value)); }, wait);
    });
    range.addEventListener('pointerdown', () => { row.dataset.active = 'true'; });
    range.addEventListener('change', () => { delete row.dataset.active; });
    const entry = { row, range, value, mute, label };
    sliders.set(key, entry);
    return entry;
  }

  function paint(entry, level, muted = false) {
    if (entry.row.dataset.active !== 'true' && document.activeElement !== entry.range) entry.range.value = String(level);
    entry.value.textContent = percent(entry.row.dataset.active === 'true' ? entry.range.value : level);
    entry.row.dataset.muted = String(muted);
    if (entry.mute.tagName === 'BUTTON') {
      entry.mute.replaceChildren(icon(muted ? 'muted' : 'volume'));
      entry.mute.setAttribute('aria-pressed', String(muted));
      entry.mute.setAttribute('aria-label', `${muted ? 'Rétablir le son' : 'Couper le son'} : ${entry.label}`);
      entry.mute.title = muted ? 'Rétablir le son' : 'Couper le son';
    }
  }

  function draw(next) {
    state = next;
    const audio = next?.audio;
    const rows = [];
    if (audio) {
      const master = sliders.get('master') || slider('master', { label: 'Général', mutable: true,
        onLevel: (level) => apply(() => api.setControl('master', level / 100)),
        onMute: (muted) => apply(() => api.setControl('mute', muted)) });
      paint(master, audio.volume * 100, audio.muted);
      rows.push(master.row);
      // Applications dans l'ordre donné par Windows ; sons système en dernier.
      const apps = [...audio.apps].sort((a, b) => Number(a.system) - Number(b.system));
      for (const app of apps) {
        const key = `app:${app.pid}`;
        const entry = sliders.get(key) || slider(key, { label: app.name, mutable: true,
          onLevel: (level) => apply(() => api.setControl('app', app.pid, level / 100)),
          onMute: (muted) => apply(() => api.setControl('appmute', app.pid, muted)) });
        paint(entry, app.volume * 100, app.muted);
        rows.push(entry.row);
      }
      // Applications fermées : leurs lignes disparaissent.
      for (const key of sliders.keys()) if (key.startsWith('app:') && !apps.some((app) => `app:${app.pid}` === key)) sliders.delete(key);
    }
    volumes.replaceChildren(...rows);
    if (Number.isInteger(next?.brightness)) {
      const entry = sliders.get('brightness') || slider('brightness', { label: 'Luminosité', iconName: 'sun',
        onLevel: (level) => apply(() => api.setControl('brightness', level)) });
      entry.range.setAttribute('aria-label', 'Luminosité de l’écran');
      paint(entry, next.brightness);
      brightness.replaceChildren(entry.row);
    } else brightness.replaceChildren();
    brightness.hidden = !Number.isInteger(next?.brightness);
    status.textContent = audio ? '' : 'Volume indisponible : aucune sortie audio trouvée.';
  }

  async function refresh() {
    clearTimeout(timer);
    if (disposed || document.hidden) return;
    try {
      const result = await api.getControl();
      if (disposed) return;
      if (!result.ok) throw new Error(result.error);
      draw(result.state);
    } catch (error) { if (!disposed && !state) status.textContent = error.message || 'Réglages Windows illisibles.'; }
    if (!disposed) timer = setTimeout(refresh, REFRESH);
  }

  document.addEventListener('visibilitychange', refresh);
  refresh();
  return () => { disposed = true; clearTimeout(timer); document.removeEventListener('visibilitychange', refresh); };
}
