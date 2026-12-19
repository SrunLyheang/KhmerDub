import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { GLOSSARY_FILE, KM_STYLE_FILE, KM_STYLE_ZH_FILE } from '../core/config.js';
import { bedMode, targetOf, type Options, type TargetLanguage } from './options.js';
import { jobDir, readProgress, writeProgress, type Episode, type Progress } from '../core/progress.js';

// Which finished stages of an earlier render a new render of the same movie can keep. Each key holds everything its
// stage reads, chained to the stage before, so changing an early setting redoes every later stage.
export const STAGES = ['split', 'recognize', 'translate', 'dub', 'burn'] as const;
export type Stage = (typeof STAGES)[number];
export interface Hashes {
  glossary: string;
  style: string;
  dub?: string;
}
const DUB_VERSION = '4';

const md5 = (s: string) => crypto.createHash('md5').update(s).digest('hex');
const fileHash = (f: string) => (fs.existsSync(f) ? md5(fs.readFileSync(f, 'utf8')) : '');
export const currentHashes = (): Hashes => ({ glossary: fileHash(GLOSSARY_FILE), style: fileHash(KM_STYLE_FILE) + fileHash(KM_STYLE_ZH_FILE), dub: DUB_VERSION });
export const UNKNOWN_HASHES: Hashes = { glossary: '?', style: '?', dub: '?' };

export function stageKeys(o: Options, h: Hashes): Record<Exclude<Stage, 'burn'>, string> {
  const split = md5(JSON.stringify([o.audio.separateVocals, ...(o.audio.separateVocals && o.audio.hqSeparation ? ['hq'] : [])]));
  const recognize = md5(JSON.stringify([split, o.recognition, o.speakers]));
  // The target language is part of the key only when it is not Khmer, so a Khmer render's key is what it always was.
  const target = targetOf(o);
  const translate = md5(JSON.stringify([recognize, o.translation.engine, h.glossary, h.style, ...(target === 'km' ? [] : [target])]));
  // Music, loudness and the subtitles all work on the dubbed video afterwards, so they are not part of any key.
  // steady voice places the clips differently; in the key only when on, so older keys stay what they were. cutPauses
  // and speedPauses only change the burn, like the music. in bed mode the background is not in the dub, so its level
  // is not in the key ('bed' instead): a level change only re-mixes, and a dub from before (background baked into
  // km.m4a) is never reused under it. Outside bed mode, as before.
  const dub = md5(JSON.stringify([translate, o.voice, o.audio.ttsSpeedup, o.audio.slowVideo, ...(bedMode(o.audio) ? ['bed'] : [o.audio.backgroundVolume]), h.dub, ...(o.audio.timing ? [o.audio.timing] : [])]));
  return { split, recognize, translate, dub };
}

export interface ReusePlan {
  sameParts: boolean;
  stages: { stage: Stage; reused: boolean }[];
}

export function reusePlan(from: Options, to: Options, toH: Hashes = currentHashes(), fromH: Hashes = toH): ReusePlan {
  const sameParts = isDeepStrictEqual(from.episodes, to.episodes);
  const a = stageKeys(from, fromH);
  const b = stageKeys(to, toH);
  return { sameParts, stages: STAGES.map((stage) => ({ stage, reused: sameParts && stage !== 'burn' && a[stage] === b[stage] })) };
}

// Big media are hard links (no extra disk); text is copied, because a line fix writes it in place.
function bring(from: string, to: string): boolean {
  if (!fs.existsSync(from) || fs.existsSync(to)) return false;
  if (/\.(wav|mp4|m4a)$/.test(from)) {
    try {
      fs.linkSync(from, to);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    }
  }
  fs.copyFileSync(from, to);
  return true;
}

function rawDubbed(workDir: string): string | null {
  const mp4s = fs.readdirSync(workDir).filter((f) => f.endsWith('.mp4') && !/\.(music|even)\.mp4$/.test(f) && !f.includes('.part'));
  return mp4s.length === 1 ? mp4s[0]! : null;
}

const samePart = (a: Episode, b: Episode) => a.id === b.id && Math.abs(a.start - b.start) < 0.05 && Math.abs(a.end - b.end) < 0.05;

export async function seedWork(videoId: string, jobsDir?: string, h?: Hashes): Promise<string[]> {
  const p = await readProgress(videoId, jobsDir);
  if (!p?.seedFrom) return [];
  const src = await readProgress(p.seedFrom, jobsDir).catch(() => null);
  const { seedFrom: _gone, ...rest } = p;
  const kept = new Set<Stage>();
  if (src) {
    const want = new Set(reusePlan(src.options, p.options, h ?? p.hashes ?? currentHashes(), h ?? src.hashes ?? UNKNOWN_HASHES).stages.filter((s) => s.reused).map((s) => s.stage));
    for (const ep of p.episodes) {
      const old = src.episodes.find((e) => samePart(e, ep));
      const from = path.join(jobDir(src.videoId, jobsDir), 'work', ep.id);
      if (!old || old.status !== 'done' || !fs.existsSync(from)) continue;
      const to = path.join(jobDir(videoId, jobsDir), 'work', ep.id);
      fs.mkdirSync(to, { recursive: true });
      const got = new Set<Stage>();
      if (want.has('split')) {
        const moved = ['vocal.wav', 'instrument.wav'].map((f) => bring(path.join(from, f), path.join(to, f)));
        if (moved.some(Boolean)) got.add('split');
      }
      if (want.has('recognize')) {
        const srts = fs.readdirSync(from).filter((f) => f.endsWith('.srt') && f !== `${targetOf(src.options)}.srt`);
        const moved = [...srts, 'speaker.json', 'scene_cuts.json'].map((f) => bring(path.join(from, f), path.join(to, f)));
        for (const f of srts) bring(path.join(from, f.replace(/\.srt$/, '.fixed')), path.join(to, f.replace(/\.srt$/, '.fixed')));
        if (srts.length > 0 && moved.some(Boolean)) got.add('recognize');
      }
      // The translate key includes the target, so when it is reused both renders have the same one.
      const target = targetOf(p.options);
      if (want.has('translate') && got.has('recognize') && bring(path.join(from, `${target}.srt`), path.join(to, `${target}.srt`))) got.add('translate');
      if (got.has('translate')) bring(path.join(from, 'genders.json'), path.join(to, 'genders.json'));
      const raw = rawDubbed(from);
      const mtime = (f: string) => (fs.existsSync(f) ? fs.statSync(f).mtimeMs : Infinity);
      const dubFresh = mtime(path.join(from, `${target}.srt`)) <= mtime(path.join(from, `${target}.m4a`));
      if (want.has('dub') && got.has('translate') && !p.options.translation.review && raw && dubFresh) {
        const both = [bring(path.join(from, raw), path.join(to, raw)), bring(path.join(from, `${target}.m4a`), path.join(to, `${target}.m4a`))];
        if (both.every(Boolean)) {
          noteDub(to, raw, old.missingClips ?? 0, target);
          got.add('dub');
        }
      }
      for (const s of got) kept.add(s);
    }
  }
  const stages = STAGES.filter((s) => kept.has(s));
  const next: Progress = stages.length > 0 && src ? { ...rest, reuse: { from: src.title, stages } } : rest;
  await writeProgress(next, jobsDir);
  return stages;
}

// The runner's finished dub is noted too (processEpisode), so a burn that fails or is stopped does not dub the part
// again on Resume. The note is dropped when the part is done; Make again moves it away with work/<ep>. `srt` is the
// hash of <target>.srt the dub was made from: a line changed afterwards makes the dub stale.
export function noteDub(workDir: string, output: string, missingClips: number, target: TargetLanguage = 'km'): void {
  const srt = fileHash(path.join(workDir, `${target}.srt`));
  fs.writeFileSync(path.join(workDir, 'reuse-dub.json'), JSON.stringify({ output: path.basename(output), missingClips, srt }));
}
export const dropDubNote = (workDir: string) => fs.rmSync(path.join(workDir, 'reuse-dub.json'), { force: true });

// The dub of this part came with the seed or from an earlier run that stopped after it: its pyVideoTrans result, or
// null when it must be made. Kept until dropDubNote, so every retry before the part is done finds it.
export function takeReusedDub(workDir: string, target: TargetLanguage = 'km'): { output: string; targetSrt: string; missingClips: number } | null {
  const note = path.join(workDir, 'reuse-dub.json');
  if (!fs.existsSync(note)) return null;
  let parsed: { output?: unknown; missingClips?: unknown; srt?: unknown };
  try {
    parsed = JSON.parse(fs.readFileSync(note, 'utf8'));
  } catch {
    fs.rmSync(note, { force: true });
    return null;
  }
  const { output, missingClips } = parsed;
  const srt = path.join(workDir, `${target}.srt`);
  const stale = !fs.existsSync(srt) || (parsed.srt !== undefined && parsed.srt !== fileHash(srt));
  if (typeof output !== 'string' || typeof missingClips !== 'number' || stale || !fs.existsSync(path.join(workDir, output))) {
    fs.rmSync(note, { force: true });
    return null;
  }
  return { output: path.join(workDir, output), targetSrt: srt, missingClips };
}
