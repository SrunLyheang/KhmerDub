import { test } from 'node:test';
import assert from 'node:assert/strict';
import { musicGroups, trackLabel } from './musicGroups.js';

test('musicGroups: free and copyrighted apart, popular first in tracks.json order, the rest A-Z', () => {
  const m = { files: ['b.mp3', 'Fight.mp3', 'Windy Hill.mp3', 'A (No Copyright Music).mp3', 'Everglow.mp3', 'z.mp3'], free: ['Everglow.mp3'], popular: ['Fight.mp3', 'Windy Hill.mp3', 'z.mp3'] };
  assert.deepEqual(musicGroups(m), { free: ['A (No Copyright Music).mp3', 'Everglow.mp3'], copyrighted: ['Fight.mp3', 'Windy Hill.mp3', 'z.mp3', 'b.mp3'] });
  assert.equal(trackLabel('Fight.mp3', m), '★ Fight');
  assert.equal(trackLabel('A (No Copyright Music).mp3', m), 'A');
});

test('mood tags follow the name; counts cover safe-to-post tracks only', async () => {
  const { moodCounts, moodSummary } = await import('./musicGroups.js');
  const m = { files: ['Fight.mp3', 'Calm (No Copyright Music).mp3', 'Rain.mp3'], free: ['Rain.mp3'], popular: ['Fight.mp3'], moods: { 'Fight.mp3': { moods: ['action' as const, 'tense' as const], by: 'app' as const }, 'Calm (No Copyright Music).mp3': { moods: ['calm' as const], by: 'owner' as const }, 'Rain.mp3': { moods: ['sad' as const, 'calm' as const], by: 'app' as const } } };
  assert.equal(trackLabel('Fight.mp3', m), '★ Fight · action, tense');
  assert.equal(trackLabel('Calm (No Copyright Music).mp3', m), 'Calm · calm');
  const c = moodCounts(m);
  assert.deepEqual([c.calm, c.sad, c.action, c.tense], [2, 1, 0, 0], 'Fight is copyrighted: it does not count');
  assert.equal(moodSummary(c), 'tense 0 · action 0 · sad 1 · romantic 0 · happy 0 · calm 2 · mysterious 0');
});
