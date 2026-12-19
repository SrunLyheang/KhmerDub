import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultOptions } from '../render/options.js';
import { REVIEW_EXIT, YIELD_EXIT } from '../core/progress.js';
import { add, addDownload, clearFinished, emptyQueue, finish, hold, loadQueue, move, next, pickNext, remove, saveQueue, setStatus, type Queue } from './queue.js';

const three = (): Queue => {
  let q = emptyQueue();
  for (const videoId of ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']) q = add(q, { kind: 'url', url: `u/${videoId}`, videoId, options: defaultOptions }).queue;
  return q;
};

test('add: in order; the same unfinished job twice is added once', () => {
  const q = three();
  assert.deepEqual(q.items.map((i) => i.videoId), ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']);
  const again = add(q, { kind: 'job', videoId: 'bbbbbbbbbbb', options: defaultOptions });
  assert.equal(again.added, false);
  assert.equal(again.queue.items.length, 3);
});

test('next: first waiting; an interrupted item goes first; nothing while paused or while one runs', () => {
  let q = three();
  assert.equal(next(q)!.videoId, 'aaaaaaaaaaa');
  q = setStatus(q, q.items[0]!.id, 'running');
  assert.equal(next(q), undefined);
  q = finish(q, q.items[0]!.id, 130);
  assert.equal(q.paused, true);
  assert.equal(next(q), undefined);
  assert.equal(next({ ...q, paused: false })!.videoId, 'aaaaaaaaaaa');
});

test('finish: 0 done, 130 interrupted + paused, else failed with the reason and not paused', () => {
  const q = three();
  const id = q.items[1]!.id;
  assert.equal(finish(q, id, 0).items[1]!.status, 'done');
  const failed = finish(q, id, 1, 'boom');
  assert.deepEqual([failed.items[1]!.status, failed.items[1]!.error, failed.paused], ['failed', 'boom', false]);
});

test('move and remove: only waiting items; move clamps', () => {
  let q = three();
  q = setStatus(q, q.items[0]!.id, 'running');
  assert.throws(() => remove(q, q.items[0]!.id), /only a waiting, downloading or failed item/);
  q = move(q, q.items[2]!.id, -5);
  assert.deepEqual(q.items.map((i) => i.videoId), ['ccccccccccc', 'aaaaaaaaaaa', 'bbbbbbbbbbb']);
  q = remove(q, q.items[2]!.id);
  assert.equal(q.items.length, 2);
});

test('loadQueue: missing file is empty; a running item becomes interrupted and the queue loads paused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-'));
  assert.deepEqual(loadQueue(dir), emptyQueue());
  let q = three();
  q = setStatus(q, q.items[0]!.id, 'running');
  await saveQueue(q, dir);
  const back = loadQueue(dir);
  assert.equal(back.paused, true);
  assert.equal(back.items[0]!.status, 'interrupted');
  await saveQueue({ paused: false, items: [{ ...q.items[1]!, status: 'done' }] }, dir);
  assert.equal(loadQueue(dir).paused, false);
});

test('clearFinished: drops done rows, and failed rows only when their job is now complete', () => {
  let q = three();
  q = setStatus(q, q.items[0]!.id, 'done');
  q = setStatus(q, q.items[1]!.id, 'failed', 'boom');
  q = setStatus(q, q.items[2]!.id, 'failed', 'boom');
  assert.deepEqual(clearFinished(q).items.map((i) => i.videoId), ['bbbbbbbbbbb', 'ccccccccccc']);
  assert.deepEqual(clearFinished(q, new Set(['bbbbbbbbbbb'])).items.map((i) => i.videoId), ['ccccccccccc']);
});

test('REVIEW_EXIT makes the item "review" without pausing; a new item for that movie replaces the review row', () => {
  const q0 = three();
  const q = finish(q0, q0.items[0]!.id, REVIEW_EXIT);
  assert.deepEqual([q.items[0]!.status, q.paused], ['review', false]);
  assert.equal(next(q)!.videoId, 'bbbbbbbbbbb');
  const approved = add(q, { kind: 'job', videoId: 'aaaaaaaaaaa', options: defaultOptions });
  assert.deepEqual(approved.queue.items.map((i) => [i.videoId, i.status]), [['bbbbbbbbbbb', 'waiting'], ['ccccccccccc', 'waiting'], ['aaaaaaaaaaa', 'waiting']]);
});

test('Run next beats an interrupted item; switched-off items are skipped; the pick is used once it starts', () => {
  let q = three();
  const [a, b, c] = q.items.map((i) => i.id) as [string, string, string];
  q = setStatus(q, a, 'interrupted');
  assert.equal(next(q)!.id, a);
  q = hold(q, a, true);
  assert.equal(next(q)!.id, b);
  q = pickNext({ ...q, paused: true }, c);
  assert.deepEqual([next(q)!.id, q.paused], [c, false]);
  q = hold(q, c, true);
  assert.deepEqual([q.nextId, next(q)!.id], [undefined, b]);
  q = pickNext(q, c);
  assert.equal(q.items.find((i) => i.id === c)!.held, undefined);
  q = setStatus(q, c, 'running');
  assert.equal(q.nextId, undefined);
  assert.throws(() => hold(q, c, true), /waiting or stopped/);
  assert.throws(() => pickNext(q, c), /waiting or stopped/);
});

test('YIELD_EXIT stops the item without pausing; held and nextId survive a restart', async () => {
  let q = three();
  const [a, b] = q.items.map((i) => i.id) as [string, string];
  q = finish(setStatus(q, a, 'running'), a, YIELD_EXIT);
  assert.deepEqual([q.items[0]!.status, q.paused], ['interrupted', false]);
  q = pickNext(hold(q, a, true), b);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q39-'));
  await saveQueue(q, dir);
  const back = loadQueue(dir);
  assert.deepEqual([back.items[0]!.held, back.nextId], [true, b]);
  await saveQueue({ ...q, nextId: 'q-gone' }, dir);
  assert.equal(loadQueue(dir).nextId, undefined);
  assert.equal(remove(back, b).nextId, undefined);
});

test('a Quick queue link waits for its download and its check; next() never runs it; Continue takes its place', () => {
  let q = addDownload(emptyQueue(), { url: 'u/aaaaaaaaaaa', videoId: 'aaaaaaaaaaa', options: defaultOptions }).queue;
  assert.deepEqual([q.items[0]!.status, q.items[0]!.fetch, q.items[0]!.kind], ['download', true, 'url']);
  assert.equal(addDownload(q, { url: 'u/aaaaaaaaaaa', videoId: 'aaaaaaaaaaa', options: defaultOptions }).added, false);
  assert.equal(next(q), undefined);
  q = setStatus(q, q.items[0]!.id, 'look');
  assert.equal(next(q), undefined);
  assert.equal(addDownload(q, { url: 'u/aaaaaaaaaaa', videoId: 'aaaaaaaaaaa', options: defaultOptions }).added, false);
  const c = add(q, { kind: 'url', url: 'u/aaaaaaaaaaa', videoId: 'aaaaaaaaaaa', options: defaultOptions });
  assert.equal(c.added, true);
  assert.deepEqual(c.queue.items.map((i) => i.status), ['waiting']);
  assert.equal(c.queue.items[0]!.fetch, undefined);
  assert.equal(addDownload(c.queue, { url: 'u/aaaaaaaaaaa', videoId: 'aaaaaaaaaaa', options: defaultOptions }).added, false);
});

test('a download row or a failed row can be removed; a look row cannot; downloads never pause a restart', async () => {
  let q = addDownload(emptyQueue(), { url: 'u/aaaaaaaaaaa', videoId: 'aaaaaaaaaaa', options: defaultOptions }).queue;
  q = addDownload(q, { url: 'u/bbbbbbbbbbb', videoId: 'bbbbbbbbbbb', options: defaultOptions }).queue;
  q = addDownload(q, { url: 'u/ccccccccccc', videoId: 'ccccccccccc', options: defaultOptions }).queue;
  const [a, b, c] = q.items;
  q = setStatus(setStatus(q, b!.id, 'failed', 'yt-dlp: 404'), c!.id, 'look');
  assert.throws(() => remove(q, c!.id), /only a waiting, downloading or failed/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q107-'));
  await saveQueue(q, dir);
  const back = loadQueue(dir);
  assert.equal(back.paused, false);
  assert.deepEqual(back.items.map((i) => [i.status, i.fetch]), [['download', true], ['failed', true], ['look', true]]);
  assert.deepEqual(remove(remove(q, a!.id), b!.id).items.map((i) => i.id), [c!.id]);
});
