import { GAP, boundedPosition, isValid } from '../shared/placement.js';

const anchors = (start, size) => [start, start + size / 2, start + size];

function candidates(rect, others, area, axis, previous, threshold) {
  const size = axis === 'x' ? 'width' : 'height';
  const cross = axis === 'x' ? 'y' : 'x';
  const crossSize = axis === 'x' ? 'height' : 'width';
  const values = new Map();
  const add = (position, guide, kind = 'alignment') => {
    if (position < 0 || position + rect[size] > area[size]) return;
    const key = `${kind}:${position}:${guide}`;
    const held = previous?.key === key;
    const distance = Math.abs(position - rect[axis]);
    if (distance > (held ? threshold + 6 : threshold)) return;
    const candidate = { position, guide, key, cost: distance - (held ? 7 : 0) };
    const existing = values.get(position);
    if (!existing || candidate.cost < existing.cost) values.set(position, candidate);
  };
  const align = (start, length) => {
    for (const target of anchors(start, length)) for (const offset of anchors(0, rect[size])) add(target - offset, target);
  };
  align(0, area[size]);
  for (const other of others) {
    align(other[axis], other[size]);
    add(other[axis] + other[size] + GAP, other[axis] + other[size] + GAP, 'gap');
    add(other[axis] - rect[size] - GAP, other[axis] - GAP, 'gap');
  }
  for (let i = 0; i < others.length; i++) for (let j = i + 1; j < others.length; j++) {
    const [a, b] = [others[i], others[j]].sort((first, second) => first[axis] - second[axis]);
    if (Math.min(a[cross] + a[crossSize], b[cross] + b[crossSize]) <= Math.max(a[cross], b[cross])) continue;
    const gap = b[axis] - a[axis] - a[size];
    if (gap < GAP) continue;
    add(b[axis] + b[size] + gap, b[axis] + b[size] + gap, 'spacing');
    add(a[axis] - gap - rect[size], a[axis] - gap, 'spacing');
    if (gap >= rect[size] + GAP * 2) {
      const position = (a[axis] + a[size] + b[axis] - rect[size]) / 2;
      add(position, position, 'spacing');
    }
  }
  // Trame de 12 px (l'écart standard) : choisie seulement quand aucun alignement n'est proche,
  // pour que les cartes lâchées « au hasard » gardent des écarts réguliers. Pas de repère tracé.
  const step = Math.round(rect[axis] / GAP) * GAP;
  if (step >= 0 && step + rect[size] <= area[size]) values.set(step, values.get(step) || { position: step, guide: null, key: `grid:${step}`, cost: threshold + 0.5 + Math.abs(step - rect[axis]) / 100 });
  return [...values.values(), { position: rect[axis], guide: null, key: null, cost: threshold + 1 }];
}

// `others` sert de repères d'alignement ; `blockers` sont les seuls widgets interdits
// (par défaut tous, sinon uniquement les widgets verrouillés pendant un déplacement prioritaire).
export function snapPosition(desired, others, area, enabled, threshold = 10, previous = {}, blockers = others) {
  const rect = boundedPosition(desired, area);
  const fallback = { x: rect.x, y: rect.y, vertical: null, horizontal: null,
    valid: isValid(rect, blockers, area), snap: {} };
  if (!enabled) return fallback;
  const choices = [];
  for (const x of candidates(rect, others, area, 'x', previous.x, threshold)) {
    for (const y of candidates(rect, others, area, 'y', previous.y, threshold)) {
      if (isValid({ ...rect, x: x.position, y: y.position }, blockers, area)) choices.push({ x, y, cost: x.cost + y.cost });
    }
  }
  choices.sort((a, b) => a.cost - b.cost || a.x.position - b.x.position || a.y.position - b.y.position);
  if (!choices.length) return fallback;
  const { x, y } = choices[0];
  return { x: x.position, y: y.position, vertical: x.guide, horizontal: y.guide, valid: true,
    snap: { x: x.key ? x : undefined, y: y.key ? y : undefined } };
}

// Repères réellement présents dans la disposition finale : un bord ou un centre du widget
// qui coïncide avec un bord ou un centre de la zone ou d'un autre widget, ou un espacement standard.
// Utilisé quand d'autres widgets bougent, pour ne jamais montrer un repère vers une place quittée.
export function alignmentGuides(rect, others, area) {
  const find = (axis, size) => {
    const targets = [...anchors(0, area[size])];
    for (const other of others) {
      targets.push(...anchors(other[axis], other[size]));
      targets.push(other[axis] + other[size] + GAP, other[axis] - GAP);
    }
    for (const value of anchors(rect[axis], rect[size])) {
      if (targets.some((target) => Math.abs(target - value) < 0.01)) return value;
    }
    return null;
  };
  return { vertical: find('x', 'width'), horizontal: find('y', 'height') };
}

/*
 * Redimensionnement aimanté : taille calée sur la trame de 12 px, et bord droit collé au bord
 * de la zone à moins de `threshold` px (butée aimantée). Le bas de la zone s'agrandit : pas d'aimant.
 */
export function snapSize(origin, requested, area, threshold = 10) {
  const edge = area.width - origin.x;
  return {
    width: Math.abs(requested.width - edge) <= threshold ? edge : Math.round(requested.width / GAP) * GAP,
    height: Math.round(requested.height / GAP) * GAP,
  };
}
