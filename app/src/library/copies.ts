import fs from 'node:fs';
import path from 'node:path';
import { writeTextAtomic } from '../core/atomic.js';
import { downloadName, linkEpisode } from './library.js';
import { filterVoice, voiceOnlyCopy } from '../music/music.js';
import { partAudio, targetOf } from '../render/options.js';
import { editSrt } from '../render/partEdit.js';
import { readPartSound } from '../render/partSound.js';
import { oneAtATime } from '../core/proc.js';
import type { Progress } from '../core/progress.js';
import { editFilters, type speedUp } from '../render/subtitles.js';

export interface CopyDeps {
  jobsDir: string;
  libraryDir: string;
  makeSpeedCopy: typeof speedUp;
  finishedLines: (videoId: string, ep: string) => Promise<{ km: string }>;
  timingOfPart: (videoId: string, ep: string) => Promise<{ cuts: Parameters<typeof editFilters>[0]; speeds: Parameters<typeof editFilters>[1] }>;
  uncutLength: (out: string, ep: string, srt: string) => Promise<number>;
}

export function makeCopies({ jobsDir, libraryDir, makeSpeedCopy, finishedLines, timingOfPart, uncutLength }: CopyDeps) {
  const making = new Map<string, Promise<void>>();
  const copyDone = new Map<string, number>();
  const renderNext = oneAtATime();

  // One make per key at a time: a second call while it runs gets the same promise (two clicks share one render).
  function shared(key: string, start: () => Promise<unknown>): Promise<void> {
    if (!making.has(key)) making.set(key, start().then(() => {}).finally(() => making.delete(key)));
    return making.get(key)!;
  }

  function speedCopy(id: string, ep: string, speed: string): Promise<void> {
    const out = path.join(jobsDir, id, 'out', ep);
    const file = path.join(out, `${ep}_${speed}x.mp4`);
    const normal = path.join(out, `${ep}.mp4`);
    if (fs.existsSync(file)) return Promise.resolve();
    if (!fs.existsSync(normal)) return Promise.reject(new Error(`${ep} is not finished`));
    const make = () => (fs.existsSync(file) ? Promise.resolve() : makeSpeedCopy(normal, file, Number(speed), (d) => copyDone.set(file, d)));
    // A library problem never blocks the download.
    const linked = () => linkEpisode(id, ep, jobsDir, libraryDir).then(() => {}, (e: Error) => console.error(`library: ${e.message}`));
    return shared(file, () => renderNext(make).then(linked).finally(() => copyDone.delete(file)));
  }

  function keptCopy(file: string, newerThan: string, make: () => Promise<void>): Promise<void> {
    const fresh = () => fs.existsSync(file) && fs.statSync(file).mtimeMs >= fs.statSync(newerThan).mtimeMs;
    if (fresh()) return Promise.resolve();
    return shared(file, () => renderNext(() => (fresh() ? Promise.resolve() : make())));
  }

  async function downloadFile(p: Progress, ep: string, what: 'video' | 'voice' | 'srt', speed: string, music: boolean): Promise<{ file: string; name: string }> {
    const out = path.join(jobsDir, p.videoId, 'out', ep);
    const normal = path.join(out, `${ep}.mp4`);
    const n = Number(speed);
    const made = partAudio(p.options.audio, readPartSound(path.join(jobsDir, p.videoId), ep, p.options.audio, !!p.options.voice.off)).audio.music;
    const withMusic = music || !made;
    const tags = [n !== 1 && `${n}x`, what === 'video' && !withMusic && 'no music'].filter(Boolean);
    const base = downloadName(p, ep, null).replace(/\.mp4$/, '') + (tags.length ? ` (${tags.join(', ')})` : '');
    if (what === 'srt') {
      const file = path.join(out, `${ep}_srt_${speed}x.srt`);
      const text = await fs.promises.readFile((await finishedLines(p.videoId, ep)).km, 'utf8');
      await writeTextAtomic(file, editSrt(text, [], n === 1 ? [] : [{ start: 0, end: Number.MAX_SAFE_INTEGER, speed: n }]));
      return { file, name: `${base}.${targetOf(p.options)}.srt` };
    }
    const video = n === 1 ? normal : path.join(out, `${ep}_${speed}x.mp4`);
    if (what === 'video') {
      if (n !== 1) await speedCopy(p.videoId, ep, speed);
      if (withMusic) return { file: video, name: `${base}.mp4` };
    }
    const voiceIn = path.join(out, 'voice-only.m4a');
    if (!fs.existsSync(voiceIn)) throw Object.assign(new Error('This part has no music-free voice track; render it again'), { status: 409 });
    const { cuts, speeds } = await timingOfPart(p.videoId, ep);
    const edits = cuts.length || speeds.length ? editFilters(cuts, speeds, await uncutLength(out, ep, path.join(out, `${targetOf(p.options)}.srt`)))!.audio : '';
    const filter = [edits, n !== 1 && `atempo=${n}`].filter(Boolean).join(',');
    const voice = filter ? path.join(out, `${ep}_voice_${speed}x.m4a`) : voiceIn;
    if (filter) await keptCopy(voice, normal, () => filterVoice(voiceIn, filter, voice));
    if (what === 'voice') return { file: voice, name: `${base}.voice.m4a` };
    const quiet = path.join(out, `${ep}_nomusic_${speed}x.mp4`);
    await keptCopy(quiet, video, () => voiceOnlyCopy(video, voice, quiet));
    return { file: quiet, name: `${base}.mp4` };
  }

  return { making, copyDone, renderNext, shared, speedCopy, downloadFile };
}
