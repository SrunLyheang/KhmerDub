import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { InsightGroup, InsightsView, Platform } from '../api/types.js';
import { axisHour, compact, dayCells, dayShare, hourCells, nearZero, nextTimes, shortHour, shownPlatforms, sortTop, takeaway } from './bestTimes.js';

const g = (platform: Platform, factor: InsightGroup['factor'], value: string, medianViews: number, n: number): InsightGroup => ({ platform, factor, value, medianViews, n, enough: n >= 5 });
const groups: InsightGroup[] = [
  g('tiktok', 'hour', '17', 9600, 7),
  g('tiktok', 'hour', '12', 7700, 15),
  g('tiktok', 'hour', '13', 5500, 8),
  g('tiktok', 'hour', '9', 1600, 5),
  g('tiktok', 'hour', '22', 20000, 2), // Too few: never the scale's top
  g('facebook', 'weekday', 'sunday', 697, 16),
  g('facebook', 'weekday', 'wednesday', 161, 20),
  g('youtube', 'hour', '19', 4, 3),
];
const empty = { hours: [], weekdays: [], next: [] };
const ins: InsightsView = {
  readAt: '2026-11-02T00:00:00Z', error: null, posts: 281, minGroup: 5, groups,
  best: {
    tiktok: { hours: [groups[0]!, groups[1]!, groups[2]!], weekdays: [g('tiktok', 'weekday', 'friday', 1, 5)], next: ['2026-11-05T17:00+07:00', '2026-11-04T17:00+07:00'] },
    facebook: { ...empty, next: ['2026-11-06T05:00+07:00'] },
    youtube: empty,
  },
  top: [
    { platform: 'tiktok', title: 'a', views: 212_000, postedAt: null, engagement: 17_730 },
    { platform: 'tiktok', title: 'b', views: 196_000, postedAt: null, engagement: 26_375 },
    { platform: 'facebook', title: 'c', views: 149_000, postedAt: null, engagement: 9_810 },
    { platform: 'youtube', title: 'd', views: 0, postedAt: null, engagement: 0 },
  ],
  trend: null,
};

test('labels', () => {
  assert.equal(compact(9600), '9.6k');
  assert.equal(compact(7000), '7k');
  assert.equal(compact(212_000), '212k');
  assert.equal(compact(486.4), '486');
  assert.equal(shortHour(17), '5 PM');
  assert.equal(shortHour(0), '12 AM');
  assert.deepEqual([0, 5, 12, 23].map(axisHour), ['12a', '5a', '12p', '11p']);
  assert.deepEqual(shownPlatforms('all'), ['facebook', 'tiktok', 'youtube']);
  assert.deepEqual(shownPlatforms('youtube'), ['youtube']);
});

test('hour cells: 24, own scale, counted hours only, top 3 placed', () => {
  const row = hourCells(groups, 'tiktok');
  assert.equal(row.length, 24);
  assert.deepEqual([row[17]!.level, row[17]!.place], [6, 1]);
  assert.deepEqual([row[12]!.place, row[13]!.place, row[9]!.place], [2, 3, 0]);
  assert.equal(row[9]!.level, 1); // 1600 / 9600 rounds to 1 step, never 0 while it counts
  assert.deepEqual([row[22]!.enough, row[22]!.level, row[22]!.n], [false, 0, 2]);
  assert.deepEqual([row[3]!.n, row[3]!.enough], [0, false]);
  assert.ok(hourCells(groups, 'youtube').every((c) => c.level === 0));
});

test('day cells: Sunday first, bar share of the best day', () => {
  const row = dayCells(groups, 'facebook');
  assert.equal(row[0]!.key, 'sunday');
  assert.equal(row[0]!.place, 1);
  assert.equal(dayShare(row, row[0]!), 1);
  assert.equal(Math.round(dayShare(row, row[3]!) * 100), 23);
  assert.equal(dayShare(row, row[1]!), 0);
});

test('takeaway: best hours and days, or too early', () => {
  assert.deepEqual(takeaway(ins, 'tiktok'), { head: '5 PM, then 12 PM and 1 PM', body: '5 PM leads with 9.6k median views. Best days: Friday.' });
  assert.equal(takeaway(ins, 'youtube').head, 'Too early to tell');
  assert.match(takeaway(ins, 'youtube').body, /^3 posts with a time so far; an hour counts once it has 5\./);
});

test('next times merge soonest first', () => {
  assert.deepEqual(nextTimes(ins, ['facebook', 'tiktok']).map((n) => n.platform), ['tiktok', 'tiktok', 'facebook']);
  assert.deepEqual(nextTimes(ins, ['youtube']), []);
});

test('near zero and top posts', () => {
  assert.equal(nearZero(ins, 'youtube'), true);
  assert.equal(nearZero(ins, 'tiktok'), false);
  assert.deepEqual(sortTop(ins.top, ['facebook', 'tiktok', 'youtube'], 'views').map((t) => t.title), ['a', 'b', 'c']);
  assert.deepEqual(sortTop(ins.top, ['facebook', 'tiktok'], 'rate').map((t) => t.title), ['b', 'a', 'c']);
  assert.deepEqual(sortTop(ins.top, ['facebook'], 'engagement').map((t) => t.title), ['c']);
});
