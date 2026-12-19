import fs from 'node:fs';
import path from 'node:path';
import { swapFile } from '../core/atomic.js';
import { probeCodec, probeVideoBitrate, pyvtCopies } from './ffprobe.js';
import { run, STOPPED_EXIT, type RunOptions } from '../core/proc.js';

// The picture encoder for every re-encode we do (cut, burn, hide, speed copy, cover second). On the Mac it is the
// hardware encoder at the given quality, capped at 6 Mbit/s since. Elsewhere (Linux test machines, and Windows when
// nvenc fails) h264_videotoolbox does not exist, so libx264. -pix_fmt yuv420p -profile:v high keeps the file one that
// phones play: a yuv444p source would otherwise be encoded as High 4:4:4 Predictive (audit 1, L5). CRF 21 with an 8
// Mbit/s cap (was CRF 18, no cap: a full movie came out at 14.5 GB on the PC and could not be posted). 8 Mbit/s is
// about 600 MB for 10 minutes and still clean at 1080×1920; platforms re-encode lower anyway. on Windows the NVIDIA
// encoder (the GTX 1070), until an nvenc encode has failed where libx264 worked.
export function h264(quality: number, platform: NodeJS.Platform = process.platform, nvenc = !nvencFailed): string[] {
  if (platform === 'darwin') return ['-c:v', 'h264_videotoolbox', '-q:v', String(quality), ...MAC_CAP];
  if (platform === 'win32' && nvenc) return [...NVENC_HEAD, String(nvencCq(quality)), ...NVENC_TAIL];
  return LIBX264;
}

const MAC_CAP = ['-maxrate', '6M', '-bufsize', '12M'];
const LIBX264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-maxrate', '8M', '-bufsize', '16M', '-pix_fmt', 'yuv420p', '-profile:v', 'high'];
// B:v 0: without it nvenc keeps its 2 Mbit/s default as a target and -cq cannot reach the quality asked for.
const NVENC_HEAD = ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq'];
const NVENC_TAIL = ['-b:v', '0', '-pix_fmt', 'yuv420p', '-profile:v', 'high'];

export const nvencCq = (quality: number) => Math.min(51, Math.max(0, Math.round(51 - 0.4 * quality)));

export function toLibx264(args: string[]): string[] | null {
  const at = args.findIndex((a, i) => a === '-c:v' && args[i + 1] === 'h264_nvenc');
  if (at < 0) return null;
  return [...args.slice(0, at), ...LIBX264, ...args.slice(at + NVENC_HEAD.length + 1 + NVENC_TAIL.length)];
}

let nvencFailed = false;

// Every encode that uses h264 runs through here. If an nvenc encode fails (no NVIDIA card, an old driver, a size the
// card refuses), it runs once more with libx264. Only when that works is nvenc dropped for the rest of this process,
// so a broken input does not switch the card off. A Stop is never retried. Off Windows this is one plain run.
export async function runEncode(args: string[], opts: RunOptions = {}, runner = run): Promise<{ code: number; stderrTail: string[] }> {
  const first = await runner('ffmpeg', args, opts);
  const fallback = toLibx264(args);
  if (first.code === 0 || first.code === STOPPED_EXIT || opts.signal?.aborted || !fallback) return first;
  console.error(`nvenc encode failed (exit ${first.code}: ${first.stderrTail.slice(-2).join(' | ')}); trying libx264`);
  const again = await runner('ffmpeg', fallback, opts);
  if (again.code === 0 && !nvencFailed) {
    nvencFailed = true;
    console.error('nvenc is off for this run of the server: libx264 worked where it failed');
  }
  return again;
}

export const resetNvencForTests = () => void (nvencFailed = false);

export interface EncodeOptions {
  what: string;
  quality: number;
  audio: 'copy' | 'none' | string;
  total?: number;
  onProgress?: (done: number) => void;
  onLine?: (line: string) => void;
  cwd?: string;
  verify?: (part: string) => Promise<void>;
}

export async function encodeVideo(output: string, args: string[], o: EncodeOptions): Promise<void> {
  fs.mkdirSync(path.dirname(path.resolve(o.cwd ?? '', output)), { recursive: true });
  const part = `${output}.part.mp4`;
  const progress = !!o.onProgress;
  const total = o.total ?? 0;
  const audio = o.audio === 'copy' ? ['-c:a', 'copy'] : o.audio === 'none' ? ['-an'] : ['-c:a', 'aac', '-b:a', o.audio];
  const { code, stderrTail } = await runEncode(
    ['-y', '-nostats', '-hide_banner', ...(progress ? ['-progress', 'pipe:1'] : []), ...args, ...h264(o.quality), ...audio, '-movflags', '+faststart', part],
    {
      cwd: o.cwd,
      onStdoutLine: (l) => {
        o.onLine?.(l);
        const us = l.startsWith('out_time_us=') ? Number(l.slice(12)) : NaN;
        if (o.onProgress && Number.isFinite(us) && total > 0) o.onProgress(Math.min(1, Math.max(0, us / 1e6 / total)));
      },
      onStderrLine: o.onLine,
    },
  );
  const at = path.resolve(o.cwd ?? '', part);
  try {
    if (code !== 0) throw new Error(`ffmpeg ${o.what} failed (exit ${code}): ${stderrTail.slice(-5).join(' | ')}`);
    await o.verify?.(at);
  } catch (e) {
    fs.rmSync(at, { force: true });
    throw e;
  }
  await swapFile(at, path.resolve(o.cwd ?? '', output));
  if (o.onProgress && total > 0) o.onProgress(1);
}

// The -maxrate of h264 on this platform, and whether a file may be shipped as it is: H.264 yuv420p (what phones play)
// at or under that rate. pyVideoTrans's own re-encode (Slow video) has no cap, so its output is checked. ponytail:
// average bitrate against a peak cap; a file a little over on peaks is still copied. Upgrade: probe peaks.
export const capBps = (platform: NodeJS.Platform = process.platform) => (platform === 'darwin' ? 6e6 : 8e6);

export async function fitsCap(file: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  if (!pyvtCopies(await probeCodec(file))) return false;
  const bps = await probeVideoBitrate(file);
  return bps > 0 && bps <= capBps(platform);
}
