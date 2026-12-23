const channels = (hex) => hex.slice(1).match(/../g).map((part) => parseInt(part, 16));
const luminance = (hex) => {
  const linear = channels(hex).map((value) => { const v = value / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
};
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const mix = (a, b, amount) => '#' + channels(a).map((value, index) => Math.round(value + (channels(b)[index] - value) * amount).toString(16).padStart(2, '0')).join('');

export function accentText(hex) {
  return luminance(hex) > 0.179 ? '#111111' : '#ffffff';
}

// Surfaces et encres des deux thèmes (mêmes valeurs que palette.css : le processus principal ne lit pas le CSS).
export const SURFACES = { light: { surface: '#ffffff', ink: '#17181a' }, dark: { surface: '#1b1c1f', ink: '#f3f3f1' } };

/*
 * Version de la couleur d'accentuation utilisée pour du TEXTE ou une icône : la couleur choisie,
 * rapprochée de l'encre juste assez pour atteindre un contraste de 4,5:1 sur la surface.
 * (Un jaune signal est parfait en fond de bouton, illisible en texte sur fond clair.)
 */
export function accentInk(hex, theme = 'light') {
  const { surface, ink } = SURFACES[theme] || SURFACES.light;
  for (let step = 0; step <= 20; step++) {
    const candidate = mix(hex, ink, step / 20);
    if (contrast(candidate, surface) >= 4.5) return candidate;
  }
  return ink;
}

const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
let motionChoice = 'auto';

// Transitions actives ? « auto » suit le réglage Windows « Effets d'animation ».
export const motionAllowed = () => motionChoice === 'always' || (motionChoice === 'auto' && !reducedMotion?.matches);

export function applyMotion(choice = 'auto') {
  motionChoice = choice;
  document.documentElement.dataset.motion = motionAllowed() ? 'on' : 'off';
}
reducedMotion?.addEventListener('change', () => applyMotion(motionChoice));

function paint(settings) {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.style.setProperty('--accent', settings.accent);
  root.style.setProperty('--on-accent', accentText(settings.accent));
  root.style.setProperty('--accent-ink', accentInk(settings.accent, settings.theme));
}

/*
 * Applique thème et couleur. Avec `animate`, l'ancien et le nouvel aspect se fondent l'un dans
 * l'autre (180 ms) grâce aux transitions de vue de Chromium : une seule image fondue, aucune
 * transition posée sur chaque élément, donc aucun clignotement et un coût très faible.
 */
export function applyTheme(settings, { animate = false } = {}) {
  if (settings.motion) applyMotion(settings.motion);
  const root = document.documentElement;
  const changed = root.dataset.theme !== settings.theme || root.style.getPropertyValue('--accent') !== settings.accent;
  if (animate && changed) crossfade(() => paint(settings));
  else paint(settings);
}

// Au-delà, le fondu est abandonné et la page affiche directement son nouvel état.
const CROSSFADE_LIMIT = 500;

/*
 * Fondu enchaîné d'un changement global (thème, chargement d'un mode). Si Windows ne fournit
 * plus d'images (session verrouillée, écran éteint), l'animation ne progresserait pas et l'ancien
 * aspect resterait figé : le fondu est donc abandonné au bout de 500 ms au plus.
 */
export function crossfade(update) {
  if (!motionAllowed() || !document.startViewTransition || document.hidden) {
    update();
    return Promise.resolve();
  }
  const transition = document.startViewTransition(update);
  const guard = setTimeout(() => transition.skipTransition(), CROSSFADE_LIMIT);
  return transition.finished.catch(() => {}).finally(() => clearTimeout(guard));
}