import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, mayGoTo, refusesAngles, stripAngles } from './platforms.js';

test('mayGoTo: the full video only to YouTube; a part everywhere but YouTube unless it may', () => {
  assert.deepEqual((['facebook', 'tiktok', 'youtube'] as const).filter((p) => mayGoTo(p, 'full', false)), ['youtube']);
  assert.deepEqual((['facebook', 'tiktok', 'youtube'] as const).filter((p) => mayGoTo(p, 'ep01', false)), ['facebook', 'tiktok']);
  assert.deepEqual((['facebook', 'tiktok', 'youtube'] as const).filter((p) => mayGoTo(p, 'ep01', true)), ['facebook', 'tiktok', 'youtube']);
});

test('angles: only YouTube refuses them; stripping removes them', () => {
  assert.equal(refusesAngles('youtube', 'a <b>'), true);
  assert.equal(refusesAngles('tiktok', 'a <b>'), false);
  assert.equal(stripAngles('<<a>b>'), 'ab');
});

test('limits: the numbers posting used before unit 116', () => {
  assert.deepEqual(LIMITS, { tiktok: { maxMinutes: 60, maxGb: 5 }, facebook: { maxMinutes: null, maxGb: 5 }, youtube: { maxMinutes: null, maxGb: null } });
});
