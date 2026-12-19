import fs from 'node:fs';
import path from 'node:path';
import { ROOT, settings } from '../core/config.js';
import { run } from '../core/proc.js';

// Find where burned-in subtitle text (Chinese and/or English) sits, so the blur/cover strip can be placed there.
// Apple Vision reads 12 still frames (app/tools/find-text.swift); bandFromBoxes turns its boxes into a strip. on
// Windows the built-in OCR does the reading instead (app/tools/find-text.ps1), printing the same lines.

export interface TextBox { text: string; x: number; y: number; w: number; h: number }
export type FrameBoxes = TextBox[];
export const FRAMES = 12;

const SCRIPT = path.join(ROOT, 'app', 'tools', 'find-text.swift');
const PS_SCRIPT = path.join(ROOT, 'app', 'tools', 'find-text.ps1');
const WIN_LIMIT_MS = 60_000; // Windows OCR is slower; past this the user places the strip by hand
const WIN_MAX_SIDE = 2560; // Windows OCR refuses bigger images (OcrEngine.MaxImageDimension is about 2600)
export const NO_CHINESE_OCR_MESSAGE =
  'Windows has no Chinese text recognition installed, so the strip cannot be found. Set it by hand, or install it once: open PowerShell as administrator and run  Add-WindowsCapability -Online -Name "Language.OCR~~~zh-CN~0.0.1.0"';
const looksLikeSubtitle = (b: TextBox) =>
  (/\p{Script=Han}/u.test(b.text) || (b.text.match(/[A-Za-z]/g) ?? []).length >= 3) && Math.abs(b.x + b.w / 2 - 0.5) <= 0.2;

interface Row { cy: number; top: number; bottom: number; frames: Set<number>; n: number }

export function bandFromBoxes(frames: FrameBoxes[]): { top: number; height: number; frames: number } | null {
  const boxes = frames.flatMap((bs, i) => bs.filter(looksLikeSubtitle).map((b) => ({ ...b, i, cy: b.y + b.h / 2 })));
  boxes.sort((a, b) => a.cy - b.cy);
  const rows: Row[] = [];
  for (const b of boxes) {
    const row = rows.at(-1);
    if (row && Math.abs(b.cy - row.cy) <= 0.03) {
      row.cy = (row.cy * row.n + b.cy) / (row.n + 1);
      row.n += 1;
      row.top = Math.min(row.top, b.y);
      row.bottom = Math.max(row.bottom, b.y + b.h);
      row.frames.add(b.i);
    } else rows.push({ cy: b.cy, top: b.y, bottom: b.y + b.h, frames: new Set([b.i]), n: 1 });
  }
  const counted = rows.filter((r) => r.frames.size >= 3);
  if (counted.length === 0) return null;
  const best = counted.reduce((a, b) => (b.frames.size > a.frames.size ? b : a));
  let [top, bottom] = [best.top, best.bottom];
  const seen = new Set(best.frames);
  const taken = new Set([best]);
  for (let added = true; added; ) {
    added = false;
    for (const r of counted) {
      if (taken.has(r) || r.top - bottom >= 0.05 || top - r.bottom >= 0.05) continue;
      [top, bottom, added] = [Math.min(top, r.top), Math.max(bottom, r.bottom), true];
      taken.add(r);
      for (const i of r.frames) seen.add(i);
    }
  }
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const height = r3(Math.min(0.5, Math.max(0.03, bottom - top + 0.03)));
  return { top: r3(Math.min(Math.max(0, top - 0.015), 1 - height)), height, frames: seen.size };
}

export function parseVisionLine(line: string): TextBox[] {
  let o: unknown;
  try {
    o = JSON.parse(line);
  } catch {
    throw new Error(`text recognition printed a line that is not JSON: ${line.slice(0, 120)}`);
  }
  const boxes = (o as { boxes?: unknown } | null)?.boxes;
  if (!Array.isArray(boxes)) throw new Error(`text recognition printed a line without boxes: ${line.slice(0, 120)}`);
  return boxes.map((b: Record<string, unknown>) => {
    const { text, x, y, w, h } = b ?? {};
    if (typeof text !== 'string' || ![x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n))) throw new Error(`text recognition printed a bad box: ${JSON.stringify(b).slice(0, 120)}`);
    return { text, x: x as number, y: y as number, w: w as number, h: h as number };
  });
}

// Vision on the given frames, in file order. The very first run builds swift's module cache (about 25 s, once). On
// Windows: Windows OCR through Windows PowerShell 5.1. -ExecutionPolicy Bypass applies to this one run only: Windows
// Home refuses to run any.ps1 file by default.
export async function runVision(files: string[], signal?: AbortSignal, platform: NodeJS.Platform = process.platform): Promise<FrameBoxes[]> {
  const out: string[] = [];
  const [cmd, args] = platform === 'win32' ? ['powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS_SCRIPT, ...files]] as const : ['swift', [SCRIPT, ...files]] as const;
  const { code, stderrTail } = await run(cmd, [...args], { onStdoutLine: (l) => out.push(l), ...(signal && { signal }) });
  if (code === 3 && stderrTail.some((l) => l.includes('NO_CHINESE_OCR'))) throw new Error(NO_CHINESE_OCR_MESSAGE);
  if (code !== 0) throw new Error(`text recognition failed: ${stderrTail.slice(-3).join(' | ')}`);
  return out.map(parseVisionLine);
}

// On Windows a long video, or a detection past 60 s, is skipped: the same as finding no text, so the user places the
// strip. The Mac never skips.
export const skipsDetection = (durationSec: number, platform: NodeJS.Platform = process.platform) => platform === 'win32' && durationSec > settings.findTextMaxMin * 60;

export async function findText(
  jobDir: string,
  durationSec: number,
  vision: (files: string[], signal?: AbortSignal) => Promise<FrameBoxes[]> = runVision,
  platform: NodeJS.Platform = process.platform,
): Promise<{ band: { top: number; height: number }; frames: number } | null> {
  const win = platform === 'win32';
  if (skipsDetection(durationSec, platform)) {
    console.error(`find-text: skipped, the video is longer than ${settings.findTextMaxMin} min (findTextMaxMin)`);
    return null;
  }
  const signal = win ? AbortSignal.timeout(WIN_LIMIT_MS) : undefined;
  // Fractions do not change with the size, so Windows frames are made small enough for its OCR.
  const fit = win ? ['-vf', `scale='if(gt(iw,ih),min(iw,${WIN_MAX_SIDE}),-2)':'if(gt(iw,ih),-2,min(ih,${WIN_MAX_SIDE}))'`] : [];
  const dir = path.join(jobDir, 'findtext');
  fs.mkdirSync(dir, { recursive: true });
  try {
    const files: string[] = [];
    for (let i = 0; i < FRAMES; i++) {
      const file = path.join(dir, `f${String(i + 1).padStart(2, '0')}.jpg`);
      const at = durationSec * (0.05 + (0.9 * i) / (FRAMES - 1));
      const { code } = await run('ffmpeg', ['-y', '-v', 'error', '-ss', at.toFixed(2), '-i', path.join(jobDir, 'source.mp4'), '-frames:v', '1', ...fit, '-q:v', '2', file], { ...(signal && { signal }) });
      if (code === 0 && fs.existsSync(file)) files.push(file);
    }
    if (files.length === 0) throw new Error('could not read frames from the video');
    const found = bandFromBoxes(await vision(files, signal));
    return found && { band: { top: found.top, height: found.height }, frames: found.frames };
  } catch (e) {
    if (!(signal?.aborted && (e as Error).name === 'AbortError')) throw e;
    console.error(`find-text: skipped after ${WIN_LIMIT_MS / 1000} s`);
    return null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
