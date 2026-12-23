import { WIDGETS } from './widgets.js';

export const GAP = 12;
export const MAX_SIZE = { width: 1400, height: 1200 };
const EPSILON = 0.00001;
export const logicalPixel = (value) => Math.round(value * 2) / 2;

export function constraints(id, settings) {
  const definition = WIDGETS.find((widget) => widget.id === id);
  const minimum = definition?.minimum || { width: 330, height: 280 };
  if (id !== 'system') return minimum;
  const count = Object.values(settings.systemCategories || {}).filter(Boolean).length;
  // Au minimum, le mode compact affiche une ligne par catégorie (barre + 35 px, écart 6 px,
  // marges 20 px, barre de la carte 54 px depuis la v1.0.1). Les périphériques supplémentaires restent défilables.
  return { width: minimum.width, height: Math.max(minimum.height, 80 + count * 42) };
}

export function overlaps(a, b, gap = GAP) {
  return a.x < b.x + b.width + gap - EPSILON && a.x + a.width + gap > b.x + EPSILON &&
    a.y < b.y + b.height + gap - EPSILON && a.y + a.height + gap > b.y + EPSILON;
}

export function isValid(rect, others, area) {
  return rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= area.width + EPSILON &&
    rect.y + rect.height <= area.height + EPSILON && !others.some((other) => overlaps(rect, other));
}

export function boundedPosition(rect, area) {
  return { ...rect, x: Math.max(0, Math.min(logicalPixel(rect.x), area.width - rect.width)),
    y: Math.max(0, Math.min(logicalPixel(rect.y), area.height - rect.height)) };
}

export function resizeRect(origin, requested, others, area, minimum) {
  const target = { ...origin,
    width: Math.max(minimum.width, Math.min(MAX_SIZE.width, area.width - origin.x, Math.round(requested.width))),
    height: Math.max(minimum.height, Math.min(MAX_SIZE.height, area.height - origin.y, Math.round(requested.height))) };
  let stop = 1;
  // Premier contact le long du geste, même si le pointeur saute derrière un obstacle.
  for (const other of others) {
    if (origin.x >= other.x + other.width + GAP || origin.y >= other.y + other.height + GAP) continue;
    let enter = 0;
    let leave = 1;
    for (const [size, edge] of [['width', other.x - origin.x - GAP], ['height', other.y - origin.y - GAP]]) {
      const delta = target[size] - origin[size];
      if (delta === 0) { if (origin[size] <= edge) leave = -1; }
      else if (delta > 0) enter = Math.max(enter, (edge - origin[size]) / delta);
      else leave = Math.min(leave, (edge - origin[size]) / delta);
    }
    if (enter < leave && enter < stop && leave > 0) stop = Math.max(0, enter);
  }
  const result = { ...origin };
  for (const size of ['width', 'height']) {
    const delta = target[size] - origin[size];
    const value = origin[size] + delta * stop;
    result[size] = delta >= 0 ? Math.floor(value + EPSILON) : Math.ceil(value - EPSILON);
  }
  return isValid(result, others, area) ? result : origin;
}

// Hauteur de recherche : la zone peut s'agrandir vers le bas pour accueillir un widget déplacé.
const OPEN_HEIGHT = 20000;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Place libre la plus proche de `rect`, sans chevaucher `placed` et dans la largeur donnée.
export function freePosition(rect, placed, width) {
  const xs = new Set([0, rect.x]);
  const ys = new Set([0, rect.y]);
  for (const item of placed) {
    xs.add(item.x + item.width + GAP);
    xs.add(Math.max(0, item.x - rect.width - GAP));
    xs.add(item.x);
    ys.add(item.y + item.height + GAP);
    ys.add(Math.max(0, item.y - rect.height - GAP));
    ys.add(item.y);
  }
  const candidates = [];
  for (const x of xs) for (const y of ys) {
    const candidate = { ...rect, x, y };
    if (isValid(candidate, placed, { width, height: OPEN_HEIGHT })) candidates.push(candidate);
  }
  candidates.sort((a, b) => distance(a, rect) - distance(b, rect) || a.y - b.y || a.x - b.x);
  // Une rangée sous tous les widgets reste toujours disponible.
  return candidates[0] || { ...rect, x: 0, y: Math.max(0, ...placed.map((item) => item.y + item.height + GAP)) };
}

/*
 * Calcul unique d'un déplacement, utilisé à l'identique par l'aperçu et par le dépôt.
 * Le widget déplacé est prioritaire : chaque widget qu'il recouvre part vers la place libre
 * la plus proche de sa position d'origine. Un widget verrouillé n'est jamais déplacé ;
 * le recouvrir rend le dépôt impossible. Les calculs partent toujours des positions
 * d'origine du geste : le résultat ne dépend que de la position demandée (pas d'effet cumulé).
 * `previous` (le plan précédent du même geste) garde une destination encore valide
 * si elle reste presque aussi proche, pour éviter qu'un widget saute d'une place à l'autre.
 */
export function planMove(id, target, cards, area, previous = null) {
  const moving = cards.find((card) => card.id === id);
  const rect = { x: target.x, y: target.y, width: moving.width, height: moving.height };
  const inside = rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= area.width + EPSILON && rect.y + rect.height <= area.height + EPSILON;
  if (!inside) return { valid: false, reason: 'bounds', rect, moves: {} };
  const others = cards.filter((card) => card.id !== id);
  const hit = others.filter((card) => overlaps(rect, card));
  if (hit.some((card) => card.locked)) return { valid: false, reason: 'locked', rect, moves: {} };
  const placed = [rect, ...others.filter((card) => !hit.includes(card))];
  const moves = {};
  hit.sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1));
  for (const card of hit) {
    let spot = freePosition(card, placed, area.width);
    const kept = previous?.moves?.[card.id];
    if (kept && isValid({ ...card, ...kept }, placed, { width: area.width, height: OPEN_HEIGHT }) &&
        distance(kept, card) <= distance(spot, card) + 48) spot = { ...card, ...kept };
    moves[card.id] = { x: spot.x, y: spot.y };
    placed.push({ ...card, x: spot.x, y: spot.y });
  }
  return { valid: true, reason: null, rect, moves };
}

export function normalizeLayout(settings, preserved = []) {
  const layout = structuredClone(settings.layout);
  const active = WIDGETS.filter(({ id }) => settings.widgets[id]);
  active.sort((a, b) => Number(preserved.includes(b.id)) - Number(preserved.includes(a.id)) ||
    Number(layout[b.id]?.locked || false) - Number(layout[a.id]?.locked || false) ||
    (layout[a.id]?.order ?? WIDGETS.indexOf(a)) - (layout[b.id]?.order ?? WIDGETS.indexOf(b)));
  const placed = [];
  const pending = [];
  let width = 1080;
  for (const definition of active) {
    const { id } = definition;
    const minimum = constraints(id, settings);
    const saved = layout[id] || { x: 0, y: 0, ...minimum, order: WIDGETS.indexOf(definition), locked: false };
    const rect = { ...saved, x: Math.max(0, logicalPixel(saved.x)), y: Math.max(0, logicalPixel(saved.y)),
      width: Math.max(minimum.width, Math.min(MAX_SIZE.width, saved.width)),
      height: Math.max(minimum.height, Math.min(MAX_SIZE.height, saved.height)) };
    width = Math.max(width, rect.x + rect.width);
    if (placed.some((other) => overlaps(rect, other))) pending.push([id, rect]);
    else { layout[id] = rect; placed.push(rect); }
  }
  // Réserver d'abord toutes les positions valides : réparer une carte ne pousse pas ses voisines.
  for (const [id, rect] of pending) {
    const position = freePosition(rect, placed, width);
    layout[id] = position;
    placed.push(position);
  }
  return layout;
}

// Ordre de lecture : de haut en bas, puis de gauche à droite.
const readingOrder = (a, b) => a.y - b.y || a.x - b.x;

/*
 * Disposition AFFICHÉE dans une zone de largeur `width` (fenêtre réduite) : les cartes qui
 * tiennent restent à leur place ; les autres descendent à la place libre la plus proche.
 * Une carte plus large que la zone est affichée à la largeur de la zone. Rien n'est enregistré.
 * `items` : [{ id, x, y, width, height }]. Renvoie { id: { x, y, width, height } }.
 */
export function fitLayout(items, width) {
  const result = {};
  const placed = [];
  const pending = [];
  for (const item of [...items].sort(readingOrder)) {
    const rect = { x: item.x, y: item.y, width: Math.min(item.width, width), height: item.height };
    if (rect.x + rect.width <= width + EPSILON && !placed.some((other) => overlaps(rect, other))) {
      result[item.id] = rect;
      placed.push(rect);
    } else pending.push([item.id, rect]);
  }
  for (const [id, rect] of pending) {
    const position = freePosition({ ...rect, x: Math.max(0, Math.min(rect.x, width - rect.width)) }, placed, width);
    result[id] = { x: position.x, y: position.y, width: rect.width, height: rect.height };
    placed.push(result[id]);
  }
  return result;
}

/*
 * « Ranger » : garde l'arrangement choisi et retire les trous. Dans l'ordre de lecture, chaque
 * carte remonte le plus haut possible, puis glisse le plus à gauche possible, jusqu'à toucher
 * une autre carte (écart standard) ou le bord. Les cartes verrouillées ne bougent pas.
 * Tailles inchangées. `items` : [{ id, x, y, width, height, locked }].
 */
export function tidyLayout(items, width) {
  const result = {};
  const placed = [];
  for (const item of items.filter((entry) => entry.locked)) {
    result[item.id] = { x: item.x, y: item.y, width: item.width, height: item.height };
    placed.push(result[item.id]);
  }
  const free = (rect) => !placed.some((other) => overlaps(rect, other));
  // Plus petite valeur de `axis` (0 ou contre une carte) encore libre, sans dépasser la valeur actuelle.
  const slide = (rect, axis, size) => {
    const stops = [0, ...placed.map((other) => other[axis] + other[size] + GAP)].filter((value) => value < rect[axis]).sort((a, b) => a - b);
    for (const value of stops) if (free({ ...rect, [axis]: value })) return { ...rect, [axis]: value };
    return rect;
  };
  for (const item of items.filter((entry) => !entry.locked).sort(readingOrder)) {
    let rect = { x: Math.max(0, Math.min(item.x, width - item.width)), y: item.y, width: item.width, height: item.height };
    if (!free(rect)) rect = freePosition(rect, placed, width);
    for (let pass = 0; pass < 2; pass++) rect = slide(slide(rect, 'y', 'height'), 'x', 'width');
    result[item.id] = rect;
    placed.push(rect);
  }
  return result;
}
