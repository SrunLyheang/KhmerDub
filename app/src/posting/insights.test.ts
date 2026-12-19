import { test } from 'node:test';
import assert from 'node:assert/strict';
import { best, groups, insightsView, median, MIN_GROUP, points, when, zoned } from './insights.js';
import type { AnalyticsPost } from './zernio.js';

const local = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi);
const post = (ref: string, at: Date, views: number, platform: 'facebook' | 'tiktok' = 'facebook'): AnalyticsPost => ({
  ref, platform, caption: null, postedAt: at.toISOString(), url: null, views, likes: null, comments: null, shares: null, saves: null,
});

test('when: weekday, Schedule row and hour in local time', () => {
  assert.deepEqual(when(local(2026, 10, 19, 8, 30)), { weekday: 'monday', slot: 'morning', hour: '8' });
  assert.deepEqual(when(local(2026, 10, 18, 12, 0)), { weekday: 'sunday', slot: 'afternoon', hour: '12' });
  assert.deepEqual(when(local(2026, 10, 24, 19, 59)), { weekday: 'saturday', slot: 'evening', hour: '19' });
});

test('zoned keeps the local offset', () => {
  assert.match(zoned(local(2026, 10, 20, 19, 5)), /^2026-10-20T19:05[+-]\d{2}:\d{2}$/);
});

test('groups: per platform, enough before too few, best median first; a post without a time is left out', () => {
  assert.equal(median([1, 3, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  const posts = [
    ...Array.from({ length: MIN_GROUP }, (_, i) => post(`e${i}`, local(2026, 10, 5 + i * 7, 20), 1000 + i)),
    ...Array.from({ length: 2 }, (_, i) => post(`m${i}`, local(2026, 10, 6 + i, 9), 50_000)),
    { ...post('none', local(2026, 10, 1, 9), 5), postedAt: null },
    post('t', local(2026, 10, 6, 21), 10, 'tiktok'),
  ];
  const g = groups(points(posts));
  const hours = g.filter((x) => x.platform === 'facebook' && x.factor === 'hour');
  assert.deepEqual(hours.map((x) => [x.value, x.n, x.enough]), [['20', MIN_GROUP, true], ['9', 2, false]]);
  assert.equal(g[0]!.platform, 'facebook');
  assert.ok(!g.some((x) => x.n === 1 && x.platform === 'facebook' && x.value === '9' && x.factor === 'slot' && x.medianViews === 5));
});

test('best: the next times at the best hour, best weekday first; nothing without enough posts', () => {
  const mondays = Array.from({ length: MIN_GROUP }, (_, i) => post(`e${i}`, local(2026, 9, 7 + i * 7, 20), 1000));
  const from = local(2026, 10, 18, 10);
  const b = best(groups(points(mondays)), 'facebook', from);
  assert.deepEqual(b.hours.map((h) => h.value), ['20']);
  assert.deepEqual(b.weekdays.map((h) => h.value), ['monday']);
  assert.equal(b.next.length, 3);
  assert.ok(b.next.includes(zoned(local(2026, 10, 19, 20))));
  assert.ok(b.next.every((t) => t.includes('T20:00')));
  assert.deepEqual(best(groups(points(mondays.slice(0, 2))), 'facebook', from).next, []);
  const v = insightsView({ readAt: null, error: null, posts: mondays }, from);
  assert.equal(v.posts, MIN_GROUP);
  assert.deepEqual(v.best.tiktok, { hours: [], weekdays: [], next: [] });
});

test('trend: the last 7 days against the 7 before; null when either week has no posts', async () => {
  const { trend } = await import('./insights.js');
  const now = new Date('2026-10-22T12:00:00Z');
  const post = (daysAgo: number, views: number) => ({ ref: String(daysAgo), platform: 'tiktok' as const, caption: null, postedAt: new Date(now.getTime() - daysAgo * 86_400_000).toISOString(), url: null, views, likes: null, comments: null, shares: null, saves: null });
  assert.deepEqual(trend([post(1, 100), post(3, 300), post(9, 50)], now), { recent: 200, before: 50, nRecent: 2, nBefore: 1 });
  assert.equal(trend([post(1, 100)], now), null);
});
