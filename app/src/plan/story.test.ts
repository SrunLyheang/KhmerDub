import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureStory, planStory, linesFrom, type Line, type Picker } from './story.js';
import { planOptsFrom, DEFAULT_PLAN_OPTS } from './plan.js';

const lines: Line[] = Array.from({ length: 156 }, (_, i) => ({ n: i + 1, start: i * 10, end: i * 10 + 3, text: `l${i + 1}` }));
const opts = planOptsFrom(DEFAULT_PLAN_OPTS, '10,20');
const pick: Picker = async (_s, cands) => {
  const cut = cands.at(-1)!;
  return { cut: cut.n, replayFrom: cut.n - 2, reason: 'test' };
};

test('planStory: parts overlap by the replay and each ends at a line end', async () => {
  const cuts = await planStory(26 * 60, lines, opts, pick);
  assert.equal(cuts.length, 2);
  assert.equal(cuts[0]!.start, 0);
  assert.equal(cuts[0]!.replaySec, 0);
  assert.equal(cuts[0]!.end, 1193.3);
  assert.ok(cuts[1]!.start < cuts[0]!.end && cuts[0]!.end - cuts[1]!.start >= 10);
  assert.equal(cuts[1]!.end, 26 * 60);
});

test('planStory: no line in the window is a plan error', async () => {
  await assert.rejects(planStory(26 * 60, [], opts, pick), /no subtitle line/);
});

test('linesFrom numbers cues from 1 in seconds', () => {
  assert.deepEqual(linesFrom('1\n00:00:01,000 --> 00:00:02,500\nhi\n'), [{ n: 1, start: 1, end: 2.5, text: 'hi' }]);
});

test('ensureStory: told once, kept, reused; redo tells it again', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'story-'));
  fs.mkdirSync(path.join(jobsDir, 'dQw4w9WgXcQ'), { recursive: true });
  let calls = 0;
  const f = (async () => {
    calls++;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ story: `A poor student is mocked until the chairman calls her his wife (${calls}).` }) } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const deps = { key: 'sk-test-000000000000000000', fetch: f };
  const a = await ensureStory('dQw4w9WgXcQ', lines, deps, false, jobsDir);
  assert.match(a!, /\(1\)/);
  assert.equal(await ensureStory('dQw4w9WgXcQ', lines, { key: undefined }, false, jobsDir), a); // Saved: no key, no call needed
  assert.equal(calls, 1);
  assert.match((await ensureStory('dQw4w9WgXcQ', lines, deps, true, jobsDir))!, /\(2\)/);
});
