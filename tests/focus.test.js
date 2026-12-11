import test from 'node:test';
import assert from 'node:assert/strict';
import { FocusTimer, FOCUS_DURATION } from '../src/widgets/focus/model.js';

test('démarrer une seule fois, mettre en pause puis reprendre sans perdre de temps', () => {
  let now = 10000;
  const timer = new FocusTimer(() => now);
  assert.equal(timer.snapshot().remaining, FOCUS_DURATION);
  timer.start();
  now += 4500;
  timer.start();
  assert.equal(timer.snapshot().remaining, FOCUS_DURATION - 4500);
  timer.pause();
  now += 90000;
  assert.equal(timer.snapshot().remaining, FOCUS_DURATION - 4500);
  timer.start();
  now += 1500;
  assert.equal(timer.snapshot().remaining, FOCUS_DURATION - 6000);
});

const MIN = 60000;

test('rattraper une longue absence : fin de session datée de son échéance, pause enchaînée', () => {
  let now = 0;
  const timer = new FocusTimer(() => now);
  timer.start();
  now += 12 * MIN;
  assert.equal(timer.snapshot().remaining, 13 * MIN);
  now += 15 * MIN; // 2 minutes après la fin de la session
  const state = timer.snapshot();
  assert.equal(state.phase, 'break');
  assert.equal(state.status, 'running');
  assert.equal(state.remaining, 3 * MIN);
  assert.deepEqual(timer.drain(), [{ type: 'work-finished', at: FOCUS_DURATION }]);
  assert.deepEqual(timer.drain(), []);
  now += 4 * MIN; // pause finie pendant l'absence : la session suivante attend
  assert.deepEqual(timer.drain(), [{ type: 'break-finished', at: FOCUS_DURATION + 5 * MIN, long: false }]);
  assert.equal(timer.snapshot().status, 'idle');
  assert.equal(timer.snapshot().phase, 'work');
});

test('cycle : pause longue après la quatrième session, puis nouveau cycle', () => {
  let now = 0;
  const timer = new FocusTimer(() => now, 25 * MIN, { short: 5 * MIN, long: 15 * MIN });
  const phases = [];
  for (let session = 1; session <= 4; session++) {
    timer.start();
    now += 25 * MIN;
    phases.push(timer.snapshot().phase);
    now += timer.snapshot().remaining;
    timer.snapshot();
  }
  assert.deepEqual(phases, ['break', 'break', 'break', 'longBreak']);
  assert.equal(timer.drain().filter((event) => event.type === 'work-finished').length, 4);
  assert.equal(timer.snapshot().completed, 0);
  // Durées des pauses changées : appliquées à la pause suivante seulement.
  timer.start();
  now += 25 * MIN;
  assert.equal(timer.snapshot().phase, 'break'); // pause en cours
  timer.setBreaks(10, 20);
  assert.equal(timer.snapshot().duration, 5 * MIN);
  now += 5 * MIN;
  timer.start();
  now += 25 * MIN;
  assert.equal(timer.snapshot().duration, 10 * MIN);
});

test('réinitialiser : session remise à zéro, pause passée', () => {
  let now = 0;
  const timer = new FocusTimer(() => now);
  for (const state of ['running', 'paused']) {
    timer.start();
    now += 5000;
    if (state === 'paused') timer.pause();
    assert.equal(timer.reset().remaining, FOCUS_DURATION);
    assert.equal(timer.snapshot().status, 'idle');
  }
  timer.start();
  now += FOCUS_DURATION;
  assert.equal(timer.snapshot().phase, 'break');
  const skipped = timer.reset();
  assert.equal(skipped.phase, 'work');
  assert.equal(skipped.status, 'idle');
  assert.equal(skipped.completed, 1);
});

test('durée personnalisée conservée par la réinitialisation et bloquée en session', () => {
  const timer = new FocusTimer(() => 0);
  assert.equal(timer.setDuration(30).remaining, 30 * 60000);
  timer.start();
  assert.equal(timer.setDuration(35).duration, 30 * 60000);
  timer.pause();
  assert.equal(timer.setDuration(35).duration, 30 * 60000);
  assert.equal(timer.reset().remaining, 30 * 60000);
  assert.throws(() => timer.setDuration(181));
});

