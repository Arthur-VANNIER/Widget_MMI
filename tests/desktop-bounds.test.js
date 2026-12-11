import test from 'node:test';
import assert from 'node:assert/strict';
import { placeOnDisplays, isReachable, displayFor, clampTo } from '../src/shared/desktop-bounds.js';

// Écrans simulés au format d'Electron (pixels logiques). La barre des tâches réduit workArea.
const display = (id, x, y, width, height, scaleFactor = 1, taskbar = 48) =>
  ({ id, scaleFactor, bounds: { x, y, width, height }, workArea: { x, y, width, height: height - taskbar } });
const primary = display(1, 0, 0, 1536, 960, 1.5);           // portable à 150 %
const right = display(2, 1536, 0, 1920, 1080, 1);           // écran externe à 100 %
const left = display(3, -1280, 120, 1280, 1024, 1.25, 0);   // écran à gauche, sans barre des tâches
const minimum = { width: 330, height: 300 };
const fallback = { x: 1144, y: 32, width: 360, height: 420 };

test('place choisie conservée quand son écran est branché', () => {
  const home = { x: 2000, y: 100, width: 360, height: 420 };
  assert.deepEqual(placeOnDisplays(home, [primary, right], minimum, fallback), home);
  assert.equal(displayFor(home, [primary, right]).id, 2);
});

test('écran débranché : écran le plus proche, puis retour à la place choisie au rebranchement', () => {
  const home = { x: 3000, y: 300, width: 360, height: 420 };
  const moved = placeOnDisplays(home, [primary], minimum, fallback);
  assert.ok(isReachable(moved, [primary]));
  assert.equal(moved.x + moved.width, primary.workArea.x + primary.workArea.width, 'calé au bord le plus proche');
  assert.equal(moved.y, 300);
  // La place choisie n'a pas été modifiée : le rebranchement la rend telle quelle.
  assert.deepEqual(placeOnDisplays(home, [primary, right], minimum, fallback), home);
});

test('écran à gauche (coordonnées négatives) débranché : retour sur l’écran principal', () => {
  const home = { x: -900, y: 400, width: 400, height: 400 };
  assert.deepEqual(placeOnDisplays(home, [primary, left], minimum, fallback), home);
  const moved = placeOnDisplays(home, [primary], minimum, fallback);
  assert.equal(moved.x, 0);
  assert.ok(isReachable(moved, [primary]));
});

test('jamais sous la barre des tâches ni hors de la zone utile', () => {
  const home = { x: 1300, y: 800, width: 400, height: 400 };
  const placed = placeOnDisplays(home, [primary], minimum, fallback);
  assert.ok(placed.y + placed.height <= primary.workArea.y + primary.workArea.height);
  assert.ok(placed.x + placed.width <= primary.workArea.x + primary.workArea.width);
});

test('résolution réduite : taille ramenée à l’écran, sans descendre sous le minimum', () => {
  const small = display(1, 0, 0, 800, 600, 1);
  const huge = { x: 0, y: 0, width: 1400, height: 1200 };
  const placed = placeOnDisplays(huge, [small], minimum, fallback);
  assert.deepEqual([placed.width, placed.height], [800, 552]);
  const tiny = display(1, 0, 0, 320, 280, 1, 0);
  const forced = clampTo(huge, tiny.workArea, minimum);
  assert.deepEqual([forced.x, forced.y, forced.width, forced.height], [0, 0, 330, 300], 'le minimum reste prioritaire');
});

test('aucune place enregistrée : position d’ouverture sur l’écran principal', () => {
  assert.deepEqual(placeOnDisplays(null, [primary, right], minimum, fallback), fallback);
});

test('barre du haut seulement à moitié visible : jugée inaccessible', () => {
  assert.equal(isReachable({ x: 1500, y: 100, width: 360, height: 400 }, [primary]), false);
  assert.equal(isReachable({ x: 1400, y: 100, width: 360, height: 400 }, [primary]), true);
  assert.equal(isReachable({ x: 100, y: -20, width: 360, height: 400 }, [primary]), false);
});
