import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeWay, digest, formatChange, formatDay, formatValue, geometry, shiftDay } from './analytics.js';

test('formatting: counts, percents, changes and days', () => {
  assert.equal(formatValue(null), '–');
  assert.equal(formatValue(1234), '1,234');
  assert.equal(formatValue(123456, 'count', true), '123.5K');
  assert.equal(formatValue(0.0456, 'percent'), '4.6%');
  assert.equal(formatChange(0.14), '+14%');
  assert.equal(formatChange(-0.08), '−8%');
  assert.equal(formatChange(null), null);
  assert.equal(changeWay(0.001), 'flat');
  assert.equal(formatDay('2026-10-19'), 'Oct 19');
  assert.equal(shiftDay('2026-10-31', 1), '2026-11-01');
});

test('chart geometry: a round top, the first, middle and last day labelled', () => {
  const g = geometry([0, 37, 120], 30, 600);
  assert.deepEqual(g.ticks, [0, 50, 100, 150, 200]);
  assert.deepEqual(g.labelled, [0, 14, 29]);
  assert.equal(g.x(0), 48);
  assert.equal(g.x(29), 588);
});

test('digest: views with the change, posts, best post and platform', () => {
  const lines = digest({ metrics: [{ id: 'views', value: 1500, change: 0.25 }, { id: 'posts', value: 1, change: null }], topPosts: [{ topic: 'Part 1', platformName: 'Facebook', views: 900 }], platforms: [{ name: 'TikTok', views: 600 }, { name: 'Facebook', views: 900 }] });
  assert.deepEqual(lines, ['1,500 new views (up 25% on the period before).', '1 post published.', 'Best post: “Part 1” on Facebook, 900 views.', 'Best platform: Facebook, 900 views.']);
});
