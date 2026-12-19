import fs from 'node:fs';
import path from 'node:path';
import { render, type FlaggedRow, type Job, type SyncReport, type TimingRow } from '../src/render/syncFindings.js';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function timing(file: string): TimingRow[] {
  const rows = readJson(file);
  if (!Array.isArray(rows)) throw new Error(`${file}: expected a list of lines`);
  return rows.map((r: unknown, i) => {
    if (!isObj(r) || !['line', 'start', 'end', 'dur', 'km_letters', 'src_start', 'src_end'].every((k) => isNum(r[k]))) throw new Error(`${file}: bad line at index ${i}`);
    return r as unknown as TimingRow;
  });
}

function report(file: string): SyncReport {
  const rep = readJson(file);
  if (!isObj(rep) || !isNum(rep.lines) || !isNum(rep.severe) || !isObj(rep.counts) || !Array.isArray(rep.flagged) || !Array.isArray(rep.missingSpeech)) throw new Error(`${file}: not a sync report`);
  if (!Object.values(rep.counts).every(isNum)) throw new Error(`${file}: bad counts`);
  for (const r of rep.flagged as unknown[]) {
    if (!isObj(r) || !isNum(r.line) || !Array.isArray(r.flags) || !isObj(r.detail)) throw new Error(`${file}: bad flagged row`);
  }
  for (const g of rep.missingSpeech as unknown[]) {
    if (!isObj(g) || !isNum(g.start) || !isNum(g.end)) throw new Error(`${file}: bad missing-speech window`);
  }
  return { lines: rep.lines, severe: rep.severe, counts: rep.counts as Record<string, number>, flagged: rep.flagged as FlaggedRow[], missingSpeech: rep.missingSpeech as SyncReport['missingSpeech'] };
}

function slowVideo(file: string): boolean {
  const p = readJson(file);
  const audio = isObj(p) && isObj(p.options) ? p.options.audio : undefined;
  return isObj(audio) && audio.slowVideo === true;
}

const root = path.resolve(process.argv[2] ?? '../context/sync-evidence');
const folders: Job[] = fs.readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(root, d.name, 'per_line_timing.json')))
  .map((d) => d.name)
  .sort()
  .map((id) => ({
    id,
    slowVideo: slowVideo(path.join(root, id, 'progress.json')),
    timing: timing(path.join(root, id, 'per_line_timing.json')),
    report: report(path.join(root, id, 'work__ep01__sync-report.json')),
  }));
const bare: Job[] = fs.readdirSync(root)
  .filter((f) => f.endsWith('-sync-report.json'))
  .sort()
  .map((f) => ({ id: f.replace(/-sync-report\.json$/, ''), slowVideo: false, timing: null, report: report(path.join(root, f)) }));
const jobs = [...folders, ...bare];
if (!jobs.length) throw new Error(`no job folders with per_line_timing.json and no *-sync-report.json under ${root}`);
console.log(render(jobs));
