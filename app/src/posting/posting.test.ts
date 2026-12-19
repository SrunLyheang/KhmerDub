import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultOptions } from '../render/options.js';
import { writeProgress } from '../core/progress.js';
import { CANCELLED, HAS_THAI, makePosting, NotPostable } from './posting.js';
import { PublishError, type Zernio } from './zernio.js';

const ID = 'local-0a1b2c3d';

test('Cancel during the upload stops it: nothing is posted, the entry fails as cancelled', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posting-'));
  await writeProgress({ videoId: ID, url: 'upload://x.mp4', title: 'T', durationSec: 60, createdAt: '2026-11-01T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 60, file: 'e', status: 'done' }] }, jobsDir);
  fs.mkdirSync(path.join(jobsDir, ID, 'out', 'ep01'), { recursive: true });
  fs.writeFileSync(path.join(jobsDir, ID, 'out', 'ep01', 'ep01.mp4'), 'video');
  let posts = 0;
  let uploading!: () => void;
  const started = new Promise<void>((r) => (uploading = r));
  const zernio: Zernio = {
    configured: () => true,
    accounts: async () => [{ id: 'tt1', platform: 'tiktok', username: 'me', key: 1 }],
    upload: (_f, _k, _t, _s, stop) => new Promise((_, no) => { uploading(); stop!.addEventListener('abort', () => no(new PublishError('aborted'))); }),
    post: async () => { posts++; return { status: 'posted', url: null, postId: 'z1', error: null }; },
    status: async () => ({ status: 'posted', url: null, postId: null, error: null }),
    analyticsPosts: async () => [],
    postTimeline: async () => [],
  };
  const posting = makePosting({ jobsDir, zernio });
  assert.equal(posting.cancel(ID, 'ep01'), false);
  await posting.start(ID, 'ep01', { accounts: null, at: null, tiktokDraft: true, text: { title: 't', caption: 'c' } });
  await started;
  assert.equal(posting.cancel(ID, 'ep01'), true);
  await posting.idle();
  assert.equal(posts, 0);
  const [e] = await posting.entries(ID, 'ep01');
  assert.equal(e!.status, 'failed');
  assert.equal(e!.error, CANCELLED);
  assert.equal(e!.key, undefined);
  assert.equal(posting.isPosting(ID, 'ep01'), false);
});

// A status check (the page's, or Schedule's own claim) held the part, and a post sent during it was refused "already
// being posted", left queued a whole sender pass. Now start waits for the check; a real post still refuses.
test('A post sent during a status check waits for it and goes; one sent while a post is going is still refused', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posting-'));
  await writeProgress({ videoId: ID, url: 'upload://x.mp4', title: 'T', durationSec: 60, createdAt: '2026-11-01T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 60, file: 'e', status: 'done' }] }, jobsDir);
  fs.mkdirSync(path.join(jobsDir, ID, 'out', 'ep01'), { recursive: true });
  fs.writeFileSync(path.join(jobsDir, ID, 'out', 'ep01', 'ep01.mp4'), 'video');
  const later = new Date(Date.now() + 3 * 3600_000).toISOString();
  fs.writeFileSync(path.join(jobsDir, ID, 'publish.json'), JSON.stringify({ ep01: { fb1: { platform: 'facebook', username: 'me', status: 'scheduled', draft: false, url: null, postId: 'f1', error: null, at: later, scheduledFor: later } } }));
  let asked!: () => void;
  const statusAsked = new Promise<void>((r) => (asked = r));
  let answer!: () => void;
  const statusGate = new Promise<void>((r) => (answer = r));
  let uploading!: () => void;
  const uploadStarted = new Promise<void>((r) => (uploading = r));
  let finishUpload!: () => void;
  const uploadGate = new Promise<void>((r) => (finishUpload = r));
  const posted: string[] = [];
  const zernio: Zernio = {
    configured: () => true,
    accounts: async () => [{ id: 'fb1', platform: 'facebook', username: 'me', key: 1 }, { id: 'tt1', platform: 'tiktok', username: 'me', key: 1 }],
    upload: async () => (uploading(), await uploadGate, 'https://u'),
    post: async (a) => { posted.push(a.id); return { status: 'posted', url: null, postId: 'z1', error: null }; },
    status: async () => (asked(), await statusGate, { status: 'scheduled', url: null, postId: 'f1', error: null, scheduledFor: later }),
    analyticsPosts: async () => [],
    postTimeline: async () => [],
  };
  const posting = makePosting({ jobsDir, zernio });
  await posting.view(ID, 'ep01');
  await statusAsked;
  assert.equal(posting.isPosting(ID, 'ep01'), true);
  const sending = posting.start(ID, 'ep01', { accounts: ['tt1'], at: null, tiktokDraft: false, text: { title: 't', caption: 'c' } });
  answer();
  await sending; // Not refused: it waited for the check
  await uploadStarted;
  await assert.rejects(posting.start(ID, 'ep01', { accounts: ['tt1'], at: null, tiktokDraft: false, text: { title: 't', caption: 'c' } }), { message: 'This part is already being posted.' });
  finishUpload();
  await posting.idle();
  assert.deepEqual(posted, ['tt1']);
});

test('A TikTok draft is sent at once; the other platforms keep the post time', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posting-'));
  await writeProgress({ videoId: ID, url: 'upload://x.mp4', title: 'T', durationSec: 60, createdAt: '2026-11-01T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 60, file: 'e', status: 'done' }] }, jobsDir);
  fs.mkdirSync(path.join(jobsDir, ID, 'out', 'ep01'), { recursive: true });
  fs.writeFileSync(path.join(jobsDir, ID, 'out', 'ep01', 'ep01.mp4'), 'video');
  const sentAt: Record<string, string | null> = {};
  const zernio: Zernio = {
    configured: () => true,
    accounts: async () => [{ id: 'tt1', platform: 'tiktok', username: 'me', key: 1 }, { id: 'fb1', platform: 'facebook', username: 'me', key: 1 }],
    upload: async () => 'https://u',
    post: async (a, _u, _t, at) => { sentAt[a.platform] = at; return { status: 'posted', url: null, postId: 'z1', error: null }; },
    status: async () => ({ status: 'posted', url: null, postId: null, error: null }),
    analyticsPosts: async () => [],
    postTimeline: async () => [],
  };
  const posting = makePosting({ jobsDir, zernio });
  const later = new Date(Date.now() + 3 * 3600_000);
  await posting.start(ID, 'ep01', { accounts: null, at: later, tiktokDraft: true, text: { title: 't', caption: 'c' } });
  await posting.idle();
  assert.equal(sentAt.tiktok, null);
  assert.equal(sentAt.facebook, later.toISOString());
});

test('A TikTok draft from before drafts went at once is retried with its kept key and its own time', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posting-'));
  await writeProgress({ videoId: ID, url: 'upload://x.mp4', title: 'T', durationSec: 60, createdAt: '2026-11-01T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 60, file: 'e', status: 'done' }] }, jobsDir);
  fs.mkdirSync(path.join(jobsDir, ID, 'out', 'ep01'), { recursive: true });
  fs.writeFileSync(path.join(jobsDir, ID, 'out', 'ep01', 'ep01.mp4'), 'video');
  const old = new Date(Date.now() + 3600_000).toISOString();
  fs.writeFileSync(path.join(jobsDir, ID, 'publish.json'), JSON.stringify({ ep01: { tt1: { platform: 'tiktok', username: 'me', status: 'failed', draft: true, url: null, postId: null, error: 'x', at: old, scheduledFor: old, key: 'k1' } } }));
  const sent: [string | null, string | undefined][] = [];
  const zernio: Zernio = {
    configured: () => true,
    accounts: async () => [{ id: 'tt1', platform: 'tiktok', username: 'me', key: 1 }],
    upload: async () => 'https://u',
    post: async (_a, _u, _t, at, _d, _c, key) => { sent.push([at, key]); return { status: 'posted', url: null, postId: 'z1', error: null }; },
    status: async () => ({ status: 'posted', url: null, postId: null, error: null }),
    analyticsPosts: async () => [],
    postTimeline: async () => [],
  };
  const posting = makePosting({ jobsDir, zernio });
  await posting.start(ID, 'ep01', { accounts: null, at: new Date(Date.now() + 5 * 3600_000), tiktokDraft: true, text: { title: 't', caption: 'c' } });
  await posting.idle();
  assert.deepEqual(sent, [[old, 'k1']]);
});

function onePart(): string {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posting-'));
  fs.mkdirSync(path.join(jobsDir, ID, 'out', 'ep01'), { recursive: true });
  fs.writeFileSync(path.join(jobsDir, ID, 'out', 'ep01', 'ep01.mp4'), 'video');
  return jobsDir;
}
const fakeZernio = (post: Zernio['post']): Zernio => ({
  configured: () => true,
  accounts: async () => [{ id: 'fb1', platform: 'facebook', username: 'me', key: 1 }],
  upload: async () => 'https://u',
  post,
  status: async () => ({ status: 'posted', url: null, postId: null, error: null }),
  analyticsPosts: async () => [],
  postTimeline: async () => [],
});

// Audit Zernio may have made a post whose answer was lost. Moving the time used to mint a new key, and Zernio made a
// second post. The kept key now goes with any retry.
test('A send with no answer keeps its key, and a retry at a new time sends that same key', async () => {
  const jobsDir = onePart();
  await writeProgress({ videoId: ID, url: 'upload://x.mp4', title: 'T', durationSec: 60, createdAt: '2026-11-01T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 60, file: 'e', status: 'done' }] }, jobsDir);
  const keys: (string | undefined)[] = [];
  const posting = makePosting({ jobsDir, duration: async () => 60, zernio: fakeZernio(async (_a, _u, _t, _at, _d, _c, key) => {
    keys.push(key);
    if (keys.length === 1) throw new Error('socket hang up');
    return { status: 'scheduled', url: null, postId: 'z1', error: null };
  }) });
  await posting.start(ID, 'ep01', { accounts: null, at: new Date(Date.now() + 3600_000), tiktokDraft: false, text: { title: 't', caption: 'c' } });
  await posting.idle();
  await posting.start(ID, 'ep01', { accounts: null, at: new Date(Date.now() + 5 * 3600_000), tiktokDraft: false, text: { title: 't', caption: 'c' } });
  await posting.idle();
  assert.equal(keys.length, 2);
  assert.ok(keys[0]);
  assert.equal(keys[1], keys[0]);
});

test('Thai or Chinese letters in a post are refused before anything is sent', async () => {
  const jobsDir = onePart();
  await writeProgress({ videoId: ID, url: 'upload://x.mp4', title: 'T', durationSec: 60, createdAt: '2026-11-01T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 60, file: 'e', status: 'done' }] }, jobsDir);
  let posts = 0;
  const posting = makePosting({ jobsDir, zernio: fakeZernio(async () => (posts++, { status: 'posted', url: null, postId: 'z1', error: null })) });
  await assert.rejects(posting.start(ID, 'ep01', { accounts: null, at: null, tiktokDraft: false, text: { facebook: { title: 't', caption: 'สวัสดี' } } }), (e) => e instanceof NotPostable && e.message === HAS_THAI);
  assert.equal(posts, 0);
});
