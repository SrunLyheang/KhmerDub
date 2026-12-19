import { levelKey, type Level, type Silence } from '../media/silence.js';

export interface PlanOpts {
  minMin: number;
  maxMin: number;
  minRestMin: number;
  maxMergedMin: number;
}

export const MERGE_FACTOR = 1.25;

export const DEFAULT_PLAN_OPTS: PlanOpts = { minMin: 10, maxMin: 20, minRestMin: 5, maxMergedMin: 20 * MERGE_FACTOR };

export interface Cut {
  start: number;
  end: number;
  silence?: { cutAt: number; silenceStart: number; silenceEnd: number; silenceDuration: number };
}

export class PlanError extends Error {}

export function planOptsFrom(base: PlanOpts, window?: string, minRest?: string): PlanOpts {
  const opts = { ...base };
  if (window !== undefined) {
    const parts = window.split(',');
    const [a, b] = parts.map(Number);
    if (parts.length !== 2 || a === undefined || b === undefined || !(0 < a && a < b)) {
      throw new Error('--window needs two minutes, smaller first: --window 10,20');
    }
    opts.minMin = a;
    opts.maxMin = b;
    opts.minRestMin = a / 2;
  }
  if (minRest !== undefined) opts.minRestMin = Number(minRest);
  if (!(0 < opts.minRestMin && opts.minRestMin < opts.minMin)) throw new Error('the minimum rest must be above 0 and below the window start');
  opts.maxMergedMin = opts.maxMin * MERGE_FACTOR;
  return opts;
}

export function mmss(sec: number): string {
  const s = Math.floor(sec);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

const IDEAL_LENGTH = 15 * 60;

// Pure: seconds in, cuts out. Never cuts inside speech, so a missing silence is an error, not a guess.
export function planCuts(durationSec: number, silences: Silence[], opts: PlanOpts = DEFAULT_PLAN_OPTS): Cut[] {
  const min = opts.minMin * 60;
  const max = opts.maxMin * 60;
  const minRest = opts.minRestMin * 60;
  const cuts: Cut[] = [];
  let start = 0;

  while (durationSec - start > max) {
    const inWindow = silences
      .map((s) => ({ s, c: (s.start + s.end) / 2 }))
      .filter(({ c }) => c - start >= min && c - start <= max);
    let candidates = inWindow.filter(({ c }) => durationSec - c >= minRest);
    if (candidates.length === 0) candidates = inWindow;
    if (candidates.length === 0) {
      throw new PlanError(`no silence between ${mmss(start + min)} and ${mmss(start + max)}`);
    }
    const best = candidates.reduce((a, b) => {
      if (b.s.duration !== a.s.duration) return b.s.duration > a.s.duration ? b : a;
      return Math.abs(b.c - start - IDEAL_LENGTH) < Math.abs(a.c - start - IDEAL_LENGTH) ? b : a;
    });
    cuts.push({
      start,
      end: best.c,
      silence: { cutAt: best.c, silenceStart: best.s.start, silenceEnd: best.s.end, silenceDuration: best.s.duration },
    });
    start = best.c;
  }

  const prev = cuts.at(-1);
  if (prev && durationSec - start < minRest) {
    if (durationSec - prev.start > opts.maxMergedMin * 60) {
      throw new PlanError(`last ${mmss(durationSec - start)} is too short for its own episode, and merging it would make an episode of ${mmss(durationSec - prev.start)} (limit ${mmss(opts.maxMergedMin * 60)})`);
    }
    prev.end = durationSec;
    delete prev.silence;
  } else {
    cuts.push({ start, end: durationSec });
  }
  return cuts;
}

export interface LadderResult {
  cuts: Cut[];
  level: Level;
  silenceCount: number;
  failed: { level: Level; reason: string }[];
}

export async function planWithLadder(
  durationSec: number,
  levels: readonly Level[],
  getSilences: (level: Level) => Promise<Silence[]>,
  opts: PlanOpts = DEFAULT_PLAN_OPTS,
): Promise<LadderResult> {
  const failed: LadderResult['failed'] = [];
  for (const level of levels) {
    const silences = await getSilences(level);
    try {
      return { cuts: planCuts(durationSec, silences, opts), level, silenceCount: silences.length, failed };
    } catch (e) {
      if (!(e instanceof PlanError)) throw e;
      failed.push({ level, reason: e.message });
    }
  }
  throw new PlanError(failed.map((f) => `${levelKey(f.level)}: ${f.reason}`).join('\n'));
}
