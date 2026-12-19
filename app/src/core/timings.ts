import fs from 'node:fs';
import path from 'node:path';
import { jobDir } from './progress.js';

export interface TimingEntry {
  ep: string | null;
  stage: string;
  sec: number;
  videoSec: number;
  at: string;
}

const timingsFile = (videoId: string, jobsDir?: string) => path.join(jobDir(videoId, jobsDir), 'logs', 'timings.jsonl');

export function recordTiming(videoId: string, e: Omit<TimingEntry, 'at'>, jobsDir?: string): void {
  const file = timingsFile(videoId, jobsDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const entry: TimingEntry = { ...e, sec: Math.round(e.sec * 10) / 10, at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') };
  fs.appendFileSync(file, JSON.stringify(entry) + '\n');
}

export const since = (t0: number) => (Date.now() - t0) / 1000;

export function readTimings(videoId: string, jobsDir?: string): TimingEntry[] {
  let text: string;
  try {
    text = fs.readFileSync(timingsFile(videoId, jobsDir), 'utf8');
  } catch {
    return [];
  }
  return text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l, i) => {
      const o = JSON.parse(l) as Record<string, unknown>;
      const ok = (o.ep === null || typeof o.ep === 'string') && typeof o.stage === 'string' && typeof o.sec === 'number' && typeof o.videoSec === 'number';
      if (!ok) throw new Error(`timings.jsonl line ${i + 1}: unexpected shape`);
      return o as unknown as TimingEntry;
    });
}

export interface TimingRow {
  stage: string;
  sec: number;
  perVideoMin: number;
  share: number;
}

export function summarizeTimings(lines: TimingEntry[]): { rows: TimingRow[]; totalSec: number } {
  const last = new Map<string, TimingEntry>();
  for (const l of lines) last.set(`${l.ep ?? ''}|${l.stage}`, l);
  const byStage = new Map<string, { sec: number; videoSec: number }>();
  for (const l of last.values()) {
    const s = byStage.get(l.stage) ?? { sec: 0, videoSec: 0 };
    s.sec += l.sec;
    s.videoSec += l.videoSec;
    byStage.set(l.stage, s);
  }
  const totalSec = [...byStage.values()].reduce((a, s) => a + s.sec, 0);
  const rows = [...byStage].map(([stage, s]) => ({
    stage,
    sec: s.sec,
    perVideoMin: s.videoSec > 0 ? s.sec / (s.videoSec / 60) : 0,
    share: totalSec > 0 ? s.sec / totalSec : 0,
  }));
  return { rows, totalSec };
}

export function formatTimings(lines: TimingEntry[]): string {
  const { rows, totalSec } = summarizeTimings(lines);
  if (rows.length === 0) return 'no timings recorded yet';
  const pad = (s: string, n: number) => s.padStart(n);
  const out = [`${'stage'.padEnd(12)}${pad('seconds', 10)}${pad('s/video min', 13)}${pad('share', 8)}`];
  for (const r of rows) out.push(`${r.stage.padEnd(12)}${pad(r.sec.toFixed(1), 10)}${pad(r.perVideoMin.toFixed(1), 13)}${pad(`${Math.round(r.share * 100)}%`, 8)}`);
  out.push(`${'total'.padEnd(12)}${pad(totalSec.toFixed(1), 10)}`);
  return out.join('\n');
}

interface Pass {
  ep: string;
  videoSec: number;
  stages: Map<string, number>;
  startAt: number;
  lastAt: number;
  done: boolean;
  cached?: boolean;
}

function passes(lines: TimingEntry[]): Pass[] {
  const out: Pass[] = [];
  const open = new Map<string, Pass>();
  for (const l of lines) {
    if (l.ep === null) continue;
    const at = Date.parse(l.at);
    let p = open.get(l.ep);
    if (!p || l.stage === 'prepare') {
      p = { ep: l.ep, videoSec: l.videoSec, stages: new Map(), startAt: at, lastAt: at, done: false };
      open.set(l.ep, p);
      out.push(p);
    }
    p.stages.set(l.stage, (p.stages.get(l.stage) ?? 0) + l.sec);
    p.lastAt = at;
    if (l.stage === 'recogn') p.cached = l.sec < 0.05 * l.videoSec;
    if (l.stage === 'copy') p.done = true;
  }
  return out;
}

type Kind = 'fresh' | 'cached';
export type StageSums = Record<Kind, Map<string, { sec: number; videoSec: number }>>;
export type StageRates = Record<Kind, Map<string, number>>;

export function stageSums(lines: TimingEntry[], into: StageSums = { fresh: new Map(), cached: new Map() }): StageSums {
  for (const p of passes(lines)) {
    if (!p.done || p.cached === undefined) continue;
    const m = into[p.cached ? 'cached' : 'fresh'];
    for (const [stage, sec] of p.stages) {
      const s = m.get(stage) ?? { sec: 0, videoSec: 0 };
      s.sec += sec;
      s.videoSec += p.videoSec;
      m.set(stage, s);
    }
  }
  return into;
}

export function stageRates(sums: StageSums): StageRates | undefined {
  const rates = (m: StageSums[Kind]) => new Map([...m].map(([k, s]) => [k, s.sec / s.videoSec]));
  if (sums.fresh.size === 0) return undefined;
  const fresh = rates(sums.fresh);
  return { fresh, cached: sums.cached.size > 0 ? rates(sums.cached) : fresh };
}

const sumOf = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);

// Seconds left for a movie's parts still to do, and how far through them it is (0.1, by video length). The running
// part counts only the stages it has not logged in this run, and its time since the last line comes off the stage it
// is in now (not the ones after it), so the clock keeps moving and holds while a stage overruns instead of hitting
// zero. A part that has done its recognition before re-runs from the cache.
export function timeLeft(
  rates: StageRates,
  lines: TimingEntry[],
  parts: { id: string; videoSec: number; running: boolean }[],
  runStartMs: number,
  now = Date.now(),
): { sec: number; done: number } {
  const ps = passes(lines);
  let sec = 0;
  let videoDone = 0;
  let videoAll = 0;
  for (const part of parts) {
    const before = ps.some((p) => p.ep === part.id && p.stages.has('recogn') && (!part.running || p.startAt < runStartMs));
    const cur = part.running ? ps.filter((p) => p.ep === part.id && p.startAt >= runStartMs).at(-1) : undefined;
    let r = rates[(cur?.cached ?? before) ? 'cached' : 'fresh'];
    videoAll += part.videoSec;
    if (!part.running) {
      sec += sumOf(r) * part.videoSec;
      continue;
    }
    // Ponytail: the stage running now is the first one not logged, in the order stages first ran in past jobs.
    let elapsed = (now - (cur ? cur.lastAt : partStartedAt(lines, part.id, runStartMs))) / 1000;
    const stageNow = [...r].find(([stage]) => !cur?.stages.has(stage));
    if (r !== rates.fresh && stageNow && elapsed > stageNow[1] * part.videoSec) r = rates.fresh;
    const full = sumOf(cur?.stages ?? new Map()) + [...r].reduce((a, [stage, rate]) => a + (cur?.stages.has(stage) ? 0 : rate * part.videoSec), 0);
    let left = 0;
    for (const [stage, rate] of r) {
      if (cur?.stages.has(stage)) continue;
      left += Math.max(0, rate * part.videoSec - elapsed);
      elapsed = 0;
    }
    left = Math.max(15, left);
    sec += left;
    videoDone += part.videoSec * Math.max(0, 1 - left / full);
  }
  return { sec: Math.round(sec), done: videoAll > 0 ? videoDone / videoAll : 0 };
}

// When the running part began (ms): the last line another part or the job wrote since the run started, else the run
// start. The queue takes the time since then off the "time left", which otherwise stays put for a whole part.
export function partStartedAt(lines: TimingEntry[], epId: string, runStartMs: number): number {
  let t = runStartMs;
  for (const l of lines) if (l.ep !== epId) t = Math.max(t, Date.parse(l.at));
  return t;
}
