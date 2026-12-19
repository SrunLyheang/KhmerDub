import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../core/atomic.js';
import { MUSIC_DIR } from '../core/config.js';
import { probeDuration } from '../media/ffprobe.js';
import { listMusic } from './music.js';

// What each track in app/music/ sounds like, so DeepSeek (which cannot listen) can pick music by mood. The app
// measures the first 90 s of every track once (loudness, spread, tempo, brightness, major or minor) and turns that
// into one or two mood tags. the user can change the tags; measuring never overwrites the user's tags.

export const MOODS = ['tense', 'action', 'sad', 'romantic', 'happy', 'calm', 'mysterious'] as const;
export type Mood = (typeof MOODS)[number];
export const isMood = (v: unknown): v is Mood => typeof v === 'string' && (MOODS as readonly string[]).includes(v);

export const RATE = 22_050;
const MEASURE_SEC = 90;
const SKIP_SEC = 10;
const FRAME = Math.round(RATE * 0.05);
const HOP = 128;
const FFT_N = 2048;
const SILENT_DB = -70;

export interface Measured {
  energy: number;
  dynamics: number;
  tempo: number;
  brightness: number;
  mode: 'major' | 'minor';
  modeStrength: number; // Best key correlation, -1.1; low = no clear key
}

const db = (x: number) => 10 * Math.log10(Math.max(x, 1e-12));
const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)))] ?? 0;

export function loudness(pcm: Float32Array): { energy: number; dynamics: number } {
  const frames: number[] = [];
  for (let i = 0; i + FRAME <= pcm.length; i += FRAME) {
    let s = 0;
    for (let j = i; j < i + FRAME; j++) s += pcm[j]! * pcm[j]!;
    const d = db(s / FRAME);
    if (d > SILENT_DB) frames.push(d);
  }
  if (!frames.length) return { energy: SILENT_DB, dynamics: 0 };
  const sorted = [...frames].sort((a, b) => a - b);
  return { energy: frames.reduce((a, b) => a + b, 0) / frames.length, dynamics: percentile(sorted, 0.9) - percentile(sorted, 0.1) };
}

export function tempoOf(pcm: Float32Array, rate = RATE): number {
  const env: number[] = [];
  let prev = 0;
  for (let i = 0; i + HOP <= pcm.length; i += HOP) {
    let s = 0;
    for (let j = i; j < i + HOP; j++) s += pcm[j]! * pcm[j]!;
    const e = Math.log1p(1000 * s / HOP);
    env.push(Math.max(0, e - prev));
    prev = e;
  }
  const smooth = env.map((_, i) => [1, 4, 6, 4, 1].reduce((s, w, k) => s + w * (env[i + k - 2] ?? 0), 0) / 16);
  const mean = smooth.reduce((a, b) => a + b, 0) / Math.max(1, smooth.length);
  const x = smooth.map((v) => v - mean);
  const hopSec = HOP / rate;
  const lagOf = (bpm: number) => 60 / bpm / hopSec;
  const ac = (lag: number) => {
    let s = 0;
    for (let i = 0; i + lag < x.length; i++) s += x[i]! * x[i + lag]!;
    return s / Math.max(1, x.length - lag);
  };
  const lo = Math.floor(lagOf(180));
  const hi = Math.ceil(lagOf(60));
  const r: number[] = [];
  for (let lag = 0; lag <= hi + 1; lag++) r.push(lag >= lo - 1 ? ac(lag) : 0);
  let best = lo;
  let bestScore = -Infinity;
  for (let lag = lo; lag <= hi; lag++) {
    const bpm = 60 / (lag * hopSec);
    const w = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.6) ** 2);
    if (r[lag]! * w > bestScore) [best, bestScore] = [lag, r[lag]! * w];
  }
  const [a, b, c] = [r[best - 1]!, r[best]!, r[best + 1]!];
  const shift = a - 2 * b + c === 0 ? 0 : (0.5 * (a - c)) / (a - 2 * b + c);
  const bpm = 60 / ((best + Math.max(-0.5, Math.min(0.5, shift))) * hopSec);
  return Math.max(60, Math.min(180, bpm));
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const ur = re[i + k]!;
        const ui = im[i + k]!;
        const vr = re[i + k + len / 2]! * wr - im[i + k + len / 2]! * wi;
        const vi = re[i + k + len / 2]! * wi + im[i + k + len / 2]! * wr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
      }
    }
  }
}

// Krumhansl-Kessler key profiles, C first.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const pearson = (a: number[], b: number[]) => {
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let num = 0;
  let da = 0;
  let dbb = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i]! - ma) * (b[i]! - mb);
    da += (a[i]! - ma) ** 2;
    dbb += (b[i]! - mb) ** 2;
  }
  return da && dbb ? num / Math.sqrt(da * dbb) : 0;
};

// Brightness and key from one pass of Hann-windowed FFT frames: the power above 2 kHz, and a 12-bin chroma (80 Hz - 5
// kHz) correlated with the major and minor profiles in all 12 keys.
export function spectrum(pcm: Float32Array, rate = RATE): { brightness: number; mode: 'major' | 'minor'; modeStrength: number; chroma: number[] } {
  const re = new Float64Array(FFT_N);
  const im = new Float64Array(FFT_N);
  const hann = Array.from({ length: FFT_N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_N - 1)));
  const chroma = new Array<number>(12).fill(0);
  let high = 0;
  let total = 0;
  for (let i = 0; i + FFT_N <= pcm.length; i += FFT_N) {
    for (let j = 0; j < FFT_N; j++) {
      re[j] = pcm[i + j]! * hann[j]!;
      im[j] = 0;
    }
    fft(re, im);
    for (let k = 1; k < FFT_N / 2; k++) {
      const p = re[k]! ** 2 + im[k]! ** 2;
      const f = (k * rate) / FFT_N;
      total += p;
      if (f >= 2000) high += p;
      if (f >= 80 && f <= 5000) chroma[(((Math.round(12 * Math.log2(f / 440)) + 9) % 12) + 12) % 12]! += Math.sqrt(p);
    }
  }
  let best = { mode: 'major' as 'major' | 'minor', r: -Infinity };
  for (let key = 0; key < 12; key++) {
    const rot = (prof: number[]) => prof.map((_, i) => prof[(i - key + 12) % 12]!);
    const rMaj = pearson(chroma, rot(MAJOR));
    const rMin = pearson(chroma, rot(MINOR));
    if (rMaj > best.r) best = { mode: 'major', r: rMaj };
    if (rMin > best.r) best = { mode: 'minor', r: rMin };
  }
  return { brightness: total ? high / total : 0, mode: best.mode, modeStrength: Number.isFinite(best.r) ? best.r : 0, chroma };
}

export function analyse(pcm: Float32Array, rate = RATE): Measured {
  const { brightness, mode, modeStrength } = spectrum(pcm, rate);
  const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  const l = loudness(pcm);
  return { energy: round(l.energy, 1), dynamics: round(l.dynamics, 1), tempo: round(tempoOf(pcm, rate), 1), brightness: round(brightness, 3), mode, modeStrength: round(modeStrength, 3) };
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
export function moodScores(m: Measured): Record<Mood, number> {
  const loud = clamp((m.energy + 32) / 18);
  const quiet = 1 - loud;
  const fast = clamp((m.tempo - 90) / 50);
  const slow = 1 - fast;
  const bright = clamp((m.brightness - 0.02) / 0.15);
  const dark = 1 - bright;
  const dyn = clamp((m.dynamics - 6) / 14);
  const key = clamp((m.modeStrength - 0.3) / 0.5); // How clear the key is
  const major = m.mode === 'major' ? key : 0;
  const minor = m.mode === 'minor' ? key : 0;
  const pulse = m.tempo >= 90 && m.tempo <= 130 ? 1 : clamp(1 - Math.min(Math.abs(m.tempo - 90), Math.abs(m.tempo - 130)) / 30);
  const midSlow = m.tempo >= 70 && m.tempo <= 110 ? 1 : clamp(1 - Math.min(Math.abs(m.tempo - 70), Math.abs(m.tempo - 110)) / 30);
  const upbeat = clamp((m.tempo - 90) / 30);
  return {
    action: 0.4 * fast + 0.35 * loud + 0.25 * bright,
    tense: 0.35 * minor + 0.25 * pulse + 0.2 * dark + 0.2 * loud,
    sad: 0.4 * minor + 0.35 * slow + 0.25 * quiet,
    romantic: 0.35 * major + 0.25 * midSlow + 0.2 * quiet + 0.2 * (1 - dyn),
    happy: 0.4 * major + 0.3 * upbeat + 0.3 * bright,
    calm: 0.4 * quiet + 0.3 * (1 - dyn) + 0.3 * slow,
    mysterious: 0.3 * minor + 0.25 * quiet + 0.25 * dark + 0.2 * (1 - key),
  };
}

export function moodsFor(m: Measured): Mood[] {
  const ranked = (Object.entries(moodScores(m)) as [Mood, number][]).sort((a, b) => b[1] - a[1]);
  const [first, second] = ranked;
  return second && second[1] >= 0.8 * first![1] ? [first![0], second[0]] : [first![0]];
}

export function decodePcm(file: string, start: number, sec: number): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-ss', start.toFixed(2), '-t', String(sec), '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let err = '';
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.stderr.on('data', (c: Buffer) => (err = (err + c.toString()).slice(-500)));
    child.on('error', reject);
    child.on('close', (code) => {
      const buf = Buffer.concat(chunks);
      if (code !== 0 || buf.length < 4 * RATE) return reject(new Error(`could not decode ${path.basename(file)}${err ? `: ${err.trim()}` : ''}`));
      const out = new Float32Array(Math.floor(buf.length / 4));
      for (let i = 0; i < out.length; i++) out[i] = buf.readFloatLE(i * 4);
      resolve(out);
    });
  });
}

export async function measureTrack(file: string): Promise<Measured> {
  const duration = await probeDuration(file);
  const start = duration >= MEASURE_SEC + SKIP_SEC ? SKIP_SEC : 0;
  return analyse(await decodePcm(file, start, MEASURE_SEC));
}

export interface MoodEntry {
  moods: Mood[];
  by: 'app' | 'owner';
  measured?: Measured;
  error?: string;
  size: number;
  mtime: number;
  at: string;
}
export type MoodFile = Record<string, MoodEntry>;
export const moodsFile = (dir = MUSIC_DIR) => path.join(dir, 'moods.json');

export function loadMoods(dir = MUSIC_DIR): MoodFile {
  try {
    const raw = JSON.parse(fs.readFileSync(moodsFile(dir), 'utf8')) as Record<string, Partial<MoodEntry>>;
    const out: MoodFile = {};
    for (const [name, e] of Object.entries(raw)) {
      if (Array.isArray(e?.moods) && e.moods.every(isMood) && e.moods.length <= 2 && (e.by === 'app' || e.by === 'owner') && typeof e.size === 'number' && typeof e.mtime === 'number') out[name] = e as MoodEntry;
    }
    return out;
  } catch {
    return {};
  }
}

// Measures every track that has no entry or whose file changed (size or mtime), one at a time. Entries of files that
// are gone are dropped from the json (the files themselves are never touched). An user's tags stay while the file is
// the same.
export async function refreshMoods(dir = MUSIC_DIR, measure: (file: string) => Promise<Measured> = measureTrack): Promise<{ moods: MoodFile; measured: number }> {
  const old = loadMoods(dir);
  const next: MoodFile = {};
  let measured = 0;
  for (const name of listMusic(dir)) {
    const st = fs.statSync(path.join(dir, name));
    const e = old[name];
    if (e && e.size === st.size && e.mtime === Math.round(st.mtimeMs)) {
      next[name] = e;
      continue;
    }
    measured++;
    const base = { by: 'app' as const, size: st.size, mtime: Math.round(st.mtimeMs), at: new Date().toISOString() };
    try {
      const m = await measure(path.join(dir, name));
      next[name] = { ...base, moods: moodsFor(m), measured: m };
    } catch (err) {
      next[name] = { ...base, moods: [], error: (err as Error).message.slice(0, 300) };
    }
  }
  if (measured || Object.keys(old).length !== Object.keys(next).length) await writeJsonAtomic(moodsFile(dir), next);
  return { moods: next, measured };
}

export async function setOwnerMoods(name: unknown, moods: unknown, dir = MUSIC_DIR): Promise<MoodFile> {
  if (typeof name !== 'string' || !listMusic(dir).includes(name)) throw new Error('file: not a track in app/music/');
  if (!Array.isArray(moods) || moods.length < 1 || moods.length > 2 || !moods.every(isMood) || new Set(moods).size !== moods.length) throw new Error(`moods: one or two of ${MOODS.join(', ')}`);
  const all = loadMoods(dir);
  const st = fs.statSync(path.join(dir, name));
  all[name] = { ...(all[name] ?? {}), moods: moods as Mood[], by: 'owner', size: st.size, mtime: Math.round(st.mtimeMs), at: new Date().toISOString() };
  await writeJsonAtomic(moodsFile(dir), all);
  return all;
}

export const publicMoods = (m: MoodFile): Record<string, { moods: Mood[]; by: 'app' | 'owner'; error?: string }> =>
  Object.fromEntries(Object.entries(m).map(([k, e]) => [k, { moods: e.moods, by: e.by, ...(e.error ? { error: e.error } : {}) }]));
