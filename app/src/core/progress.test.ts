import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assertVideoId, jobDir, readProgress, resetStale, summarize, updateEpisode, writeProgress, type Progress } from './progress.js';
import { defaultOptions } from '../render/options.js';

const sample = (): Progress => ({
  videoId: 'dQw4w9WgXcQ',
  url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  title: 'Test film',
  durationSec: 3600,
  createdAt: '2026-10-17T00:00:00.000Z',
  options: structuredClone(defaultOptions),
  episodes: [
    { id: 'ep01', title: 'Part 1', start: 0, end: 600, file: 'episodes/ep01.mp4', status: 'done' },
    { id: 'ep02', title: 'Part 2', start: 600, end: 1200, file: 'episodes/ep02.mp4', status: 'running' },
    { id: 'ep03', title: 'Part 3', start: 1200, end: 1800, file: 'episodes/ep03.mp4', status: 'failed', error: 'tts: 2 clips missing' },
  ],
});

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'jobs-'));

test('write then read round trips', async () => {
  const dir = await tmp();
  await writeProgress(sample(), dir);
  assert.deepEqual(await readProgress('dQw4w9WgXcQ', dir), sample());
});

test('a cancelled episode round trips and is neither left nor done', async () => {
  const dir = await tmp();
  const p = sample();
  p.episodes[1] = { ...p.episodes[1]!, status: 'cancelled' };
  await writeProgress(p, dir);
  const back = (await readProgress('dQw4w9WgXcQ', dir))!;
  assert.equal(back.episodes[1]!.status, 'cancelled');
  const s = summarize(back);
  assert.deepEqual(s.cancelled.map((e) => e.id), ['ep02']);
  assert.equal(s.left.some((e) => e.id === 'ep02'), false);
  assert.equal(s.done.some((e) => e.id === 'ep02'), false);
});

test('missing file reads as null', async () => {
  assert.equal(await readProgress('dQw4w9WgXcQ', await tmp()), null);
});

test('leftover .tmp file does not break reading', async () => {
  const dir = await tmp();
  await writeProgress(sample(), dir);
  await fs.writeFile(path.join(jobDir('dQw4w9WgXcQ', dir), 'progress.json.tmp'), '{"half');
  assert.deepEqual(await readProgress('dQw4w9WgXcQ', dir), sample());
});

test('invalid files throw and name the problem', async () => {
  const dir = await tmp();
  const file = path.join(jobDir('dQw4w9WgXcQ', dir), 'progress.json');
  await fs.mkdir(path.dirname(file), { recursive: true });

  await fs.writeFile(file, 'not json');
  await assert.rejects(readProgress('dQw4w9WgXcQ', dir), /not valid JSON/);

  const badStatus = sample();
  (badStatus.episodes[0] as { status: string }).status = 'finished';
  await fs.writeFile(file, JSON.stringify(badStatus));
  await assert.rejects(readProgress('dQw4w9WgXcQ', dir), /episodes\[0\]\.status/);

  const { title: _t, ...noTitle } = sample();
  await fs.writeFile(file, JSON.stringify(noTitle));
  await assert.rejects(readProgress('dQw4w9WgXcQ', dir), /progress\.title/);
});

test('assertVideoId accepts real ids and rejects unsafe ones', () => {
  assertVideoId('dQw4w9WgXcQ');
  assertVideoId('local-0a1b2c3d');
  for (const bad of ['../x', '', 'abc def', 'abc/defghij', 'a/b', '..', 'local-XYZ']) {
    assert.throws(() => assertVideoId(bad), /invalid video id/, bad);
  }
});

test('resetStale turns running into pending and touches nothing else', () => {
  const p = sample();
  const r = resetStale(p);
  assert.deepEqual(r.episodes.map((e) => e.status), ['done', 'pending', 'failed']);
  assert.equal(r.episodes[2]?.error, 'tts: 2 clips missing');
  assert.equal(p.episodes[1]?.status, 'running');
});

test('updateEpisode patches a copy; unknown id throws', () => {
  const p = sample();
  const u = updateEpisode(p, 'ep02', { status: 'done', output: 'out/ep02/ep02.mp4' });
  assert.equal(u.episodes[1]?.status, 'done');
  assert.equal(p.episodes[1]?.status, 'running');
  assert.throws(() => updateEpisode(p, 'ep99', {}), /no such episode/);
});

test('summarize groups episodes', () => {
  const s = summarize(sample());
  assert.deepEqual([s.done.length, s.failed.length, s.left.length], [1, 1, 1]);
});
