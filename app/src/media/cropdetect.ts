import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeSize } from './ffprobe.js';
import { run } from '../core/proc.js';
import type { Crop } from '../render/options.js';

export interface Rect { w: number; h: number; x: number; y: number }
export const FRAMES = 12;
const AGREE = 3; // At least this many frames must give a rectangle
const BLACK = 24;
const MIN_GAP = 4;

export function lastRect(lines: string[]): Rect | null {
  for (const l of [...lines].reverse()) {
    const m = /crop=(\d+):(\d+):(\d+):(\d+)/.exec(l);
    if (m) return { w: +m[1]!, h: +m[2]!, x: +m[3]!, y: +m[4]! };
  }
  return null;
}

export function pictureFromRects(rects: Rect[], W: number, H: number): Crop | null {
  if (rects.length < AGREE) return null;
  const nth = (a: number[]) => [...a].sort((p, q) => p - q)[(a.length - 1) >> 1]!;
  const left = nth(rects.map((r) => r.x));
  const top = nth(rects.map((r) => r.y));
  const right = W - nth(rects.map((r) => W - (r.x + r.w)));
  const bottom = H - nth(rects.map((r) => H - (r.y + r.h)));
  const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
  const c = { x: r6(left / W), y: r6(top / H), w: r6((right - left) / W), h: r6((bottom - top) / H) };
  if (c.w < 0.3 || c.h < 0.3) return null;
  if (c.w >= 0.99 && c.h >= 0.99) return null;
  return c;
}

export function pictureRows(rowMeans: number[], minGap = MIN_GAP): { top: number; bottom: number } | null {
  let best: { top: number; bottom: number } | null = null;
  let start = -1;
  let lastInk = -1;
  const close = () => {
    if (start >= 0 && (!best || lastInk + 1 - start > best.bottom - best.top)) best = { top: start, bottom: lastInk + 1 };
    start = -1;
  };
  rowMeans.forEach((m, i) => {
    if (m > BLACK) {
      if (start < 0) start = i;
      lastInk = i;
    } else if (start >= 0 && i - lastInk >= minGap) close();
  });
  close();
  return best;
}

export async function findPicture(source: string, durationSec: number): Promise<{ crop: Crop; frames: number } | null> {
  const { width, height } = await probeSize(source);
  const rects: Rect[] = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findpicture-'));
  try {
    for (let i = 0; i < FRAMES; i++) {
      const at = (durationSec * (0.05 + (0.9 * i) / (FRAMES - 1))).toFixed(2);
      const lines: string[] = [];
      const { code } = await run('ffmpeg', ['-hide_banner', '-ss', at, '-i', path.resolve(source), '-vf', 'cropdetect=limit=24:round=2:reset=0', '-frames:v', '4', '-f', 'null', '-'], { onStderrLine: (l) => lines.push(l) });
      const box = code === 0 ? lastRect(lines) : null;
      if (!box) continue;
      const file = path.join(dir, `f${i}.gray`);
      const read = await run('ffmpeg', ['-y', '-v', 'error', '-ss', at, '-i', path.resolve(source), '-frames:v', '1', '-vf', `crop=${box.w}:${box.h}:${box.x}:${box.y},scale=64:${box.h}:flags=area,format=gray`, '-f', 'rawvideo', file]);
      const px = read.code === 0 && fs.existsSync(file) ? fs.readFileSync(file) : null;
      if (!px || px.length !== 64 * box.h) continue;
      const means = Array.from({ length: box.h }, (_, y) => px.subarray(y * 64, (y + 1) * 64).reduce((a, b) => a + b, 0) / 64);
      const rows = pictureRows(means);
      if (rows) rects.push({ x: box.x, w: box.w, y: box.y + rows.top, h: rows.bottom - rows.top });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const crop = pictureFromRects(rects, width, height);
  return crop && { crop, frames: rects.length };
}
