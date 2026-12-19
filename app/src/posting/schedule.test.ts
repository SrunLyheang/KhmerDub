import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultOptions } from '../render/options.js';
import { writeProgress, type EpisodeStatus } from '../core/progress.js';
import { readPosted, setPosted } from '../library/library.js';
import { ALREADY, LATER_RECHECK_MS, NotPostable, makePosting } from './posting.js';
import { probeSize } from '../media/ffprobe.js';
import { run } from '../core/proc.js';

const tall = async () => ({ width: 576, height: 1024 });
import { NOT_READY, BAD_AI, BAD_CAPTION, BAD_TIKTOK, checkedYoutubeText, LONG_YT_TITLE, LOCKED_SENT, makeSchedule, MISSED, NO_ZONE, PAST, STALE, TIKTOK_UNCHOSEN, TOO_FAR } from './schedule.js';
import { zoned } from './insights.js';
import { makeCaptions } from './captions.js';
import type { Covers } from '../library/covers.js';
import { PublishError, type Account, type PostResult, type Zernio } from './zernio.js';

const ID = 'local-0a1b2c3d';
const NOW = new Date('2026-10-19T10:00:00Z');
const HOUR = 3600_000;
const inHours = (h: number) => zoned(new Date(NOW.getTime() + h * HOUR));

function fakeZernio(accounts: Account[] = [{ id: 'fb1', platform: 'facebook', username: 'Page', key: 1 as const }, { id: 'tt1', platform: 'tiktok', username: 'me', key: 1 as const }]) {
  const calls: { kind: string; args: unknown[] }[] = [];
  let answer: PostResult['status'] = 'scheduled';
  let n = 0;
  const times = new Map<string, string | null>();
  const z: Zernio = {
    configured: () => true,
    accounts: async () => (calls.push({ kind: 'accounts', args: [] }), accounts),
    upload: async (v, key) => (calls.push({ kind: 'upload', args: [v, key] }), 'https://store/v.mp4'),
    post: async (a, url, text, at, draft, cover, key, ai) => {
      calls.push({ kind: 'post', args: [a.id, url, text, at, draft, cover, key, ai] });
      if (answer === 'scheduled') times.set(`p${n + 1}`, at);
      return { status: answer, postId: `p${++n}`, url: answer === 'posted' ? `https://x/${n}` : null, error: null };
    },
    status: async (postId) => {
      calls.push({ kind: 'status', args: [postId] });
      const at = times.get(postId);
      return at && Date.parse(at) > NOW.getTime() ? { status: 'scheduled', postId, url: null, error: null, scheduledFor: at } : { status: 'posted', postId, url: 'https://x/done', error: null };
    },
    analyticsPosts: async () => [],
    postTimeline: async () => [],
  };
  return { z, calls, answer: (s: PostResult['status']) => (answer = s) };
}

async function setup(status: EpisodeStatus = 'done', over: { now?: Date } = {}) {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sch-'));
  await writeProgress(
    {
      videoId: ID, url: 'upload://film.mp4', title: 'Film', durationSec: 1200, createdAt: '2026-10-18T00:00:00.000Z', options: structuredClone(defaultOptions),
      episodes: [
        { id: 'ep01', title: 'Part 1', start: 0, end: 600, file: 'episodes/ep01.mp4', status },
        { id: 'ep02', title: 'Part 2', start: 600, end: 1200, file: 'episodes/ep02.mp4', status: 'pending' },
      ],
    },
    jobsDir,
  );
  if (status === 'done') {
    fs.mkdirSync(path.join(jobsDir, ID, 'out', 'ep01'), { recursive: true });
    fs.writeFileSync(path.join(jobsDir, ID, 'out', 'ep01', 'ep01.mp4'), 'x');
  }
  const clock = { t: over.now ?? NOW };
  const fake = fakeZernio();
  const posting = makePosting({ jobsDir, zernio: fake.z, checkEveryMs: 1, now: () => clock.t });
  const plan = makeSchedule({ jobsDir, zernio: fake.z, posting, now: () => clock.t });
  return { jobsDir, clock, fake, posting, plan };
}

async function addUnmade(s: { jobsDir: string; plan: ReturnType<typeof makeSchedule> }, b: Record<string, unknown>) {
  const file = path.join(s.jobsDir, ID, 'progress.json');
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  const e = p.episodes.find((x: { id: string }) => x.id === b.ep);
  const was = e.status;
  const out = path.join(s.jobsDir, ID, 'out', e.id, `${e.id}.mp4`);
  const had = fs.existsSync(out);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, 'x');
  await writeProgress({ ...p, episodes: p.episodes.map((x: { id: string }) => (x === e ? { ...e, status: 'done' } : x)) }, s.jobsDir);
  try {
    return await s.plan.add(b);
  } finally {
    await writeProgress({ ...p, episodes: p.episodes.map((x: { id: string }) => (x === e ? { ...e, status: was } : x)) }, s.jobsDir);
    if (!had) fs.rmSync(out);
  }
}

test('Schedule asks for TikTok: unchosen posts take the answer, chosen ones keep theirs, no answer queues nothing', async () => {
  const s = await setup();
  const { plan, fake, posting } = s;
  const a = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['tiktok'] });
  const b = await addUnmade(s, { videoId: ID, ep: 'ep02', at: inHours(3), platforms: ['tiktok'], tiktok: 'draft' });
  await assert.rejects(plan.confirm({}), { message: TIKTOK_UNCHOSEN });
  await assert.rejects(plan.confirm({ tiktok: 'later' }), { message: BAD_TIKTOK });
  assert.deepEqual((await plan.view()).posts.map((p) => [p.state, p.tiktok]), [['draft', null], ['draft', 'draft']]);
  assert.equal(await plan.confirm({ tiktok: 'post' }), 2);
  await posting.idle();
  const byId = new Map((await plan.view()).posts.map((p) => [p.id, p.tiktok]));
  assert.equal(byId.get(a.id), 'post');
  assert.equal(byId.get(b.id), 'draft');
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'post').map((c) => c.args[4]), [false]);
});

test('a new post is a draft with the default caption; times and platforms are checked', async () => {
  const { plan } = await setup();
  const p = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['tiktok', 'facebook'] });
  assert.equal(p.state, 'draft');
  assert.deepEqual(p.platforms, ['facebook', 'tiktok']);
  assert.equal(p.caption, 'Film · Part 1');
  assert.equal(p.tiktok, null);
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: '2026-10-20T10:00', platforms: [] }), { message: NO_ZONE });
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: inHours(-1), platforms: [] }), { message: PAST });
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: inHours(24 * 61), platforms: [] }), { message: TOO_FAR });
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['instagram'] }), /Facebook, TikTok or YouTube/);
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['tiktok'], caption: 'x'.repeat(2201) }), { message: `TikTok: ${BAD_CAPTION.replace('{max}', '2,200')}` });
  // A part still being made can't be planned, nor one never coming.
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep02', at: inHours(3), platforms: ['facebook'] }), { message: NOT_READY });
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep09', at: inHours(3), platforms: [] }), /Only a finished part/);
});

test('Schedule sends a confirmed draft: one upload, one post per account, TikTok as the draft asked for', async () => {
  const { plan, fake, posting, jobsDir } = await setup();
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook', 'tiktok'], caption: 'រឿងល្អ ភាគ ១' });
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(5), platforms: [] });
  assert.equal(await plan.confirm({ tiktok: 'draft' }), 1);
  await posting.idle();
  assert.equal(fake.calls.filter((c) => c.kind === 'upload').length, 1);
  const posts = fake.calls.filter((c) => c.kind === 'post');
  assert.deepEqual(posts.map((c) => [c.args[0], c.args[4]]), [['fb1', true], ['tt1', true]]);
  assert.deepEqual(posts[0]!.args[2], { title: 'រឿងល្អ ភាគ ១', caption: 'រឿងល្អ ភាគ ១' });
  assert.equal(posts[0]!.args[3], new Date(NOW.getTime() + 2 * HOUR).toISOString());
  const view = await plan.view();
  assert.deepEqual(view.posts.map((p) => p.state), ['scheduled', 'draft']);
  assert.deepEqual(view.posts[0]!.results.map((r) => r.status), ['scheduled', 'posted']);
  assert.equal(posts[1]!.args[3], null);
  const rec = JSON.parse(fs.readFileSync(path.join(jobsDir, ID, 'publish.json'), 'utf8'));
  assert.equal(rec.ep01.tt1.draft, true);
  assert.equal(rec.ep01.fb1.draft, false);
  // With Zernio now: it can't be changed or removed here.
  await assert.rejects(plan.change({ id: view.posts[0]!.id, at: inHours(3) }), { message: LOCKED_SENT });
});

test('posted on Facebook ticks the unit 29 checklist; a TikTok draft does not', async () => {
  const { plan, fake, posting, jobsDir } = await setup();
  fake.answer('posted');
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(1), platforms: ['facebook', 'tiktok'], tiktok: 'draft' });
  await plan.confirm({});
  await posting.idle();
  assert.equal((await plan.view()).posts[0]!.state, 'posted');
  assert.ok(readPosted(ID, jobsDir).ep01);
  // Never posted twice: a second post of the same part to the same platform is refused when it is planned.
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: inHours(3), platforms: ['facebook'] }), /already planned or sent to Facebook/);
});

test('TikTok "post" mode goes public; a processing post is checked until it is posted', async () => {
  const { plan, fake, posting } = await setup();
  fake.answer('processing');
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(1), platforms: ['tiktok'], tiktok: 'post' });
  await plan.confirm({});
  await posting.idle();
  assert.equal(fake.calls.find((c) => c.kind === 'post')!.args[4], false);
  assert.ok(fake.calls.some((c) => c.kind === 'status'));
  assert.equal((await plan.view()).posts[0]!.state, 'posted');
});

test('the AI label is on for a new post, is set per post, must be a boolean, and reaches Zernio', async () => {
  const s = await setup();
  const { plan, fake, posting } = s;
  const a = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['tiktok'], tiktok: 'post' });
  assert.equal(a.ai, true);
  await assert.rejects(addUnmade(s, { videoId: ID, ep: 'ep02', at: inHours(3), platforms: ['tiktok'], ai: 'yes' }), { message: BAD_AI });
  await assert.rejects(plan.change({ id: a.id, ai: null }), { message: BAD_AI });
  assert.equal((await plan.view()).posts.length, 1); // The refused add left nothing behind
  assert.equal((await plan.change({ id: a.id, ai: false })).ai, false);
  assert.equal((await plan.view()).posts[0]!.ai, false);
  const b = await addUnmade(s, { videoId: ID, ep: 'ep02', at: inHours(3), platforms: ['tiktok'], tiktok: 'post', ai: true });
  assert.equal(b.ai, true);
  await plan.confirm({});
  await posting.idle();
  const sent = fake.calls.filter((c) => c.kind === 'post');
  assert.deepEqual(sent.map((c) => c.args[7]), [false]);
});

test('a post saved before the label existed is shown and sent with it on', async () => {
  const { jobsDir } = await setup();
  const fake = fakeZernio();
  const posting = makePosting({ jobsDir, zernio: fake.z, checkEveryMs: 1, now: () => NOW });
  const plan = makeSchedule({ jobsDir, zernio: fake.z, posting, now: () => NOW });
  fs.writeFileSync(path.join(jobsDir, 'schedule.json'), JSON.stringify([{ id: 'old1', videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['tiktok'], tiktok: 'post', caption: 'c', speed: '1', state: 'draft', accounts: [], error: null, createdAt: NOW.toISOString() }]));
  assert.equal((await plan.view()).posts[0]!.ai, true);
  await plan.confirm({});
  await posting.idle();
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'post').map((c) => c.args[7]), [true]);
});

test('more than 7 days away a queued post is on hold, and is sent once inside the window', async () => {
  const { plan, fake, clock, posting } = await setup();
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(24 * 10), platforms: ['facebook'] });
  await plan.confirm({});
  const held = (await plan.view()).posts[0]!;
  assert.equal(held.state, 'hold');
  assert.equal(held.removedWithVideo, true);
  assert.equal(fake.calls.filter((c) => c.kind === 'post').length, 0);
  clock.t = new Date(NOW.getTime() + 4 * 24 * HOUR);
  await plan.sendDue();
  await posting.idle();
  assert.equal((await plan.view()).posts[0]!.state, 'scheduled');
});

test('a part still being made waits; a cancelled one fails; a missed time fails and is never sent late', async () => {
  const s = await setup('pending');
  await addUnmade(s, { videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook'] });
  await s.plan.confirm({});
  assert.equal((await s.plan.view()).posts[0]!.state, 'sending');
  s.clock.t = new Date(NOW.getTime() + 3 * HOUR);
  fs.mkdirSync(path.join(s.jobsDir, ID, 'out', 'ep01'), { recursive: true });
  fs.writeFileSync(path.join(s.jobsDir, ID, 'out', 'ep01', 'ep01.mp4'), 'x');
  const p = JSON.parse(fs.readFileSync(path.join(s.jobsDir, ID, 'progress.json'), 'utf8'));
  p.episodes[0].status = 'done';
  await writeProgress(p, s.jobsDir);
  await s.plan.sendDue();
  const missed = (await s.plan.view()).posts[0]!;
  assert.deepEqual([missed.state, missed.error], ['failed', MISSED]);
  assert.equal(s.fake.calls.filter((c) => c.kind === 'post').length, 0);
  assert.equal((await s.plan.change({ id: missed.id, at: zoned(new Date(s.clock.t.getTime() + 2 * HOUR)) })).state, 'draft');

  const c = await setup('cancelled');
  await addUnmade(c, { videoId: ID, ep: 'ep02', at: inHours(2), platforms: ['facebook'] });
  const p2 = JSON.parse(fs.readFileSync(path.join(c.jobsDir, ID, 'progress.json'), 'utf8'));
  p2.episodes[1].status = 'cancelled';
  await writeProgress(p2, c.jobsDir);
  await c.plan.confirm({});
  assert.match((await c.plan.view()).posts[0]!.error ?? '', /never finish \(cancelled\)/);
});

test('confirm with a list queues exactly those drafts, or nothing; deleting the movie drops only unsent posts', async () => {
  const s = await setup();
  const { plan } = s;
  const a = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(24 * 9), platforms: ['facebook'] });
  const b = await addUnmade(s, { videoId: ID, ep: 'ep02', at: inHours(24 * 9), platforms: ['facebook'] });
  await assert.rejects(plan.confirm({ only: [a.id, 'gone'] }), /changed or is gone/);
  assert.deepEqual((await plan.view()).posts.map((p) => p.state), ['draft', 'draft']);
  assert.equal(await plan.confirm({ only: [a.id] }), 1);
  assert.deepEqual((await plan.view()).posts.map((p) => [p.id === a.id, p.state]), [[true, 'hold'], [false, 'draft']]);
  assert.equal(await plan.dropUnsent(ID), 2);
  void b;
  assert.equal((await plan.view()).posts.length, 0);
});

test('dropUnsent leaves a queued post due soon whose send must wait (part still uploading)', async () => {
  const s = await setup();
  s.posting.start = async () => {
    throw new NotPostable(ALREADY);
  };
  await s.plan.add({ videoId: ID, ep: 'ep01', at: inHours(24), platforms: ['facebook'] });
  await s.plan.confirm({});
  assert.deepEqual((await s.plan.view()).posts.map((p) => p.state), ['sending']);
  assert.equal(await s.plan.dropUnsent(ID), 0);
});

test('parts: only finished parts with their length (owner, 2026-10-27); the whole movie only once every part is made', async () => {
  const { plan } = await setup();
  const parts = await plan.parts();
  assert.deepEqual(parts.map((p) => [p.ep, p.ready, p.durationSec]), [['ep01', true, 600]]);
});

test('a post to accounts of two Zernio logins uploads once per login and file; a 3:01 part goes to YouTube as its cut Short (unit 76)', async () => {
  const { jobsDir } = await setup();
  const part = path.join(jobsDir, ID, 'out', 'ep01', 'ep01.mp4');
  const fake = fakeZernio([{ id: 'fb1', platform: 'facebook', username: 'Page', key: 1 }, { id: 'tt1', platform: 'tiktok', username: 'me', key: 2 }, { id: 'yt1', platform: 'youtube', username: 'Channel', key: 2 }]);
  const cuts: number[] = [];
  const posting = makePosting({ jobsDir, zernio: fake.z, checkEveryMs: 1, now: () => NOW, duration: async () => 181, size: tall, short: async (_v, ep, maxSec) => (cuts.push(maxSec), `/s/${ep}_short.mp4`) });
  const two = makeSchedule({ jobsDir, zernio: fake.z, posting, now: () => NOW });
  await two.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook', 'tiktok', 'youtube'] });
  await two.confirm({ tiktok: 'draft' });
  await posting.idle();
  assert.deepEqual(cuts, [178]);
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'upload').map((c) => c.args), [[part, 1], [part, 2], ['/s/ep01_short.mp4', 2]]);
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'post').map((c) => c.args[0]), ['fb1', 'tt1', 'yt1']);
  assert.equal((await two.view()).posts[0]!.state, 'scheduled');
});

test('a part of 2:59 is not cut; a failed cut fails only YouTube; a one-part movie is never cut', async () => {
  const accounts: Account[] = [{ id: 'fb1', platform: 'facebook', username: 'Page', key: 1 }, { id: 'yt1', platform: 'youtube', username: 'Channel', key: 1 }];
  const send = async (jobsDir: string, deps: { duration: () => Promise<number>; short: () => Promise<string>; size?: (file: string) => Promise<{ width: number; height: number }> }) => {
    const fake = fakeZernio(accounts);
    const posting = makePosting({ jobsDir, zernio: fake.z, checkEveryMs: 1, now: () => NOW, size: tall, ...deps });
    await posting.start(ID, 'ep01', { accounts: null, at: null, tiktokDraft: true, text: { title: 'T', caption: 'C' }, speed: '1', everywhere: true });
    await posting.idle();
    return { fake, entries: Object.fromEntries((await posting.entries(ID, 'ep01')).map((e) => [e.accountId, e])) };
  };
  const never = async (): Promise<string> => assert.fail('cut a part that fits');
  const part = (jobsDir: string) => path.join(jobsDir, ID, 'out', 'ep01', 'ep01.mp4');

  const fits = (await setup()).jobsDir;
  const a = await send(fits, { duration: async () => 179, short: never });
  assert.deepEqual(a.fake.calls.filter((c) => c.kind === 'upload').map((c) => c.args), [[part(fits), 1]]);
  assert.deepEqual(a.fake.calls.filter((c) => c.kind === 'post').map((c) => c.args[0]), ['fb1', 'yt1']);

  const b = await send((await setup()).jobsDir, { duration: async () => 400, short: async () => { throw new Error('DeepSeek could not pick a stretch for the Short. Try again.'); } });
  assert.deepEqual(b.fake.calls.filter((c) => c.kind === 'post').map((c) => c.args[0]), ['fb1']);
  assert.equal(b.entries.yt1!.status, 'failed');
  assert.match(b.entries.yt1!.error!, /^Could not prepare the YouTube Short \(3 minutes or less, no music if asked\): DeepSeek could not pick/);

  const long = (await setup()).jobsDir;
  const lf = fakeZernio(accounts);
  const lp = makePosting({ jobsDir: long, zernio: lf.z, checkEveryMs: 1, now: () => NOW, size: tall, duration: async () => 400, short: never });
  await lp.start(ID, 'ep01', { accounts: null, at: null, tiktokDraft: true, text: { title: 'T', caption: 'C' }, speed: '1', everywhere: true, tiktokAi: true, ytShort: false, ytNoMusic: false, hold: [], ytFirst: false, ytLong: true });
  await lp.idle();
  assert.deepEqual(lf.calls.filter((c) => c.kind === 'upload').map((c) => c.args), [[part(long), 1]]);
  assert.deepEqual(lf.calls.filter((c) => c.kind === 'post').map((c) => c.args[0]), ['fb1', 'yt1']);

  const one = (await setup()).jobsDir;
  await writeProgress({ videoId: ID, url: 'upload://film.mp4', title: 'Film', durationSec: 900, createdAt: '2026-10-18T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 900, file: 'episodes/ep01.mp4', status: 'done' }] }, one);
  const c = await send(one, { duration: async () => 900, short: never });
  assert.deepEqual(c.fake.calls.filter((x) => x.kind === 'post').map((x) => x.args[0]), ['fb1', 'yt1']);

  const wide = (await setup()).jobsDir;
  assert.equal((await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1', '-shortest', '-pix_fmt', 'yuv420p', part(wide)])).code, 0);
  const sizes: string[] = [];
  const d = await send(wide, { duration: async () => 1, short: never, size: async (f) => { const s = await probeSize(f); sizes.push(`${path.basename(f)} ${s.width}x${s.height}`); return s; } });
  assert.deepEqual(d.fake.calls.filter((x) => x.kind === 'upload').map((x) => path.basename(x.args[0] as string)), ['ep01.mp4', 'ep01_fill_posting.mp4']);
  assert.deepEqual(d.fake.calls.filter((x) => x.kind === 'post').map((x) => x.args[0]), ['fb1', 'yt1']);
  assert.deepEqual((await probeSize(path.join(wide, ID, 'out', 'ep01', 'ep01.mp4'))), { width: 320, height: 240 }); // The part is never touched
  assert.ok(!fs.existsSync(path.join(wide, ID, 'out', 'ep01', 'ep01_fill_posting.mp4')));
  assert.deepEqual(sizes, ['ep01.mp4 320x240']);
});

test("a part over a platform's limit fails there with the reason before any upload, not only the full video (2026-11-07)", async () => {
  const { jobsDir } = await setup();
  const fake = fakeZernio([{ id: 'fb1', platform: 'facebook', username: 'Page', key: 1 }, { id: 'tt1', platform: 'tiktok', username: 'me', key: 1 }]);
  const posting = makePosting({ jobsDir, zernio: fake.z, checkEveryMs: 1, now: () => NOW, size: tall, duration: async () => 4200 });
  await posting.start(ID, 'ep01', { accounts: null, at: null, tiktokDraft: true, text: { title: 'T', caption: 'C' }, speed: '1', everywhere: true });
  await posting.idle();
  const entries = Object.fromEntries((await posting.entries(ID, 'ep01')).map((e) => [e.accountId, e]));
  assert.equal(entries.tt1!.status, 'failed');
  assert.equal(entries.tt1!.error, 'TikTok takes videos up to 60 minutes; this one is 70.');
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'post').map((c) => c.args[0]), ['fb1']);
});

test('a new draft gets the written caption; a sent post uses its first line as the video title', async () => {
  const { jobsDir } = await setup();
  const fake = fakeZernio();
  const posting = makePosting({ jobsDir, zernio: fake.z, checkEveryMs: 1, now: () => NOW });
  const captions = makeCaptions({ jobsDir, file: path.join(jobsDir, 'captions.json'), key: () => undefined });
  await captions.saveTitles(ID, { en: 'The Hidden Heir', km: 'អ្នកស្នងមរតកសម្ងាត់' });
  const plan = makeSchedule({ jobsDir, zernio: fake.z, posting, captions, now: () => NOW });
  const p = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook'] });
  // Never a DeepSeek call: each platform gets the title line and its own hashtags.
  assert.equal(p.caption, '[ រឿងខ្លី ] ភាគ១ អ្នកស្នងមរតកសម្ងាត់\n#រឿងAI #រឿងចិននិយាយខ្មែរ #រឿងល្អមើល');
  assert.equal(p.captions.tiktok, '#khmer #សម្រាយរឿង #រឿងai #រឿងចិននិយាយខ្មែរ #movie');
  await plan.confirm({});
  await posting.idle();
  const text = fake.calls.find((c) => c.kind === 'post')!.args[2] as { title: string };
  assert.equal(text.title, '[ រឿងខ្លី ] ភាគ១ អ្នកស្នងមរតកសម្ងាត់');
});

test('with a cover: the part goes up as it is; a public TikTok gets the cover', async () => {
  const { jobsDir } = await setup();
  const fake = fakeZernio([{ id: 'yt1', platform: 'youtube', username: 'Channel', key: 2 }, { id: 'tt1', platform: 'tiktok', username: 'me', key: 1 }]);
  const covers = { ensure: async () => ({ video: '/c/ep01.mp4', thumb: '/c/ep01.thumb.jpg' }), thumbPlatforms: async () => ['facebook', 'tiktok', 'youtube'] } as unknown as Covers;
  const posting = makePosting({ jobsDir, zernio: fake.z, covers, checkEveryMs: 1, now: () => NOW });
  const plan = makeSchedule({ jobsDir, zernio: fake.z, posting, now: () => NOW });
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['tiktok'], tiktok: 'post' });
  await plan.confirm({});
  await posting.idle();
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'upload').map((c) => c.args), [['/c/ep01.mp4', 1], ['/c/ep01.thumb.jpg', 1]]);
  const posts = fake.calls.filter((c) => c.kind === 'post');
  assert.deepEqual(posts.map((c) => [c.args[0], c.args[5]]), [['tt1', { thumbnail: 'https://store/v.mp4' }]]);
});

test('a one-part movie on YouTube gets the landscape thumbnail', async () => {
  const { jobsDir } = await setup();
  await writeProgress({ videoId: ID, url: 'upload://film.mp4', title: 'Film', durationSec: 900, createdAt: '2026-10-18T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 900, file: 'episodes/ep01.mp4', status: 'done' }] }, jobsDir);
  const fake = fakeZernio([{ id: 'yt1', platform: 'youtube', username: 'Channel', key: 1 }, { id: 'tt1', platform: 'tiktok', username: 'me', key: 1 }]);
  const covers = { ensure: async () => ({ video: '/c/ep01.mp4', thumb: '/c/ep01.thumb.jpg' }), fullThumb: async () => '/c/full.thumb.jpg', thumbPlatforms: async () => ['tiktok', 'youtube'] } as unknown as Covers;
  const posting = makePosting({ jobsDir, zernio: fake.z, covers, checkEveryMs: 1, now: () => NOW, duration: async () => 300 });
  await posting.start(ID, 'ep01', { accounts: null, at: null, tiktokDraft: false, text: { title: 'T', caption: 'C' }, speed: '1', everywhere: true });
  await posting.idle();
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'upload').map((c) => c.args[0]).sort(), ['/c/ep01.mp4', '/c/ep01.thumb.jpg', '/c/full.thumb.jpg']);
  assert.ok(fake.calls.filter((c) => c.kind === 'post').every((c) => (c.args[5] as { thumbnail?: string } | undefined)?.thumbnail));
});

test('a post moved on zernio.com shows at its new time', async () => {
  const { plan, fake, posting, clock } = await setup();
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook', 'tiktok'] });
  await plan.confirm({ tiktok: 'draft' });
  await posting.idle();
  assert.equal((await plan.view()).posts[0]!.at, inHours(2));
  await posting.idle();
  const later = new Date(NOW.getTime() + 7 * HOUR).toISOString();
  fake.z.status = async (postId) => ({ status: 'scheduled', postId, url: null, error: null, scheduledFor: later });
  clock.t = new Date(NOW.getTime() + LATER_RECHECK_MS);
  await plan.view();
  await posting.idle();
  assert.equal((await plan.view()).posts[0]!.at, inHours(7));
});

test('Post now goes out at once: no scheduled time is sent to Zernio', async () => {
  const { plan, fake, posting } = await setup();
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(1), platforms: ['facebook'], immediate: true });
  await plan.confirm({});
  await posting.idle();
  assert.equal(fake.calls.find((c) => c.kind === 'post')!.args[3], null);
});

test('a scheduled post deleted on zernio.com leaves the schedule', async () => {
  const { plan, fake, posting, clock } = await setup();
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook'] });
  await plan.confirm({});
  await posting.idle();
  assert.equal((await plan.view()).posts.length, 1);
  await posting.idle();
  fake.z.status = async () => {
    throw new PublishError('Zernio refused the post: Post not found', 404);
  };
  clock.t = new Date(NOW.getTime() + LATER_RECHECK_MS);
  await plan.view();
  await posting.idle();
  assert.deepEqual((await plan.view()).posts, []);
});

test('a post sent while the page reads the schedule stays on it (2026-11-03: it was dropped while Zernio had it)', async () => {
  const { jobsDir, plan, fake, posting, clock } = await setup();
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook'] });
  await plan.confirm({});
  await posting.idle();
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(24 * 8), platforms: ['tiktok'], tiktok: 'post' });
  await plan.confirm({});
  clock.t = new Date(NOW.getTime() + 2 * 24 * HOUR);
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  const slow = makeSchedule({ jobsDir, zernio: fake.z, posting: { ...posting, view: async (v: string, e: string) => (await gate, posting.view(v, e)) }, now: () => clock.t });
  const read = slow.view();
  await slow.sendDue();
  open();
  await read;
  await posting.idle();
  assert.deepEqual((await plan.view()).posts.map((p) => p.platforms), [['facebook'], ['tiktok']]);
});

test('a post deleted on zernio.com for one of two pages: that page can be planned again, and only it is sent (B3)', async () => {
  const s = await setup();
  const fb1: Account = { id: 'fb1', platform: 'facebook', username: 'Page A', key: 1 };
  const fb2: Account = { id: 'fb2', platform: 'facebook', username: 'Page B', key: 1 };
  s.fake.z.accounts = async () => [fb1, fb2];
  await s.plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook'] });
  await s.plan.confirm({});
  await s.posting.idle();
  await s.plan.view();
  await s.posting.idle();
  const status = s.fake.z.status;
  s.fake.z.status = async (postId, pl) => {
    if (postId === 'p2') throw new PublishError('Zernio refused the post: Post not found', 404);
    return status(postId, pl);
  };
  s.clock.t = new Date(NOW.getTime() + LATER_RECHECK_MS);
  await s.plan.view();
  await s.posting.idle();
  const record = JSON.parse(fs.readFileSync(path.join(s.jobsDir, ID, 'publish.json'), 'utf8'));
  assert.equal(record.ep01.fb2.status, 'deleted');
  assert.equal(record.ep01.fb2.key, undefined);
  await s.plan.add({ videoId: ID, ep: 'ep01', at: inHours(4), platforms: ['facebook'] });
  assert.equal(await s.plan.confirm({}), 1);
  await s.posting.idle();
  assert.deepEqual(s.fake.calls.filter((c) => c.kind === 'post').map((c) => c.args[0]), ['fb1', 'fb2', 'fb2']);
});

test('a part already queued or sent to a platform is not planned to it again (no double post on the board)', async () => {
  const { plan, posting } = await setup();
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook'] });
  await plan.confirm({});
  await posting.idle();
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: inHours(3), platforms: ['facebook', 'tiktok'], immediate: true }), /already planned or sent to Facebook/);
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(3), platforms: ['tiktok'] });
});

test('a corrupt schedule.json or publish.json is refused, never read as empty or overwritten', async () => {
  const { plan, posting, jobsDir } = await setup();
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook'] });
  await plan.confirm({});
  await posting.idle();
  const publish = path.join(jobsDir, ID, 'publish.json');
  const record = fs.readFileSync(publish, 'utf8');
  fs.writeFileSync(publish, record.slice(0, 10));
  await assert.rejects(plan.view(), /publish\.json: not valid JSON/);
  fs.writeFileSync(publish, record);
  assert.equal((await plan.view()).posts.length, 1);
  const file = path.join(jobsDir, 'schedule.json');
  const torn = fs.readFileSync(file, 'utf8').slice(0, 10);
  fs.writeFileSync(file, torn);
  await assert.rejects(plan.view(), /schedule\.json: not valid JSON/);
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: inHours(3), platforms: ['tiktok'] }), /not valid JSON/);
  assert.equal(fs.readFileSync(file, 'utf8'), torn);
});

test('Schedule refuses two posts of one part to the same platform and queues nothing', async () => {
  const { plan, fake, posting } = await setup();
  const a = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook'] });
  const b = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(5), platforms: ['facebook', 'tiktok'], tiktok: 'post' });
  await assert.rejects(plan.confirm({}), /Film · Part 1 is already planned or sent to Facebook/);
  assert.deepEqual((await plan.view()).posts.map((p) => p.state), ['draft', 'draft']);
  assert.equal(fake.calls.filter((c) => c.kind === 'post').length, 0);
  assert.equal(await plan.confirm({ only: [a.id] }), 1);
  await posting.idle();
  await assert.rejects(plan.confirm({ only: [b.id] }), /already planned or sent to Facebook/);
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'post').map((c) => c.args[0]), ['fb1']);
});

test('a post that failed on one account only: moving, removing or replanning it leaves the account Zernio has on the board', async () => {
  // TikTok refuses, Facebook takes it.
  const partly = async () => {
    const s = await setup();
    const post = s.fake.z.post;
    s.fake.z.post = async (a, ...rest) => {
      if (a.platform === 'tiktok') throw new PublishError('boom');
      return post(a, ...rest);
    };
    const p = await s.plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook', 'tiktok'], tiktok: 'post' });
    await s.plan.confirm({});
    await s.posting.idle();
    assert.equal((await s.plan.view()).posts[0]!.state, 'failed');
    s.fake.z.post = post;
    return { ...s, id: p.id };
  };
  const onBoard = async (plan: Awaited<ReturnType<typeof setup>>['plan']) =>
    (await plan.view()).posts.filter((p) => p.state === 'scheduled').map((p) => [p.at, p.results.map((r) => r.platform)]);

  const m = await partly();
  const moved = await m.plan.change({ id: m.id, at: inHours(5) });
  assert.deepEqual([moved.state, moved.platforms], ['draft', ['tiktok']]);
  assert.deepEqual(await onBoard(m.plan), [[inHours(2), ['facebook']]]);
  await m.plan.confirm({});
  await m.posting.idle();
  assert.deepEqual(m.fake.calls.filter((c) => c.kind === 'post').map((c) => [c.args[0], c.args[3]]), [['fb1', '2026-10-19T12:00:00.000Z'], ['tt1', '2026-10-19T15:00:00.000Z']]);

  const r = await partly();
  await r.plan.remove({ id: r.id });
  assert.deepEqual(await onBoard(r.plan), [[inHours(2), ['facebook']]]);
  assert.equal((await r.plan.view()).posts.length, 1);
  await assert.rejects(r.plan.add({ videoId: ID, ep: 'ep01', at: inHours(3), platforms: ['facebook'] }), /already planned or sent to Facebook/);
  await r.plan.add({ videoId: ID, ep: 'ep01', at: inHours(3), platforms: ['tiktok'] });
  assert.deepEqual(await onBoard(r.plan), [[inHours(2), ['facebook']]]);

  const a = await partly();
  await a.plan.add({ videoId: ID, ep: 'ep01', at: inHours(4), platforms: ['tiktok'] });
  assert.deepEqual((await a.plan.view()).posts.map((p) => [p.state, p.platforms]), [['scheduled', ['facebook']], ['draft', ['tiktok']]]);
});

test('a write that fails after Zernio took the post is logged; the server keeps running', async () => {
  const { plan, fake, posting, jobsDir } = await setup();
  const post = fake.z.post;
  fake.z.post = async (...args) => {
    const r = await post(...args);
    fs.writeFileSync(path.join(jobsDir, ID, 'publish.json'), '{');
    return r;
  };
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook'] });
  await plan.confirm({});
  await assert.doesNotReject(posting.idle());
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'post').map((c) => c.args[0]), ['fb1']);
});

test('a post being handed to Zernio cannot be moved or removed until the send is done', async () => {
  const { plan, fake, posting } = await setup();
  const p = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook'] });
  const accounts = fake.z.accounts;
  let release!: () => void;
  const slow = new Promise<void>((r) => (release = r));
  let reached!: () => void;
  const sending = new Promise<void>((r) => (reached = r));
  let n = 0;
  fake.z.accounts = async () => {
    if (++n === 2) {
      reached();
      await slow;
    }
    return accounts();
  };
  const confirming = plan.confirm({});
  // The send is under way (a fixed 20 ms sleep lost this race on a busy machine). 5 s: fail, never hang.
  await Promise.race([sending, new Promise((_, no) => setTimeout(() => no(new Error('confirm never asked Zernio for the accounts again')), 5000).unref())]);
  await assert.rejects(plan.change({ id: p.id, at: inHours(6) }), /being sent to Zernio/);
  await assert.rejects(plan.remove({ id: p.id }), /being sent to Zernio/);
  release();
  await confirming;
  await posting.idle();
  assert.deepEqual((await plan.view()).posts.map((x) => [x.state, x.at]), [['scheduled', inHours(2)]]);
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'post').map((c) => c.args[3]), ['2026-10-19T12:00:00.000Z']);
});

test('two Facebook pages, one failed: moving the failed piece retries only that page; Facebook stays held for new posts', async () => {
  const { plan, fake, posting } = await setup();
  const pages: Account[] = [{ id: 'fb1', platform: 'facebook', username: 'Page A', key: 1 }, { id: 'fb2', platform: 'facebook', username: 'Page B', key: 1 }];
  fake.z.accounts = async () => (fake.calls.push({ kind: 'accounts', args: [] }), pages);
  const post = fake.z.post;
  fake.z.post = async (a, ...rest) => {
    if (a.id === 'fb2') throw new PublishError('page token expired');
    return post(a, ...rest);
  };
  const p = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook'] });
  await plan.confirm({});
  await posting.idle();
  fake.z.post = post;
  const moved = await plan.change({ id: p.id, at: inHours(5) });
  assert.deepEqual([moved.state, moved.platforms], ['draft', ['facebook']]);
  assert.equal(await plan.confirm({}), 1);
  await posting.idle();
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'post').map((c) => [c.args[0], c.args[3]]), [['fb1', '2026-10-19T12:00:00.000Z'], ['fb2', '2026-10-19T15:00:00.000Z']]);
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: inHours(6), platforms: ['facebook'] }), /already planned or sent to Facebook/);
});

test('one post that cannot be handed to Zernio does not hold up the others, and Schedule still answers', async () => {
  const { plan, fake, posting, jobsDir } = await setup();
  const other = 'local-11112222';
  await writeProgress(
    {
      videoId: other, url: 'upload://other.mp4', title: 'Other', durationSec: 600, createdAt: '2026-10-18T00:00:00.000Z', options: structuredClone(defaultOptions),
      episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 600, file: 'episodes/ep01.mp4', status: 'done' }],
    },
    jobsDir,
  );
  fs.mkdirSync(path.join(jobsDir, other, 'out', 'ep01'), { recursive: true });
  fs.writeFileSync(path.join(jobsDir, other, 'out', 'ep01', 'ep01.mp4'), 'x');
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(5), platforms: ['facebook'] });
  await plan.add({ videoId: other, ep: 'ep01', at: inHours(2), platforms: ['facebook'] });
  const accounts = fake.z.accounts;
  let torn = false;
  fake.z.accounts = async () => {
    if (!torn) fs.writeFileSync(path.join(jobsDir, ID, 'publish.json'), '{');
    torn = true;
    return accounts();
  };
  assert.equal(await plan.confirm({}), 2);
  await posting.idle();
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'post').map((c) => c.args[3]), ['2026-10-19T12:00:00.000Z']);
  const stored = JSON.parse(fs.readFileSync(path.join(jobsDir, 'schedule.json'), 'utf8')) as { videoId: string; state: string; error: string | null }[];
  const film = stored.find((p) => p.videoId === ID)!;
  assert.equal(film.state, 'queued');
  assert.match(film.error ?? '', /not valid JSON/);
});

test('a partly failed post: its failed accounts can be planned again however it was saved or removed', async () => {
  const partly = async (accounts: Account[], bad: string, platforms: string[]) => {
    const s = await setup();
    s.fake.z.accounts = async () => (s.fake.calls.push({ kind: 'accounts', args: [] }), accounts);
    const post = s.fake.z.post;
    s.fake.z.post = async (a, ...rest) => {
      if (a.id === bad) throw new PublishError('refused');
      return post(a, ...rest);
    };
    const p = await s.plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms, tiktok: 'post' });
    await s.plan.confirm({});
    await s.posting.idle();
    s.fake.z.post = post;
    return { ...s, id: p.id };
  };
  const fb1: Account = { id: 'fb1', platform: 'facebook', username: 'Page A', key: 1 };
  const fb2: Account = { id: 'fb2', platform: 'facebook', username: 'Page B', key: 1 };
  const tt1: Account = { id: 'tt1', platform: 'tiktok', username: 'me', key: 1 };
  const posts = (fake: ReturnType<typeof fakeZernio>) => fake.calls.filter((c) => c.kind === 'post').map((c) => [c.args[0], c.args[3]]);

  const e = await partly([fb1, tt1], 'tt1', ['facebook', 'tiktok']);
  const shown = (await e.plan.view()).posts.find((p) => p.id === e.id)!;
  const saved = await e.plan.change({ id: e.id, at: inHours(5), platforms: shown.platforms, tiktok: 'post', caption: shown.caption, speed: '1' });
  assert.deepEqual(saved.platforms, ['tiktok']);
  assert.equal(await e.plan.confirm({}), 1);
  await e.posting.idle();
  assert.deepEqual(posts(e.fake).filter(([id]) => id === 'tt1'), [['tt1', '2026-10-19T15:00:00.000Z']]);

  const r = await partly([fb1, fb2], 'fb2', ['facebook']);
  await r.plan.remove({ id: r.id });
  await r.plan.add({ videoId: ID, ep: 'ep01', at: inHours(4), platforms: ['facebook'] });
  assert.equal(await r.plan.confirm({}), 1);
  await r.posting.idle();
  assert.deepEqual(posts(r.fake), [['fb1', '2026-10-19T12:00:00.000Z'], ['fb2', '2026-10-19T14:00:00.000Z']]);
  assert.deepEqual((await r.plan.view()).posts.map((p) => [p.state, p.results.map((x) => x.username)]), [['scheduled', ['Page A']], ['scheduled', ['Page B']]]);
  await assert.rejects(r.plan.add({ videoId: ID, ep: 'ep01', at: inHours(6), platforms: ['facebook'] }), /already planned or sent to Facebook/);

  // Facebook unticked and ticked again: the failed page and TikTok are sent, never the page Zernio has.
  const u = await partly([fb1, fb2, tt1], 'fb2', ['facebook']);
  await u.plan.change({ id: u.id, at: inHours(5), platforms: ['tiktok'], tiktok: 'post' });
  await u.plan.change({ id: u.id, platforms: ['facebook', 'tiktok'], tiktok: 'post' });
  assert.equal(await u.plan.confirm({}), 1);
  await u.posting.idle();
  assert.deepEqual(posts(u.fake).sort((a, b) => String(a).localeCompare(String(b))), [['fb1', '2026-10-19T12:00:00.000Z'], ['fb2', '2026-10-19T15:00:00.000Z'], ['tt1', '2026-10-19T15:00:00.000Z']]);
});

test('a post to a platform with no connected account fails with nothing sent, never silently without it', async () => {
  const { plan, posting, fake } = await setup();
  fake.z.accounts = async () => [{ id: 'fb1', platform: 'facebook', username: 'Page', key: 1 }];
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook', 'tiktok'], tiktok: 'post' });
  assert.equal(await plan.confirm({}), 1);
  await posting.idle();
  const v = (await plan.view()).posts[0]!;
  assert.deepEqual([v.state, v.error], ['failed', 'No TikTok account is connected in Zernio. Connect one at zernio.com.']);
  assert.equal(fake.calls.filter((c) => c.kind === 'post').length, 0);
});

test('a draft ticked later for a platform a partly failed post failed on replaces that account: one row per upload', async () => {
  const { plan, posting, fake } = await setup();
  const post = fake.z.post;
  fake.z.post = async (a, ...rest) => {
    if (a.id === 'tt1') throw new PublishError('tiktok down');
    return post(a, ...rest);
  };
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook', 'tiktok'], tiktok: 'post' });
  await plan.confirm({});
  await posting.idle();
  fake.z.post = post;
  const d = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(4), platforms: [] });
  await plan.change({ id: d.id, platforms: ['tiktok'], tiktok: 'post' });
  await posting.idle();
  // Schedule's own claim starts a background check of the Facebook post, which holds the part; the send waits for it
  // and goes in this pass it was refused "already being posted" and left queued until the next pass).
  assert.equal(await plan.confirm({}), 1);
  await posting.idle();
  assert.deepEqual(fake.calls.filter((c) => c.kind === 'post' && c.args[0] === 'tt1').map((c) => c.args[3]), ['2026-10-19T14:00:00.000Z']);
  assert.deepEqual((await plan.view()).posts.map((p) => [p.state, p.at, p.platforms, p.results.map((r) => r.username)]), [['scheduled', inHours(2), ['facebook'], ['Page']], ['scheduled', inHours(4), ['tiktok'], ['me']]]);
});

test('a time less than a minute ahead is refused when planned, moved or scheduled', async () => {
  const { plan, posting, fake, clock } = await setup();
  clock.t = new Date(NOW.getTime() - 30_000);
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: zoned(NOW), platforms: ['facebook'] }), { message: PAST });
  clock.t = NOW;
  const p = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(1), platforms: ['facebook'] });
  clock.t = new Date(NOW.getTime() + HOUR - 30_000);
  await assert.rejects(plan.change({ id: p.id, at: inHours(1) }), { message: PAST });
  assert.equal(await plan.confirm({}), 0);
  assert.deepEqual((await plan.view()).posts.map((x) => [x.state, x.error]), [['failed', STALE.replace('{movie}', 'Film · Part 1')]]);
  await posting.idle();
  assert.equal(fake.calls.filter((c) => c.kind === 'post').length, 0);
});

test('a split post saved with only the platforms Zernio has is refused, not saved with none', async () => {
  const { plan, posting, fake } = await setup();
  const post = fake.z.post;
  fake.z.post = async (a, ...rest) => {
    if (a.id === 'tt1') throw new PublishError('tiktok down');
    return post(a, ...rest);
  };
  const p = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook', 'tiktok'], tiktok: 'post' });
  await plan.confirm({});
  await posting.idle();
  fake.z.post = post;
  await assert.rejects(plan.change({ id: p.id, at: inHours(5), platforms: ['facebook'] }), /Part 1 is already planned or sent to Facebook/);
  assert.deepEqual((await plan.view()).posts.map((x) => [x.state, x.platforms]), [['failed', ['facebook', 'tiktok']]]);
});

test('a draft whose time passed does not stop the other drafts: it fails naming its movie, the rest are queued', async () => {
  const s = await setup();
  const { plan, posting, fake, clock } = s;
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(1), platforms: ['facebook'] }); // Planned, never scheduled
  clock.t = new Date(NOW.getTime() + 26 * HOUR);
  await addUnmade(s, { videoId: ID, ep: 'ep02', at: inHours(30), platforms: ['facebook'] });
  assert.equal(await plan.confirm({}), 1);
  await posting.idle();
  assert.deepEqual((await plan.view()).posts.map((p) => [p.ep, p.state, p.error]), [['ep01', 'failed', "Film · Part 1's time passed before Schedule was pressed, so it wasn't queued. Pick a new time."], ['ep02', 'sending', null]]);
  assert.equal(fake.calls.filter((c) => c.kind === 'post').length, 0);
});

test('a retry after Zernio gave no answer reuses the send key; after a refusal it gets a new one', async () => {
  const { posting, fake } = await setup();
  const keys = () => fake.calls.filter((c) => c.kind === 'post').map((c) => c.args[6] as string);
  const send = async () => (await posting.start(ID, 'ep01', { accounts: ['fb1'], at: null, tiktokDraft: true, text: { title: 'T', caption: 'C' } }), await posting.idle());
  const post = fake.z.post;
  let fail: PublishError | null = new PublishError('Zernio could not be reached.');
  fake.z.post = async (a, ...rest) => {
    if (fail) {
      await post(a, ...rest);
      throw fail; // But the answer never came back
    }
    return post(a, ...rest);
  };
  await send();
  await send();
  const [first, second] = keys();
  assert.ok(first);
  assert.equal(second, first); // Same key: Zernio hands back the first post
  fail = new PublishError('Zernio refused it.', 422);
  await send();
  fail = null;
  await send();
  const all = keys();
  assert.equal(all[2], first); // Still the key kept from the unanswered send
  assert.notEqual(all[3], first); // A refusal means nothing was made: new key
});

test('each platform keeps its own text, checked against its own limit, and is sent with it', async () => {
  const { jobsDir } = await setup();
  const fake = fakeZernio();
  const posting = makePosting({ jobsDir, zernio: fake.z, checkEveryMs: 1, now: () => NOW });
  const plan = makeSchedule({ jobsDir, zernio: fake.z, posting, now: () => NOW });
  const long = `Facebook title\n${'f'.repeat(3000)}`;
  const p = await plan.add({ videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook', 'tiktok'], captions: { facebook: long, tiktok: 'TikTok hook\n#fyp' } });
  assert.deepEqual(p.captions, { facebook: long, tiktok: 'TikTok hook\n#fyp', youtube: long });
  assert.equal(p.caption, long);
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: inHours(3), platforms: ['tiktok'], captions: { tiktok: 'x'.repeat(2201) } }), /TikTok: Write a caption of 1 to 2,200/);
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: inHours(3), platforms: ['facebook', 'tiktok'], captions: { facebook: 'ok' } }), /TikTok: Write a caption/);
  const longTitle = `${'t'.repeat(101)}\nd`;
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: inHours(3), platforms: ['facebook', 'youtube'], captions: { facebook: 'ok', youtube: longTitle } }), { message: `YouTube: ${LONG_YT_TITLE}` });
  await assert.rejects(plan.change({ id: p.id, platforms: ['facebook', 'tiktok', 'youtube'], captions: { youtube: longTitle } }), { message: `YouTube: ${LONG_YT_TITLE}` });
  const changed = await plan.change({ id: p.id, captions: { tiktok: 'New hook' } });
  assert.deepEqual(changed.captions, { facebook: long, tiktok: 'New hook', youtube: long });
  await plan.confirm({ tiktok: 'post' });
  await posting.idle();
  const sent = Object.fromEntries(fake.calls.filter((c) => c.kind === 'post').map((c) => [c.args[0], c.args[2]]));
  assert.deepEqual(sent.fb1, { title: 'Facebook title', caption: long });
  assert.deepEqual(sent.tt1, { title: 'New hook', caption: 'New hook' });
});

test('a post saved before has one caption, shown and sent on every platform', async () => {
  const { jobsDir } = await setup();
  const fake = fakeZernio();
  const posting = makePosting({ jobsDir, zernio: fake.z, checkEveryMs: 1, now: () => NOW });
  const plan = makeSchedule({ jobsDir, zernio: fake.z, posting, now: () => NOW });
  fs.writeFileSync(path.join(jobsDir, 'schedule.json'), JSON.stringify([{ id: 'old1', videoId: ID, ep: 'ep01', at: inHours(2), platforms: ['facebook', 'tiktok'], tiktok: 'draft', caption: 'One text <3', speed: '1', state: 'draft', accounts: [], error: null, createdAt: NOW.toISOString() }]));
  const shown = (await plan.view()).posts[0]!;
  assert.deepEqual(shown.captions, { facebook: 'One text <3', tiktok: 'One text <3', youtube: 'One text <3' });
  const c = await plan.change({ id: 'old1', captions: { tiktok: 'Hook' } });
  assert.deepEqual(c.captions, { facebook: 'One text <3', tiktok: 'Hook', youtube: 'One text <3' });
  await plan.confirm({});
  await posting.idle();
  assert.deepEqual(fake.calls.filter((x) => x.kind === 'post').map((x) => (x.args[2] as { caption: string }).caption), ['One text <3', 'Hook']);
});

test('owner, 2026-10-27: a platform marked posted by hand shows on the part and is never planned again; the whole-part tick is kept', async () => {
  const { jobsDir, plan } = await setup();
  await setPosted(ID, 'ep01', true, jobsDir);
  await setPosted(ID, 'ep01', true, jobsDir, new Date(), 'tiktok');
  assert.deepEqual(Object.keys(readPosted(ID, jobsDir)), ['ep01']);
  assert.deepEqual((await plan.parts()).find((p) => p.ep === 'ep01')!.marked, ['tiktok']);
  await assert.rejects(plan.add({ videoId: ID, ep: 'ep01', at: inHours(3), platforms: ['tiktok'] }), /marked posted there/);
  await plan.add({ videoId: ID, ep: 'ep01', at: inHours(3), platforms: ['facebook'] });
  await setPosted(ID, 'ep01', false, jobsDir, new Date(), 'tiktok');
  assert.deepEqual((await plan.parts()).find((p) => p.ep === 'ep01')!.marked, []);
});

test('checkedYoutubeText: title on line 1, description under it, at most 100 characters, no < or >', () => {
  assert.deepEqual(checkedYoutubeText('  Title\nThe description  '), { title: 'Title', caption: 'The description' });
  assert.throws(() => checkedYoutubeText('Only a title'), /title on its first line/);
  assert.throws(() => checkedYoutubeText('Title\n'), /title on its first line/);
  assert.throws(() => checkedYoutubeText(42), /title on its first line/);
  assert.throws(() => checkedYoutubeText(`${'x'.repeat(101)}\nd`), /at most 100 characters/);
  assert.doesNotThrow(() => checkedYoutubeText(`${'x'.repeat(100)}\nd`));
  assert.throws(() => checkedYoutubeText('Title <b>\nd'), /< or >/);
});
