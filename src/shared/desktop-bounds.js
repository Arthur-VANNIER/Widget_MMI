// Placement des fenêtres de bureau sur les écrans Windows.
// Fonctions pures : elles reçoivent la liste des écrans (format `screen.getAllDisplays()`
// d'Electron, coordonnées en pixels logiques) et ne touchent à aucune fenêtre.

// Partie de la barre du haut qui doit rester attrapable pour qu'un widget ne soit jamais perdu.
export const REACHABLE = Object.freeze({ width: 80, height: 34 });

const intersection = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

function distance(rect, area) {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const dx = Math.max(area.x - cx, 0, cx - (area.x + area.width));
  const dy = Math.max(area.y - cy, 0, cy - (area.y + area.height));
  return Math.hypot(dx, dy);
}

// Barre du haut de la fenêtre : c'est elle qui doit rester accessible.
const titleBar = (rect) => ({ x: rect.x, y: rect.y, width: rect.width, height: REACHABLE.height });

// La barre du haut est-elle suffisamment visible dans la zone utile d'un écran ?
export function isReachable(rect, displays) {
  const bar = titleBar(rect);
  return displays.some(({ workArea }) => {
    const width = Math.min(bar.x + bar.width, workArea.x + workArea.width) - Math.max(bar.x, workArea.x);
    return width >= REACHABLE.width && bar.y >= workArea.y && bar.y + REACHABLE.height <= workArea.y + workArea.height;
  });
}

// Écran qui contient la plus grande partie du rectangle, sinon le plus proche.
export function displayFor(rect, displays) {
  let best = null;
  let bestArea = 0;
  for (const display of displays) {
    const area = intersection(rect, display.workArea);
    if (area > bestArea) { best = display; bestArea = area; }
  }
  if (best) return best;
  return displays.reduce((closest, display) =>
    !closest || distance(rect, display.workArea) < distance(rect, closest.workArea) ? display : closest, null);
}

// Ramène un rectangle entièrement dans la zone utile (hors barre des tâches) d'un écran,
// sans descendre sous la taille minimale. Si l'écran est plus petit que le minimum,
// le minimum l'emporte et la fenêtre est calée en haut à gauche de la zone.
export function clampTo(rect, workArea, minimum) {
  const width = Math.round(Math.max(minimum.width, Math.min(rect.width, workArea.width)));
  const height = Math.round(Math.max(minimum.height, Math.min(rect.height, workArea.height)));
  const x = Math.round(Math.max(workArea.x, Math.min(rect.x, workArea.x + workArea.width - width)));
  const y = Math.round(Math.max(workArea.y, Math.min(rect.y, workArea.y + workArea.height - height)));
  return { x, y, width, height };
}

/*
 * Position effective d'un widget à partir de sa place choisie (`home`) :
 * - si l'écran de cette place est branché, le widget y est remis (dans la zone utile) ;
 * - sinon il va sur l'écran le plus proche, sans modifier `home`, ce qui lui permet
 *   de revenir automatiquement quand l'écran d'origine est rebranché.
 */
export function placeOnDisplays(home, displays, minimum, fallback) {
  if (!displays.length) return home || fallback;
  const target = home || fallback;
  const display = home && isReachable(home, displays) ? displayFor(home, displays) : displayFor(target, displays);
  return clampTo(target, display.workArea, minimum);
}
