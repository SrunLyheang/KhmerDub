import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampEnd, clampStart, edges, fmt, nearest, slide, step } from './clipEdit.js';

const lines = [
  { n: 1, start: 0.1, end: 3, text: 'a' },
  { n: 2, start: 5, end: 9, text: 'b' },
  { n: 3, start: 12, end: 19.9, text: 'c' },
];

test('edges: a start 0.2 s before each line (not before 0), an end 0.3 s after (not past the part)', () => {
  assert.deepEqual(edges(lines, 20), { starts: [0, 4.8, 11.8], ends: [3.3, 9.3, 20] });
});

test('snap and step: nearest point; the next or previous one; nothing that way keeps the time', () => {
  const { starts } = edges(lines, 20);
  assert.equal(nearest(6, starts), 4.8);
  assert.equal(nearest(9, starts), 11.8);
  assert.equal(nearest(7, []), 7);
  assert.equal(step(4.8, starts, 1), 11.8);
  assert.equal(step(4.8, starts, -1), 0);
  assert.equal(step(11.8, starts, 1), 11.8);
  assert.equal(step(6, starts, -1), 4.8);
});

test('clamp: at least 10 s between start and end, inside the part; times read as m:ss.s', () => {
  assert.equal(clampStart(50, 55), 45);
  assert.equal(clampStart(-3, 55), 0);
  assert.equal(clampEnd(12, 10, 100), 20);
  assert.equal(clampEnd(130, 10, 100), 100);
  assert.equal(fmt(65.34), '1:05.3');
});

test('slide: a handmade window keeps its length, snaps its start to a line gap that fits, stays inside the part', () => {
  const starts = [0, 4.8, 11.8];
  assert.equal(slide(5.5, 10, starts, 20), 4.8, 'nearest gap');
  assert.equal(slide(11, 10, starts, 20), 4.8, '11.8 + 10 would run past the part');
  assert.equal(slide(7.3, 10, starts, 20, true), 7.3, 'Shift: free');
  assert.equal(slide(15, 10, starts, 20, true), 10, 'free, still inside');
  assert.equal(slide(-3, 10, [], 20), 0);
});
