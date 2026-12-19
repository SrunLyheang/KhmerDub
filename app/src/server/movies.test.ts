import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeMovies, type JobHandle } from './movies.js';
import { defaultOptions } from '../render/options.js';
import { readProgress, writeProgress, type Progress } from '../core/progress.js';

const A = 'aaaaaaaaaaa';
const B = 'bbbbbbbbbbb';
const tick = () => new Promise((r) => setTimeout(r, 20));

const movie = (videoId: string, over: Partial<Progress> = {}): Progress => ({
  videoId, url: `https://www.youtube.com/watch?v=${videoId}`, title: `Film ${videoId[0]}`, durationSec: 120, createdAt: '2026-12-05T00:00:00.000Z',
  options: structuredClone(defaultOptions),
  episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 60, file: 'episodes/ep01.mp4', status: 'pending' }, { id: 'ep02', title: 'Part 2', start: 60, end: 120, file: 'episodes/ep02.mp4', status: 'pending' }],
  ...over,
});

function setup(over: { locked?: boolean; problem?: Record<string, string> } = {}) {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'movies-'));
  const trashDir = fs.mkdtempSync(path.join(os.tmpdir(), 'movies-trash-'));
  const started: string[][] = [];
  const jobs: { args: string[]; end: (code: number) => void; killed: string[] }[] = [];
  const dropped: string[] = [];
  let locked = over.locked ?? false;
  const movies = makeMovies({
    jobsDir, trashDir, libraryDir: fs.mkdtempSync(path.join(os.tmpdir(), 'movies-lib-')),
    holder: () => (locked ? 4242 : null),
    spawnJob: (args): JobHandle => {
      started.push(args);
      let end: (code: number) => void = () => {};
      const done = new Promise<{ code: number; tail: string[] }>((r) => (end = (code) => r({ code, tail: [] })));
      const job = { args, end, killed: [] as string[] };
      jobs.push(job);
      return { done, kill: (sig) => (job.killed.push(sig), end(130)) };
    },
    download: async () => {},
    notify: async () => {},
    plan: { dropUnsent: async (id: string) => dropped.push(id) },
    previewLoad: () => null,
    reviewProblem: async (_p, epId) => (over.problem?.[epId] ?? null),
  });
  return { movies, jobsDir, trashDir, started, jobs, dropped, lock: (on: boolean) => (locked = on) };
}

test('one job at a time: the second movie waits and starts when the first exits', async () => {
  const s = setup();
  await writeProgress(movie(A), s.jobsDir);
  await writeProgress(movie(B), s.jobsDir);
  assert.deepEqual(s.movies.enqueue({ kind: 'job', videoId: A, options: defaultOptions }), { started: true, added: true });
  assert.deepEqual(s.movies.enqueue({ kind: 'job', videoId: B, options: defaultOptions }), { started: false, added: true });
  assert.deepEqual(s.movies.enqueue({ kind: 'job', videoId: B, options: defaultOptions }), { started: false, added: false });
  assert.deepEqual(s.started, [['run-job', A]]);
  assert.equal(s.movies.focus(), A);
  s.jobs[0]!.end(0);
  await tick();
  assert.deepEqual(s.started, [['run-job', A], ['run-job', B]]);
  assert.equal(s.movies.current()?.videoId, B);
  s.movies.stop();
});

test('writerBusy: only the running movie, or every movie while a command-line job holds the lock', async () => {
  const s = setup();
  await writeProgress(movie(A), s.jobsDir);
  assert.equal(s.movies.writerBusy(A), false);
  s.movies.enqueue({ kind: 'job', videoId: A, options: defaultOptions });
  assert.equal(s.movies.writerBusy(A), true);
  assert.equal(s.movies.writerBusy(B), false);
  s.jobs[0]!.end(0);
  await tick();
  s.lock(true);
  assert.equal(s.movies.writerBusy(A), true);
  assert.equal(s.movies.writerBusy(B), true);
  assert.match(s.movies.busy(movie(B))!, /command line/);
});

test('busy: a movie in the queue may not be moved; one that is not, may', async () => {
  const s = setup({ locked: true });
  await writeProgress(movie(A), s.jobsDir);
  s.movies.enqueue({ kind: 'job', videoId: A, options: defaultOptions });
  s.lock(false);
  assert.equal(s.movies.inLine(A), true);
  s.movies.dropRows(A, ['waiting']);
  assert.equal(s.movies.inLine(A), false);
  assert.equal(s.movies.busy(movie(A)), null);
});

test('Stop (pause) ends the job and stops the queue; Resume of that movie starts the queue again', async () => {
  const s = setup();
  await writeProgress(movie(A), s.jobsDir);
  s.movies.enqueue({ kind: 'job', videoId: A, options: defaultOptions });
  assert.deepEqual(await s.movies.queueAction('pause', {}), {});
  await tick();
  assert.deepEqual(s.jobs[0]!.killed, ['SIGINT']);
  assert.equal(s.movies.queue().paused, true);
  assert.equal(s.movies.queue().items[0]!.status, 'interrupted');
  assert.equal(await s.movies.queueAction('nope', {}), null);
  assert.deepEqual(s.movies.resume(movie(A)), { started: true, added: false });
  assert.equal(s.movies.queue().paused, false);
  s.movies.stop();
});

test('Stop Part 1: the queue goes on, the row waits for the Part 1 check, the running part is pending again', async () => {
  const s = setup();
  await writeProgress(movie(A, { testPart: 'waiting' }), s.jobsDir);
  assert.equal(await s.movies.stopPart1(movie(A, { testPart: 'waiting' })), false);
  s.movies.enqueue({ kind: 'job', videoId: A, options: defaultOptions });
  const running = movie(A, { testPart: 'waiting' });
  running.episodes[0] = { ...running.episodes[0]!, status: 'running', stage: 'recogn' };
  await writeProgress(running, s.jobsDir);
  assert.equal(await s.movies.stopPart1(running), true);
  await tick();
  assert.equal(s.movies.queue().items[0]!.status, 'test-part');
  assert.equal(s.movies.queue().paused, false);
  assert.equal((await readProgress(A, s.jobsDir))!.episodes[0]!.status, 'pending');
});

test('Delete movie: refused while a command-line job runs; else stops it, trashes it, clears its rows and posts', async () => {
  const s = setup({ locked: true });
  await writeProgress(movie(A), s.jobsDir);
  await assert.rejects(s.movies.deleteMovie(movie(A)), (e: Error & { status?: number }) => e.status === 409 && /command line/.test(e.message));
  s.lock(false);
  s.movies.enqueue({ kind: 'job', videoId: A, options: defaultOptions });
  const moved = await s.movies.deleteMovie(movie(A));
  assert.deepEqual(s.jobs[0]!.killed, ['SIGINT']);
  assert.equal(moved.length, 1);
  assert.equal(fs.existsSync(path.join(s.jobsDir, A)), false);
  assert.deepEqual(s.movies.queue().items, []);
  assert.equal(s.movies.queue().paused, false);
  assert.deepEqual(s.dropped, [A]);
  assert.equal(s.movies.focus(), null);
});

test('Approve: refused while the movie runs or a line is not ready; else the parts go on and the movie is queued', async () => {
  const s = setup({ problem: { ep01: 'line 3 is still empty: fill it before Approve' } });
  const p = movie(A);
  p.episodes = p.episodes.map((e) => ({ ...e, status: 'review' as const }));
  await writeProgress(p, s.jobsDir);
  await assert.rejects(s.movies.approve(p, { all: true }), (e: Error & { status?: number }) => e.status === 409 && /^Part 1: line 3 is still empty/.test(e.message));
  assert.deepEqual((await readProgress(A, s.jobsDir))!.episodes.map((e) => e.status), ['review', 'review']);
  assert.deepEqual(await s.movies.approve(p, { ep: 'ep02' }), { videoId: A, started: true, added: true });
  assert.equal((await readProgress(A, s.jobsDir))!.episodes[1]!.reviewed, true);
  await assert.rejects(s.movies.approve(p, { ep: 'ep01' }), (e: Error & { status?: number }) => e.status === 409 && /still translating/.test(e.message));
  await assert.rejects(s.movies.approve(movie(B), { all: true }), (e: Error & { status?: number }) => e.status === 400);
  s.movies.stop();
});

test('Part 1 check: Continue asks about a finished Part 1, Cancel the rest cancels every unfinished part and drops the row', async () => {
  const s = setup();
  const p = movie(A, { testPart: 'waiting' });
  p.episodes[0] = { ...p.episodes[0]!, status: 'done' };
  await writeProgress(p, s.jobsDir);
  const louder = structuredClone(p.options);
  louder.voice.rate = '+20%';
  await assert.rejects(s.movies.continuePart1(p, louder, undefined), /redoPart1/);
  const longer = structuredClone(p.options);
  longer.episodes.maxMin += 1;
  await assert.rejects(s.movies.continuePart1(p, longer, false), /length cannot change/);
  await s.movies.cancelRest(p);
  const now = (await readProgress(A, s.jobsDir))!;
  assert.deepEqual(now.episodes.map((e) => e.status), ['done', 'cancelled']);
  assert.equal(now.testPart, undefined);
  await assert.rejects(s.movies.cancelRest(now), /not waiting for a Part 1 check/);
});
