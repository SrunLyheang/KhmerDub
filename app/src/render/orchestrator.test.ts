import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatReport, runJob, runJobById, type Deps } from './orchestrator.js';
import { defaultOptions, type Options } from './options.js';
import { patchEpisode, readProgress, REVIEW_EXIT, TEST_PART_EXIT, writeProgress, YIELD_EXIT, type Episode } from '../core/progress.js';

const ID = 'dQw4w9WgXcQ';
const URL = `https://www.youtube.com/watch?v=${ID}`;

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-'));
  const calls: string[] = [];
  const failOn = new Set<string>();
  const stateAtCall: Record<string, string> = {};
  const eps = (): Episode[] =>
    [1, 2, 3].map((n) => ({ id: `ep0${n}`, title: `Part ${n}`, start: 0, end: 60, file: `episodes/ep0${n}.mp4`, status: 'pending' as const }));
  const deps: Deps = {
    async download(_url, options) {
      calls.push('download');
      if (!(await readProgress(ID, dir))) {
        await writeProgress(
          { videoId: ID, url: URL, title: 'Film', durationSec: 180, createdAt: '2026-10-17T00:00:00.000Z', options: options ?? structuredClone(defaultOptions), episodes: [] },
          dir,
        );
      }
      return { videoId: ID };
    },
    async plan() {
      calls.push('plan');
      const p = (await readProgress(ID, dir))!;
      await writeProgress({ ...p, episodes: eps() }, dir);
    },
    async cutAll() {
      calls.push('cutAll');
    },
    async processEpisode(id, epId, o) {
      calls.push(epId);
      stateAtCall[epId] = (await readProgress(id, o.jobsDir))!.episodes.find((e) => e.id === epId)!.status;
      if (failOn.has(epId)) {
        await patchEpisode(id, epId, { status: 'failed', error: 'recogn: boom' }, o.jobsDir);
        return { ok: false, error: 'recogn: boom' };
      }
      await patchEpisode(id, epId, { status: 'done', output: `out/${epId}/${epId}.mp4` }, o.jobsDir);
      return { ok: true, output: `out/${epId}/${epId}.mp4`, missingClips: 0 };
    },
  };
  const opts = { jobsDir: dir, lockFile: path.join(dir, '.lock') };
  return { dir, calls, failOn, stateAtCall, deps, opts };
}

const epCalls = (calls: string[]) => calls.filter((c) => c.startsWith('ep'));

test('all episodes succeed: report all done, exit 0', async () => {
  const s = setup();
  const r = await runJob(URL, s.deps, s.opts);
  assert.deepEqual(s.calls, ['download', 'plan', 'cutAll', 'ep01', 'ep02', 'ep03']);
  assert.equal(r.exitCode, 0);
  assert.match(formatReport(r.progress), /3 done, 0 failed, 0 left/);
  assert.equal(fs.existsSync(s.opts.lockFile), false, 'lock released');
});

test('episode 2 fails: episode 3 is never started and the report says why', async () => {
  const s = setup();
  s.failOn.add('ep02');
  const r = await runJob(URL, s.deps, s.opts);
  assert.deepEqual(epCalls(s.calls), ['ep01', 'ep02']);
  assert.equal(r.exitCode, 1);
  assert.equal(
    formatReport(r.progress),
    ['Job dQw4w9WgXcQ "Film": 1 done, 1 failed, 1 left', '  ✅ ep01 Part 1', '  ❌ ep02 Part 2: recogn: boom', '  ⏳ ep03 Part 3'].join('\n'),
  );
  assert.equal(r.progress.episodes[2]!.status, 'pending');
});

test('rerun after a failure: episode 1 is not run again, episode 2 is retried', async () => {
  const s = setup();
  s.failOn.add('ep02');
  await runJob(URL, s.deps, s.opts);
  s.calls.length = 0;
  s.failOn.clear();
  const r = await runJob(URL, s.deps, s.opts);
  assert.deepEqual(epCalls(s.calls), ['ep02', 'ep03']);
  assert.equal(r.exitCode, 0);
});

test('a stale running episode becomes pending and is run', async () => {
  const s = setup();
  await s.deps.download(URL);
  await s.deps.plan(ID, {});
  await patchEpisode(ID, 'ep01', { status: 'running', stage: 'recogn' }, s.dir);
  const r = await runJob(URL, s.deps, s.opts);
  assert.equal(s.stateAtCall.ep01, 'pending');
  assert.equal(r.exitCode, 0);
});

test('a lock held by another live process: refuses before doing anything', async () => {
  const s = setup();
  fs.writeFileSync(s.opts.lockFile, String(process.ppid));
  await assert.rejects(runJob(URL, s.deps, s.opts), /another job is running/);
  assert.deepEqual(s.calls, []);
});

test('a cancelled episode is skipped, never started, and reported; the job still finishes with exit 0', async () => {
  const s = setup();
  await s.deps.download(URL);
  await s.deps.plan(ID, {});
  await patchEpisode(ID, 'ep02', { status: 'cancelled' }, s.dir);
  const r = await runJob(URL, s.deps, s.opts);
  assert.deepEqual(epCalls(s.calls), ['ep01', 'ep03']);
  assert.equal(r.exitCode, 0);
  assert.equal(r.progress.episodes[1]!.status, 'cancelled');
  assert.match(formatReport(r.progress), /2 done, 0 failed, 0 left, 1 cancelled/);
  assert.match(formatReport(r.progress), /🚫 ep02/);
});

test('a second run after full success does nothing and reports all done', async () => {
  const s = setup();
  await runJob(URL, s.deps, s.opts);
  s.calls.length = 0;
  const r = await runJob(URL, s.deps, s.opts);
  assert.deepEqual(epCalls(s.calls), []);
  assert.equal(r.exitCode, 0);
  assert.match(formatReport(r.progress), /3 done/);
});

test('different options for an existing job are refused and change nothing; no options uses the saved ones', async () => {
  const s = setup();
  await runJob(URL, s.deps, s.opts);
  const file = path.join(s.dir, ID, 'progress.json');
  const before = fs.readFileSync(file, 'utf8');
  const other: Options = { ...structuredClone(defaultOptions), voice: { ...defaultOptions.voice, role: 'km-KH-PisethNeural' } };
  s.calls.length = 0;
  await assert.rejects(runJob(URL, s.deps, { ...s.opts, options: other }), /options are locked/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(epCalls(s.calls), []);
  assert.equal((await runJob(URL, s.deps, s.opts)).exitCode, 0);
});

test('an interrupted episode stops the run with exit 130 and leaves later episodes pending', async () => {
  const s = setup();
  s.deps.processEpisode = async (_id, epId) => {
    s.calls.push(epId);
    return { ok: false, error: 'interrupted', interrupted: true };
  };
  const r = await runJob(URL, s.deps, s.opts);
  assert.equal(r.exitCode, 130);
  assert.deepEqual(epCalls(s.calls), ['ep01']);
});

test('runJobById resumes without downloading', async () => {
  const s = setup();
  await runJob(URL, s.deps, s.opts);
  s.calls.length = 0;
  const r = await runJobById(ID, s.deps, s.opts);
  assert.equal(s.calls.includes('download'), false);
  assert.equal(r.exitCode, 0);
});

test('a part stopping for review goes on to the next parts, exits REVIEW_EXIT; after Approve only that part runs', async () => {
  const s = setup();
  const done = s.deps.processEpisode;
  s.deps.processEpisode = async (id, epId, o) => {
    const ep = (await readProgress(id, o.jobsDir))!.episodes.find((e) => e.id === epId)!;
    if (ep.reviewed) return done(id, epId, o);
    s.calls.push(epId);
    await patchEpisode(id, epId, { status: 'review' }, o.jobsDir);
    return { ok: true, review: true };
  };
  const r = await runJob(URL, s.deps, s.opts);
  assert.deepEqual(epCalls(s.calls), ['ep01', 'ep02', 'ep03']);
  assert.equal(r.exitCode, REVIEW_EXIT);
  assert.match(formatReport(r.progress), /0 done, 0 failed, 0 left, 3 to check/);

  await patchEpisode(ID, 'ep01', { status: 'pending', reviewed: true }, s.dir);
  s.calls.length = 0;
  const again = await runJobById(ID, s.deps, s.opts);
  assert.deepEqual(epCalls(s.calls), ['ep01']);
  assert.deepEqual(again.progress.episodes.map((e) => e.status), ['done', 'review', 'review']);
  assert.equal(again.exitCode, REVIEW_EXIT);
});

test('a test run cuts every part, makes only Part 1, exits TEST_PART_EXIT; approved runs the rest; off is unchanged', async () => {
  const s = setup();
  const r = await runJob(URL, s.deps, { ...s.opts, testPart: true });
  assert.deepEqual(s.calls, ['download', 'plan', 'cutAll', 'ep01']);
  assert.equal(r.exitCode, TEST_PART_EXIT);
  assert.equal(r.progress.testPart, 'waiting');
  s.calls.length = 0;
  assert.equal((await runJobById(ID, s.deps, s.opts)).exitCode, TEST_PART_EXIT);
  assert.deepEqual(epCalls(s.calls), []);
  await writeProgress({ ...(await readProgress(ID, s.dir))!, testPart: 'approved' }, s.dir);
  const done = await runJobById(ID, s.deps, s.opts);
  assert.deepEqual(epCalls(s.calls), ['ep02', 'ep03']);
  assert.equal(done.exitCode, 0);
  // An existing job is never turned into a test run by the flag.
  s.calls.length = 0;
  const again = await runJob(URL, s.deps, { ...s.opts, testPart: true });
  assert.equal(again.progress.testPart, 'approved');
});

test('a cancelled Part 1 makes Part 2 the test part; review of that part comes first', async () => {
  const s = setup();
  await s.deps.download(URL);
  await s.deps.plan(ID, {});
  const p = (await readProgress(ID, s.dir))!;
  p.episodes[0]!.status = 'cancelled';
  await writeProgress({ ...p, testPart: 'waiting' }, s.dir);
  const r = await runJobById(ID, s.deps, s.opts);
  assert.deepEqual(epCalls(s.calls), ['ep02']);
  assert.equal(r.exitCode, TEST_PART_EXIT);
  await patchEpisode(ID, 'ep02', { status: 'review' }, s.dir);
  assert.equal((await runJobById(ID, s.deps, s.opts)).exitCode, REVIEW_EXIT);
});

test('a yield file written during part 1 stops before part 2 with YIELD_EXIT; a leftover one is removed at start', async () => {
  const s = setup();
  const yieldFile = path.join(s.dir, ID, 'yield');
  const make = s.deps.processEpisode;
  s.deps.processEpisode = async (id, epId, o) => {
    if (epId === 'ep01') fs.writeFileSync(yieldFile, '');
    return make(id, epId, o);
  };
  const r = await runJob(URL, s.deps, s.opts);
  assert.deepEqual(epCalls(s.calls), ['ep01']);
  assert.equal(r.exitCode, YIELD_EXIT);
  assert.equal(fs.existsSync(yieldFile), false);
  s.deps.processEpisode = make;
  fs.writeFileSync(yieldFile, '');
  s.calls.length = 0;
  const again = await runJobById(ID, s.deps, s.opts);
  assert.deepEqual([epCalls(s.calls), again.exitCode], [['ep02', 'ep03'], 0]);
});
