import path from 'node:path';
import { readJson, writeJsonAtomic } from '../core/atomic.js';
import { probeDuration } from './ffprobe.js';
import { jobDir } from '../core/progress.js';
import { run } from '../core/proc.js';

export interface Silence {
  start: number;
  end: number;
  duration: number;
}

const NUM = '(-?[\\d.]+(?:e[-+]?\\d+)?)';
const START = new RegExp(`silence_start:\\s*${NUM}`);
const END = new RegExp(`silence_end:\\s*${NUM}\\s*\\|\\s*silence_duration:\\s*${NUM}`);

// Pure parser for ffmpeg's silencedetect lines. Lines it does not understand are ignored.
export function parseSilenceLog(lines: string[], durationSec: number): Silence[] {
  const out: Silence[] = [];
  let open: number | undefined;
  for (const l of lines) {
    const s = START.exec(l);
    if (s) {
      open = Math.max(0, Number(s[1]));
      continue;
    }
    const e = END.exec(l);
    if (e && open !== undefined) {
      const end = Number(e[1]);
      out.push({ start: open, end, duration: end - open });
      open = undefined;
    }
  }
  // A silence that runs to the end of the file never gets a silence_end line.
  if (open !== undefined && durationSec > open) out.push({ start: open, end: durationSec, duration: durationSec - open });
  return out.filter((x) => Number.isFinite(x.start) && Number.isFinite(x.end) && x.duration > 0);
}

// How quiet (dB) and how long (s) a gap must be to count as a silence.
export interface Level {
  noiseDb: number;
  minDur: number;
}

// Strictest first. Constant background music never gets as quiet as -35 dB, so planning steps down.
export const LEVELS: readonly Level[] = [
  { noiseDb: -35, minDur: 0.5 },
  { noiseDb: -30, minDur: 0.5 },
  { noiseDb: -30, minDur: 0.3 },
  { noiseDb: -25, minDur: 0.3 },
];

export const levelKey = (l: Level) => `${l.noiseDb}dB/${l.minDur}s`;

export async function detectSilences(file: string, level: Level = LEVELS[0]!): Promise<Silence[]> {
  const durationSec = await probeDuration(file);
  const lines: string[] = [];
  const { code, stderrTail } = await run(
    'ffmpeg',
    ['-nostats', '-i', file, '-vn', '-af', `silencedetect=noise=${level.noiseDb}dB:d=${level.minDur}`, '-f', 'null', '-'],
    { onStderrLine: (l) => lines.push(l) },
  );
  if (code !== 0) throw new Error(`ffmpeg silencedetect failed: ${stderrTail.join(' ')}`);
  return parseSilenceLog(lines, durationSec);
}

const isSilence = (x: unknown): x is Silence => {
  const s = x as Silence;
  return typeof s?.start === 'number' && typeof s.end === 'number' && typeof s.duration === 'number';
};

export async function silenceAt(videoId: string, t: number, jobsDir?: string): Promise<Silence | undefined> {
  const raw = await readJson(path.join(jobDir(videoId, jobsDir), 'silences.json')).catch(() => undefined);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const all = Object.values(raw).flatMap((v) => (Array.isArray(v) ? v.filter(isSilence) : []));
  return all.find((s) => s.start - 0.01 <= t && t <= s.end + 0.01);
}

export async function loadSilences(
  videoId: string,
  level: Level,
  opts: { redetect?: boolean; jobsDir?: string; detect?: (file: string, level: Level) => Promise<Silence[]> } = {},
): Promise<Silence[]> {
  const dir = jobDir(videoId, opts.jobsDir);
  const cacheFile = path.join(dir, 'silences.json');
  const raw = await readJson(cacheFile).catch(() => undefined);
  const cache: Record<string, unknown> = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const key = levelKey(level);
  const cached = cache[key];
  if (!opts.redetect && Array.isArray(cached) && cached.every(isSilence)) return cached;
  const silences = await (opts.detect ?? detectSilences)(path.join(dir, 'source.mp4'), level);
  await writeJsonAtomic(cacheFile, { ...cache, [key]: silences });
  return silences;
}

const PTS_TIME = /pts_time:\s*(-?[\d.]+)/;

// Pure: the times of ffmpeg showinfo lines (one per frame that passed the scene filter).
export function parseSceneLog(lines: string[]): number[] {
  return lines.flatMap((l) => {
    const m = l.includes('Parsed_showinfo') ? PTS_TIME.exec(l) : null;
    return m && Number.isFinite(Number(m[1])) ? [Number(m[1])] : [];
  });
}

const SCENE = 0.3;

// Last resort when no silence fits: scene changes as zero-length "silences", so planCuts can use them unchanged.
// Cached in jobs/<id>/scenes.json (not silences.json: a scene is not a silence, silenceAt must not report it as one).
export async function loadScenes(videoId: string, opts: { redetect?: boolean; jobsDir?: string } = {}): Promise<Silence[]> {
  const dir = jobDir(videoId, opts.jobsDir);
  const cacheFile = path.join(dir, 'scenes.json');
  const cached = await readJson(cacheFile).catch(() => undefined);
  if (!opts.redetect && Array.isArray(cached) && cached.every((t) => typeof t === 'number')) return cached.map(asScene);
  const lines: string[] = [];
  const { code, stderrTail } = await run(
    'ffmpeg',
    ['-nostats', '-i', path.join(dir, 'source.mp4'), '-an', '-vf', `scale=320:-2,select='gt(scene,${SCENE})',showinfo`, '-f', 'null', '-'],
    { onStderrLine: (l) => lines.push(l) },
  );
  if (code !== 0) throw new Error(`ffmpeg scene detection failed: ${stderrTail.join(' ')}`);
  const times = parseSceneLog(lines);
  await writeJsonAtomic(cacheFile, times);
  return times.map(asScene);
}

const asScene = (t: number): Silence => ({ start: t, end: t, duration: 0 });
