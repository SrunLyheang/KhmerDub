import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstStretch, pickShort, problems, promptFor, spanOf, SHORT_TARGET_SEC } from './shortCut.js';
import type { Cue } from '../translate/review.js';

const cues: Cue[] = Array.from({ length: 30 }, (_, i) => ({ n: i + 1, start: i * 20_000 + 1_000, end: i * 20_000 + 6_000, zh: `中${i + 1}`, km: `ខ្មែរ${i + 1}` }));
const answers = (...bodies: unknown[]) => {
  let i = 0;
  return (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(bodies[Math.min(i++, bodies.length - 1)]) } }] }))) as unknown as typeof fetch;
};

test('stretch: 0.2 s before the first line, 0.3 s after the last, never outside the part', () => {
  assert.deepEqual(spanOf(cues[2]!, cues[5]!, 600), { start: 40.8, end: 106.3 });
  assert.equal(spanOf({ ...cues[0]!, start: 100 }, cues[0]!, 600).start, 0);
  assert.equal(spanOf(cues[0]!, cues[29]!, 586.1).end, 586.1);
});

test('prompt: every line with its times, and the limit', () => {
  const [system, user] = promptFor(cues.slice(0, 2), 600, SHORT_TARGET_SEC);
  assert.match(user!.content, /^The Short may be at most 178 seconds\. The episode is 600\.0 seconds/);
  assert.equal(system!.content, promptFor(cues.slice(0, 2), 300, 90)[0]!.content);
  assert.match(user!.content, /\n1\. \[1\.0-6\.0s\] 中1 \| ខ្មែរ1\n2\. \[21\.0-26\.0s\] 中2 \| ខ្មែរ2$/);
});

test('checks: real line numbers, in order, at most the limit and at least 30 s', () => {
  assert.deepEqual(problems({ from: 3, to: 10 }, cues, 600, 178), []);
  assert.match(problems({ from: 0, to: 10 }, cues, 600, 178)[0]!, /line numbers from the list/);
  assert.match(problems({ from: 10, to: 3 }, cues, 600, 178)[0]!, /must not come after/);
  assert.match(problems({ from: 1, to: 12 }, cues, 600, 178)[0]!, /last 225\.5 seconds; the limit is 178/);
  assert.match(problems({ from: 4, to: 4 }, cues, 600, 178)[0]!, /only 5\.5 seconds/);
  assert.match(problems(null, cues, 600, 178)[0]!, /line numbers/);
});

test('pick: a too-long answer is sent back and fixed; never fixed is an error; needs a key', async () => {
  assert.deepEqual(await pickShort({ key: 'k', fetch: answers({ from: 1, to: 20 }, { from: 12, to: 20, reason: ' She  finds the ring. ' }) }, cues, 600, 178), { from: 12, to: 20, reason: 'She finds the ring.' });
  await assert.rejects(pickShort({ key: 'k', fetch: answers({ from: 1, to: 30 }) }, cues, 600, 178), /could not pick a stretch for the Short/);
  await assert.rejects(pickShort({ key: undefined }, cues, 600, 178), /DeepSeek key/);
});

test('first minutes: from the start to the end of the last line that fits; no line fits: the first maxSec', () => {
  assert.deepEqual(firstStretch(cues, 600, 178), { start: 0, end: 166.3 });
  assert.deepEqual(firstStretch([{ ...cues[0]!, end: 200_000 }], 600, 178), { start: 0, end: 178 });
});
