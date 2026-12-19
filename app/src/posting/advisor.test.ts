import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { API_URL, BAD_ANSWER, checkAnswer, makeAdvisor, MODEL, NO_KEY, NO_PARTS, prompt } from './advisor.js';
import { insightsView } from './insights.js';
import type { PartView } from './schedule.js';

const NOW = new Date(2026, 9, 19, 10, 0);
const PARTS: PartView[] = [
  { videoId: 'local-0a1b2c3d', ep: 'ep01', title: 'Film', partTitle: 'Part 1', durationSec: 600, ready: true, whole: false, sent: [], marked: [] },
  { videoId: 'local-0a1b2c3d', ep: 'ep02', title: 'Film', partTitle: 'Part 2', durationSec: 600, ready: false, whole: false, sent: [], marked: [] },
];
const EMPTY = insightsView({ readAt: null, error: null, posts: [] }, NOW);

test('checkAnswer keeps only what fits: known parts, connected platforms, future times, one per part and platform', () => {
  const a = checkAnswer(
    {
      basis: 'your data',
      summary: ' Evenings work. ',
      times: [{ platform: 'facebook', weekday: 'friday', hour: 20, why: 'x' }, { platform: 'youtube', weekday: 'friday', hour: 20 }, { platform: 'facebook', weekday: 'funday', hour: 1 }, { platform: 'facebook', weekday: 'monday', hour: 25 }],
      suggestions: [
        { videoId: 'local-0a1b2c3d', ep: 'ep01', platform: 'facebook', at: '2026-10-20T20:00', why: 'Tuesday evening' },
        { videoId: 'local-0a1b2c3d', ep: 'ep01', platform: 'facebook', at: '2026-10-21T20:00' },
        { videoId: 'local-0a1b2c3d', ep: 'ep09', platform: 'facebook', at: '2026-10-20T20:00' },
        { videoId: 'local-0a1b2c3d', ep: 'ep02', platform: 'facebook', at: '2026-10-18T20:00' },
        { videoId: 'local-0a1b2c3d', ep: 'ep02', platform: 'tiktok', at: '2026-10-20T21:00' },
      ],
    },
    PARTS,
    ['facebook'],
    NOW,
  );
  assert.equal(a.summary, 'Evenings work.');
  assert.equal(a.basis, 'your data');
  assert.deepEqual(a.times.map((t) => [t.platform, t.weekday, t.hour]), [['facebook', 'friday', 20]]);
  assert.equal(a.suggestions.length, 1);
  assert.match(a.suggestions[0]!.at, /^2026-10-20T20:00[+-]\d{2}:\d{2}$/);
  assert.throws(() => checkAnswer({}, PARTS, [], NOW), { message: BAD_ANSWER });
  assert.equal(checkAnswer({ basis: 'your data', summary: 'x', times: [] }, PARTS, [], NOW).basis, 'general');
});

test('prompt carries the rules, the table and the parts', () => {
  const { system, user } = prompt(EMPTY, PARTS, [], ['facebook', 'tiktok'], NOW);
  assert.match(system, /too few to tell/);
  assert.match(system, /Cambodia/);
  assert.match(user, /No results yet/);
  assert.match(user, /ep=ep02 "Film · Part 2" 10 min \(still being made\)/);
});

test('ask: no key, nothing to ask about, and one good answer cached', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adv-'));
  const noKey = makeAdvisor({ jobsDir, key: () => undefined, now: () => NOW });
  await assert.rejects(noKey.ask(EMPTY, PARTS, [], []), { message: NO_KEY });
  const sent: { url: string; body: Record<string, unknown>; auth: string }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(init.body as string), auth: (init.headers as Record<string, string>).Authorization ?? '' });
    const content = JSON.stringify({ basis: 'general', summary: 'Post in the evening.', times: [], suggestions: [{ videoId: 'local-0a1b2c3d', ep: 'ep01', platform: 'tiktok', at: '2026-10-20T19:30', why: 'w' }] });
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const adv = makeAdvisor({ jobsDir, key: () => 'sk-test-key-123456789012', fetch: f, now: () => NOW });
  await assert.rejects(adv.ask(EMPTY, PARTS.map((p) => ({ ...p, posted: 'x' })), [], []), { message: NO_PARTS });
  const a = await adv.ask(EMPTY, PARTS, [], ['tiktok']);
  assert.equal(sent[0]!.url, API_URL);
  assert.equal(sent[0]!.body.model, MODEL);
  assert.deepEqual(sent[0]!.body.thinking, { type: 'disabled' });
  assert.equal(sent[0]!.auth, 'Bearer sk-test-key-123456789012');
  assert.equal(a.suggestions.length, 1);
  assert.deepEqual(await adv.last(), a);
});

test('never suggest again: the movie leaves the last answer and every later question, until shown again', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adv-skip-'));
  const asked: string[] = [];
  const f = (async (_u: string, init: RequestInit) => {
    asked.push(init.body as string);
    const content = JSON.stringify({ basis: 'general', summary: 's', times: [], suggestions: [{ videoId: 'local-0a1b2c3d', ep: 'ep01', platform: 'tiktok', at: '2026-10-20T19:30', why: 'w' }] });
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const adv = makeAdvisor({ jobsDir, key: () => 'sk-test-key-123456789012', fetch: f, now: () => NOW });
  await adv.ask(EMPTY, PARTS, [], ['tiktok']);
  assert.equal((await adv.last())!.suggestions.length, 1);
  assert.deepEqual(await adv.skip('local-0a1b2c3d', true), ['local-0a1b2c3d']);
  assert.equal((await adv.last())!.suggestions.length, 0);
  await assert.rejects(adv.ask(EMPTY, PARTS, [], ['tiktok']), { message: NO_PARTS });
  await adv.skip('local-0a1b2c3d', false);
  assert.equal((await adv.last())!.suggestions.length, 1);
  assert.equal(asked.length, 1);
});
