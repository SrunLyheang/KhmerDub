import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badRange, cutArgs } from './trim.js';

test('range: accepts a piece inside the video, refuses the rest', () => {
  assert.equal(badRange(10, 50, 100), null);
  assert.equal(badRange(0, 50, 100), null);
  assert.match(badRange('1', 50, 100)!, /numbers/);
  assert.match(badRange(NaN, 50, 100)!, /numbers/);
  assert.match(badRange(-1, 50, 100)!, /inside the video/);
  assert.match(badRange(10, 120, 100)!, /inside the video/);
  assert.match(badRange(10, 10.5, 100)!, /at least/);
  assert.match(badRange(50, 10, 100)!, /at least/);
  assert.match(badRange(0, 100, 100)!, /whole video/);
});

test('ffmpeg: seeks before the input, keeps the length, fades both edges', () => {
  const a = cutArgs('in.mp4', 10, 25.5);
  assert.ok(a.indexOf('-ss') < a.indexOf('-i'), '-ss before -i keeps the fade on a 0-based timeline: a later cut stays audible');
  assert.equal(a[a.indexOf('-t') + 1], '15.500');
  assert.equal(a[a.indexOf('-ss') + 1], '10.000');
  assert.match(a[a.indexOf('-af') + 1]!, /afade=t=in.*afade=t=out:st=15\.200/);
});
