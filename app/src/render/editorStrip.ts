// The part editor's filmstrip (key frames in one row) and sound wave, made once from the dubbed video and kept in
// out/epNN/ next to the part. Made again when the dubbed video is newer (a part made again).
import fs from 'node:fs';
import path from 'node:path';
import { stripPlan } from './partEdit.js';
import { run } from '../core/proc.js';
import { renameRetryingSync } from '../core/atomic.js';

export type StripKind = 'frames' | 'wave';
export const STRIP_FILES: Record<StripKind, string> = { frames: 'editor-frames-108.jpg', wave: 'editor-wave.png' };
export const FRAME_H = 108;
export const WAVE_H = 64;

// The ffmpeg arguments for one image (pure, tested). Key frames only for the strip: fast on a 20-minute part. A JPEG
// is at most 65 535 px wide, so a very wide strip is made shorter than FRAME_H (the page reads the frame's shape from
// the image).
export function stripArgs(kind: StripKind, video: string, out: string, lengthSec: number): string[] {
  const plan = stripPlan(lengthSec);
  if (kind === 'frames') {
    return ['-y', '-v', 'error', '-skip_frame', 'nokey', '-i', video, '-vf', `fps=1/${plan.step},scale=-2:'min(${FRAME_H},2*trunc(32500/(${plan.count}*dar)))',tile=${plan.count}x1`, '-frames:v', '1', '-q:v', '6', out];
  }
  return ['-y', '-v', 'error', '-i', video, '-filter_complex', `aformat=channel_layouts=mono,showwavespic=s=${plan.waveWidth}x${WAVE_H}:colors=0xc5cdd9:scale=sqrt`, '-frames:v', '1', out];
}

const making = new Map<string, Promise<string>>();

export function stripImage(kind: StripKind, video: string, outDir: string, lengthSec: number): Promise<string> {
  const file = path.join(outDir, STRIP_FILES[kind]);
  const fresh = fs.existsSync(file) && fs.statSync(file).mtimeMs >= fs.statSync(video).mtimeMs;
  if (fresh) return Promise.resolve(file);
  const busy = making.get(file);
  if (busy) return busy;
  const job = (async () => {
    const part = file.replace(/(\.\w+)$/, '.part$1');
    const r = await run('ffmpeg', stripArgs(kind, video, part, lengthSec));
    if (r.code !== 0 || !fs.existsSync(part)) {
      fs.rmSync(part, { force: true });
      throw new Error(`ffmpeg ${kind} failed (exit ${r.code}): ${r.stderrTail.slice(-3).join(' | ')}`);
    }
    renameRetryingSync(part, file);
    return file;
  })().finally(() => making.delete(file));
  making.set(file, job);
  return job;
}
