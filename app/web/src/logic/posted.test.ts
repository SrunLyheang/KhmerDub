import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HistoryJob, PlannedPost, PlanPart } from '../api/types.js';
import { jobPosted, partPlans, postedText } from './posted.js';

const part = (videoId: string, ep: string, posted?: string): PlanPart => ({ videoId, ep, title: 'Film', partTitle: ep, durationSec: 120, ready: true, whole: false, sent: [], marked: [], ...(posted ? { posted } : {}) });
const post = (videoId: string, ep: string, state: PlannedPost['state']): PlannedPost => ({
  id: `${videoId}-${ep}-${state}`, videoId, ep, title: 'Film', partTitle: ep, sourceUrl: null, at: '2026-10-21T12:00:00Z', platforms: ['tiktok'], tiktok: 'post', ai: true, caption: 'c', captions: {}, speed: '1', state, holdUntil: null, error: null, results: [], removedWithVideo: true, onePart: false, immediate: false,
});

test('postedText says what is out, what is planned and when all is done', () => {
  const c = (posted: number, planned: number, drafted: number, total = 7) => ({ total, posted, planned, drafted });
  assert.equal(postedText(c(0, 0, 0, 0)), '');
  assert.equal(postedText(c(0, 0, 0)), 'Nothing posted yet');
  assert.equal(postedText(c(2, 1, 0)), '2 of 7 posted · 1 scheduled');
  assert.equal(postedText(c(1, 1, 2)), '1 of 7 posted · 1 scheduled · 2 drafted');
  assert.equal(postedText(c(0, 0, 3)), '0 of 7 posted · 3 drafted');
  assert.equal(postedText(c(7, 0, 0)), 'All 7 posted');
  assert.equal(postedText(c(1, 0, 0, 1)), 'Posted');
});

test('jobPosted counts ticked parts and leaves cancelled ones out', () => {
  const job = { videoId: 'a', title: 'Film', url: '', createdAt: '', durationSec: 1, episodes: [
    { id: 'ep01', title: 'Part 1', status: 'done', speeds: [], posted: '2026-10-19' },
    { id: 'ep02', title: 'Part 2', status: 'done', speeds: [] },
    { id: 'ep03', title: 'Part 3', status: 'cancelled', speeds: [], posted: '2026-10-19' },
  ] } as HistoryJob;
  assert.deepEqual(jobPosted(job), { total: 2, posted: 1, planned: 0, drafted: 0 });
  assert.deepEqual(jobPosted(job, partPlans([post('a', 'ep02', 'draft')])), { total: 2, posted: 1, planned: 0, drafted: 1 });
  assert.deepEqual(jobPosted(job, partPlans([post('a', 'ep02', 'draft'), post('a', 'ep02', 'posted')])), { total: 2, posted: 2, planned: 0, drafted: 0 });
});

test('partPlans keeps the furthest post of a part, the earliest when two are alike, and skips failed ones', () => {
  const at = (p: PlannedPost, t: string) => ({ ...p, at: t });
  const m = partPlans([at(post('a', 'ep01', 'draft'), '2026-10-23T00:00:00Z'), at(post('a', 'ep01', 'draft'), '2026-10-22T00:00:00Z'), post('a', 'ep02', 'failed'), post('a', 'ep03', 'hold'), post('a', 'ep03', 'draft')]);
  assert.deepEqual(m.get('a/ep01'), { state: 'drafted', at: '2026-10-22T00:00:00Z' });
  assert.equal(m.get('a/ep02'), undefined);
  assert.equal(m.get('a/ep03')?.state, 'scheduled');
});
