import fs from 'node:fs';
import path from 'node:path';

// The runner writes work/epNN/sync-report.json (app/py/sync_audit.py). The part row shows its one-line summary.
// Advisory: no report, or one that cannot be read, means no note, never a failed part.
export function readAudit(workDir: string): { audit?: string; auditSevere?: number } {
  try {
    const rep = JSON.parse(fs.readFileSync(path.join(workDir, 'sync-report.json'), 'utf8')) as { summary?: unknown; severe?: unknown };
    if (typeof rep.summary !== 'string' || rep.summary === '') return {};
    return { audit: rep.summary, auditSevere: typeof rep.severe === 'number' ? rep.severe : 0 };
  } catch {
    return {};
  }
}

const SEVERE = 1;

interface Report {
  lines: number;
  counts: Record<string, number>;
  severe: number;
  flagged: { line: number; flags: string[]; detail: Record<string, number> }[];
  missingSpeech: { start: number; end: number }[];
  summary?: string;
}

export function trimReport(rep: Report, keepLines: number, cutAt: number): Report {
  const flagged = rep.flagged.filter((r) => r.line <= keepLines);
  const missingSpeech = rep.missingSpeech.filter((g) => g.start < cutAt).map((g) => ({ ...g, end: Math.min(g.end, cutAt) }));
  const counts: Record<string, number> = {};
  let severe = 0;
  for (const r of flagged) {
    for (const f of r.flags) counts[f] = (counts[f] ?? 0) + 1;
    severe += Object.values(r.detail).some((v) => Math.abs(v) >= SEVERE) ? 1 : 0;
  }
  for (const g of missingSpeech) {
    counts.missingSpeech = (counts.missingSpeech ?? 0) + 1;
    severe += g.end - g.start >= SEVERE ? 1 : 0;
  }
  const n = Object.values(counts).reduce((a, b) => a + b, 0);
  const summary = n ? `${n} sync flags in ${keepLines} lines${severe ? `, ${severe} over a second off` : ''} (see sync-report.json)` : '';
  return { ...rep, lines: keepLines, counts, severe, flagged, missingSpeech, summary };
}
