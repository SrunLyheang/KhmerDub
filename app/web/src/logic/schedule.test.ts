import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PlannedPost, PlanPart } from '../api/types.js';
import { aiHint, atIso, BANDS, captionsProblem, cellOpen, timeOfDay, counts, dropTime, stateCounts, monday, newMovies, partsToPlan, postedParts, tiktokWay, tiktokTooLong, TIKTOK_LONG_SEC, weekCells } from './schedule.js';

const post = (id: string, at: string, state: PlannedPost['state'] = 'draft', ep = 'ep01'): PlannedPost => ({
  id, videoId: 'local-0a1b2c3d', ep, title: 'Film', partTitle: 'Part 1', sourceUrl: null, at, platforms: ['facebook'], tiktok: null, ai: true, caption: 'c', captions: {}, speed: '1', state, holdUntil: null, error: null, results: [], removedWithVideo: true, onePart: false, immediate: false,
});
const evening = BANDS[2]!;

test('timeOfDay, monday and atIso', () => {
  assert.equal(timeOfDay(0), '12:00 AM');
  assert.equal(timeOfDay(18 * 60 + 5), '6:05 PM');
  assert.equal(monday(new Date(2026, 9, 25)).getDate(), 19);
  assert.match(atIso('2026-10-20', 19 * 60 + 30), /^2026-10-20T19:30[+-]\d{2}:\d{2}$/);
});

test('cells: past days are shut, today only while half an hour of the row is left', () => {
  const now = new Date(2026, 9, 20, 23, 40);
  assert.equal(cellOpen('2026-10-19', evening, now), false);
  assert.equal(cellOpen('2026-10-20', evening, now), false);
  assert.equal(cellOpen('2026-10-20', evening, new Date(2026, 9, 20, 22, 0)), true);
  assert.equal(cellOpen('2026-10-21', BANDS[0]!, now), true);
});

test('dropTime: the row time, or the next free half hour, never sooner than half an hour from now', () => {
  const now = new Date(2026, 9, 19, 8, 0);
  const taken = [post('a', atIso('2026-10-20', 18 * 60))];
  assert.equal(dropTime(taken, '2026-10-20', evening, now), 18 * 60 + 30);
  assert.equal(dropTime(taken, '2026-10-20', evening, now, 'a'), 18 * 60);
  assert.equal(dropTime([], '2026-10-19', evening, new Date(2026, 9, 19, 19, 10)), 20 * 60);
});

test('counts, parts to plan and the week grid', () => {
  const now = new Date(2026, 9, 19, 8, 0);
  const posts = [post('a', atIso('2026-10-19', 9 * 60), 'posted'), post('b', atIso('2026-10-20', 19 * 60), 'hold', 'ep02'), post('c', atIso('2026-10-21', 13 * 60), 'failed', 'ep03')];
  assert.deepEqual(counts(posts, now), { drafts: 0, waiting: 1, withZernio: 0, postedWeek: 1, failed: 1 });
  const parts: PlanPart[] = ['ep01', 'ep02', 'ep03', 'ep04'].map((ep, i) => ({ videoId: 'local-0a1b2c3d', ep, title: 'Film', partTitle: ep, durationSec: 600, ready: i !== 3, whole: false, sent: [], marked: [] }));
  assert.deepEqual(partsToPlan(parts, posts, ['facebook']).map((p) => p.ep), ['ep03', 'ep04']);
  assert.deepEqual(partsToPlan(parts, posts, ['facebook', 'tiktok']).map((p) => p.ep), ['ep01', 'ep02', 'ep03', 'ep04']);
  const done = parts.map((p) => (p.ep === 'ep01' ? { ...p, sent: ['tiktok' as const] } : p.ep === 'ep02' ? { ...p, marked: ['tiktok' as const] } : p));
  assert.deepEqual(partsToPlan(done, posts, ['facebook', 'tiktok']).map((p) => p.ep), ['ep03', 'ep04']);
  assert.deepEqual(partsToPlan([{ ...parts[2]!, posted: '2026-10-01T00:00:00Z' }], [], ['facebook', 'tiktok']), []);
  assert.deepEqual(postedParts(done, posts, ['facebook', 'tiktok']).map((p) => p.ep), ['ep01']);
  assert.deepEqual(postedParts([{ ...parts[2]!, posted: '2026-10-01T00:00:00Z' }], [], ['facebook', 'tiktok']).map((p) => p.ep), ['ep03']);
  const cells = weekCells(posts, new Date(2026, 9, 19));
  assert.deepEqual(cells.get('2026-10-20')!.get('evening')!.map((p) => p.id), ['b']);
  assert.deepEqual(cells.get('2026-10-21')!.get('afternoon')!.map((p) => p.id), ['c']);
  assert.equal(cells.size, 7);
});

test('captionsProblem checks each ticked platform against its own limit', () => {
  assert.equal(captionsProblem({}, []), '');
  assert.equal(captionsProblem({ tiktok: ' ' }, ['tiktok']), 'Write the TikTok text.');
  assert.equal(captionsProblem({ facebook: 'x'.repeat(3000), tiktok: 'ok' }, ['facebook', 'tiktok']), '');
  assert.equal(captionsProblem({ facebook: 'ok', tiktok: 'x'.repeat(3000) }, ['facebook', 'tiktok']), 'The TikTok text is over 2,200 characters.');
  assert.equal(captionsProblem({ tiktok: 'x'.repeat(3000) }, ['facebook']), 'Write the Facebook text.');
  assert.match(captionsProblem({ youtube: 'a <b>\nc' }, ['youtube']), /YouTube doesn't allow/);
});

test('drag: the pointer height in a slot is the time, taken times move aside, today starts half an hour from now', async () => {
  const { dropAt, slotRange, slotFrac } = await import('./schedule.js');
  const now = new Date(2026, 9, 19, 8, 0);
  const ev = BANDS[2]!;
  assert.equal(dropAt([], '2026-10-20', ev, 0, now), 17 * 60);
  assert.equal(dropAt([], '2026-10-20', ev, 0.5, now), 20 * 60 + 30);
  assert.equal(dropAt([], '2026-10-20', ev, 0.46, now), 20 * 60);
  assert.equal(dropAt([], '2026-10-20', ev, 1, now), 23 * 60 + 30);
  assert.equal(dropAt([], '2026-10-20', ev, 1 / 13, now), 17 * 60 + 30);
  assert.equal(dropAt([post('a', atIso('2026-10-20', 20 * 60 + 30))], '2026-10-20', ev, 0.5, now), 20 * 60);
  assert.equal(dropAt([post('a', atIso('2026-10-20', 20 * 60 + 30))], '2026-10-20', ev, (20 * 60 + 40 - 17 * 60) / 390, now), 21 * 60);
  assert.equal(dropAt([post('a', atIso('2026-10-20', 20 * 60 + 30))], '2026-10-20', ev, 0.5, now, 'a'), 20 * 60 + 30);
  assert.equal(slotRange('2026-10-19', BANDS[0]!, new Date(2026, 9, 19, 9, 10)).lo, 10 * 60);
  const r = slotRange('2026-10-20', ev, now);
  assert.equal(slotFrac(r, 17 * 60), 0);
  assert.equal(slotFrac(r, 20 * 60 + 15), 0.5);
  assert.equal(slotFrac(r, 23 * 60 + 30), 1);
  for (let t = r.lo; t <= r.hi; t += 30) assert.equal(dropAt([], '2026-10-20', ev, slotFrac(r, t), now), t);
});

test('suggestions: one row per part and time with its platforms together, soonest first', async () => {
  const { groupSuggestions, shortWhen } = await import('./schedule.js');
  const at = '2026-10-20T19:00+07:00';
  const g = groupSuggestions([
    { videoId: 'v', ep: 'ep03', platform: 'youtube', at, why: 'a' },
    { videoId: 'v', ep: 'ep03', platform: 'facebook', at, why: 'b' },
    { videoId: 'v', ep: 'ep03', platform: 'tiktok', at: '2026-10-20T19:00+07:00', why: 'c' },
    { videoId: 'v', ep: 'ep02', platform: 'tiktok', at: '2026-10-20T18:00+07:00', why: 'd' },
  ]);
  assert.deepEqual(g.map((x) => [x.ep, x.platforms]), [['ep02', ['tiktok']], ['ep03', ['facebook', 'tiktok']]]);
  assert.equal(shortWhen('monday', 19), 'Mon 7 PM');
  assert.equal(shortWhen('saturday', 12), 'Sat 12 PM');
});

test('tiktokWay: what Zernio was sent once sent, else the choice; nothing without TikTok or a choice', () => {
  const tt = (tiktok: PlannedPost['tiktok'], results: PlannedPost['results'] = []): PlannedPost => ({ ...post('a', '2026-10-21T12:00:00Z'), platforms: ['facebook', 'tiktok'], tiktok, results });
  const sent = (draft: boolean) => [{ platform: 'facebook' as const, username: 'p', status: 'scheduled', url: null, error: null, draft: false }, { platform: 'tiktok' as const, username: 'me', status: 'scheduled', url: null, error: null, draft }];
  assert.equal(tiktokWay(post('a', '2026-10-21T12:00:00Z')), null);
  assert.equal(tiktokWay(tt(null)), null);
  assert.equal(tiktokWay(tt('post')), 'public');
  assert.equal(tiktokWay(tt('draft')), 'draft');
  assert.equal(tiktokWay(tt(null, sent(true))), 'draft');
  assert.equal(tiktokWay(tt('post', sent(false))), 'public');
});

test('stateCounts tallies posts by state, with zero for the states nobody is in', () => {
  const at = '2026-10-21T12:00:00Z';
  assert.deepEqual(stateCounts([post('a', at), post('b', at), post('c', at, 'failed'), post('d', at, 'posted')]), { draft: 2, hold: 0, sending: 0, scheduled: 0, posted: 1, failed: 1 });
  assert.deepEqual(stateCounts([]), { draft: 0, hold: 0, sending: 0, scheduled: 0, posted: 0, failed: 0 });
});

test('the AI switch hint follows the switch, and says a draft is finished in the TikTok app', () => {
  assert.match(aiHint('post', true), /^Tells TikTok the video is AI-generated/);
  assert.match(aiHint(null), /^Tells TikTok the video is AI-generated/);
  assert.match(aiHint('post', false), /^TikTok will not label this video as AI/);
  assert.match(aiHint('draft', true), /TikTok app/);
  assert.equal(aiHint('draft', true), aiHint('draft', false));
});

test('the wanted time, peaks, a stable tint and the part number', async () => {
  const { dropWanted, peakAt, tintOf, partNumber, BANDS: B } = await import('./schedule.js');
  const now = new Date(2026, 9, 19, 8, 0);
  assert.equal(dropWanted('2026-10-20', B[2]!, 0.5, now), 20 * 60 + 30);
  assert.equal(peakAt(19 * 60 + 30)?.name, 'Peak 7–10 PM');
  assert.equal(peakAt(18 * 60), null);
  assert.equal(tintOf('abc'), tintOf('abc'));
  assert.ok(tintOf('x') >= 1 && tintOf('x') <= 6);
  assert.equal(partNumber('ep06'), 6);
  assert.equal(partNumber('full'), null);
});

test('zoneText, bestTimeChips, sendLabel', async () => {
  const { zoneText, bestTimeChips, sendLabel, RULE_TIMES } = await import('./schedule.js');
  assert.equal(zoneText(420), 'Cambodia time (UTC+7)');
  assert.equal(zoneText(-330), "This computer's time (UTC-5:30)");
  assert.deepEqual(bestTimeChips({}, ['tiktok']), { times: [...RULE_TIMES], from: [] });
  const best = { tiktok: { hours: [{ value: '20' }, { value: '12' }] }, facebook: { hours: [{ value: '20' }, { value: '7' }, { value: '21' }, { value: '22' }] }, youtube: { hours: [] } };
  assert.deepEqual(bestTimeChips(best, ['tiktok', 'facebook', 'youtube']), { times: [7 * 60, 12 * 60, 20 * 60, 21 * 60], from: ['tiktok', 'facebook'] });
  assert.deepEqual(bestTimeChips(best, ['tiktok']), { times: [12 * 60, 20 * 60], from: ['tiktok'] });
  const thu = new Date(2026, 10, 5, 19, 30);
  assert.equal(sendLabel('now', 0, thu), 'Tick a platform first');
  assert.equal(sendLabel('now', 1, thu), 'Post now to 1 platform');
  assert.equal(sendLabel('now', 2, thu), 'Post now to 2 platforms');
  assert.equal(sendLabel('schedule', 2, thu), 'Save to the plan · Thu 7:30 PM');
});

test('newMovies: the Library rule, a movie with nothing planned, sent or marked on any of its finished parts', () => {
  const part = (videoId: string, ep: string, more: Partial<PlanPart> = {}): PlanPart => ({ videoId, ep, title: videoId, partTitle: ep, durationSec: 60, ready: true, whole: false, sent: [], marked: [], ...more });
  const parts = [
    part('local-new', 'ep01'), part('local-new', 'ep02'), part('local-new', 'ep03', { ready: false }),
    part('local-half', 'ep01', { sent: ['tiktok'] }), part('local-half', 'ep02'),
    part('local-ticked', 'ep01', { marked: ['facebook'] }),
    part('local-planned', 'ep01'),
  ];
  const posts = [post('a', atIso('2026-10-20', 19 * 60), 'hold', 'ep01')].map((p) => ({ ...p, videoId: 'local-planned' }));
  assert.deepEqual([...newMovies(parts, posts, ['facebook', 'tiktok'])], ['local-new']);
});

test('tiktokTooLong measures the sped-up video, as the server does', () => {
  assert.equal(tiktokTooLong(72 * 60, '1.25'), false);
  assert.equal(tiktokTooLong(60.5 * 60, '1'), true);
  assert.equal(tiktokTooLong(60 * 60, '1'), false); // The server refuses only over the limit
});
