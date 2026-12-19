// Where the sync-audit seconds go. Pure: app/tools/sync-findings.ts reads the files. Inputs are what a finished part
// leaves behind: work/epNN/sync-report.json (app/py/sync_audit.py) and the per-line timing of the final km.srt next
// to the source SRT */per_line_timing.json). Times are seconds. A bundle of bare reports has no timing: those jobs
// get the report tables only.

export interface TimingRow {
  line: number;
  start: number;
  end: number;
  dur: number;
  km_letters: number;
  src_start: number;
  src_end: number;
}
export interface FlaggedRow {
  line: number;
  flags: string[];
  detail: Record<string, number>;
  speedup?: number;
}
export interface SyncReport {
  lines: number;
  counts: Record<string, number>;
  severe: number;
  flagged: FlaggedRow[];
  missingSpeech: { start: number; end: number }[];
}
export interface Job {
  id: string;
  slowVideo: boolean;
  timing: TimingRow[] | null;
  report: SyncReport;
}

export const SEVERE = 1;
export const PUSH = 0.5;
export const TEXT_FLAGS = ['noSpeech', 'earlyStart', 'lateStart', 'longPause', 'missingSpeech'];

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface FlagRow {
  flag: string;
  count: number;
  seconds: number;
  over1s: number;
  worst: string;
  worstSeconds: number;
}

export function flagTable(report: SyncReport): FlagRow[] {
  const rows = new Map<string, FlagRow>();
  const add = (flag: string, seconds: number, where: string) => {
    const row = rows.get(flag) ?? { flag, count: 0, seconds: 0, over1s: 0, worst: '', worstSeconds: -1 };
    row.count += 1;
    row.seconds += seconds;
    row.over1s += seconds >= SEVERE ? 1 : 0;
    if (seconds > row.worstSeconds) [row.worst, row.worstSeconds] = [where, seconds];
    rows.set(flag, row);
  };
  for (const r of report.flagged) for (const f of r.flags) add(f, Math.abs(r.detail[f] ?? 0), `line ${r.line}`);
  for (const g of report.missingSpeech) add('missingSpeech', g.end - g.start, `${g.start}-${g.end} s`);
  return [...rows.values()].map((r) => ({ ...r, seconds: r2(r.seconds), worstSeconds: r2(r.worstSeconds) })).sort((a, b) => b.seconds - a.seconds);
}

export function auditSplit(report: SyncReport): { text: number; mix: number } {
  let text = 0;
  let mix = 0;
  for (const [flag, n] of Object.entries(report.counts)) {
    if (TEXT_FLAGS.includes(flag)) text += n;
    else mix += n;
  }
  return { text, mix };
}

export interface OverflowLine {
  line: number;
  window: number;
  clip: number;
  slot: number | null;
  runPast: number;
  speedup: number | null;
  pushed: number | null;
}

export function overflowLines(job: Job): OverflowLine[] {
  const flagged = new Map(job.report.flagged.filter((r) => r.flags.includes('overflow')).map((r) => [r.line, r]));
  const out: OverflowLine[] = [];
  const timing = job.timing ?? [];
  timing.forEach((t, i) => {
    const row = flagged.get(t.line);
    if (!row) return;
    const next = timing[i + 1];
    const window = t.src_end - t.src_start;
    const slot = next ? next.src_start - t.src_start : null;
    const pushed = job.slowVideo ? null : slot === null ? 0 : r2(Math.max(t.dur - slot, 0));
    out.push({ line: t.line, window: r2(window), clip: r2(t.dur), slot: job.slowVideo || slot === null ? null : r2(slot), runPast: r2(t.dur - window), speedup: row.speedup ?? null, pushed });
  });
  return out;
}

export interface Shift {
  comparable: boolean;
  max: number;
  last: number;
  overflow: number;
  pushing: number | null; // Of those, clips longer than their slot by PUSH or more (null: cannot be told, see comparable)
  pushedSeconds: number | null;
}

export function shift(job: Job): Shift {
  const shifts = (job.timing ?? []).map((t) => t.start - t.src_start);
  const over = overflowLines(job);
  return {
    comparable: !job.slowVideo,
    max: r2(Math.max(0, ...shifts.map(Math.abs))),
    last: r2(shifts.at(-1) ?? 0),
    overflow: over.length,
    pushing: job.slowVideo ? null : over.filter((o) => (o.pushed ?? 0) >= PUSH).length,
    pushedSeconds: job.slowVideo ? null : r2(over.reduce((a, o) => a + (o.pushed ?? 0), 0)),
  };
}

export interface DriftStep {
  line: number;
  drift: number;
  step: number;
  cause: number;
  causeOverflow: number | null;
}

// PyVideoTrans lays the clips end to end and never catches up (_rate.py _concat_audio_aligned), so one clip past its
// slot shows as drift on every line after it. Adding those up counts one push many times; the steps are the pushes.
export function driftSteps(report: SyncReport): DriftStep[] {
  const byLine = new Map(report.flagged.map((r) => [r.line, r]));
  const out: DriftStep[] = [];
  let last = 0;
  for (const r of [...report.flagged].sort((a, b) => a.line - b.line)) {
    const drift = r.detail.drift;
    if (drift === undefined) continue;
    const step = r2(drift - last);
    last = drift;
    if (Math.abs(step) < 0.05) continue;
    out.push({ line: r.line, drift, step, cause: r.line - 1, causeOverflow: byLine.get(r.line - 1)?.detail.overflow ?? null });
  }
  return out;
}

export interface Ranked {
  flag: string;
  places: number;
  seconds: number;
  over1s: number;
  jobs: number;
}

export function rank(jobs: Job[]): Ranked[] {
  const all = new Map<string, Ranked>();
  for (const job of jobs) {
    for (const row of flagTable(job.report)) {
      const r = all.get(row.flag) ?? { flag: row.flag, places: 0, seconds: 0, over1s: 0, jobs: 0 };
      r.places += row.count;
      r.seconds = r2(r.seconds + row.seconds);
      r.over1s += row.over1s;
      r.jobs += 1;
      all.set(row.flag, r);
    }
  }
  return [...all.values()].sort((a, b) => b.seconds - a.seconds);
}

const cell = (v: string | number | null) => (v === null ? '-' : String(v));
const table = (head: string[], rows: (string | number | null)[][]) =>
  [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');

export function render(jobs: Job[]): string {
  const out: string[] = [];
  out.push('### Flags per job', '');
  out.push(table(['job', 'flag', 'places', 'total s', '>= 1 s', 'worst place', 'worst s'],
    jobs.flatMap((j) => flagTable(j.report).map((r) => [j.id, r.flag, r.count, r.seconds, r.over1s, r.worst, r.worstSeconds]))), '');
  out.push('### Text audit against mix audit (the two "sync audit:" log lines)', '');
  out.push(table(['job', 'lines', 'after recognition', 'after align', 'total', 'severe'],
    jobs.map((j) => { const s = auditSplit(j.report); return [j.id, j.report.lines, s.text, s.mix, s.text + s.mix, j.report.severe]; })), '');
  out.push('### Drift steps: where the dub fell behind and stayed behind', '');
  out.push(table(['job', 'from line', 'drift s', 'step s', 'line before', 'its overflow s', 'lines with drift'],
    jobs.flatMap((j) => driftSteps(j.report).map((d) => [j.id, d.line, d.drift, d.step, d.cause, d.causeOverflow, j.report.counts.drift ?? 0]))), '');
  const timed = jobs.filter((j) => j.timing);
  out.push('### Does an overflowing clip move the lines after it? (jobs with per-line timing)', '');
  out.push(table(['job', 'slow video', 'lines', 'overflow lines', 'clips past their slot', 'seconds past slot', 'max dub-start shift s', 'last shift s'],
    timed.map((j) => { const s = shift(j); return [j.id, j.slowVideo ? 'on (not comparable)' : 'off', j.timing!.length, s.overflow, s.pushing, s.pushedSeconds, s.max, s.last]; })), '');
  out.push('### Overflow lines (window = the line, slot = to the next line)', '');
  out.push(table(['job', 'line', 'window s', 'clip s', 'slot s', 'runs past line s', 'past slot s', 'speed-up'],
    timed.flatMap((j) => overflowLines(j).map((o) => [j.id, o.line, o.window, o.clip, o.slot, o.runPast, o.pushed, o.speedup]))), '');
  out.push('### Ranking, all jobs', '');
  out.push(table(['flag', 'places', 'total s', '>= 1 s', 'jobs'], rank(jobs).map((r) => [r.flag, r.places, r.seconds, r.over1s, r.jobs])), '');
  return out.join('\n');
}
