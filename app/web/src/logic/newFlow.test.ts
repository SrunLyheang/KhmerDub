import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startLabel, stepReason, type FlowFacts } from './newFlow.js';

const ok: FlowFacts = { rerun: false, bad: false, sources: 1, errors: 0, queueBusy: false };

test('stepReason: nothing is wrong, nothing is said', () => {
  for (const step of ['source', 'look', 'start'] as const) assert.equal(stepReason(step, ok), '');
});

test('stepReason: step 1 asks for a video, and for red lines to be fixed first', () => {
  assert.equal(stepReason('source', { ...ok, sources: 0 }), 'Paste a video link or choose a video file first.');
  assert.equal(stepReason('source', { ...ok, bad: true, sources: 0 }), 'Fix or remove the lines marked red.');
  assert.equal(stepReason('source', { ...ok, sources: 0, rerun: true }), '', 'Render again has its source already');
});

test('stepReason: step 2 reports wrong settings at once', () => {
  assert.equal(stepReason('look', { ...ok, errors: 2 }), 'Fix the settings marked above first.');
});

test('stepReason: step 3 names what is missing, in order', () => {
  assert.equal(stepReason('start', { ...ok, bad: true, errors: 1 }), 'Fix or remove the lines marked red in step 1.');
  assert.equal(stepReason('start', { ...ok, sources: 0, errors: 1 }), 'Paste a video link or choose a video file first.');
  assert.equal(stepReason('start', { ...ok, errors: 1 }), 'Fix the settings marked in Look & sound first.');
  assert.equal(stepReason('start', { ...ok, rerun: true, sources: 0, errors: 1 }), 'Fix the settings marked in Look & sound first.');
  assert.equal(stepReason('start', { ...ok, rerun: true, sources: 0 }), '');
});

test('startLabel: Start, Add to queue, and how many', () => {
  assert.equal(startLabel({ rerun: false, queueBusy: false, sources: 1 }), 'Start');
  assert.equal(startLabel({ rerun: false, queueBusy: false, sources: 0 }), 'Start');
  assert.equal(startLabel({ rerun: false, queueBusy: false, sources: 3 }), 'Start 3 movies');
  assert.equal(startLabel({ rerun: false, queueBusy: true, sources: 1 }), 'Add to queue');
  assert.equal(startLabel({ rerun: false, queueBusy: true, sources: 2 }), 'Add 2 to the queue');
  assert.equal(startLabel({ rerun: true, queueBusy: true, sources: 0 }), 'Render again');
});
