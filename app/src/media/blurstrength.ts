import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeSize } from './ffprobe.js';
import { FRAMES } from './findtext.js';
import { run } from '../core/proc.js';
import type { Crop } from '../render/options.js';
import { blurRadius, cropFilter, stripPx } from '../render/subtitles.js';

// How strong the blur must be to hide this movie's burned-in text, measured on the 12 frames reads. Text is lots of
// sharp edges, so the blurred strip should have no more edge energy than ordinary picture of the same size next to it
// (where there is no text), blurred the same way. The weakest strength that gets there leaves the most of the
// picture. (Against the unblurred picture, whose fine texture is always rich in edges, every strength passed.)

export const STRENGTHS = [0.13, 0.17, 0.2, 0.25] as const;
const MARGIN = 1.2;

// Mean Sobel magnitude of the luma inside the box (its outer ring of pixels has no full neighbourhood and is
// skipped). Pure.
export function edgeEnergy(gray: ArrayLike<number>, W: number, x0: number, y0: number, w: number, h: number): number {
  let sum = 0;
  let n = 0;
  for (let y = y0 + 1; y < y0 + h - 1; y++) {
    for (let x = x0 + 1; x < x0 + w - 1; x++) {
      const i = y * W + x;
      const [a, b, c, d, f, g, k, l] = [gray[i - W - 1]!, gray[i - W]!, gray[i - W + 1]!, gray[i - 1]!, gray[i + 1]!, gray[i + W - 1]!, gray[i + W]!, gray[i + W + 1]!];
      sum += Math.hypot(c + 2 * f + l - a - 2 * d - g, g + 2 * k + l - a - 2 * b - c);
      n++;
    }
  }
  return n > 0 ? sum / n : 0;
}

// Ffmpeg's boxblur=r:2 on the luma: a (2r+1)-wide box across, then down, twice; past the edge the last pixel repeats.
// Pure.
export function boxBlur(src: ArrayLike<number>, w: number, h: number, r: number, passes = 2): Float32Array {
  let cur = Float32Array.from(src);
  const line = (get: (i: number) => number, set: (i: number, v: number) => void, len: number) => {
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += get(Math.min(len - 1, Math.max(0, i)));
    for (let i = 0; i < len; i++) {
      set(i, acc / (2 * r + 1));
      acc += get(Math.min(len - 1, i + r + 1)) - get(Math.max(0, i - r));
    }
  };
  for (let p = 0; p < passes; p++) {
    const src1 = cur;
    const across = new Float32Array(w * h);
    for (let y = 0; y < h; y++) line((i) => src1[y * w + i]!, (i, v) => void (across[y * w + i] = v), w);
    const down = new Float32Array(w * h);
    for (let x = 0; x < w; x++) line((i) => across[i * w + x]!, (i, v) => void (down[i * w + x] = v), h);
    cur = down;
  }
  return cur;
}

// Energies[s][f]: the strip's edge energy blurred at STRENGTHS[s] on frame f; refs[s][f]: the plain picture's,
// blurred the same. The weakest strength within MARGIN on at least 10 of 12 frames, or the strongest with tooStrong.
// Pure.
export function pickStrength(energies: number[][], refs: number[][]): { strength: number; tooStrong: boolean } {
  const need = Math.ceil((refs[0]!.length * 10) / 12);
  const i = energies.findIndex((e, s) => e.filter((v, f) => v <= MARGIN * refs[s]![f]!).length >= need);
  return i < 0 ? { strength: STRENGTHS[STRENGTHS.length - 1]!, tooStrong: true } : { strength: STRENGTHS[i]!, tooStrong: false };
}

// The strength for this strip on these gray W×H frames. The reference is the band of the same height just above the
// strip, or just below it when the strip is too close to the top. Pure.
export function strengthOnFrames(frames: Uint8Array[], W: number, H: number, band: { top: number; height: number }): { strength: number; tooStrong: boolean } {
  const { y, bh } = stripPx(H, band);
  const ry = y >= bh ? y - bh : Math.min(H - bh, y + bh);
  const blurred = (g: Uint8Array, top: number, s: number) => edgeEnergy(boxBlur(g.subarray(top * W, (top + bh) * W), W, bh, blurRadius(bh, s)), W, 0, 0, W, bh);
  return pickStrength(STRENGTHS.map((s) => frames.map((g) => blurred(g, y, s))), STRENGTHS.map((s) => frames.map((g) => blurred(g, ry, s))));
}

export async function measureBlurStrength(source: string, band: { top: number; height: number }, durationSec: number, crop?: Crop): Promise<{ strength: number; tooStrong: boolean }> {
  const { width: srcW, height: srcH } = await probeSize(source);
  const cut = crop ? cropFilter(srcW, srcH, crop) : undefined;
  const [W, H] = cut ? [cut.outW, cut.outH] : [srcW, srcH];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blurstrength-'));
  try {
    const frames: Uint8Array[] = [];
    let lastError = '';
    for (let i = 0; i < FRAMES; i++) {
      const file = path.join(dir, `f${i}.gray`);
      const at = durationSec * (0.05 + (0.9 * i) / (FRAMES - 1));
      const { code, stderrTail } = await run('ffmpeg', ['-y', '-v', 'error', '-ss', at.toFixed(2), '-i', source, '-frames:v', '1', '-vf', `scale=${srcW}:${srcH},${cut ? `${cut.filter},` : ''}format=gray`, '-f', 'rawvideo', file]);
      const px = code === 0 && fs.existsSync(file) ? fs.readFileSync(file) : null;
      if (px?.length === W * H) frames.push(new Uint8Array(px));
      else lastError = stderrTail.slice(-3).join(' | ') || `frame ${i + 1}: ${px ? px.length : 0} bytes, expected ${W * H}`;
    }
    if (frames.length === 0) throw new Error(`could not read frames from the video: ${lastError}`);
    return strengthOnFrames(frames, W, H, band);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
