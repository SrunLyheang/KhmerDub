import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addDays, BadRange, board, displayTitle, period, postsFrom, postsPage } from './analytics.js';
import { makeSocialReadings, moment, type Reading } from './socialReadings.js';
import { PublishError, type Zernio } from './zernio.js';

const r = (over: Partial<Reading>): Reading => ({ platform: 'facebook', postId: 'p1', title: 'ភាគ១ Film 🎬 #fyp #khmer', url: null, postedAt: '2026-10-01T12:00:00Z', takenAt: '2026-10-01', views: 0, likes: 0, comments: 0, shares: 0, saves: 0, ...over });

test('a post gains on each day what its reading grew by since the one before', () => {
  const [p] = postsFrom([r({ takenAt: '2026-10-01', views: 100, likes: 5 }), r({ takenAt: '2026-10-02', views: 160, likes: 7 }), r({ takenAt: '2026-10-03T08:00:00Z', views: 150 })]);
  assert.deepEqual([...p!.days.entries()].map(([d, n]) => [d, n[0], n[1]]), [['2026-10-01', 100, 5], ['2026-10-02', 60, 2], ['2026-10-03', 0, 0]]);
  assert.equal(p!.topic, 'ភាគ១ Film');
});

test('displayTitle drops hashtags and emoji, keeps Khmer words; a caption of only hashtags keeps them as words', () => {
  assert.equal(displayTitle('ភាគ៤ ប្តីគ្មានតម្លៃ 🎬 (បកប្រែជាភាសាខ្មែរ)\n#fyp #khmer'), 'ភាគ៤ ប្តីគ្មានតម្លៃ (បកប្រែជាភាសាខ្មែរ)');
  assert.equal(displayTitle('#fyp #រឿងai'), 'fyp រឿងai');
  assert.equal(displayTitle('🎬'), 'Untitled post');
});

test('ranges: presets, all, custom with its checks', () => {
  assert.deepEqual(period('2026-10-19', '7d'), ['2026-10-13', '2026-10-19', 'Last 7 days']);
  assert.deepEqual(period('2026-10-19', 'all', null, null, '2026-09-01'), ['2026-09-01', '2026-10-19', 'All time']);
  assert.deepEqual(period('2026-10-19', 'custom', '2026-10-01', '2026-10-05'), ['2026-10-01', '2026-10-05', 'Oct 1 – Oct 5']);
  assert.throws(() => period('2026-10-19', 'custom', '2026-10-05', '2026-10-01'), BadRange);
  assert.throws(() => period('2026-10-19', 'custom', '2026-01-01', '2026-10-01'), /at most 90/);
  assert.throws(() => period('2026-10-19', 'nope'), /Pick a time range/);
  assert.equal(addDays('2026-10-31', 1), '2026-11-01');
});

test('board: totals against the range before, platforms, ranking, pages and insights', () => {
  const rows: Reading[] = [];
  ['2026-09-07', '2026-09-14', '2026-09-21'].forEach((d, i) => rows.push(r({ postId: `m${i}`, postedAt: `${d}T12:00:00Z`, takenAt: d, views: 5000 })));
  ['2026-09-10', '2026-09-17', '2026-09-24', '2026-10-01'].forEach((d, i) => rows.push(r({ postId: `t${i}`, postedAt: `${d}T12:00:00Z`, takenAt: d, views: 500, likes: 50 })));
  rows.push(r({ platform: 'tiktok', postId: 'x', postedAt: '2026-10-10T12:00:00Z', takenAt: '2026-10-10', views: 9000, likes: 90 }));
  const b = board(postsFrom(rows), '2026-10-19T00:00:00Z', '2026-10-19', '30d');
  assert.equal(b.range.start, '2026-09-20');
  assert.equal(b.metrics[0]!.value, 5000 + 500 + 500 + 9000);
  assert.equal(b.series.length, 30);
  assert.deepEqual(b.topPosts.map((p) => p.id), ['tiktok:x', 'facebook:m2', 'facebook:t2', 'facebook:t3']);
  assert.ok(b.insights.some((i) => i.kind === 'weekday' && /Mondays/.test(i.headline)));
  assert.ok(b.insights.some((i) => i.kind === 'post'));
  assert.equal(b.platforms.find((p) => p.id === 'tiktok')!.views, 9000);
  assert.deepEqual(postsPage(postsFrom(rows), '2026-10-19', '30d', 'facebook').posts.map((p) => p.id), ['facebook:m2', 'facebook:t2', 'facebook:t3']);
  assert.throws(() => postsPage(postsFrom(rows), '2026-10-19', '30d', 'all', null, null, 9), /doesn't exist/);
  assert.throws(() => board([], null, '2026-10-19', '30d', 'myspace'), /platform/);
  assert.equal(board([], null, '2026-10-19', '7d').updated, null);
});

test('readings: lifetime + day by day stored, an unchanged post not stored again, no add-on keeps the lifetime numbers', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soc-'));
  let views = 10;
  let addon = true;
  const z = {
    configured: () => true,
    accounts: async () => [{ id: 'a', platform: 'facebook' as const, username: 'Page', key: 1 as const }],
    analyticsPosts: async (_p: string, _a: string, _k: number, source?: string) => (source ? [] : [{ ref: 'p1', platform: 'facebook' as const, caption: 'Hi', postedAt: '2026-10-01T12:00:00Z', url: null, views, likes: 1, comments: 0, shares: 0, saves: 0 }]),
    postTimeline: async () => {
      if (!addon) throw new PublishError("Zernio's Analytics add-on is needed.", 402);
      return [{ date: '2026-10-01', views: 4, likes: 0, comments: 0, shares: 0, saves: 0 }, { date: '2026-10-02', views: 10, likes: 1, comments: 0, shares: 0, saves: 0 }];
    },
  } as unknown as Zernio;
  const s = makeSocialReadings({ jobsDir, zernio: z, now: () => new Date('2026-10-03T00:00:00Z') });
  assert.equal(s.updated(), null);
  await s.fetch();
  assert.equal(s.load().length, 3);
  await s.fetch();
  assert.equal(s.load().length, 3);
  views = 12;
  addon = false;
  const out = await s.fetch();
  assert.equal(s.load().length, 4);
  assert.match(out[0]!.reason ?? '', /add-on/);
  assert.equal(s.updated(), '2026-10-03T00:00:00.000Z');
  assert.equal(moment('2026-10-02').getHours(), 12);
  assert.equal(moment('2026-10-02T10:00:00+0700').toISOString(), '2026-10-02T03:00:00.000Z');
});

test('readings: a 429 on a timeline stops the timeline calls for that account', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soc-'));
  let calls = 0;
  const post = (ref: string) => ({ ref, platform: 'facebook' as const, caption: 'Hi', postedAt: '2026-10-01T12:00:00Z', url: null, views: 1, likes: 0, comments: 0, shares: 0, saves: 0 });
  const z = {
    configured: () => true,
    accounts: async () => [{ id: 'a', platform: 'facebook' as const, username: 'Page', key: 1 as const }],
    analyticsPosts: async (_p: string, _a: string, _k: number, source?: string) => (source ? [] : [post('p1'), post('p2'), post('p3')]),
    postTimeline: async () => {
      calls++;
      throw new PublishError("Zernio's rate limit is reached.", 429);
    },
  } as unknown as Zernio;
  const out = await makeSocialReadings({ jobsDir, zernio: z, timelineGapMs: 0 }).fetch();
  assert.equal(calls, 1);
  assert.equal(out[0]!.read, 3);
  assert.match(out[0]!.reason ?? '', /rate limit/);
});
