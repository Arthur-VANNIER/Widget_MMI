import test from 'node:test';
import assert from 'node:assert/strict';
import { constraints, overlaps, isValid, resizeRect, normalizeLayout, planMove, GAP } from '../src/shared/placement.js';
import { defaultSettings } from '../src/shared/settings.js';
import { snapPosition, alignmentGuides } from '../src/renderer/snap.js';

const area = { width: 1200, height: 1400 };
const rectangle = (x, y, width = 100, height = 80) => ({ x, y, width, height });
const minimum = { width: 50, height: 40 };

test('collisions : marge exacte, limites et passage entre deux voisins', () => {
  const left = rectangle(0, 0);
  assert.equal(overlaps(left, rectangle(111.5, 0)), true);
  assert.equal(overlaps(left, rectangle(112, 0)), false);
  assert.equal(isValid(rectangle(-.5, 0), [], area), false);
  assert.equal(isValid(rectangle(1101, 0), [], area), false);
  assert.equal(isValid(rectangle(112, 0), [left, rectangle(224, 0)], area), true);
  assert.equal(isValid(rectangle(113, 0), [left, rectangle(224, 0)], area), false);
});

test('redimensionnement horizontal, vertical, diagonal et minima', () => {
  const origin = rectangle(0, 0);
  assert.equal(resizeRect(origin, { width: 400, height: 80 }, [rectangle(180, 0)], area, minimum).width, 168);
  assert.equal(resizeRect(origin, { width: 100, height: 400 }, [rectangle(0, 160)], area, minimum).height, 148);
  const diagonal = resizeRect(origin, { width: 400, height: 380 }, [rectangle(180, 160)], area, minimum);
  assert.equal(diagonal.width, 168);
  assert.equal(diagonal.height, 148);
  assert.deepEqual(resizeRect(origin, { width: 1, height: 1 }, [], area, minimum), rectangle(0, 0, 50, 40));
  assert.equal(resizeRect(origin, { width: 1400, height: 80 }, [], area, minimum).width, 1200);
});

test('un geste diagonal ne traverse pas un obstacle même si son arrivée serait libre', () => {
  const start = rectangle(0, 0, 100, 300);
  const result = resizeRect(start, { width: 400, height: 50 }, [rectangle(200, 200)], area, minimum);
  assert.equal(result.width, 188);
  assert.ok(result.height > 200);
  assert.equal(isValid(result, [rectangle(200, 200)], area), true);
});

test('chargement et réactivation : seules les positions invalides sont réparées', () => {
  const settings = defaultSettings();
  settings.layout.focus.x = 670;
  settings.layout.focus.width = 390;
  const result = normalizeLayout(settings, ['calendar', 'countdown']);
  assert.deepEqual(result.calendar, settings.layout.calendar);
  assert.deepEqual(result.countdown, settings.layout.countdown);
  assert.equal(overlaps(result.focus, result.calendar), false);
  assert.deepEqual(normalizeLayout({ ...settings, layout: result }), result);
  settings.widgets.notes = true;
  const added = normalizeLayout({ ...settings, layout: result }, ['focus', 'calendar', 'countdown']);
  assert.deepEqual(added.focus, result.focus);
  for (const id of ['focus', 'calendar', 'countdown']) assert.equal(overlaps(added.notes, added[id]), false);
});

test('contraintes propres au contenu et catégories Performances', () => {
  const settings = defaultSettings();
  assert.notDeepEqual(constraints('focus', settings), constraints('calendar', settings));
  const all = constraints('system', settings);
  settings.systemCategories = { cpu: true };
  assert.ok(constraints('system', settings).height < all.height);
  settings.layout.focus.height = 220;
  assert.equal(normalizeLayout(settings).focus.height, constraints('focus', settings).height);
});

test('accrocher les bords, centres et deux axes simultanément sans collision', () => {
  const other = rectangle(400, 100, 230, 190);
  let result = snapPosition(rectangle(394, 307), [other], area, true);
  assert.equal(result.x, 400);
  assert.equal(result.y, 302);
  assert.equal(result.vertical, 400);
  assert.equal(result.horizontal, 302);
  assert.equal(result.valid, true);
  result = snapPosition(rectangle(451, 400, 120), [other], area, true);
  assert.equal(result.x, 455);
  assert.equal(result.vertical, 515);
  result = snapPosition(rectangle(534, 500, 101), [other], area, true);
  assert.equal(result.x + 101, 630);
  result = snapPosition(rectangle(545, 700, 101), [], area, true);
  assert.equal(result.x, 549.5);
  assert.equal(result.vertical, 600);
});

test('accrocher les quatre limites et le centre vertical de la zone', () => {
  for (const [raw, x, y] of [[rectangle(4, 3), 0, 0], [rectangle(1095, 1316), 1100, 1320], [rectangle(250, 657), 252, 660]]) {
    const result = snapPosition(raw, [], area, true);
    assert.equal(result.x, x);
    assert.equal(result.y, y);
  }
});

test('espacements réguliers, côte à côte et insertion entre deux widgets', () => {
  const cards = [rectangle(0, 20), rectangle(140, 20)];
  assert.equal(snapPosition(rectangle(277, 20), cards, area, true).x, 280);
  assert.equal(snapPosition(rectangle(108, 200), [rectangle(0, 200)], area, true).x, 100 + GAP);
  assert.equal(snapPosition(rectangle(198, 20), [rectangle(0, 20), rectangle(400, 20)], area, true).x, 200);
});

test('rejeter un accrochage occupé et rechercher une autre position valide', () => {
  const obstacle = rectangle(400, 100, 230, 190);
  const blocked = snapPosition(rectangle(400, 110), [obstacle], area, true);
  assert.equal(blocked.valid, false);
  assert.equal(blocked.vertical, null);
  const alternative = snapPosition(rectangle(535, 298), [obstacle], area, true);
  assert.equal(alternative.valid, true);
  assert.equal(alternative.y, 302);
});

test('stabilité de l’accrochage, décrochage et désactivation', () => {
  const other = rectangle(400, 0);
  const first = snapPosition(rectangle(394, 200), [other], area, true);
  const held = snapPosition(rectangle(413, 200), [other], area, true, 10, first.snap);
  assert.equal(held.x, 400);
  const released = snapPosition(rectangle(420, 200), [other], area, true, 10, held.snap);
  assert.equal(released.x, 420);
  const off = snapPosition(rectangle(394, 200), [other], area, false);
  assert.equal(off.x, 394);
  assert.equal(off.vertical, null);
});

const card = (id, x, y, width = 100, height = 80, locked = false) => ({ id, x, y, width, height, locked });
const applied = (plan, cards) => cards.map((item) => item.id === plan.id ? item : { ...item, ...plan.moves[item.id] });
function assertNoOverlap(id, plan, cards) {
  const final = cards.map((item) => item.id === id ? { ...item, ...plan.rect } : { ...item, ...plan.moves[item.id] });
  for (let i = 0; i < final.length; i++) for (let j = i + 1; j < final.length; j++) assert.equal(overlaps(final[i], final[j]), false);
  for (const item of final) assert.ok(item.x >= 0 && item.x + item.width <= area.width);
}

test('priorité au widget déplacé : B part vers la place libre la plus proche', () => {
  const cards = [card('a', 0, 0), card('b', 200, 0)];
  const plan = planMove('a', { x: 200, y: 0 }, cards, area);
  assert.equal(plan.valid, true);
  assert.deepEqual(plan.rect, { x: 200, y: 0, width: 100, height: 80 });
  assert.deepEqual(Object.keys(plan.moves), ['b']);
  assertNoOverlap('a', plan, cards);
  // Les dimensions de B ne changent jamais.
  assert.equal(applied(plan, cards).find((item) => item.id === 'b').width, 100);
});

test('plusieurs widgets recouverts, tailles différentes, aucune superposition', () => {
  const cards = [card('a', 0, 400, 500, 300), card('b', 0, 0, 200, 150), card('c', 220, 0, 300, 100), card('d', 600, 0, 200, 300)];
  const plan = planMove('a', { x: 0, y: 0 }, cards, area);
  assert.equal(plan.valid, true);
  assert.deepEqual(Object.keys(plan.moves).sort(), ['b', 'c']);
  assertNoOverlap('a', plan, cards);
  assert.equal(plan.moves.d, undefined);
});

test('widget verrouillé : jamais poussé, dépôt refusé sans aucun déplacement', () => {
  const cards = [card('a', 0, 0), card('b', 200, 0, 100, 80, true)];
  const plan = planMove('a', { x: 210, y: 10 }, cards, area);
  assert.equal(plan.valid, false);
  assert.equal(plan.reason, 'locked');
  assert.deepEqual(plan.moves, {});
});

test('zone pleine : le widget poussé descend sous les autres, la zone s’agrandit', () => {
  const narrow = { width: 224, height: 92 };
  const cards = [card('a', 0, 0), card('b', 112, 0)];
  const plan = planMove('a', { x: 112, y: 0 }, cards, narrow);
  assert.equal(plan.valid, true);
  // Aucune place sur la rangée : B passe juste dessous (plus proche que la place quittée par A).
  assert.deepEqual(plan.moves.b, { x: 112, y: 92 });
  assert.ok(plan.moves.b.y + 80 > narrow.height);
  const full = [card('a', 0, 0), card('b', 112, 0), card('c', 0, 300)];
  const deeper = planMove('c', { x: 0, y: 0 }, full, { width: 224, height: 400 });
  assert.equal(deeper.valid, true);
  assertNoOverlap('c', deeper, full);
});

test('déterministe et stable : même demande, même résultat ; destination conservée', () => {
  const cards = [card('a', 0, 0), card('b', 200, 0), card('c', 400, 200)];
  const first = planMove('a', { x: 190, y: 0 }, cards, area);
  assert.deepEqual(planMove('a', { x: 190, y: 0 }, cards, area), first);
  const next = planMove('a', { x: 192, y: 0 }, cards, area, first);
  assert.deepEqual(next.moves.b, first.moves.b);
  assertNoOverlap('a', next, cards);
  // Une destination devenue occupée est abandonnée, jamais conservée.
  const lower = planMove('a', { x: 195, y: 4 }, cards, area, first);
  assertNoOverlap('a', lower, cards);
  // Une destination valide mais nettement plus éloignée que la meilleure est abandonnée.
  const far = planMove('a', { x: 190, y: 0 }, cards, area, { moves: { b: { x: 900, y: 900 } } });
  assert.deepEqual(far.moves.b, first.moves.b);
});

test('magnétisme pendant une prise de place : accroche sur la place de B, guides cohérents', () => {
  const b = rectangle(400, 100, 230, 190);
  const snapped = snapPosition({ ...rectangle(395, 104), width: 230, height: 190 }, [b], area, true, 10, {}, []);
  assert.equal(snapped.x, 400);
  assert.equal(snapped.y, 100);
  assert.equal(snapped.valid, true);
  // Bord droit à 12 px du voisin : espacement standard réellement appliqué.
  const guides = alignmentGuides(rectangle(400, 200), [rectangle(512, 300)], area);
  assert.equal(guides.vertical, 500);
  assert.equal(guides.horizontal, null);
  assert.equal(alignmentGuides(rectangle(400, 300), [rectangle(512, 300)], area).horizontal, 300);
  assert.deepEqual(alignmentGuides({ x: 333, y: 333, width: 101, height: 81 }, [], area), { vertical: null, horizontal: null });
});
