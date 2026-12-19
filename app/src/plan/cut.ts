import fs from 'node:fs';
import path from 'node:path';
import { settings } from '../core/config.js';
import { encodeVideo } from '../media/encoder.js';
import { probeDuration } from '../media/ffprobe.js';
import { mmss } from './plan.js';
import { jobDir, readProgress, updateEpisode, writeProgress, type Episode } from '../core/progress.js';
import { run } from '../core/proc.js';
import { silenceAt } from '../media/silence.js';

export function episodeName(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 99) throw new Error(`episode number must be 1-99, got ${n}`);
  return `ep${String(n).padStart(2, '0')}`;
}

export const CUT_TOLERANCE_SEC = 1.0;

export function durationOk(actualSec: number, expectedSec: number, toleranceSec = CUT_TOLERANCE_SEC): boolean {
  return Math.abs(actualSec - expectedSec) <= toleranceSec;
}

const fileOk = async (file: string, expectedSec: number) =>
  fs.existsSync(file) && durationOk(await probeDuration(file).catch(() => -1), expectedSec);

// Ffmpeg writes to a ".part.mp4" file and the name only becomes real after it exits 0 and the length checks out.
// Re-encoding (not stream copy) makes the cut exact to the frame instead of the nearest keyframe.
export async function cutEpisode(source: string, ep: Pick<Episode, 'start' | 'end'>, outFile: string, logFile: string): Promise<void> {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const expected = ep.end - ep.start;
  const log = fs.createWriteStream(logFile, { flags: 'a' });
  const write = (l: string) => log.write(l + '\n');
  write(`--- cut ${path.basename(outFile)}: ${ep.start.toFixed(3)} s for ${expected.toFixed(3)} s`);
  const verify = async (part: string) => {
    const actual = await probeDuration(part);
    if (!durationOk(actual, expected)) throw new Error(`${path.basename(outFile)} is ${actual.toFixed(2)} s but the plan says ${expected.toFixed(2)} s (allowed +-${CUT_TOLERANCE_SEC} s)`);
  };
  try {
    await encodeVideo(outFile, ['-ss', ep.start.toFixed(3), '-i', source, '-t', expected.toFixed(3)],
      { what: 'cut', quality: settings.cutQuality, audio: '128k', onLine: write, verify });
  } finally {
    await new Promise((r) => log.end(r)); // Closed even when ffmpeg cannot start
  }
}

export interface CutResult {
  id: string;
  file: string;
  seconds: number;
  skipped: boolean;
}

export async function cutAll(videoId: string, jobsDir?: string): Promise<CutResult[]> {
  let p = await readProgress(videoId, jobsDir);
  if (!p) throw new Error(`no such job: ${videoId}`);
  if (p.episodes.length === 0) throw new Error('no episodes yet: run plan first');
  const dir = jobDir(videoId, jobsDir);
  const source = path.join(dir, 'source.mp4');
  const results: CutResult[] = [];
  for (const ep of p.episodes) {
    const rel = `episodes/${ep.id}.mp4`;
    const out = path.join(dir, rel);
    const expected = ep.end - ep.start;
    const skipped = ep.file === rel && (await fileOk(out, expected));
    if (!skipped) await cutEpisode(source, ep, out, path.join(dir, 'logs', 'cut.log'));
    if (ep.file !== rel) {
      p = updateEpisode(p, ep.id, { file: rel });
      await writeProgress(p, jobsDir);
    }
    results.push({ id: ep.id, file: rel, seconds: expected, skipped });
  }
  return results;
}

export interface AuditionClip {
  file: string;
  cutAt: number;
  silence?: { start: number; end: number; duration: number };
}

const AUDITION_SEC = 6;

export async function audition(videoId: string, jobsDir?: string): Promise<AuditionClip[]> {
  const p = await readProgress(videoId, jobsDir);
  if (!p) throw new Error(`no such job: ${videoId}`);
  const dir = jobDir(videoId, jobsDir);
  const source = path.join(dir, 'source.mp4');
  const outDir = path.join(dir, 'audition');
  fs.mkdirSync(outDir, { recursive: true });
  const clips: AuditionClip[] = [];
  for (let i = 0; i < p.episodes.length - 1; i++) {
    const cutAt = p.episodes[i]!.end;
    const file = path.join(outDir, `cut${String(i + 1).padStart(2, '0')}.mp4`);
    const from = Math.max(0, cutAt - AUDITION_SEC);
    const { code, stderrTail } = await run('ffmpeg', [
      '-y', '-nostats', '-hide_banner', '-ss', from.toFixed(3), '-i', source, '-t', String(AUDITION_SEC * 2), '-c', 'copy', file,
    ]);
    if (code !== 0) throw new Error(`audition clip failed (exit ${code}): ${stderrTail.slice(-3).join(' | ')}`);
    clips.push({ file, cutAt, silence: await silenceAt(videoId, cutAt, jobsDir) });
  }
  return clips;
}

export const describeClip = (c: AuditionClip) =>
  `${path.basename(c.file)}  cut at ${mmss(c.cutAt)}  ` +
  (c.silence ? `inside silence ${mmss(c.silence.start)}-${mmss(c.silence.end)} (${c.silence.duration.toFixed(1)} s)` : 'no matching silence found in the cache') +
  `  ${c.file}`;
