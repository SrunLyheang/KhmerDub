import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultOptions } from '../../../src/render/options.js';
import type { Episode, Progress } from '../api/types.js';
import { aaa, bbb, ccc, row, snap } from './fixtures.js';
import { needsYou } from './inbox.js';
import { headerStatus, modelDownload, movieStatus, partOneCard, queueBits, queueWord, stepOf } from './status.js';
import { zoomFactor } from './options.js';

const ep = (n: number, over: Partial<Episode> = {}): Episode => ({ id: `ep0${n}`, title: `Part ${n}`, start: 0, end: 600, file: `episodes/ep0${n}.mp4`, status: 'pending', ...over });
const prog = (episodes: Episode[]): Progress => ({ videoId: 'aaaaaaaaaaa', url: 'u', title: 'T', durationSec: 4200, createdAt: 'x', options: structuredClone(defaultOptions), episodes });

test('modelDownload: reads the engine download line, ignores other details', () => {
  const line = 'Downloading (incomplete total...): 49% 1.59G/3.27G [09:50<11:54, 2.36MB/s]';
  assert.deepEqual(modelDownload(line, 'dubbing'), { text: 'Downloading the voice model (first use only) · 49% of 3.27 GB', leftSec: 714 });
  assert.equal(modelDownload('Downloading x: 5% [00:01<1:02:03, 1MB/s]')?.leftSec, 3723);
  assert.equal(modelDownload('Downloading x: 5% [00:01<?, ?MB/s]')?.leftSec, undefined);
  assert.equal(modelDownload('Downloading modelUVR-MDX-NET-Inst_HQ_4.onnx:100.00%'), null);
  assert.equal(modelDownload('Downloading modelUVR-MDX-NET-Inst_HQ_4.onnx:42.50%')?.text, 'Downloading a model (first use only) · 42%');
  assert.equal(modelDownload('line 3 of 40'), null);
  assert.equal(modelDownload(undefined), null);
});

test('stepOf', () => {
  assert.equal(stepOf('dubbing'), 3);
  assert.equal(stepOf('burn'), 5);
  assert.equal(stepOf(undefined), -1);
});

test('headerStatus: each case of the table', () => {
  assert.equal(headerStatus(null, 0, 'reconnecting').text, 'Reconnecting…');
  assert.equal(headerStatus(null, 0, 'connecting').text, 'Connecting…');
  assert.equal(headerStatus(snap({ running: true, startedAt: 1 }), 0, 'open').text, 'Downloading…');
  assert.equal(headerStatus(snap({ running: true, startedAt: 1, progress: prog([]) }), 0, 'open').text, 'Finding cut points…');
  assert.equal(headerStatus(snap({ running: true, startedAt: 1, progress: prog([ep(1), ep(2, { file: '' })]) }), 0, 'open').text, 'Cutting parts (1 of 2)…');
  const eps = [ep(1, { status: 'done' }), ep(2, { status: 'done' }), ep(3, { status: 'running', stage: 'dubbing' }), ...[4, 5, 6, 7].map((n) => ep(n))];
  const run = headerStatus(snap({ running: true, startedAt: 1, progress: prog(eps), queue: { paused: false, items: [row({ videoId: 'aaaaaaaaaaa', status: 'running', etaSec: 720 })] } }), 0, 'open');
  assert.equal(run.text, 'Part 3/7 · Voice');
  assert.equal(run.wide, ' · about 12 min left');
  assert.equal(run.tone, 'accent');
  assert.equal(headerStatus(snap({ running: true, progress: prog([ep(1, { status: 'done' })]) }), 0, 'open').text, 'Running from the terminal');
  assert.deepEqual([headerStatus(snap(), 1, 'open').text, headerStatus(snap(), 2, 'open').text], ['1 needs you', '2 need you']);
  assert.equal(headerStatus(snap(), 2, 'open').tone, 'warn');
  assert.equal(headerStatus(snap({ queue: { paused: true, items: [row({ videoId: 'aaaaaaaaaaa', status: 'waiting' })] } }), 0, 'open').text, 'Queue paused');
  assert.equal(headerStatus(snap(), 0, 'open').text, 'Nothing running');
});

test('movieStatus: the 10 cases, first match wins', () => {
  const none = needsYou([aaa, bbb, ccc], snap());
  const rows = (...r: Parameters<typeof row>[0][]) => snap({ queue: { paused: false, items: r.map(row) } });
  assert.deepEqual(movieStatus(aaa, snap({ running: true, videoId: 'aaaaaaaaaaa' }), none), ['Running', 'accent']);
  assert.deepEqual(movieStatus(ccc, snap(), none), ['Part 1 ready', 'warn']);
  const rv = { ...aaa, episodes: [{ ...aaa.episodes[0]!, status: 'review' as const }] };
  assert.deepEqual(movieStatus(rv, snap(), []), ['To check', 'warn']);
  assert.deepEqual(movieStatus(bbb, snap(), none), ['Failed', 'error']);
  const pending = { ...aaa, episodes: [{ ...aaa.episodes[0]!, status: 'pending' as const }] };
  assert.deepEqual(movieStatus(pending, rows({ videoId: 'aaaaaaaaaaa', status: 'interrupted' }), []), ['Stopped', 'muted']);
  assert.deepEqual(movieStatus(pending, rows({ videoId: 'aaaaaaaaaaa', status: 'waiting' }), []), ['Waiting', 'muted']);
  const posted = { ...aaa, episodes: aaa.episodes.map((e) => ({ ...e, posted: '2026-10-19' })) };
  assert.deepEqual(movieStatus(posted, snap(), []), ['Posted', 'success']);
  assert.deepEqual(movieStatus(aaa, snap(), []), ['Done', 'success']);
  const partly = { ...aaa, episodes: [aaa.episodes[0]!, { ...aaa.episodes[1]!, status: 'pending' as const }] };
  assert.deepEqual(movieStatus(partly, snap(), []), ['Partly done', 'muted']);
  assert.deepEqual(movieStatus({ ...aaa, episodes: [] }, snap(), []), ['Not started', 'muted']);
});

test('queueWord and queueBits for an Off row and a stopped row', () => {
  const off = row({ videoId: 'aaaaaaaaaaa', status: 'waiting', held: true, durationSec: 605, mode: 'cut' });
  assert.deepEqual(queueWord(off), ['Off', 'muted']);
  assert.deepEqual(queueBits(off), ['10:05', 'cut into parts', 'off: skipped until you switch it on']);
  const stopped = row({ videoId: 'aaaaaaaaaaa', status: 'interrupted', mode: 'single', etaSec: 600 });
  assert.deepEqual(queueWord(stopped), ['Stopped', 'muted']);
  assert.deepEqual(queueBits(stopped), ['one part', 'stopped: runs first when resumed', 'about 10 min']);
  assert.deepEqual(queueWord(row({ videoId: 'x', status: 'waiting', next: true })), ['Next', 'accent']);
  assert.deepEqual(queueWord(row({ videoId: 'x', status: 'test-part' })), ['Part 1 ready', 'warn']);
});

test('partOneCard (unit 51): check once Part 1 is made; stopped or failed while it is not; nothing while it runs or waits in the queue', () => {
  const test = (first: Partial<Episode>) => ({ ...prog([ep(1, first), ep(2)]), testPart: 'waiting' as const });
  assert.equal(partOneCard(test({ status: 'done' }), false, false), 'check');
  assert.equal(partOneCard(test({ status: 'done' }), false, true), 'check');
  assert.equal(partOneCard(test({ status: 'pending' }), false, false), 'stopped');
  assert.equal(partOneCard(test({ status: 'running' }), false, false), 'stopped');
  assert.equal(partOneCard(test({ status: 'running' }), true, false), null);
  assert.equal(partOneCard(test({ status: 'failed', error: 'no key' }), false, false), 'failed');
  assert.equal(partOneCard(test({ status: 'pending' }), false, true), null);
  assert.equal(partOneCard(test({ status: 'review' }), false, false), null);
  assert.equal(partOneCard(prog([ep(1), ep(2)]), false, false), null);
  assert.equal(partOneCard({ ...test({ status: 'cancelled' }), episodes: [ep(1, { status: 'cancelled' }), ep(2, { status: 'failed' })] }, false, false), 'failed');
});

test('zoomFactor: up to a 25 % zoom, null past it (unit 50)', () => {
  assert.equal(zoomFactor({ top: 0.81, height: 0.06 }), 1 / 0.8);
  assert.equal(zoomFactor({ top: 0.8, height: 0.06 }), null);
});
