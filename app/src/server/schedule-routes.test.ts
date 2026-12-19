import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp, type JobHandle } from './server.js';
import { defaultOptions } from '../render/options.js';
import { writeProgress } from '../core/progress.js';
import { zoned } from '../posting/insights.js';
import type { Zernio } from '../posting/zernio.js';

const ID = 'local-0a1b2c3d';

async function boot(zernio: Zernio, parts = 1) {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'schr-'));
  await writeProgress(
    { videoId: ID, url: 'upload://film.mp4', title: 'Film', durationSec: 600, createdAt: '2026-10-18T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: Array.from({ length: parts }, (_, i) => ({ id: `ep0${i + 1}`, title: `Part ${i + 1}`, start: i * 600, end: (i + 1) * 600, file: `episodes/ep0${i + 1}.mp4`, status: 'done' as const })) },
    jobsDir,
  );
  for (let i = 1; i <= parts; i++) {
    fs.mkdirSync(path.join(jobsDir, ID, 'out', `ep0${i}`), { recursive: true });
    fs.writeFileSync(path.join(jobsDir, ID, 'out', `ep0${i}`, `ep0${i}.mp4`), 'x');
  }
  const app = createApp({
    jobsDir, zernio, postCheckMs: 1,
    keysFile: path.join(jobsDir, 'keys.json'), captionsFile: path.join(jobsDir, 'captions.json'), webDir: jobsDir, presetsFile: path.join(jobsDir, 'p.json'), uiSettingsFile: path.join(jobsDir, 'u.json'),
    notifySend: async () => 0, lockHolder: () => null,
    fetch: (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch,
    spawnJob: (): JobHandle => ({ done: new Promise(() => {}), kill: () => {} }),
  });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const post = async (p: string, body: unknown) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  return { app, base, post, close: () => app.server.close() };
}

const zernio: Zernio = {
  configured: () => true,
  accounts: async () => [{ id: 'fb1', platform: 'facebook', username: 'Page', key: 1 as const }],
  upload: async () => 'https://store/v.mp4',
  post: async () => ({ status: 'scheduled', postId: 'p1', url: null, error: null }),
  status: async () => ({ status: 'scheduled', postId: 'p1', url: null, error: null }),
  postTimeline: async () => [],
  analyticsPosts: async (platform) => [{ ref: 'r1', platform, caption: null, postedAt: '2026-10-10T12:00:00Z', url: null, views: 5, likes: null, comments: null, shares: null, saves: null }],
};

test('unit 44 routes: view, add, change, confirm, refresh results; bad input is refused', async () => {
  const s = await boot(zernio);
  const envKey = process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEY; // The advisor falls back to it; this test needs no key at all
  try {
    const v = (await (await fetch(`${s.base}/api/schedule`)).json()) as Record<string, any>;
    assert.equal(v.ok, true);
    assert.deepEqual(v.setup, { configured: true, accounts: [{ id: 'fb1', platform: 'facebook', username: 'Page', key: 1 as const }], error: null });
    assert.deepEqual(v.parts.map((p: { ep: string; ready: boolean }) => [p.ep, p.ready]), [['ep01', true]]);
    assert.equal(v.advice, null);

    const at = zoned(new Date(Date.now() + 3 * 3600_000));
    const added = await s.post('/api/schedule/add', { videoId: ID, ep: 'ep01', at, platforms: ['facebook'] });
    assert.equal(added.status, 200);
    const id = added.body.plan.posts[0].id;
    const changed = await s.post('/api/schedule/change', { id, caption: 'New caption' });
    assert.equal(changed.body.plan.posts[0].caption, 'New caption');
    assert.equal((await s.post('/api/schedule/add', { videoId: ID, ep: 'ep01', at: 'tomorrow', platforms: [] })).status, 422);
    assert.equal((await s.post('/api/schedule/change', { id: 'nope' })).status, 409);

    const confirmed = await s.post('/api/schedule/confirm', {});
    assert.equal(confirmed.body.queued, 1);
    await new Promise((r) => setTimeout(r, 50));
    const after = (await (await fetch(`${s.base}/api/schedule`)).json()) as Record<string, any>;
    assert.equal(after.plan.posts[0].state, 'scheduled');

    const refreshed = await s.post('/api/insights/refresh', {});
    assert.equal(refreshed.body.insights.posts, 1);
    // No DeepSeek key here: the advisor says how to get one.
    const advice = await s.post('/api/advice', {});
    assert.equal(advice.status, 503);
    assert.match(advice.body.error, /DeepSeek key/);
  } finally {
    if (envKey !== undefined) process.env.DEEPSEEK_API_KEY = envKey;
    s.close();
  }
});

test('the full video is plannable for YouTube only: offered for two or more parts, never takes Facebook/TikTok; a part takes YouTube too (unit 76)', async () => {
  const withYoutube: Zernio = { ...zernio, accounts: async () => [{ id: 'fb1', platform: 'facebook', username: 'Page', key: 1 as const }, { id: 'yt1', platform: 'youtube', username: 'Channel', key: 2 as const }] };
  const one = await boot(withYoutube, 1);
  const many = await boot(withYoutube, 3);
  try {
    const v1 = (await (await fetch(`${one.base}/api/schedule`)).json()) as Record<string, any>;
    assert.deepEqual(v1.parts.map((p: { ep: string }) => p.ep), ['ep01']);
    const v3 = (await (await fetch(`${many.base}/api/schedule`)).json()) as Record<string, any>;
    assert.deepEqual(v3.parts.map((p: { ep: string; partTitle: string; ready: boolean }) => [p.ep, p.partTitle, p.ready]), [['ep01', 'Part 1', true], ['ep02', 'Part 2', true], ['ep03', 'Part 3', true], ['full', 'Full video', true]]);
    assert.equal(v3.parts.find((p: { ep: string }) => p.ep === 'full').durationSec, 1800);

    const at = zoned(new Date(Date.now() + 3 * 3600_000));
    const full = await many.post('/api/schedule/add', { videoId: ID, ep: 'full', at, platforms: ['facebook', 'tiktok', 'youtube'] });
    assert.equal(full.status, 200);
    assert.deepEqual(full.body.plan.posts[0].platforms, ['youtube']);
    assert.equal(full.body.plan.posts[0].partTitle, 'Full video');
    const part = await many.post('/api/schedule/add', { videoId: ID, ep: 'ep01', at, platforms: ['facebook', 'youtube'] });
    assert.deepEqual(part.body.plan.posts.find((p: { ep: string }) => p.ep === 'ep01').platforms, ['facebook', 'youtube']);
    // Changing the full video's platforms cannot move it to Facebook
    const id = full.body.plan.posts.find((p: { ep: string }) => p.ep === 'full').id;
    const changed = await many.post('/api/schedule/change', { id, platforms: ['facebook'] });
    assert.deepEqual(changed.body.plan.posts.find((p: { id: string }) => p.id === id).platforms, []);
    assert.equal((await one.post('/api/schedule/add', { videoId: ID, ep: 'full', at, platforms: ['youtube'] })).status, 200);
  } finally {
    one.close();
    many.close();
  }
});

test('unit 53 and 54 routes: every platform\'s text; the assistant needs a DeepSeek key and New chat answers the chat', async () => {
  const { base, post, close } = await boot(zernio, 2);
  try {
    const r = await post('/api/captions/render', { videoId: ID, ep: 'ep01' });
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body.captions), ['facebook', 'tiktok', 'youtube']);
    assert.equal(r.body.caption, r.body.captions.facebook);
    assert.equal(r.body.fallback, undefined);
    const full = await post('/api/captions/render', { videoId: ID, ep: 'full' });
    assert.deepEqual(Object.keys(full.body.captions), ['youtube']);

    const chat = (await (await fetch(`${base}/api/agent`)).json()) as Record<string, unknown>;
    assert.deepEqual(chat, { ok: true, turns: [], busy: false, ready: false });
    const sent = await post('/api/agent/send', { message: 'how are my posts doing?' });
    assert.equal(sent.status, 503);
    assert.match(sent.body.error, /DeepSeek key/);
    const cleared = await post('/api/agent/clear', {});
    assert.deepEqual(cleared.body.turns, []);
  } finally {
    close();
  }
});
