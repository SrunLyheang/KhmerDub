// The Khmer voice's long pauses become the part editor's cuts, and the music is laid on the part after those cuts, so
// it plays on without skips. The cuts sit in out/epNN/edit.json as if the user had made them: the editor shows them
// and any one can be undone there. or, instead of cut, each pause is sped up (the editor's speeds, so what happens on
// screen in it is still seen. Same stretches, same edit.json, same music-after-the-edit order.
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../core/proc.js';
import { addBed, addMusic, addSceneMusic, BED_GAP_SEC, mergeSpeech, type Bed, type Span } from '../music/music.js';
import { evenLoudness } from '../media/loudness.js';
import { afterEdits, checkCuts, checkSpeeds, lengthAfterEdits, MIN_CUT_MS, type Cut, type Speed } from './partEdit.js';
import { editFilters } from './subtitles.js';
import { swapFile } from '../core/atomic.js';

export const MIN_PAUSE_MS = 800;
export const BREATH_MS = 250; // Kept at each end of a cut pause, so lines never touch
const SILENCE_DB = -40;
const MAX_CUTS = 200;

// Pure: silencedetect's stderr as [start, end] ms. A silence still open at the end of the file runs to lengthMs.
export function parseSilences(stderr: string, lengthMs: number): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let open: number | null = null;
  for (const m of stderr.matchAll(/silence_(start|end): (-?[\d.]+(?:e[-+]?\d+)?)/g)) {
    const t = Math.max(0, Math.round(Number(m[2]) * 1000));
    if (m[1] === 'start') open = t;
    else if (open !== null) {
      out.push({ start: open, end: Math.min(t, lengthMs) });
      open = null;
    }
  }
  if (open !== null && open < lengthMs) out.push({ start: open, end: lengthMs });
  return out;
}

// Pure: every pause of at least MIN_PAUSE_MS, less BREATH_MS at each end (so never the part's first or last
// BREATH_MS). The longest MAX_CUTS when there are more; none when they would leave too little (checkCuts). Passes
// checkCuts.
export function pauseCuts(silences: readonly { start: number; end: number }[], lengthMs: number): Cut[] {
  const cuts = silences
    .filter((s) => s.end - s.start >= MIN_PAUSE_MS)
    .map((s) => ({ start: Math.max(s.start, 0) + BREATH_MS, end: Math.min(s.end, lengthMs) - BREATH_MS }))
    .filter((c) => c.end - c.start >= MIN_CUT_MS)
    .sort((a, b) => b.end - b.start - (a.end - a.start))
    .slice(0, MAX_CUTS)
    .sort((a, b) => a.start - b.start);
  try {
    return checkCuts(cuts, lengthMs);
  } catch {
    return [];
  }
}

export const SPEED_TARGET_MS = 1000;
export const MAX_PAUSE_SPEED = 4;
export const MIN_PAUSE_SPEED = 1.25;

// Pure: the same stretches pauseCuts would cut, each sped up so it plays in about SPEED_TARGET_MS, at most
// MAX_PAUSE_SPEED; those that would play slower than MIN_PAUSE_SPEED are left out. The longest MAX_CUTS. Passes
// checkSpeeds.
export function pauseSpeeds(silences: readonly { start: number; end: number }[], lengthMs: number): Speed[] {
  const speeds = silences
    .filter((s) => s.end - s.start >= MIN_PAUSE_MS)
    .map((s) => ({ start: Math.max(s.start, 0) + BREATH_MS, end: Math.min(s.end, lengthMs) - BREATH_MS }))
    .filter((x) => x.end - x.start >= MIN_CUT_MS)
    .map((x) => ({ ...x, speed: Math.min(MAX_PAUSE_SPEED, Math.round(((x.end - x.start) / SPEED_TARGET_MS) * 100) / 100) }))
    .filter((x) => x.speed >= MIN_PAUSE_SPEED)
    .sort((a, b) => b.end - b.start - (a.end - a.start))
    .slice(0, MAX_CUTS)
    .sort((a, b) => a.start - b.start);
  return checkSpeeds(speeds, lengthMs);
}

export async function findPauses(voice: string, lengthMs: number, mode: 'cut' | 'speed'): Promise<{ cuts: Cut[]; speeds: Speed[] }> {
  const err: string[] = [];
  const { code, stderrTail } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', voice, '-af', `silencedetect=n=${SILENCE_DB}dB:d=${MIN_PAUSE_MS / 1000}`, '-f', 'null', '-'], { onStderrLine: (l) => err.push(l) });
  if (code !== 0) throw new Error(`pauses: ffmpeg failed (exit ${code}): ${stderrTail.slice(-3).join(' | ')}`);
  const silences = parseSilences(err.join('\n'), lengthMs);
  return mode === 'cut' ? { cuts: pauseCuts(silences, lengthMs), speeds: [] } : { cuts: [], speeds: pauseSpeeds(silences, lengthMs) };
}

export const BED_FILE = 'bg.m4a';
export const ZH_SPEECH_FILE = 'zh-speech.json';
const ZH_SILENCE_DB = SILENCE_DB;

// Pure: the stretches between silences (seconds), i.e. where someone speaks.
export function speechBetween(silences: readonly { start: number; end: number }[], lengthMs: number): Span[] {
  const out: Span[] = [];
  let at = 0;
  for (const s of silences) {
    if (s.start > at) out.push({ start: at / 1000, end: s.start / 1000 });
    at = Math.max(at, s.end);
  }
  if (at < lengthMs) out.push({ start: at / 1000, end: lengthMs / 1000 });
  return out;
}

export async function findSpeech(file: string, lengthSec: number, db = SILENCE_DB): Promise<Span[]> {
  const err: string[] = [];
  const { code, stderrTail } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', `silencedetect=n=${db}dB:d=${BED_GAP_SEC}`, '-f', 'null', '-'], { onStderrLine: (l) => err.push(l) });
  if (code !== 0) throw new Error(`background: finding speech in ${path.basename(file)} failed (exit ${code}): ${stderrTail.slice(-3).join(' | ')}`);
  const lengthMs = Math.round(lengthSec * 1000);
  return speechBetween(parseSilences(err.join('\n'), lengthMs), lengthMs);
}

// Pure: zh-speech.json read back; null when it is not a list of [start, end] seconds.
export function parseZhSpeech(text: string): Span[] | null {
  try {
    const j: unknown = JSON.parse(text);
    if (!Array.isArray(j)) return null;
    const out: Span[] = [];
    for (const x of j) {
      if (!Array.isArray(x) || x.length !== 2 || !x.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0) || x[1] < x[0]) return null;
      out.push({ start: x[0], end: x[1] });
    }
    return out;
  } catch {
    return null;
  }
}

const newer = (a: string, b: string) => fs.existsSync(a) && fs.statSync(a).mtimeMs >= fs.statSync(b).mtimeMs;

// After a dub in bed mode: out/<ep>/bg.m4a from work/<ep>/instrument.wav and zh-speech.json from work/<ep>/vocal.wav
// (pyVideoTrans copies both there after separating). Made again only when missing or older than their source. the
// user asked for the background, so a missing track or a failed encode fails the part.
export async function prepareBed(workDir: string, outDir: string, lengthSec: number): Promise<void> {
  const [instrument, vocal] = [path.join(workDir, 'instrument.wav'), path.join(workDir, 'vocal.wav')];
  for (const f of [instrument, vocal]) if (!fs.existsSync(f)) throw new Error(`background: ${path.basename(f)} is missing after the vocal separation: render the part again`);
  fs.mkdirSync(outDir, { recursive: true });
  const bg = path.join(outDir, BED_FILE);
  if (!newer(bg, instrument)) {
    const part = path.join(outDir, 'bg.part.m4a');
    const { code, stderrTail } = await run('ffmpeg', ['-y', '-nostats', '-hide_banner', '-i', instrument, '-vn', '-ac', '2', '-c:a', 'aac', '-b:a', '192k', part]);
    if (code !== 0) {
      fs.rmSync(part, { force: true });
      throw new Error(`background: encoding bg.m4a failed (exit ${code}): ${stderrTail.slice(-3).join(' | ')}`);
    }
    await swapFile(part, bg);
  }
  const zh = path.join(outDir, ZH_SPEECH_FILE);
  if (!newer(zh, vocal)) {
    const speech = await findSpeech(vocal, lengthSec, ZH_SILENCE_DB);
    fs.writeFileSync(zh, JSON.stringify(speech.map((x) => [Number(x.start.toFixed(3)), Number(x.end.toFixed(3))])));
  }
}

export interface BedSource { file: string; zh: Span[]; level: number }
export function bedSource(outDir: string, level: number): BedSource | null {
  const file = path.join(outDir, BED_FILE);
  const zhFile = path.join(outDir, ZH_SPEECH_FILE);
  if (!fs.existsSync(file) || !fs.existsSync(zhFile)) return null;
  const zh = parseZhSpeech(fs.readFileSync(zhFile, 'utf8'));
  if (!zh) throw new Error(`background: ${ZH_SPEECH_FILE} is damaged: render the part again`);
  return { file, zh, level };
}

export async function bedOf(src: BedSource, voice: string, lengthSec: number): Promise<Bed> {
  return { file: src.file, speech: mergeSpeech(await findSpeech(voice, lengthSec), src.zh), level: src.level };
}

export type MusicAfterCuts = { file: string; volume: number; loop?: false } | { sections: { file: string; start: number; end: number }[]; volume: number };
export interface Timeline { cuts: readonly Cut[]; speeds?: readonly Speed[]; length: number }

// The music (and loudness) on a burned part whose pauses were cut, in place: `video` is replaced by the result. The
// ducking key is `voice` moved through the same cuts and speeds; the AI's scene sections (seconds on the uncut part)
// are moved onto the edited part the same way. Nothing to do without music, bed and loudness. `bed` (the film's
// background) goes through the same cuts and speeds as the voice; the Khmer speech is found on the moved voice and
// the Chinese speech is moved like the scene sections.
export async function musicAfterCuts(video: string, voice: string, t: Timeline, music: MusicAfterCuts | null, loud: boolean, musicDir?: string, bed?: BedSource | null): Promise<void> {
  if (!music && !loud && !bed) return;
  const made: string[] = [];
  let mixed = video;
  try {
    if (music || bed) {
      const f = editFilters(t.cuts, t.speeds ?? [], t.length);
      const cutTrack = async (src: string, suffix: string): Promise<string> => {
        const out = `${video.replace(/\.mp4$/i, '')}.${suffix}.m4a`;
        made.push(out);
        const { code, stderrTail } = await run('ffmpeg', ['-y', '-nostats', '-hide_banner', '-i', src, '-vn', ...(f ? ['-af', f.audio] : []), '-c:a', 'aac', '-b:a', '192k', out]);
        if (code !== 0) throw new Error(`music: cutting the ${suffix} track failed (exit ${code}): ${stderrTail.slice(-3).join(' | ')}`);
        return out;
      };
      const key = await cutTrack(voice, 'voice-cut');
      const moved = (s: number) => afterEdits(s * 1000, t.cuts, t.speeds) / 1000;
      let laidBed: Bed | undefined;
      if (bed) {
        const lengthSec = lengthAfterEdits(t.length, t.cuts, t.speeds ?? []) / 1000;
        const zh = bed.zh.map((s) => ({ start: moved(s.start), end: moved(s.end) }));
        laidBed = { file: await cutTrack(bed.file, 'bg-cut'), speech: mergeSpeech(await findSpeech(key, lengthSec), zh), level: bed.level };
      }
      mixed = !music ? await addBed(video, laidBed!)
        : 'sections' in music
          ? await addSceneMusic(video, music.sections.map((s) => ({ ...s, start: moved(s.start), end: moved(s.end) })).filter((s) => s.end > s.start), music.volume, key, musicDir, 'video', laidBed)
          : await addMusic(video, music.file, music.volume, key, musicDir, 'video', music.loop !== false, laidBed);
      made.push(mixed, `${mixed.replace(/\.mp4$/i, '')}.json`);
    }
    await swapFile(loud ? await evenLoudness(mixed) : mixed, video);
  } finally {
    for (const f of made) fs.rmSync(f, { force: true });
  }
}
