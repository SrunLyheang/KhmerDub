import { test } from 'node:test';
import assert from 'node:assert/strict';
import { durationOk, episodeName } from './cut.js';

test('durationOk accepts +-1.0 s and rejects 1.2 s', () => {
  assert.ok(durationOk(900, 900));
  assert.ok(durationOk(900.99, 900));
  assert.ok(durationOk(899.0, 900));
  assert.ok(!durationOk(901.2, 900));
  assert.ok(!durationOk(898.8, 900));
});

test('episodeName: two digits, 1 to 99', () => {
  assert.equal(episodeName(1), 'ep01');
  assert.equal(episodeName(10), 'ep10');
  assert.equal(episodeName(99), 'ep99');
});

test('episodeName: 100 or more, zero, negatives and fractions throw', () => {
  for (const bad of [100, 250, 0, -1, 1.5, NaN]) assert.throws(() => episodeName(bad), /1-99/, String(bad));
});
