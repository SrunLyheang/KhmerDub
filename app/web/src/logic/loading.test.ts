import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fraction, LOAD_STEPS, progressLine, stepStates } from './loading.js';

test('stepStates marks the steps before, at and after the current stage', () => {
  assert.deepEqual(stepStates('info'), ['current', 'later', 'later', 'later', 'later']);
  assert.deepEqual(stepStates('audio'), ['done', 'done', 'current', 'later', 'later']);
  assert.deepEqual(stepStates('checking'), ['done', 'done', 'done', 'done', 'current']);
  assert.equal(LOAD_STEPS.length, 5);
});

test('fraction and progressLine show only what is known', () => {
  assert.equal(fraction({ downloaded: 50, total: 200 }), 0.25);
  assert.equal(fraction({ downloaded: 50 }), null);
  assert.equal(fraction({ downloaded: 300, total: 200 }), 1);
  assert.equal(progressLine({ videoId: 'x', stage: 'video', downloaded: 45_200_000, total: 120_000_000, speed: 3_200_000, eta: 75 }), '45.2 MB of 120 MB · 3.2 MB/s · about 1 min left');
  assert.equal(progressLine({ videoId: 'x', stage: 'video', downloaded: 1_000_000, eta: 12 }), '1.0 MB · 12 s left');
  assert.equal(progressLine({ videoId: 'x', stage: 'info' }), '');
});
