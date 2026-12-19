import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aaa, bbb, ccc, row, snap } from './fixtures.js';
import { needsYou } from './inbox.js';

test('the seeded jobs: Part 1 check first, then the failed part with its reason; nothing for the finished movie', () => {
  const items = needsYou([aaa, bbb, ccc], snap());
  assert.deepEqual(items.map((i) => [i.kind, i.videoId]), [['part1', 'ccccccccccc'], ['failed', 'bbbbbbbbbbb']]);
  const failed = items[1]!;
  assert.equal(failed.kind === 'failed' && failed.reason, 'dubbing: Edge TTS made 3 of 120 clips missing (throttled)');
});

test('a running or queued movie is not in the inbox', () => {
  const running = snap({ running: true, videoId: 'ccccccccccc', startedAt: 1 });
  assert.deepEqual(needsYou([ccc], running), []);
  const queued = snap({ queue: { paused: false, items: [row({ videoId: 'bbbbbbbbbbb', status: 'waiting' })] } });
  assert.deepEqual(needsYou([bbb], queued), []);
});

test('a part to check gives a review item; a failed queue row with no job gives startFailed', () => {
  const rv = { ...aaa, episodes: aaa.episodes.map((e, i) => (i >= 2 ? { ...e, status: 'review' as const } : e)) };
  const [item] = needsYou([rv], snap());
  assert.deepEqual(item && item.kind === 'review' && [item.count, item.firstEp], [2, 'ep03']);
  const failedRow = snap({ queue: { paused: false, items: [row({ videoId: 'dddddddddd1', status: 'failed', error: 'x\nyt-dlp: video unavailable' })] } });
  const [sf] = needsYou([], failedRow);
  assert.deepEqual(sf && sf.kind === 'startFailed' && [sf.videoId, sf.reason], ['dddddddddd1', 'yt-dlp: video unavailable']);
  const retried = snap({ queue: { paused: false, items: [row({ videoId: 'dddddddddd1', status: 'failed' }), row({ id: 'q-2', videoId: 'dddddddddd1', status: 'waiting' })] } });
  assert.deepEqual(needsYou([], retried), []);
});

test('a test run whose Part 1 was stopped waits as "Part 1 stopped"; not while it runs or waits in the queue', () => {
  const stopped = { ...ccc, episodes: ccc.episodes.map((e, i) => (i === 0 ? { ...e, status: 'running' as const } : e)) };
  assert.deepEqual(needsYou([stopped], snap()), [{ kind: 'part1', videoId: 'ccccccccccc', title: 'Episode collection', createdAt: ccc.createdAt, stopped: true }]);
  assert.deepEqual(needsYou([stopped], snap({ running: true, videoId: 'ccccccccccc', startedAt: 1 })), []);
  assert.deepEqual(needsYou([stopped], snap({ queue: { paused: false, items: [row({ videoId: 'ccccccccccc', status: 'waiting' })] } })), []);
  assert.equal(needsYou([ccc], snap())[0]!.kind === 'part1' && 'stopped' in needsYou([ccc], snap())[0]!, false);
});

test('a failed movie with a Render again on its way is not in the inbox', () => {
  const redo = { ...ccc, videoId: 'bbbbbbbbbbb-r2', episodes: [], replaces: 'bbbbbbbbbbb' };
  assert.deepEqual(needsYou([bbb, redo], snap()).filter((i) => i.kind === 'failed'), []);
});
