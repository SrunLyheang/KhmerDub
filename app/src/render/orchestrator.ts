import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { acquireLock } from '../core/lock.js';
import { recordTiming, since } from '../core/timings.js';
import { validateOptions, saveSettings, type Options } from './options.js';
import { firstPart, jobDir, readProgress, resetStale, REVIEW_EXIT, summarize, TEST_PART_EXIT, writeProgress, YIELD_EXIT, type Progress } from '../core/progress.js';
import { currentHashes, seedWork } from './reuse.js';
import type { EpisodeResult, ProcessOptions } from './episode.js';
import type { PlanFlags } from '../plan/planjob.js';

export interface Deps {
  download(url: string, options?: Options): Promise<{ videoId: string }>;
  plan(videoId: string, flags: PlanFlags): Promise<void>;
  cutAll(videoId: string): Promise<unknown>;
  processEpisode(videoId: string, epId: string, opts: ProcessOptions): Promise<EpisodeResult>;
  cleanup?(): void;
}

export interface JobOptions {
  options?: Options;
  planFlags?: PlanFlags;
  jobsDir?: string;
  lockFile?: string;
  testPart?: boolean;
  remember?: boolean;
}

export interface Report {
  progress: Progress;
  interrupted: boolean;
  exitCode: number;
}

const ICON = { done: '✅', failed: '❌', pending: '⏳', running: '⏳', cancelled: '🚫', review: '📝' } as const;

export function formatReport(p: Progress): string {
  const { done, failed, left, cancelled, review } = summarize(p);
  const rows = p.episodes.map((e) => `  ${ICON[e.status]} ${e.id} ${e.title}${e.status === 'failed' && e.error ? `: ${e.error}` : ''}`);
  const tail = (cancelled.length > 0 ? `, ${cancelled.length} cancelled` : '') + (review.length > 0 ? `, ${review.length} to check` : '');
  return [`Job ${p.videoId} "${p.title}": ${done.length} done, ${failed.length} failed, ${left.length} left${tail}`, ...rows].join('\n');
}

// 0 only when everything is done; 130 for Ctrl-C; REVIEW_EXIT when the only parts not done wait for the user's check;
// 1 otherwise. while the Part 1 check waits, only the first part counts: done -> TEST_PART_EXIT, in review ->
// REVIEW_EXIT.
function exitCodeFor(p: Progress, interrupted: boolean): number {
  if (interrupted) return 130;
  const first = firstPart(p);
  if (p.testPart === 'waiting' && first) return first.status === 'done' ? TEST_PART_EXIT : first.status === 'review' ? REVIEW_EXIT : 1;
  const { failed, left, review } = summarize(p);
  if (failed.length > 0 || left.length > 0) return 1;
  return review.length > 0 ? REVIEW_EXIT : 0;
}

export function runJob(url: string, deps: Deps, opts: JobOptions = {}): Promise<Report> {
  return withLock(opts, async () => {
    const t0 = Date.now();
    const { videoId } = await deps.download(url, opts.options);
    return runEpisodes(videoId, deps, opts, true, since(t0));
  });
}

export function runJobById(videoId: string, deps: Deps, opts: JobOptions = {}): Promise<Report> {
  return withLock(opts, () => runEpisodes(videoId, deps, opts, false));
}

async function withLock<T>(opts: JobOptions, f: () => Promise<T>): Promise<T> {
  const release = acquireLock(opts.lockFile); // Refuses (throws) before anything else happens
  try {
    return await f();
  } finally {
    release();
  }
}

async function runEpisodes(videoId: string, deps: Deps, opts: JobOptions, remember: boolean, downloadSec?: number): Promise<Report> {
  let p = await readProgress(videoId, opts.jobsDir);
  if (!p) throw new Error(`no such job: ${videoId}`);
  const videoSec = p.durationSec;
  // The server writes this file when the user picks another movie; checked between parts, never during one.
  const yieldFile = path.join(jobDir(videoId, opts.jobsDir), 'yield');
  fs.rmSync(yieldFile, { force: true });
  const timed = (stage: string, sec: number) => recordTiming(videoId, { ep: null, stage, sec, videoSec }, opts.jobsDir);
  if (downloadSec !== undefined) timed('download', downloadSec);

  // Invariant 13. For a real download this is a second check; download refuses first.
  if (opts.options && !isDeepStrictEqual(p.options, validateOptions(opts.options))) {
    throw new Error(`job ${videoId} already exists with different options; options are locked once a job exists`);
  }
  if (remember && opts.remember !== false && opts.options) await saveSettings(opts.options);

  // Invariant 10: nothing is running at the start of a run. stamp the glossary/style only before any part has run. A
  // job that already produced output without hashes (made before they were recorded) stays unknown, so a later reuse
  // never takes its output as matching today's glossary.
  const untouched = p.episodes.every((e) => e.status === 'pending');
  p = resetStale(p);
  if (!p.hashes && untouched) p = { ...p, hashes: currentHashes() };
  if (opts.testPart && p.testPart === undefined && p.episodes.length === 0) p = { ...p, testPart: 'waiting' };
  await writeProgress(p, opts.jobsDir);

  let t0 = Date.now();
  if (p.episodes.length === 0) {
    await deps.plan(videoId, opts.planFlags ?? {});
    timed('plan', since(t0));
  }
  t0 = Date.now();
  await deps.cutAll(videoId);
  timed('cut', since(t0));
  await seedWork(videoId, opts.jobsDir);
  deps.cleanup?.();

  p = (await readProgress(videoId, opts.jobsDir))!;
  const only = p.testPart === 'waiting' ? firstPart(p) : undefined;
  let interrupted = false;
  let yielded = false;
  for (const ep of p.episodes) {
    if (only && ep.id !== only.id) continue;
    if (ep.status !== 'done' && ep.status !== 'cancelled' && ep.status !== 'review' && fs.existsSync(yieldFile)) {
      fs.rmSync(yieldFile, { force: true });
      yielded = true;
      break;
    }
    // A failed episode is retried; done and cancelled are never touched; review waits for the user's Approve.
    if (ep.status === 'done' || ep.status === 'cancelled' || ep.status === 'review') continue;
    const r = await deps.processEpisode(videoId, ep.id, { holdsLock: true, jobsDir: opts.jobsDir });
    if (r.ok) continue;
    interrupted = r.interrupted === true;
    break;
  }

  p = (await readProgress(videoId, opts.jobsDir))!;
  return { progress: p, interrupted, exitCode: yielded ? YIELD_EXIT : exitCodeFor(p, interrupted) };
}
