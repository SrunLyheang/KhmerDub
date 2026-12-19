import { keyEnv } from '../core/keys.js';
import { proxyEnv } from '../server/notify.js';
import fs from 'node:fs';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { PYVT_DIR, localLlmEnv } from '../core/config.js';
import { writeJsonAtomic } from '../core/atomic.js';
import { run, stopTree } from '../core/proc.js';
import { partAudio, targetOf } from './options.js';
import { readPartSound } from './partSound.js';
import { jobDir, patchEpisode, readProgress, type Episode, type Progress } from '../core/progress.js';
import { recordTiming, since } from '../core/timings.js';

// What the Python runner may print on stdout.
export type RunnerLine =
  | { kind: 'stage'; stage: string; status: 'start' | 'done' }
  | { kind: 'ok'; output: string; targetSrt: string; missingClips: number }
  | { kind: 'review'; targetSrt: string; sourceSrt: string }
  | { kind: 'fail'; error: string; heard?: string };

const sameKeys = (o: Record<string, unknown>, keys: string[]) => {
  const have = Object.keys(o).sort().join(',');
  return have === [...keys].sort().join(',');
};

// Python's UTF-8 mode on Windows. Without it stderr and every open without an encoding use the ANSI code page
// (cp1252), so pyVideoTrans printing Chinese would crash the run. The Mac already uses UTF-8: nothing is added there.
export const pythonEnv = (platform: NodeJS.Platform = process.platform): Record<string, string> => (platform === 'win32' ? { PYTHONUTF8: '1' } : {});

export function parseRunnerLine(line: string): RunnerLine {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    throw new Error(`runner printed a line that is not JSON: ${line.slice(0, 200)}`);
  }
  const bad = () => new Error(`runner printed a line of an unknown shape: ${line.slice(0, 200)}`);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw bad();
  const o = raw as Record<string, unknown>;
  if (sameKeys(o, ['stage', 'status'])) {
    if (typeof o.stage !== 'string' || o.stage === '' || (o.status !== 'start' && o.status !== 'done')) throw bad();
    return { kind: 'stage', stage: o.stage, status: o.status };
  }
  if (sameKeys(o, ['ok', 'output', 'target_srt', 'missing_clips']) && o.ok === true) {
    if (typeof o.output !== 'string' || typeof o.target_srt !== 'string') throw bad();
    if (typeof o.missing_clips !== 'number' || !Number.isInteger(o.missing_clips) || o.missing_clips < 0) throw bad();
    return { kind: 'ok', output: o.output, targetSrt: o.target_srt, missingClips: o.missing_clips };
  }
  if (sameKeys(o, ['ok', 'review', 'target_srt', 'source_srt']) && o.ok === true && o.review === true) {
    if (typeof o.target_srt !== 'string' || typeof o.source_srt !== 'string') throw bad();
    return { kind: 'review', targetSrt: o.target_srt, sourceSrt: o.source_srt };
  }
  if (sameKeys(o, ['ok', 'error']) && o.ok === false && typeof o.error === 'string') return { kind: 'fail', error: o.error };
  if (sameKeys(o, ['ok', 'error', 'heard']) && o.ok === false && typeof o.error === 'string' && typeof o.heard === 'string' && o.heard !== '') {
    return { kind: 'fail', error: o.error, heard: o.heard };
  }
  throw bad();
}

// PyVideoTrans prints its own status to the runner's stderr ("Downloading. <model> 93.12%", "Transcription in
// progress."). This turns one stderr line into a short line for the page, or undefined for noise (tracebacks,
// warnings, paths). tqdm redraws with ESC codes, so only the text after the last one counts.
export function statusLine(raw: string): string | undefined {
  if (/^\s/.test(raw)) return undefined;
  const s = (raw.split(/\x1b\[[0-9;]*[A-Za-z]|\r/).pop() ?? '')
    .replace('Downloading... Please wait if progress freezes.', 'Downloading model')
    .replace(/\|[^|]*\|/, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || s.length > 160 || /^(Traceback|ROOT_DIR=|Warning|forbid|\[runner\])/i.test(s) || /\/Users\//.test(s)) return undefined;
  return s;
}

// The episode's error reads "<stage>: <reason>". Python's own exceptions already carry the stage; config errors do
// not.
export const withStage = (stage: string, error: string) => (error.startsWith(`${stage}:`) ? error : `${stage}: ${error}`);

export type RunResult =
  | { ok: true; output: string; targetSrt: string; missingClips: number }
  | { ok: true; review: true; targetSrt: string }
  | { ok: false; error: string; interrupted?: true; heard?: string };

// Subtitles only never makes a voice, so every run stops after Translate (episode.ts burns the cut).
export const stopAfterFor = (p: Progress, ep: Episode): 'trans' | null => (p.options.voice.off || (p.options.translation.review && !ep.reviewed) ? 'trans' : null);
export const checkLanguageFor = (p: Progress): boolean => !p.languageOk && !p.episodes.some((e) => e.status === 'done' || e.status === 'review');

// On Windows: Stop kills the runner with taskkill /F, so its own `finally` never removes its scratch
// (pyvideotrans/tmp/<pid>, up to 12 GB). Node removes it instead: the <pid> folder of the newest note in
// work/<ep>/scratch.txt, only when it sits directly in tmpRoot and is named like a pid. Off Windows: never (Python's
// finally runs on SIGINT). Returns the folder removed, or null.
export async function removeStoppedScratch(outDir: string, platform: NodeJS.Platform = process.platform, tmpRoot = path.join(PYVT_DIR, 'tmp')): Promise<string | null> {
  if (platform !== 'win32') return null;
  const note = path.join(outDir, 'scratch.txt');
  let last: string | undefined;
  try {
    last = fs.existsSync(note) ? fs.readFileSync(note, 'utf8').split(/\r?\n/).filter((l) => l.trim()).at(-1) : undefined;
  } catch (e) {
    console.error(`scratch note ${note} unreadable: ${(e as Error).message}`);
    return null;
  }
  if (!last) return null;
  const pidDir = path.dirname(path.resolve(last.trim()));
  // Windows paths ignore case (Python may write c:\ for C:\). lstat: a link or junction named like a pid is never
  // followed.
  const same = (a: string, b: string) => (platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  const isDir = () => fs.lstatSync(pidDir, { throwIfNoEntry: false })?.isDirectory() ?? false;
  if (!same(path.dirname(pidDir), path.resolve(tmpRoot)) || !/^\d+$/.test(path.basename(pidDir)) || !isDir()) return null;
  try {
    await fs.promises.rm(pidDir, { recursive: true, force: true }); // Up to 12 GB: never block the server's event loop
    return pidDir;
  } catch (e) {
    console.error(`scratch ${pidDir} left for the day-old sweep: ${(e as Error).message}`);
    return null;
  }
}

// A Stop on the page kills the job CLI as well (taskkill /T), so runEpisode never gets to the cleanup above: the
// server calls this once the job has exited. The parts still marked "running" are the runs that were cut off.
export async function removeStoppedRuns(p: Progress, jobsDir?: string, platform: NodeJS.Platform = process.platform, tmpRoot?: string): Promise<string[]> {
  const removed = await Promise.all(
    p.episodes.filter((e) => e.status === 'running').map((e) => removeStoppedScratch(path.join(jobDir(p.videoId, jobsDir), 'work', e.id), platform, tmpRoot)),
  );
  return removed.filter((d): d is string => d !== null);
}

// Runs one episode through the Python runner and keeps progress.json current (status "running" + the stage name). It
// never marks an episode failed or done: processEpisode decides that after the burn step.
export async function runEpisode(videoId: string, epId: string, jobsDir?: string): Promise<RunResult> {
  const p = await readProgress(videoId, jobsDir);
  if (!p) throw new Error(`no such job: ${videoId}`);
  const ep = p.episodes.find((e) => e.id === epId);
  if (!ep) throw new Error(`no such episode: ${epId}`);
  if (!ep.file) throw new Error(`${epId} has not been cut yet (run cut first)`);

  const dir = jobDir(videoId, jobsDir);
  const outDir = path.join(dir, 'work', epId);
  const configFile = path.join(outDir, 'config.json');
  // Options come from the job's locked copy (invariant 13), never from app/settings.json. with the check on, a part
  // not yet approved stops after Translate; the approved run dubs the edited <target>.srt.
  const stopAfter = stopAfterFor(p, ep);
  const checkDir = path.join(dir, 'out', epId);
  const { audio } = partAudio(p.options.audio, readPartSound(dir, epId, p.options.audio, !!p.options.voice.off));
  await writeJsonAtomic(configFile, { video: path.join(dir, ep.file), outDir, target: targetOf(p.options), options: { ...p.options, audio }, stopAfter, checkLanguage: checkLanguageFor(p), checkDir });

  fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
  const log = fs.createWriteStream(path.join(dir, 'logs', `${epId}.log`), { flags: 'a' });
  log.write(`--- run ${new Date().toISOString()}\n`);

  let chain: Promise<unknown> = patchEpisode(videoId, epId, { status: 'running', stage: 'starting', detail: undefined, error: undefined, heard: undefined }, jobsDir);
  const save = (patch: Partial<Episode>) => {
    chain = chain.then(() => patchEpisode(videoId, epId, { status: 'running', ...patch }, jobsDir));
    chain.catch(() => {});
  };
  let detailAt = 0;
  const saveDetail = (line: string) => {
    const detail = statusLine(line);
    if (!detail || Date.now() - detailAt < 2000) return;
    detailAt = Date.now();
    save({ detail });
  };

  let stage = 'config';
  const started = new Map<string, number>();
  let final: RunnerLine | undefined;
  let badLine: Error | undefined;
  let child: ChildProcess | undefined;
  let interrupted = false;
  const forward = (sig: NodeJS.Signals) => () => {
    interrupted = true;
    if (child) stopTree(child, sig);
  };
  const onInt = forward('SIGINT');
  const onTerm = forward('SIGTERM');
  process.on('SIGINT', onInt);
  process.on('SIGTERM', onTerm);

  try {
    const { code, stderrTail } = await run('uv', ['run', '--no-sync', 'python', '../app/py/run_episode.py', configFile], {
      cwd: PYVT_DIR,
      env: { ...keyEnv(), ...localLlmEnv(), ...proxyEnv(), ...pythonEnv() }, // A key saved on the page reaches only this process, never the config file or logs; proxy
      onSpawn: (c) => (child = c),
      onStdoutLine: (line) => {
        log.write(`[runner] ${line}\n`);
        try {
          const l = parseRunnerLine(line);
          if (l.kind === 'stage') {
            if (l.status === 'start') {
              stage = l.stage;
              started.set(l.stage, Date.now());
              save({ stage: l.stage, detail: undefined });
            } else {
              const t0 = started.get(l.stage);
              if (t0 !== undefined) recordTiming(videoId, { ep: epId, stage: l.stage, sec: since(t0), videoSec: ep.end - ep.start }, jobsDir);
            }
          } else final = l;
        } catch (e) {
          badLine ??= e as Error;
        }
      },
      onStderrLine: (line) => {
        log.write(line + '\n');
        saveDetail(line);
      },
    });
    await chain;
    // Node may not have seen the signal itself (e.g. only the runner process was sent it), so the runner's own
    // "interrupted" report (exit 130) counts too. Either way the episode must stay resumable, not become "failed".
    if (interrupted || code === 130 || (final?.kind === 'fail' && final.error === 'interrupted')) {
      await removeStoppedScratch(outDir);
      return { ok: false, error: 'interrupted', interrupted: true };
    }
    if (badLine) return { ok: false, error: withStage(stage, badLine.message) };
    if (final?.kind === 'ok' && code === 0) return { ok: true, output: final.output, targetSrt: final.targetSrt, missingClips: final.missingClips };
    // Asked for (stopAfter), or forced by the runner because a Khmer line came back with Thai or Chinese letters.
    if (final?.kind === 'review' && code === 0) return { ok: true, review: true, targetSrt: final.targetSrt };
    if (final?.kind === 'fail') return { ok: false, error: withStage(stage, final.error), ...(final.heard ? { heard: final.heard } : {}) };
    return { ok: false, error: withStage(stage, `runner exited with code ${code} and no result line. ${stderrTail.slice(-5).join(' | ')}`) };
  } finally {
    process.removeListener('SIGINT', onInt);
    process.removeListener('SIGTERM', onTerm);
    await new Promise((r) => log.end(r));
  }
}
