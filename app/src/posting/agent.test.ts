import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultOptions } from '../render/options.js';
import { writeProgress } from '../core/progress.js';
import { makePosting } from './posting.js';
import { makeSocialReadings } from './socialReadings.js';
import { makeInsights } from './insights.js';
import { postsFrom } from './analytics.js';
import { checkReply, countsIn, GIVE_UP, makeAgent, MAX_ACTIONS, NO_KEY, type AgentState, type Context } from './agent.js';
import { checkNotes, makeAgentNotes, renderNotes } from './agentNotes.js';
import type { Group } from './insights.js';
import type { Zernio } from './zernio.js';

const ID = 'local-0a1b2c3d';
const NOW = new Date(2026, 9, 21, 15, 0);
const STATE: AgentState = { now: '2026-10-21T15:00+07:00', movies: [{ videoId: ID, title: 'The CEO', parts: [{ ep: 'ep03', title: 'Part 3', posts: [] }] }] };
const ctx = (said: string): Context => ({ state: STATE, said, today: '2026-10-21' });
const rec = (over: Record<string, unknown> = {}) => ({ type: 'record_result', videoId: ID, ep: 'ep03', platform: 'tiktok', views: 12400, likes: 800, ...over });

test('counts the creator wrote are read every way they write them', () => {
  const c = countsIn('TikTok 12 400 views, 1.2k likes, ៣០ comments, 12.400 on fb, 2m on YouTube');
  for (const n of [12400, 1200, 30, 2_000_000]) assert.ok(c.has(n), String(n));
  assert.ok(!c.has(124));
});

test('checkReply: only parts in State, counts the creator wrote, no future day, two kinds of action', () => {
  const said = 'Part 3 of The CEO on TikTok: 12 400 views and 800 likes';
  assert.deepEqual(checkReply({ say: 'Recording it.', actions: [rec()], options: ['Thanks'] }, ctx(said)), []);
  assert.deepEqual(checkReply({ say: 'Zero shares is fine.', actions: [rec({ shares: 0 })] }, ctx(said)), []);
  assert.match(checkReply({ say: 'x', actions: [rec({ likes: 900 })] }, ctx(said)).join(), /likes 900 is not a number the creator wrote/);
  assert.match(checkReply({ say: 'x', actions: [rec({ ep: 'ep09' })] }, ctx(said)).join(), /not a part in State/);
  assert.match(checkReply({ say: 'x', actions: [rec({ platform: 'instagram' })] }, ctx(said)).join(), /platform must be one of/);
  assert.match(checkReply({ say: 'x', actions: [rec({ date: '2026-10-22' })] }, ctx(said)).join(), /in the future/);
  assert.match(checkReply({ say: 'x', actions: [{ type: 'schedule_post' }] }, ctx(said)).join(), /unknown type "schedule_post"/);
  assert.match(checkReply({ say: 'x', actions: [{ type: 'refresh_results' }, { type: 'refresh_results' }] }, ctx(said)).join(), /more than one refresh_results/);
  assert.match(checkReply({ say: 'x', actions: Array.from({ length: MAX_ACTIONS + 1 }, () => ({ type: 'refresh_results' })) }, ctx(said)).join(), /at most 20/);
  assert.match(checkReply({ say: '', actions: [] }, ctx(said)).join(), /"say" is empty/);
  assert.match(checkReply({ say: 'x', options: ['a', 'A'] }, ctx(said)).join(), /two options are the same/);
  assert.match(checkReply('nope', ctx(said)).join(), /one JSON object/);
});

async function setup() {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-'));
  await writeProgress(
    {
      videoId: ID, url: 'upload://x.mp4', title: 'The CEO', durationSec: 1800, createdAt: '2026-10-18T00:00:00.000Z', options: structuredClone(defaultOptions),
      episodes: [1, 2, 3].map((i) => ({ id: `ep0${i}`, title: `Part ${i}`, start: (i - 1) * 600, end: i * 600, file: 'e', status: 'done' as const })),
    },
    jobsDir,
  );
  fs.writeFileSync(path.join(jobsDir, ID, 'publish.json'), JSON.stringify({ ep03: { tt1: { platform: 'tiktok', username: 'me', status: 'posted', draft: false, url: 'https://tiktok/v/1', postId: 'z-77', error: null, at: '2026-10-20T12:00:00.000Z', scheduledFor: '2026-10-20T11:00:00.000Z' } } }));
  const zernio: Zernio = {
    configured: () => true,
    accounts: async () => [{ id: 'tt1', platform: 'tiktok', username: 'me', key: 1 }],
    upload: async () => '',
    post: async () => ({ status: 'posted', url: null, postId: null, error: null }),
    status: async () => ({ status: 'posted', url: null, postId: null, error: null }),
    analyticsPosts: async () => [{ ref: 'z-99', platform: 'tiktok', caption: 'hand-made', postedAt: '2026-10-19T12:00:00Z', url: null, views: 5, likes: 1, comments: null, shares: null, saves: null }],
    postTimeline: async () => [],
  };
  const readings = makeSocialReadings({ jobsDir, zernio });
  const insights = makeInsights({ readings });
  const posting = makePosting({ jobsDir, zernio });
  return { jobsDir, readings, insights, posting };
}

const fresh = <T extends { insights: ReturnType<typeof makeInsights> }>(s: T): T => ({ ...s, insights: { ...s.insights, readAt: () => NOW.toISOString() } });

function deepseek(answers: unknown[]) {
  const sent: { messages: { role: string; content: string }[] }[] = [];
  let i = 0;
  const f = (async (_u: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as { messages: { role: string; content: string }[] };
    const notes = body.messages[0]!.content.startsWith('You write the notes');
    if (!notes) sent.push(body);
    const answer = notes ? { claims: [] } : answers[Math.min(i++, answers.length - 1)];
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  return { f, sent };
}

test('a chat records results: with the Zernio post id when the app posted it, else manual:<id>/<ep>; the board reads them', async () => {
  const s = await setup();
  const { f, sent } = deepseek([
    {
      say: 'Recorded both.',
      actions: [rec(), { type: 'record_result', videoId: ID, ep: 'ep02', platform: 'facebook', views: 3000, comments: 45, date: '2026-10-20' }],
      options: ['How are my posts doing?'],
    },
  ]);
  const agent = makeAgent({ key: () => 'sk-test-000000000000000000', fetch: f, ...fresh(s), notes: makeAgentNotes({ jobsDir: s.jobsDir, key: () => 'sk-test-000000000000000000', fetch: f }), now: () => NOW });
  const reply = await agent.send('The CEO part 3 on TikTok: 12 400 views, 800 likes. Part 2 on Facebook yesterday: 3,000 views and 45 comments');
  assert.equal(reply.content, 'Recorded both.');
  assert.deepEqual(reply.options, ['How are my posts doing?']);
  assert.deepEqual(reply.done!.map((d) => d.ok), [true, true]);
  assert.match(reply.done![0]!.text, /Recorded TikTok · The CEO · Part 3: 12,400 views, 800 likes/);
  // What DeepSeek was fed: the handbook, State with where each part went, no key.
  const turn = sent[0]!.messages.at(-1)!.content;
  assert.match(turn, /"ep03","Part 3","tiktok:z-77"/);
  assert.ok(!JSON.stringify(sent).includes('sk-test'));
  const rows = s.readings.load();
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0]!.postId, rows[0]!.source, rows[0]!.postedAt], ['z-77', 'manual', '2026-10-20T11:00:00.000Z']);
  assert.deepEqual([rows[1]!.postId, rows[1]!.platform, rows[1]!.views, rows[1]!.comments, rows[1]!.likes], [`manual:${ID}/ep02`, 'facebook', 3000, 45, null]);
  assert.equal(new Date(rows[1]!.takenAt).getDate(), 20);
  assert.equal(postsFrom(rows).length, 2);
  assert.equal((await s.insights.view()).posts, 2);
  assert.deepEqual(agent.turns().map((t) => t.role), ['user', 'assistant']);
});

test('a reply that makes up a count is sent back; none valid after 2 repairs: an honest give-up and nothing recorded', async () => {
  const s = await setup();
  const made = { say: 'Recorded.', actions: [rec({ likes: 999 })] };
  const fixed = { say: 'Recorded.', actions: [rec()] };
  const once = deepseek([made, fixed]);
  const notes = makeAgentNotes({ jobsDir: s.jobsDir, key: () => 'k', fetch: once.f });
  const a1 = makeAgent({ key: () => 'k', fetch: once.f, ...fresh(s), notes, now: () => NOW });
  await a1.send('Part 3 TikTok 12400 views 800 likes');
  assert.equal(once.sent.length, 2);
  assert.match(once.sent[1]!.messages.at(-1)!.content, /likes 999 is not a number the creator wrote/);
  assert.equal(s.readings.load().length, 1);

  const s2 = await setup();
  const never = deepseek([made]);
  const a2 = makeAgent({ key: () => 'k', fetch: never.f, ...fresh(s2), notes: makeAgentNotes({ jobsDir: s2.jobsDir, key: () => 'k', fetch: never.f }), now: () => NOW });
  const r = await a2.send('Part 3 TikTok 12400 views 800 likes');
  assert.equal(never.sent.length, 3);
  assert.equal(r.content, GIVE_UP);
  assert.equal(s2.readings.load().length, 0);
});

test('refresh reads Zernio; no key keeps nothing; New chat keeps the old file', async () => {
  const s = await setup();
  const { f } = deepseek([{ say: 'Reading them now.', actions: [{ type: 'refresh_results' }] }]);
  const agent = makeAgent({ key: () => 'k', fetch: f, ...s, notes: makeAgentNotes({ jobsDir: s.jobsDir, key: () => 'k', fetch: f }), now: () => NOW });
  const r = await agent.send('read my latest numbers');
  assert.match(r.done![0]!.text, /Read the latest numbers from Zernio: 1 posts/);
  assert.equal(s.readings.load()[0]!.postId, 'z-99');

  agent.clear();
  assert.deepEqual(agent.turns(), []);
  assert.equal(fs.readdirSync(path.join(s.jobsDir, 'agent')).filter((x) => /^chat-.*\.jsonl$/.test(x)).length, 1);

  const none = makeAgent({ key: () => undefined, ...s, notes: makeAgentNotes({ jobsDir: s.jobsDir, key: () => undefined }), now: () => NOW });
  await assert.rejects(none.send('hi'), { message: NO_KEY });
  await assert.rejects(none.send(' '), /1 to 4,000 characters/);
  assert.deepEqual(none.turns(), []);
});

const G = (platform: string, factor: string, value: string, n: number, medianViews: number): Group => ({ platform: platform as Group['platform'], factor: factor as Group['factor'], value, n, medianViews, enough: n >= 5 });
const GROUPS = [G('tiktok', 'slot', 'evening', 8, 12400), G('tiktok', 'slot', 'morning', 6, 900), G('tiktok', 'slot', 'afternoon', 2, 50000)];
const TABLE = 'tiktok · slot = evening: n=8, median 12400 views\ntiktok · slot = morning: n=6, median 900 views\ntiktok · slot = afternoon: n=2, too few to tell (median 50000 views)';

test('notes: a claim on a too-small group, a number not in the table, a number as a word, or an unnamed small group is refused', () => {
  const ok = { claims: [{ groups: [{ platform: 'tiktok', factor: 'slot', value: 'evening' }, { platform: 'tiktok', factor: 'slot', value: 'morning' }], says: 'On tiktok, evening posts have a higher median than morning posts: 12400 views against 900.' }] };
  assert.deepEqual(checkNotes(ok, GROUPS, TABLE), []);
  const claim = (groups: { value: string }[], says: string) => ({ claims: [{ groups: groups.map((g) => ({ platform: 'tiktok', factor: 'slot', ...g })), says }] });
  assert.match(checkNotes(claim([{ value: 'afternoon' }], 'Afternoon wins.'), GROUPS, TABLE).join(), /too few to tell/);
  assert.match(checkNotes(claim([{ value: 'evening' }], 'Evening gets 13000 views.'), GROUPS, TABLE).join(), /13000, which is not a number/);
  assert.match(checkNotes(claim([{ value: 'evening' }], 'Evening is two times better.'), GROUPS, TABLE).join(), /the word "two"/);
  assert.match(checkNotes(claim([{ value: 'evening' }], 'Evening beats afternoon.'), GROUPS, TABLE).join(), /talks about "afternoon"/);
  assert.match(checkNotes(claim([{ value: 'night' }], 'Night.'), GROUPS, TABLE).join(), /not a group in the table/);
  assert.match(renderNotes(ok.claims, GROUPS), /\(n=8 for tiktok · slot · evening; n=6 for tiktok · slot · morning\)/);
});

test('notes are rewritten only when the table changed', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
  let calls = 0;
  const f = (async () => {
    calls++;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ claims: [{ groups: [{ platform: 'tiktok', factor: 'slot', value: 'evening' }], says: 'On tiktok, evening posts have a median of 12400 views.' }] }) } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const notes = makeAgentNotes({ jobsDir, key: () => 'k', fetch: f });
  const first = await notes.current(GROUPS);
  assert.match(first, /median of 12400 views\. \(n=8 for tiktok · slot · evening\)/);
  assert.equal(await notes.current(GROUPS), first);
  assert.equal(calls, 1);
  await notes.current([...GROUPS, G('tiktok', 'hour', '19', 5, 700)]);
  assert.equal(calls, 2);
  assert.match(fs.readFileSync(path.join(jobsDir, 'agent', 'learnings.md'), 'utf8'), /^<!-- results [0-9a-f]{16} -->\n# What seems to work/);
});

test('numbers older than an hour are read from Zernio before the agent answers; fresh ones are not', async () => {
  const s = await setup();
  const { f, sent } = deepseek([{ say: 'ok', actions: [] }]);
  const agent = makeAgent({ key: () => 'k', fetch: f, ...s, notes: makeAgentNotes({ jobsDir: s.jobsDir, key: () => 'k', fetch: f }), now: () => NOW });
  await agent.send('how are my posts doing?');
  assert.equal(s.readings.load()[0]!.postId, 'z-99');
  assert.match(sent[0]!.messages.at(-1)!.content, /hand-made|z-99|1 posts|tiktok/);
});
