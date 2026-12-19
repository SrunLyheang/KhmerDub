import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HistoryEpisode, HistoryJob, PlannedPost } from '../api/types.js';
import { failedPostKeys, inShow, marksText, movieMarks, partMark, platformCount, platformItems, platformWord, postedPlatforms, showCounts, youtubeMark, type PartMark } from './library.js';
import { partPlans } from './posted.js';

const ep = (id: string, status: HistoryEpisode['status'], posted?: string): HistoryEpisode => ({ id, title: id, status, speeds: [], ...(posted ? { posted } : {}) });
const job = (episodes: HistoryEpisode[]): HistoryJob => ({ videoId: 'a', title: 'Film', url: '', createdAt: '', durationSec: 60, episodes });
const post = (ep: string, state: PlannedPost['state']): PlannedPost => ({
  id: `${ep}-${state}`, videoId: 'a', ep, title: 'Film', partTitle: ep, sourceUrl: null, at: '2026-10-21T12:00:00Z', platforms: ['tiktok'], tiktok: 'post', ai: true, caption: 'c', captions: {}, speed: '1', state, holdUntil: null, error: null, results: [], removedWithVideo: true, onePart: false, immediate: false,
});

test('partMark: a finished part is ready until a post or a tick says more; a failed post shows only when nothing better exists', () => {
  const posts = [post('ep02', 'scheduled'), post('ep03', 'draft'), post('ep04', 'failed'), post('ep05', 'failed'), post('ep05', 'scheduled'), post('ep06', 'posted')];
  const plans = partPlans(posts);
  const failed = failedPostKeys(posts, plans);
  assert.deepEqual([...failed], ['a/ep04']);
  const mark = (id: string, status: HistoryEpisode['status'] = 'done', posted?: string) => partMark('a', ep(id, status, posted), plans, failed);
  assert.equal(mark('ep01'), 'ready');
  assert.equal(mark('ep02'), 'scheduled');
  assert.equal(mark('ep03'), 'drafted');
  assert.equal(mark('ep04'), 'failed');
  assert.equal(mark('ep05'), 'scheduled');
  assert.equal(mark('ep06'), 'posted');
  assert.equal(mark('ep07', 'done', '2026-10-19'), 'posted');
  assert.equal(mark('ep08', 'failed'), 'failed');
  assert.equal(mark('ep09', 'running'), 'working');
  assert.equal(mark('ep10', 'pending'), 'waiting');
  assert.equal(mark('ep11', 'review'), 'review');
});

test('movieMarks leaves skipped parts out and counts the rest', () => {
  const m = movieMarks(job([ep('ep01', 'done', 'x'), ep('ep02', 'done'), ep('ep03', 'cancelled'), ep('ep04', 'pending')]), new Map(), new Set());
  assert.deepEqual(m.parts.map((p) => p.mark), ['posted', 'ready', 'waiting']);
  assert.equal(m.counts.ready, 1);
  assert.equal(marksText(m.counts), '1 ready to post · 1 posted · 1 being made');
});

test('marksText is empty for no parts and says the urgent things first', () => {
  const zero = { posted: 0, scheduled: 0, drafted: 0, ready: 0, failed: 0, working: 0, waiting: 0, review: 0 };
  assert.equal(marksText(zero), '');
  assert.equal(marksText({ ...zero, posted: 3, scheduled: 2, drafted: 1, failed: 1 }), '1 failed · 1 draft · 2 scheduled · 3 posted');
});

test('the filters: Posted needs every finished part out; Scheduled counts drafts; Problems is failures', () => {
  const none = { posted: 0, scheduled: 0, drafted: 0, ready: 0, failed: 0, working: 0, waiting: 0, review: 0 };
  const M = (counts: typeof none, youtube: PartMark | null = null) => ({ counts, youtube });
  const allOut = { ...none, posted: 4 };
  const mixed = { ...none, posted: 2, ready: 1 };
  const drafted = { ...none, drafted: 1 };
  const broken = { ...none, posted: 1, failed: 1 };
  assert.equal(inShow('posted', M(allOut), false), true);
  assert.equal(inShow('posted', M(mixed), false), false);
  assert.equal(inShow('posted', M(none), false), false);
  assert.equal(inShow('ready', M(mixed), false), true);
  assert.equal(inShow('new', M(mixed), false), false);
  assert.equal(inShow('new', M({ ...none, ready: 2 }), false), true);
  assert.equal(inShow('new', M({ ...none, ready: 2 }, 'scheduled'), false), false);
  assert.equal(inShow('scheduled', M(drafted), false), true);
  assert.equal(inShow('problems', M(broken), false), true);
  assert.equal(inShow('posted', M(broken), false), false);
  assert.equal(inShow('needs', M(none), true), true);
  assert.equal(inShow('all', M(none), false), true);
  const counts = showCounts([
    { marks: { parts: [], counts: allOut, youtube: null }, needsYou: false },
    { marks: { parts: [], counts: mixed, youtube: null }, needsYou: true },
    { marks: { parts: [], counts: broken, youtube: null }, needsYou: false },
  ]);
  assert.deepEqual(counts, { all: 3, needs: 1, new: 0, ready: 1, scheduled: 0, posted: 1, problems: 1 });
});

test('youtubeMark: the whole movie on YouTube, only for a movie in two or more parts', () => {
  const two = (youtubeAt?: string, status: HistoryEpisode['status'] = 'done') => ({ ...job([ep('ep01', 'done'), ep('ep02', status)]), ...(youtubeAt ? { youtubeAt } : {}) });
  const post2 = (state: PlannedPost['state']) => ({ ...post('full', state), ep: 'full' });
  const none = new Map();
  assert.equal(youtubeMark(job([ep('ep01', 'done')]), none, new Set()), null);
  assert.equal(youtubeMark(two(), none, new Set()), 'ready');
  assert.equal(youtubeMark(two(undefined, 'running'), none, new Set()), 'waiting');
  assert.equal(youtubeMark(two('2026-10-20T00:00:00Z'), none, new Set()), 'posted');
  for (const [state, mark] of [['draft', 'drafted'], ['scheduled', 'scheduled'], ['posted', 'posted']] as const) assert.equal(youtubeMark(two(), partPlans([post2(state)]), new Set()), mark);
  const failedOnly = [post2('failed')];
  assert.equal(youtubeMark(two(), partPlans(failedOnly), failedPostKeys(failedOnly, partPlans(failedOnly))), 'failed');
  const zero = { posted: 3, scheduled: 0, drafted: 0, ready: 0, failed: 0, working: 0, waiting: 0, review: 0 };
  assert.equal(inShow('ready', { counts: zero, youtube: 'ready' }, false), true);
  assert.equal(inShow('scheduled', { counts: zero, youtube: 'scheduled' }, false), true);
  assert.equal(inShow('problems', { counts: zero, youtube: 'failed' }, false), true);
});

test('postedPlatforms: only posted posts count, each platform once, in a fixed order', () => {
  const posts = [{ ...post('ep01', 'posted'), platforms: ['youtube', 'tiktok'] as PlannedPost['platforms'] }, { ...post('ep02', 'posted'), platforms: ['facebook', 'tiktok'] as PlannedPost['platforms'] }, { ...post('ep03', 'scheduled'), videoId: 'b' }];
  assert.deepEqual(postedPlatforms(posts).get('a'), ['tiktok', 'facebook', 'youtube']);
  assert.equal(postedPlatforms(posts).has('b'), false);
});

test('platformCount on YouTube: the full video and its Shorts for a movie in parts, the single part otherwise', () => {
  const many = job([ep('ep01', 'done'), ep('ep02', 'done')]);
  assert.deepEqual(platformCount(many, [], 'youtube'), { posted: 0, planned: 0, failed: 0, total: 3 });
  assert.deepEqual(platformCount({ ...many, youtubeAt: '2026-11-02T10:00:00Z' }, [], 'youtube'), { posted: 1, planned: 0, failed: 0, total: 3 });
  const one = job([ep('ep01', 'done')]);
  assert.equal(platformCount(one, [], 'youtube').total, 1);
  assert.equal(platformCount({ ...one, youtubeAt: '2026-11-02T10:00:00Z', youtubeMarked: true }, [], 'youtube').posted, 1);
});

test('platformItems: a part (or the full video) not made yet cannot be ticked', () => {
  const items = platformItems(job([ep('ep01', 'done'), ep('ep02', 'running')]), [], 'youtube');
  assert.deepEqual(items.map((i) => [i.ep, i.made]), [['full', false], ['ep01', true], ['ep02', false]]);
});

test('platformCount: posted, planned and failed per platform; skipped parts are not counted (unit 97d)', () => {
  const j = job([ep('ep01', 'done'), ep('ep02', 'done'), ep('ep03', 'done'), ep('ep04', 'cancelled')]);
  const posted = { ...post('ep01', 'posted'), platforms: ['tiktok', 'facebook'] as PlannedPost['platforms'], results: [{ platform: 'tiktok' as const, username: 'x', status: 'posted', url: null, error: null, draft: false }, { platform: 'facebook' as const, username: 'x', status: 'failed', url: null, error: 'no', draft: false }] };
  const posts = [posted, post('ep02', 'scheduled'), post('ep03', 'failed')];
  assert.deepEqual(platformCount(j, posts, 'tiktok'), { posted: 2, planned: 1, failed: 1, total: 3 });
  assert.equal(platformWord(platformCount(j, posts, 'tiktok')), 'failed');
  assert.deepEqual(platformCount(j, posts, 'facebook'), { posted: 0, planned: 0, failed: 1, total: 3 });
  assert.deepEqual(platformCount(j, [{ ...post('ep02', 'scheduled'), platforms: ['facebook'] }], 'facebook'), { posted: 1, planned: 1, failed: 0, total: 3 });
  assert.equal(platformWord(platformCount(j, [{ ...post('ep02', 'scheduled'), platforms: ['facebook'] }], 'facebook')), '1 scheduled');
  const half = { ...post('ep01', 'failed'), platforms: ['tiktok', 'facebook'] as PlannedPost['platforms'], results: [{ platform: 'tiktok' as const, username: 'x', status: 'failed', url: null, error: 'no', draft: false }, { platform: 'facebook' as const, username: 'x', status: 'scheduled', url: null, error: null, draft: false }] };
  assert.equal(platformItems(j, [half], 'facebook')[0]!.state, 'planned');
  assert.equal(platformItems(j, [half], 'tiktok')[0]!.state, 'failed');
  assert.equal(platformItems(j, [post('ep01', 'failed'), { ...post('ep01', 'scheduled'), id: 'retry' }], 'tiktok')[0]!.state, 'planned');
  assert.equal(platformItems(j, [post('ep01', 'draft')], 'tiktok')[0]!.state, 'draft');
  assert.equal(platformCount(j, [post('ep01', 'draft')], 'tiktok').posted, 0);
  assert.equal(platformWord(platformCount(j, [], 'facebook')), 'free');
  assert.equal(platformWord({ posted: 3, planned: 0, failed: 0, total: 3 }), 'posted');
});

test('libGroup (owner, 2026-11-02): made but not all posted on top, parts to make in the middle, all posted at the bottom', async () => {
  const { libGroup } = await import('./library.js');
  const ep = (id: string, status: HistoryEpisode['status']) => ({ id, title: id, status } as HistoryEpisode);
  const m = (...marks: PartMark[]) => ({ parts: marks.map((mark, i) => ({ id: `ep0${i + 1}`, title: '', mark })) });
  assert.equal(libGroup(job([ep('ep01', 'done'), ep('ep02', 'done')]), m('posted', 'ready')), 'toPost');
  assert.equal(libGroup(job([ep('ep01', 'done')]), m('scheduled')), 'posted');
  assert.equal(libGroup(job([ep('ep01', 'done')]), m('drafted')), 'toPost');
  assert.equal(libGroup(job([ep('ep01', 'done'), ep('ep02', 'pending')]), m('posted', 'waiting')), 'unmade');
  assert.equal(libGroup(job([ep('ep01', 'done'), ep('ep02', 'failed')]), m('posted', 'failed')), 'unmade');
  assert.equal(libGroup(job([ep('ep01', 'review')]), m('review')), 'unmade');
  assert.equal(libGroup(job([ep('ep01', 'done'), ep('ep02', 'done')]), m('posted', 'posted')), 'posted');
  assert.equal(libGroup(job([ep('ep01', 'done'), ep('ep02', 'cancelled')]), m('posted')), 'unmade');
});

test('notPostedOn: a finished part free or failed on the platform; planned, posted and unmade parts do not count', async () => {
  const { notPostedOn } = await import('./library.js');
  const j = job([ep('ep01', 'done'), ep('ep02', 'running')]);
  assert.equal(notPostedOn(j, [], 'tiktok'), true);
  assert.equal(notPostedOn(j, [post('ep01', 'scheduled')], 'tiktok'), false);
  assert.equal(notPostedOn(j, [post('ep01', 'failed')], 'tiktok'), true);
  assert.equal(notPostedOn(job([ep('ep01', 'running')]), [], 'tiktok'), false);
});

test('partlyPosted: out on one platform, still free on another', async () => {
  const { partlyPosted } = await import('./library.js');
  const j = job([ep('ep01', 'done')]);
  assert.equal(partlyPosted(j, []), false);
  assert.equal(partlyPosted(j, [post('ep01', 'posted')]), true);
  const everywhere = { ...post('ep01', 'posted'), platforms: ['tiktok', 'facebook', 'youtube'] as PlannedPost['platforms'] };
  assert.equal(partlyPosted(j, [everywhere]), false);
});
