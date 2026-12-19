import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BAD_KEY, makeZernio, NOT_CONFIGURED, PublishError, readPost, refusal, result, target, UNREACHABLE, UNREADABLE, uploadTimeout } from './zernio.js';

test('upload timeout: 30 minutes for a small part, more for a multi-GB full movie', () => {
  assert.equal(uploadTimeout(0), 30 * 60_000);
  assert.equal(uploadTimeout(300_000_000), 30 * 60_000 + 300_000);
  assert.equal(uploadTimeout(5_000_000_000), 30 * 60_000 + 5_000_000);
});

const FAKE = 'zk_' + 'x'.repeat(30);
type Seen = { url: string; method: string; headers: Record<string, string>; body: unknown };

function fakeFetch(answer: (s: Seen) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const s: Seen = { url: String(url), method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body };
    seen.push(s);
    return answer(s);
  }) as unknown as typeof fetch;
  return { f, seen };
}
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });

test('accounts: only active Facebook and TikTok accounts, each once, with the key in the header only', async () => {
  const { f, seen } = fakeFetch(() =>
    json({
      accounts: [
        { _id: 'a1', platform: 'facebook', displayName: 'Khmer Drama' },
        { _id: 'a2', platform: 'tiktok', username: 'khmerdrama' },
        { _id: 'a2', platform: 'tiktok', username: 'again' },
        { _id: 'a3', platform: 'instagram', username: 'ig' },
        { _id: 'a4', platform: 'tiktok', username: 'off', isActive: false },
        { _id: 'a5', platform: 'facebook', username: 'old', needsReconnection: true },
      ],
    }),
  );
  const z = makeZernio(() => [FAKE, undefined], f);
  assert.deepEqual(await z.accounts(), [
    { id: 'a1', platform: 'facebook', username: 'Khmer Drama', key: 1 },
    { id: 'a2', platform: 'tiktok', username: 'khmerdrama', key: 1 },
  ]);
  assert.equal(seen[0]!.url, 'https://zernio.com/api/v1/accounts?status=connected');
  assert.equal(seen[0]!.headers.Authorization, `Bearer ${FAKE}`);
});

test('no key: nothing is sent and the page is told to add one', async () => {
  const { f, seen } = fakeFetch(() => json({}));
  const z = makeZernio(() => [undefined, undefined], f);
  assert.equal(z.configured(), false);
  await assert.rejects(z.accounts(), new PublishError(NOT_CONFIGURED));
  assert.equal(seen.length, 0);
});

test('refusals become one plain sentence that never holds the key', async () => {
  const { f } = fakeFetch(() => json({ error: 'nope' }, 401));
  const err = await makeZernio(() => [FAKE, undefined], f).accounts().catch((e: Error) => e);
  assert.equal((err as Error).message, BAD_KEY);
  assert.ok(!(err as Error).message.includes(FAKE));
  assert.match(refusal(409, ''), /already posted/);
  assert.match(refusal(429, ''), /rate limit/);
  assert.equal(refusal(400, '{"message":"bad video"}'), 'Zernio refused the post: bad video');
  assert.equal(refusal(500, 'not json'), 'Zernio answered 500. Try again.');
  const down = makeZernio(() => [FAKE, undefined], (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch);
  await assert.rejects(down.accounts(), new PublishError(UNREACHABLE));
});

test('target: TikTok draft, TikTok public, Facebook Page video', () => {
  const text = { title: 'Film · Part 1', caption: 'hello' };
  assert.deepEqual(target({ id: 't', platform: 'tiktok', username: '', key: 1 }, text, true).platformSpecificData, { draft: true, tiktokSettings: { draft: true } });
  const pub = target({ id: 't', platform: 'tiktok', username: '', key: 1 }, text, false).platformSpecificData as Record<string, unknown>;
  assert.equal(pub.privacyLevel, 'PUBLIC_TO_EVERYONE');
  assert.equal(pub.videoCoverImageUrl, undefined);
  const withCover = target({ id: 't', platform: 'tiktok', username: '', key: 1 }, text, false, 'https://c/1.jpg').platformSpecificData as Record<string, unknown>;
  assert.equal(withCover.videoCoverImageUrl, 'https://c/1.jpg');
  assert.deepEqual(target({ id: 't', platform: 'tiktok', username: '', key: 1 }, text, true, 'https://c/1.jpg').platformSpecificData, { draft: true, tiktokSettings: { draft: true } });
  assert.deepEqual(target({ id: 'f', platform: 'facebook', username: '', key: 1 }, text, true), { platform: 'facebook', accountId: 'f', platformSpecificData: { title: 'Film · Part 1' } });
});

test('a public TikTok post carries the AI label (on unless turned off), flat and as tiktokSettings; nothing else changes with it', () => {
  const text = { title: 'Film · Part 1', caption: 'hello' };
  const tt = { id: 't', platform: 'tiktok' as const, username: '', key: 1 as const };
  const data = (ai?: boolean, draft = false, cover?: string) => target(tt, text, draft, cover, ai).platformSpecificData as Record<string, unknown>;
  assert.equal(data().videoMadeWithAi, true);
  assert.equal(data(true).videoMadeWithAi, true);
  assert.equal(data(false).videoMadeWithAi, false);
  const { tiktokSettings, ...flat } = data(false, false, 'https://c/1.jpg');
  assert.deepEqual(tiktokSettings, flat);
  assert.deepEqual(flat, { privacyLevel: 'PUBLIC_TO_EVERYONE', allowComment: true, allowDuet: true, allowStitch: true, videoMadeWithAi: false, contentPreviewConfirmed: true, expressConsentGiven: true, videoCoverImageUrl: 'https://c/1.jpg' });
  assert.deepEqual(data(false, true), { draft: true, tiktokSettings: { draft: true } });
  assert.deepEqual(target({ id: 'f', platform: 'facebook', username: '', key: 1 }, text, true, undefined, false).platformSpecificData, { title: 'Film · Part 1' });
  assert.equal((target({ id: 'y', platform: 'youtube', username: '', key: 1 }, text, true, undefined, false).platformSpecificData as Record<string, unknown>).containsSyntheticMedia, true);
});

test('post() hands the AI label to TikTok; omitted it is on', async () => {
  const { f, seen } = fakeFetch(() => json({ post: { _id: 'p1', status: 'scheduled' } }));
  const z = makeZernio(() => [FAKE, undefined], f);
  const acct = { id: 't', platform: 'tiktok' as const, username: '', key: 1 as const };
  const label = () => ((seen.at(-1)!.body as { platforms: { platformSpecificData: { videoMadeWithAi: boolean; tiktokSettings: { videoMadeWithAi: boolean } } }[] }).platforms[0]!.platformSpecificData);
  await z.post(acct, 'https://store/v.mp4', { title: 'T', caption: 'C' }, null, false);
  assert.deepEqual([label().videoMadeWithAi, label().tiktokSettings.videoMadeWithAi], [true, true]);
  await z.post(acct, 'https://store/v.mp4', { title: 'T', caption: 'C' }, null, false, undefined, 'key-1', false);
  assert.deepEqual([label().videoMadeWithAi, label().tiktokSettings.videoMadeWithAi], [false, false]);
});

test('result: published, scheduled, failed with the reason, else processing', () => {
  assert.deepEqual(result({ _id: 'p1', platforms: [{ platform: 'facebook', status: 'published', platformPostUrl: 'https://fb/1' }] }, 'facebook'), { postId: 'p1', url: 'https://fb/1', error: null, status: 'posted' });
  assert.equal(result({ _id: 'p1', status: 'scheduled', platforms: [{ platform: 'tiktok', status: 'pending' }] }, 'tiktok').status, 'scheduled');
  assert.equal(result({ _id: 'p1', status: 'scheduled', scheduledFor: '2026-10-20T16:00:00+00:00' }, 'tiktok').scheduledFor, '2026-10-20T16:00:00.000Z');
  assert.deepEqual(result({ _id: 'p1', platforms: [{ platform: 'tiktok', status: 'failed', errorMessage: 'too long' }] }, 'tiktok').error, 'TikTok: too long');
  assert.equal(result({ _id: 'p1', status: 'publishing' }, 'tiktok').status, 'processing');
  assert.throws(() => result('x', 'tiktok'), PublishError);
});

test('post: uploads through the presigned URL, then posts at the time with the caption', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zr-'));
  const video = path.join(dir, 'ep01.mp4');
  fs.writeFileSync(video, 'MP4DATA');
  const { f, seen } = fakeFetch((s) => {
    if (s.url.endsWith('/media/presign')) return json({ uploadUrl: 'https://store/put', publicUrl: 'https://store/ep01.mp4' });
    if (s.url === 'https://store/put') return new Response('', { status: 200 });
    return json({ post: { _id: 'p9', status: 'scheduled', platforms: [{ platform: 'facebook', status: 'pending' }] } });
  });
  const z = makeZernio(() => [FAKE, undefined], f);
  const url = await z.upload(video, 1);
  assert.equal(url, 'https://store/ep01.mp4');
  assert.deepEqual(seen[0]!.body, { filename: 'ep01.mp4', contentType: 'video/mp4', size: 7 });
  assert.equal(seen[1]!.method, 'PUT');
  assert.equal(seen[1]!.headers.Authorization, undefined); // The key never goes to the storage host
  const r = await z.post({ id: 'f1', platform: 'facebook', username: 'p', key: 1 }, url, { title: 'T', caption: 'C' }, '2026-10-21T12:00:00.000Z', true);
  assert.equal(r.status, 'scheduled');
  const body = seen[2]!.body as Record<string, unknown>;
  assert.equal(body.scheduledFor, '2026-10-21T12:00:00.000Z');
  assert.equal(body.content, 'C');
  assert.equal(body.publishNow, undefined);
  assert.ok(seen[2]!.headers['Idempotency-Key']);
});

test('analytics: paged, a post without views is skipped', async () => {
  const { f, seen } = fakeFetch((s) =>
    s.url.includes('page=2')
      ? json({ posts: [{ _id: 'b', publishedAt: '2026-10-01T12:00:00Z', analytics: { views: 7 } }], pagination: { pages: 2 } })
      : json({ posts: [{ _id: 'a', content: ' hi ', publishedAt: '2026-10-02T12:00:00Z', analytics: { views: 10, likes: 2 } }, { _id: 'c', analytics: {} }], pagination: { pages: 2 } }),
  );
  const posts = await makeZernio(() => [FAKE, undefined], f).analyticsPosts('tiktok', 'acc', 1, 'external');
  assert.deepEqual(posts.map((p) => [p.ref, p.views]), [['a', 10], ['b', 7]]);
  assert.equal(posts[0]!.caption, 'hi');
  assert.match(seen[0]!.url, /source=external/);
  assert.equal(readPost({ _id: 'x', analytics: { views: -1 } }, 'tiktok'), null);
});

const KEY2 = 'zk2_' + 'y'.repeat(30);

test('a second login: its accounts listed beside the first, each post and upload with the key that holds the account', async () => {
  const { f, seen } = fakeFetch((s) => {
    if (s.url.endsWith('/accounts?status=connected')) {
      return s.headers.Authorization === `Bearer ${KEY2}`
        ? json({ accounts: [{ _id: 'y1', platform: 'youtube', displayName: 'Khmer Movies' }, { _id: 'a1', platform: 'facebook', username: 'again' }] })
        : json({ accounts: [{ _id: 'a1', platform: 'facebook', username: 'Page' }] });
    }
    if (s.url.endsWith('/media/presign')) return json({ uploadUrl: 'https://store/put', publicUrl: 'https://store/v.mp4' });
    return json({ post: { _id: 'p1', status: 'scheduled' } });
  });
  const z = makeZernio(() => [FAKE, KEY2], f);
  const accounts = await z.accounts();
  assert.deepEqual(accounts, [
    { id: 'a1', platform: 'facebook', username: 'Page', key: 1 },
    { id: 'y1', platform: 'youtube', username: 'Khmer Movies', key: 2 },
  ]);
  await z.post(accounts[1]!, 'https://store/v.mp4', { title: 'Film <1> · Part 1', caption: 'C' }, '2026-10-21T12:00:00.000Z', true);
  const p = seen.at(-1)!;
  assert.equal(p.headers.Authorization, `Bearer ${KEY2}`);
  const target = (p.body as { platforms: { platformSpecificData: Record<string, unknown> }[] }).platforms[0]!.platformSpecificData;
  assert.deepEqual(target, { title: 'Film 1 · Part 1', visibility: 'public', madeForKids: false, containsSyntheticMedia: true, categoryId: '1' });
});

test('a bad second key does not stop the first login; only the second key set still works alone', async () => {
  const { f } = fakeFetch((s) => (s.headers.Authorization === `Bearer ${KEY2}` ? json({}, 401) : json({ accounts: [{ _id: 'a1', platform: 'tiktok', username: 'me' }] })));
  assert.deepEqual((await makeZernio(() => [FAKE, KEY2], f).accounts()).map((a) => a.id), ['a1']);
  await assert.rejects(makeZernio(() => [undefined, KEY2], f).accounts(), { message: BAD_KEY, status: 401 });
  assert.equal(makeZernio(() => [undefined, KEY2], f).configured(), true);
});

test('status asks each login until one knows the post', async () => {
  const { f } = fakeFetch((s) => (s.headers.Authorization === `Bearer ${KEY2}` ? json({ post: { _id: 'p1', platforms: [{ platform: 'youtube', status: 'published', platformPostUrl: 'https://youtu.be/x' }] } }) : json({ error: 'not found' }, 404)));
  const r = await makeZernio(() => [FAKE, KEY2], f).status('p1', 'youtube');
  assert.deepEqual([r.status, r.url], ['posted', 'https://youtu.be/x']);
});

test('upload: a dropped connection or a 5xx is tried again, a refusal is not', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zr-'));
  const video = path.join(dir, 'ep01.mp4');
  fs.writeFileSync(video, 'MP4DATA');
  const puts: number[] = [];
  const answers: (() => Response)[] = [
    () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); },
    () => new Response('', { status: 503 }),
    () => new Response('', { status: 200 }),
  ];
  const { f } = fakeFetch((s) => {
    if (s.url.endsWith('/media/presign')) return json({ uploadUrl: 'https://store/put', publicUrl: 'https://store/ep01.mp4' });
    puts.push(puts.length);
    return answers[puts.length - 1]!();
  });
  assert.equal(await makeZernio(() => [FAKE, undefined], f, [0, 0]).upload(video, 1), 'https://store/ep01.mp4');
  assert.equal(puts.length, 3);
  const refused = fakeFetch((s) => (s.url.endsWith('/media/presign') ? json({ uploadUrl: 'https://store/put', publicUrl: 'x' }) : new Response('', { status: 403 })));
  await assert.rejects(makeZernio(() => [FAKE, undefined], refused.f, [0, 0]).upload(video, 1), /failed \(403\)/);
  const down = fakeFetch((s) => {
    if (s.url.endsWith('/media/presign')) return json({ uploadUrl: 'https://store/put', publicUrl: 'x' });
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  });
  await assert.rejects(makeZernio(() => [FAKE, undefined], down.f, [0, 0]).upload(video, 1), /storage \(ENOTFOUND\)/);
});

test('upload: the file is streamed from disk in 1 MB pieces, every byte, with the size the store was told', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zr-'));
  const video = path.join(dir, 'ep01.mp4');
  const data = Buffer.from(Array.from({ length: 2.5 * 2 ** 20 }, (_, i) => (i * 7) % 251));
  fs.writeFileSync(video, data);
  let got: Buffer | null = null;
  const { f, seen } = fakeFetch(async (s) => {
    if (s.url.endsWith('/media/presign')) return json({ uploadUrl: 'https://store/put', publicUrl: 'https://store/ep01.mp4' });
    got = Buffer.from(await new Response(s.body as ReadableStream).arrayBuffer());
    return new Response('', { status: 200 });
  });
  const progress: number[] = [];
  assert.equal(await makeZernio(() => [FAKE, undefined], f).upload(video, 1, undefined, (b) => progress.push(b)), 'https://store/ep01.mp4');
  assert.deepEqual((seen[0]!.body as { size: number }).size, data.length);
  assert.equal(seen[1]!.headers['Content-Length'], String(data.length));
  assert.ok(got && data.equals(got));
  assert.deepEqual(progress, [2 ** 20, 2 * 2 ** 20, data.length]);
});

test('accounts: answered from memory for 10 minutes; a new key asks Zernio again', async () => {
  const { f, seen } = fakeFetch(() => json({ accounts: [{ _id: 'a1', platform: 'facebook', username: 'Page' }] }));
  let key = FAKE;
  const z = makeZernio(() => [key, undefined], f);
  await z.accounts();
  await z.accounts();
  assert.equal(seen.length, 1);
  key = 'zk_' + 'y'.repeat(30);
  await z.accounts();
  assert.equal(seen.length, 2);
});

test('accounts: an answer with no accounts list is unreadable and not kept; an empty list is kept', async () => {
  let body: unknown = {};
  const { f, seen } = fakeFetch(() => json(body));
  const z = makeZernio(() => [FAKE, undefined], f);
  await assert.rejects(z.accounts(), new PublishError(UNREADABLE));
  body = { accounts: [] };
  assert.deepEqual(await z.accounts(), []);
  assert.deepEqual(await z.accounts(), []);
  assert.equal(seen.length, 2);
});
