import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLIP_LENGTH_CHOICES, clipLabel } from './clips.js';

test('clips: a label names the clip, its part and its length; "AI picks" comes first', () => {
  const c = { n: 2, ep: 'ep03', file: 'ep03_clip2.mp4', start: 20.8, end: 66.3, from: 3, to: 7, hook: 'h', reason: 'r' };
  assert.equal(clipLabel(c, { episodes: [{ id: 'ep03', title: 'Part 3' }] as never }), 'Clip 2 · Part 3 · 0:46');
  assert.equal(clipLabel(c, { episodes: [] }), 'Clip 2 · ep03 · 0:46');
  assert.equal(CLIP_LENGTH_CHOICES[0]!.value, 'auto');
});
