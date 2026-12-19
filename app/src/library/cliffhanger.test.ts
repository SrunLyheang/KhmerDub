import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endOf, mergeTrimmed, pickCliffhanger, trimSrt, windowCues } from './cliffhanger.js';
import type { Cue } from '../translate/review.js';

const mk = (n: number, endMs: number, zh = `中${n}`): Cue => ({ n, start: endMs - 800, end: endMs, zh, km: `ខ្មែរ${n}` });
const cues = [mk(1, 10_000), mk(2, 70_000), mk(3, 85_000), mk(4, 100_000, ''), mk(5, 150_000), mk(6, 199_000)];
const json = (body: unknown) => (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(body) } }] }))) as unknown as typeof fetch;

test('window: only lines ending in the last 2 minutes, with text', () => {
  assert.deepEqual(windowCues(cues, 200_000).map((c) => c.n), [3, 4, 5, 6]);
  assert.deepEqual(windowCues([{ ...cues[3]!, km: '' }, cues[5]!], 200_000).map((c) => c.n), [6]);
  assert.deepEqual(windowCues([cues[4]!, mk(7, 199_700), mk(8, 200_000)], 200_000).map((c) => c.n), [5]);
});

test('pick: accepts a line in the window, refuses others, needs a key', async () => {
  const w = windowCues(cues, 200_000);
  assert.deepEqual(await pickCliffhanger({ key: 'k', fetch: json({ n: 5, reason: ' He   opens the door. ' }) }, w), { n: 5, reason: 'He opens the door.' });
  assert.equal(await pickCliffhanger({ key: 'k', fetch: json({ n: 1, reason: 'x' }) }, w).catch((e: Error) => e.message), 'DeepSeek could not pick an ending. Try again.');
  await assert.rejects(pickCliffhanger({ key: undefined }, w), /DeepSeek key/);
});

test('srt: keeps the first n blocks unchanged; the cut waits 0.3 s and never passes the end', () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nA\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n\n3\n00:00:05,000 --> 00:00:06,000\nC\n';
  assert.equal(trimSrt(srt, 2), '1\n00:00:01,000 --> 00:00:02,000\nA\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n');
  assert.equal(endOf(cues[4]!, 200), 150.3);
  assert.equal(endOf(cues[5]!, 199.1), 199.1);
});

test('mergeTrimmed: the edited trimmed lines replace the head of the full subtitle, the tail stays', () => {
  const full = '1\n00:00:01,000 --> 00:00:02,000\nA\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n\n3\n00:00:05,000 --> 00:00:06,000\nC\n';
  const edited = '1\n00:00:01,000 --> 00:00:02,000\nA2\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n';
  assert.equal(mergeTrimmed(full, edited), '1\n00:00:01,000 --> 00:00:02,000\nA2\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n\n3\n00:00:05,000 --> 00:00:06,000\nC\n');
});
