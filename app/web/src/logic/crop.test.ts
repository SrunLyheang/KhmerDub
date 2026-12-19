import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeEdge } from './crop.js';

const box = { x: 0, y: 0.341667, w: 1, h: 0.316667 };

test('placeEdge rounds a dragged edge to 0.001 (about 2 px on 1920 rows), not 1 %', () => {
  assert.equal(placeEdge('top', 0.3424, box).y, 0.342);
  assert.equal(placeEdge('top', 0.3426, box).y, 0.343);
  const moved = placeEdge('top', 0.3424, box);
  assert.ok(Math.abs(moved.y + moved.h - (box.y + box.h)) < 0.0006);
});

test('placeEdge keeps the box inside the frame and at least 30 % each way', () => {
  assert.equal(placeEdge('bottom', 2, box).y + placeEdge('bottom', 2, box).h <= 1 + 1e-9, true);
  assert.ok(placeEdge('bottom', 0, box).h >= 0.3);
  assert.ok(placeEdge('left', 5, box).w >= 0.3);
  assert.equal(placeEdge('right', 5, { ...box, x: 0.0003 }).x + placeEdge('right', 5, { ...box, x: 0.0003 }).w <= 1 + 1e-9, true);
  assert.equal(placeEdge('top', -3, box).y, 0);
});
