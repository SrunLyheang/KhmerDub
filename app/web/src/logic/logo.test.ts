import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepInside, logoWidth, presetCentre } from './logo.js';

test('presetCentre: bottom-centre of a 9:16 cover sits above the cropped bottom; a dragged point is kept as it is', () => {
  const c = presetCentre('bottom-center', 9 / 16, 0.3);
  assert.equal(c.x, 0.5);
  assert.ok(c.y < 0.85 && c.y > 0.6, String(c.y));
  assert.deepEqual(presetCentre({ x: 0.2, y: 0.9 }, 9 / 16, 0.3), { x: 0.2, y: 0.9 });
  assert.equal(logoWidth('bottom-center'), 0.6);
  assert.equal(logoWidth('top-left'), 0.35);
});

test('keepInside: the logo never leaves the picture', () => {
  assert.deepEqual(keepInside({ x: 0, y: 1 }, 0.4, 0.2), { x: 0.2, y: 0.9 });
  assert.deepEqual(keepInside({ x: 0.5, y: 0.5 }, 0.4, 0.2), { x: 0.5, y: 0.5 });
});
