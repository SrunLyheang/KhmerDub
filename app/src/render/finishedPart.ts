import fs from 'node:fs';
import path from 'node:path';
import { swapFile, writeTextAtomic } from '../core/atomic.js';
import { mergeTrimmed, trimVideo } from '../library/cliffhanger.js';
import { probeDuration } from '../media/ffprobe.js';
import { filterVoice, muxSound, voiceOnlyCopy, withSoundFile } from '../music/music.js';
import { readPlan } from '../music/musicPlan.js';
import { bedMode, isAutoMusic, partAudio } from './options.js';
import { burnedKey, foldSpeeds, isStale, lengthAfterEdits, readEdit, type EditMusic, type PartEdit } from './partEdit.js';
import { readPartSound } from './partSound.js';
import { bedSource, musicAfterCuts, type BedSource, type MusicAfterCuts } from './pauses.js';
import type { Progress } from '../core/progress.js';
import { readCues } from '../translate/review.js';
import { burn, editFilters, hideOnly, type Look } from './subtitles.js';

export interface PartFiles {
  job: string;
  out: string;
  video: string;
  full: string;
  srt: string;
  fullSrt: string;
  source: string;
  voice: string;
  voiceOnly: string;
  edit: string;
  burned: string; // Burned.json, the key of the picture at the last burn
}
export function partFiles(jobsDir: string, videoId: string, epId: string, target: string): PartFiles {
  const job = path.join(jobsDir, videoId);
  const out = path.join(job, 'out', epId);
  const at = (f: string) => path.join(out, f);
  return {
    job, out, video: at(`${epId}.mp4`), full: at(`${epId}_full.mp4`), srt: at(`${target}.srt`), fullSrt: at(`${target}_full.srt`),
    source: at('source.srt'), voice: at(`${target}.m4a`), voiceOnly: at('voice-only.m4a'), edit: at('edit.json'), burned: at('burned.json'),
  };
}

export async function readPartEdit(files: Pick<PartFiles, 'edit' | 'srt'>): Promise<PartEdit | null> {
  if (!fs.existsSync(files.edit) || !fs.existsSync(files.srt)) return null;
  const edit = readEdit(await fs.promises.readFile(files.edit, 'utf8'));
  if (!edit || isStale(edit, readCues(await fs.promises.readFile(files.srt, 'utf8'), '').length)) return null;
  return edit.partSpeed && edit.length !== undefined ? { ...edit, speeds: foldSpeeds(edit.cuts ?? [], edit.speeds ?? [], edit.partSpeed, edit.length) } : edit;
}

// The part's bed (bg.m4a + zh-speech.json) at its background level (sound.json over the movie's), only for a movie in
// bed mode, so a part made before or with the flat mix never gets a second background.
export function partBed(files: Pick<PartFiles, 'job' | 'out'>, p: Progress, epId: string): BedSource | null {
  if (!bedMode(p.options.audio) || p.options.voice.off) return null;
  return bedSource(files.out, partAudio(p.options.audio, readPartSound(files.job, epId, p.options.audio, false)).audio.backgroundVolume);
}

export function laidMusic(job: string, p: Progress, epId: string): MusicAfterCuts | null {
  const { audio, loop } = partAudio(p.options.audio, readPartSound(job, epId, p.options.audio, !!p.options.voice.off));
  const m = audio.music;
  if (!m) return null;
  if (!isAutoMusic(m)) return { file: m.file, volume: m.volume, ...(loop ? {} : { loop: false as const }) };
  const plan = readPlan(job, epId);
  return plan ? { sections: plan.sections, volume: m.volume } : null;
}

export interface FinishedPartSteps {
  burn: (videoIn: string, srtFile: string, videoOut: string, look: Look, edit?: PartEdit | null, onProgress?: (done: number) => void) => Promise<unknown>;
  hideOnly: (videoIn: string, videoOut: string, look: Look, onProgress?: (done: number) => void) => Promise<void>;
  trim: (src: string, out: string, endSec: number) => Promise<void>;
  musicAfterCuts: typeof musicAfterCuts;
  filterVoice: typeof filterVoice;
  voiceOnlyCopy: typeof voiceOnlyCopy;
  muxSound: typeof muxSound;
  swapFile: typeof swapFile;
  probe: (file: string) => Promise<number>;
}

export interface Recipe {
  src: string;
  sound: string | null;
  srt: string;
  look: Look;
  edit: PartEdit | null;
  picture: 'burn' | 'hide';
  trimAt?: number;
  after: null | { editor: EditMusic } | { laid: MusicAfterCuts | null; voice: string };
  loud: boolean;
  bed: BedSource | null;
  onProgress?: (done: number) => void;
}

export interface Reburn {
  p: Progress;
  epId: string;
  dubbed: string;
  sound: string | null;
  look: Look;
}

export interface Prepared extends Reburn {
  edit: PartEdit | null;
  key: string; // Burned.json's key for this picture
  fast: boolean;
  bed: BedSource | null;
}

export function makeFinishedPart(deps: Partial<FinishedPartSteps> & { musicDir?: string } = {}) {
  const steps: FinishedPartSteps = { burn, hideOnly, trim: trimVideo, musicAfterCuts, filterVoice, voiceOnlyCopy, muxSound, swapFile, probe: probeDuration, ...deps };
  const { musicDir } = deps;
  const ms = async (file: string) => Math.round((await steps.probe(file)) * 1000);

  async function soundOnly(files: PartFiles, edit: PartEdit, m: EditMusic, loud: boolean, bed: BedSource | null): Promise<void> {
    if (!fs.existsSync(files.voiceOnly)) throw Object.assign(new Error('This part has no music-free voice track, so its music cannot be changed: render it again'), { status: 409 });
    const t = { cuts: edit.cuts ?? [], speeds: edit.speeds ?? [], length: edit.length ?? (await ms(files.video)) };
    const moved = path.join(files.out, 'editor-voice.m4a');
    const quiet = path.join(files.out, 'editor-voice.mp4');
    try {
      await steps.filterVoice(files.voiceOnly, [editFilters(t.cuts, t.speeds, t.length)?.audio, `volume=${m.voice ?? 1}`].filter(Boolean).join(','), moved);
      await steps.voiceOnlyCopy(files.video, moved, quiet);
      await steps.musicAfterCuts(quiet, files.voiceOnly, t, m.file ? { file: m.file, volume: m.volume } : null, loud, musicDir, bed);
      await steps.swapFile(quiet, files.video);
    } finally {
      for (const f of [moved, quiet]) fs.rmSync(f, { force: true });
    }
  }

  async function make(files: PartFiles, r: Recipe): Promise<void> {
    // With music or loudness the burn reads a temporary join of the picture and its sound (streams copied), removed
    // afterwards, so work/<ep> never keeps a second copy of the picture. ".part" keeps it out of findDubbed.
    const src = r.sound ? withSoundFile(r.src) : r.src;
    try {
      if (r.sound) await steps.muxSound(r.src, r.sound, src);
      const into = r.trimAt !== undefined ? files.full : files.video;
      if (r.picture === 'burn') await steps.burn(src, r.srt, into, r.look, r.edit, r.onProgress);
      else await steps.hideOnly(src, into, r.look, r.onProgress);
      if (r.trimAt !== undefined) await steps.trim(files.full, files.video, r.trimAt);
      if (r.after && 'editor' in r.after) await soundOnly(files, r.edit!, r.after.editor, r.loud, r.bed);
      else if (r.after) {
        const t = { cuts: r.edit?.cuts ?? [], speeds: r.edit?.speeds ?? [], length: r.edit?.length ?? (await ms(r.src)) };
        await steps.musicAfterCuts(files.video, r.after.voice, t, r.after.laid, r.loud, musicDir, r.bed);
      }
    } finally {
      if (r.sound) fs.rmSync(src, { force: true });
    }
  }

  async function prepare(files: PartFiles, b: Reburn): Promise<Prepared> {
    const edit = await readPartEdit(files);
    const key = burnedKey(edit, fs.existsSync(files.srt) ? await fs.promises.readFile(files.srt, 'utf8') : '', b.look);
    const fast = !!edit?.music && b.p.options.subtitles.burn && !fs.existsSync(files.full) && fs.existsSync(files.burned) && fs.existsSync(files.video)
      && fs.readFileSync(files.burned, 'utf8') === JSON.stringify({ key }) && fs.statSync(files.video).mtimeMs <= fs.statSync(files.burned).mtimeMs;
    return { ...b, edit, key, fast, bed: partBed(files, b.p, b.epId) };
  }

  async function reburn(files: PartFiles, prep: Prepared): Promise<{ soundOnly: boolean }> {
    const { p, dubbed, sound, look, edit, key, fast, bed } = prep;
    const loud = !!p.options.audio.loudness;
    if (fast) {
      await soundOnly(files, edit!, edit!.music!, loud, bed);
      await writeTextAtomic(files.burned, JSON.stringify({ key }));
      return { soundOnly: true };
    }
    if (!p.options.subtitles.burn) {
      if (fs.existsSync(files.fullSrt) && fs.existsSync(files.srt)) await writeTextAtomic(files.fullSrt, mergeTrimmed(await fs.promises.readFile(files.fullSrt, 'utf8'), await fs.promises.readFile(files.srt, 'utf8')));
      return { soundOnly: false };
    }
    const base = { src: dubbed, sound, look, picture: 'burn' as const, loud, bed };
    if (fs.existsSync(files.full) && fs.existsSync(files.fullSrt)) {
      const trimAt = edit?.length !== undefined ? lengthAfterEdits(edit.length, edit.cuts ?? [], edit.speeds ?? []) / 1000 : await steps.probe(files.video);
      const merged = mergeTrimmed(await fs.promises.readFile(files.fullSrt, 'utf8'), await fs.promises.readFile(files.srt, 'utf8'));
      await writeTextAtomic(files.fullSrt, merged);
      await make(files, { ...base, srt: files.fullSrt, edit: edit && { ...edit, lineCount: readCues(merged, '').length }, trimAt, after: edit?.music ? { editor: edit.music } : null });
    } else {
      const afterCuts = !!(p.options.audio.cutPauses || p.options.audio.speedPauses) && !/\.(music|even)\.mp4$/.test(dubbed) && !sound;
      const after = edit?.music ? { editor: edit.music } : afterCuts ? { laid: laidMusic(files.job, p, prep.epId), voice: files.voiceOnly } : null;
      await make(files, { ...base, srt: files.srt, edit, after });
    }
    await writeTextAtomic(files.burned, JSON.stringify({ key }));
    return { soundOnly: false };
  }

  return { make, prepare, reburn, soundOnly };
}
export type FinishedPart = ReturnType<typeof makeFinishedPart>;
