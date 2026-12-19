import { parseArgs } from 'node:util';
import { audition, cutAll, describeClip } from './plan/cut.js';
import { mmss } from './plan/plan.js';
import { runPlan } from './plan/planjob.js';
import { processEpisode } from './render/episode.js';
import { CHECKS, runChecks } from './core/doctor.js';
import { cleanScratch } from './core/cache.js';
import { importLocal } from './source/local.js';
import { readProgress, summarize, type Episode } from './core/progress.js';
import { assCanShape, burn, NO_SHAPING_MESSAGE } from './render/subtitles.js';
import { download, LOAD_TAG } from './source/ytdlp.js';
import { readJson } from './core/atomic.js';
import { validateOptions } from './render/options.js';
import { formatReport, runJob, runJobById, type Deps } from './render/orchestrator.js';

import { acquireLock } from './core/lock.js';
import { formatTimings, readTimings } from './core/timings.js';
import { createApp } from './server/server.js';
import { backfill } from './library/library.js';
import { LIBRARY_DIR } from './core/config.js';

const PORT = 3000;

async function locked<T>(f: () => Promise<T>): Promise<T> {
  const release = acquireLock();
  try {
    return await f();
  } finally {
    release();
  }
}

// DeepSeek writes the movie's titles only when the user presses "Write titles", never on its own.
const realDeps: Deps = {
  download: (url, o) => download(url, o, process.stdout.isTTY ? undefined : (p) => console.log(LOAD_TAG + JSON.stringify(p))),
  plan: async (id, flags) => {
    if ((await runPlan(id, flags)) !== 0) throw new Error('plan failed');
  },
  cutAll,
  processEpisode,
  cleanup: cleanScratch,
};

async function runCommand(cmd: 'run' | 'run-job', target: string, rest: string[]): Promise<number> {
  const { values } = parseArgs({
    args: rest,
    options: { options: { type: 'string' }, 'test-part': { type: 'boolean' }, queued: { type: 'boolean' }, window: { type: 'string' }, 'min-rest': { type: 'string' }, redetect: { type: 'boolean' }, story: { type: 'boolean' } },
    strict: true,
  });
  let options;
  if (values.options) {
    const raw = await readJson(values.options);
    if (raw === undefined) throw new Error(`no such options file: ${values.options}`);
    options = validateOptions(raw, values.options);
  }
  const { options: _file, 'test-part': testPart, queued, ...planFlags } = values;
  const jobOpts = { options, planFlags, testPart, remember: !queued };
  const report = await (cmd === 'run' ? runJob(target, realDeps, jobOpts) : runJobById(target, realDeps, jobOpts));
  console.log('\n' + formatReport(report.progress));
  return report.exitCode;
}

const line = (e: Episode) => `  ${e.id}  ${e.title}${e.status === 'running' && e.stage ? `  [running: ${e.stage}]` : ''}${e.error ? `  — ${e.error}` : ''}`;

async function runCut(videoId: string): Promise<number> {
  const results = await cutAll(videoId);
  for (const r of results) console.log(`${r.id}  ${r.skipped ? 'skipped (already cut)' : 'cut'}  ${mmss(r.seconds)}  episodes/${r.id}.mp4`);
  const clips = await audition(videoId);
  console.log(clips.length ? '\naudition clips (6 s before and after each cut; listen for a pause, not a word):' : '\nonly one episode, so no cut points to audition');
  for (const c of clips) console.log(`  ${describeClip(c)}`);
  return 0;
}

async function runPrepare(url: string): Promise<number> {
  const stage = async <T>(name: string, f: () => Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      throw new Error(`prepare failed at stage "${name}": ${(e as Error).message}`);
    }
  };
  const d = await stage('download', () => download(url));
  console.log(`download: ${d.skipped ? 'skipped (already downloaded)' : 'done'}  ${d.videoId}  ${d.title}`);
  const p = await readProgress(d.videoId);
  if (p && p.episodes.length === 0) {
    const code = await runPlan(d.videoId, {});
    if (code !== 0) {
      console.error('prepare stopped at stage "plan"');
      return code;
    }
  } else {
    console.log('plan: skipped (episodes exist)');
  }
  return stage('cut', () => runCut(d.videoId));
}

async function main(): Promise<number> {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'doctor') return runChecks(CHECKS);
  if (cmd === 'burn') {
    const [, video, srt, out] = process.argv.slice(2);
    if (!video || !srt || !out) {
      console.error('usage: npx tsx src/cli.ts burn <video> <srt> <out.mp4>');
      return 2;
    }
    const r = await burn(video, srt, out);
    console.log(`burned ${r.cues} subtitle cues into ${out}`);
    return 0;
  }
  if (cmd === 'import' && arg) {
    const r = await importLocal(arg);
    console.log(`${r.skipped ? 'already imported' : 'imported'}: ${r.videoId} (one episode, ep01)`);
    return 0;
  }
  if (cmd === 'episode' && arg && process.argv[4]) {
    const t0 = Date.now();
    const r = await processEpisode(arg, process.argv[4]);
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    if (r.ok && 'review' in r) {
      console.log(`${process.argv[4]} translated in ${sec} s, waiting for the translation check (Approve on the page)`);
      return 0;
    }
    if (r.ok) {
      console.log(`${process.argv[4]} done in ${sec} s: jobs/${arg}/${r.output} (missing clips: ${r.missingClips})`);
      return 0;
    }
    console.error(r.interrupted ? `interrupted after ${sec} s; the episode is left running and becomes pending on the next start` : `${process.argv[4]} failed after ${sec} s: ${r.error}`);
    return r.interrupted ? 130 : 1;
  }
  if (cmd === 'serve') {
    const app = createApp({ resumeQueue: process.argv.includes('--resume-queue') }); // The Windows auto-start
    app.server.on('error', (e) => {
      console.error(`cannot start the page: ${e.message}`);
      process.exit(1);
    });
    void assCanShape().then((ok) => ok || console.error(NO_SHAPING_MESSAGE));
    app.server.listen(PORT, '127.0.0.1', () => console.log(`page: http://127.0.0.1:${PORT}  (Ctrl-C to stop)`));
    app.startBackground();
    const stop = () => {
      app.stop();
      app.server.closeAllConnections();
      app.server.close();
      setTimeout(() => process.exit(0), 3000);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    return new Promise<number>(() => {});
  }
  if ((cmd === 'run' || cmd === 'run-job') && arg) return runCommand(cmd, arg, process.argv.slice(4));
  if (cmd === 'timings' && arg) {
    console.log(formatTimings(readTimings(arg)));
    return 0;
  }
  if (cmd === 'library' && arg === '--backfill') {
    return locked(async () => {
      const r = await backfill();
      for (const j of r) console.log(`${j.videoId}  ${j.files} files  ->  ${LIBRARY_DIR}/${j.folder}`);
      console.log(r.length ? `${r.length} movies in the library` : 'no finished episodes yet');
      return 0;
    });
  }
  if (cmd === 'cut' && arg) return locked(() => runCut(arg));
  if (cmd === 'prepare' && arg) return locked(() => runPrepare(arg));
  if (cmd === 'plan' && arg) {
    const { values } = parseArgs({
      args: process.argv.slice(4),
      options: { window: { type: 'string' }, 'min-rest': { type: 'string' }, redetect: { type: 'boolean' }, story: { type: 'boolean' } },
      strict: true,
    });
    return locked(() => runPlan(arg, values));
  }
  if (cmd === 'download' && arg) {
    const r = await download(arg);
    console.log(`id:       ${r.videoId}\ntitle:    ${r.title}\nduration: ${Math.round(r.durationSec)} s\npath:     ${r.path}\n${r.skipped ? 'skipped (already downloaded)' : 'downloaded'}`);
    return 0;
  }
  const videoId = arg;
  if (cmd !== 'show' || !videoId) {
    console.error('usage: npx tsx src/cli.ts doctor | show <videoId> | download <url> | plan <videoId> [--window 10,20] [--min-rest 5] [--redetect] [--story] | cut <videoId> | prepare <url> | serve [--resume-queue] | run <url> [--options f] [--test-part] [plan flags] | run-job <videoId> | import <file> | episode <videoId> <epId> | burn <video> <srt> <out.mp4> | timings <videoId> | library --backfill');
    return 2;
  }
  const p = await readProgress(videoId);
  if (!p) {
    console.error(`no such job: ${videoId}`);
    return 1;
  }
  const { done, failed, left, cancelled } = summarize(p);
  console.log(p.title);
  console.log(`done (${done.length}):\n${done.map(line).join('\n')}`);
  console.log(`failed (${failed.length}):\n${failed.map(line).join('\n')}`);
  console.log(`left (${left.length}):\n${left.map(line).join('\n')}`);
  if (cancelled.length > 0) console.log(`cancelled (${cancelled.length}):\n${cancelled.map(line).join('\n')}`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error((e as Error).message);
    process.exit(1);
  },
);
