import fs from 'node:fs';
import path from 'node:path';
import { acquireLock } from '../core/lock.js';
import { run } from '../core/proc.js';
import { jobDir, patchEpisode, readProgress } from '../core/progress.js';
import { runEpisode } from './runner.js';
import { recordTiming, since } from '../core/timings.js';
import { evenLoudness } from '../media/loudness.js';
import { addBed, addMusic, addSceneMusic, type Bed } from '../music/music.js';
import { bedMode, isAutoMusic, partAudio, targetOf } from './options.js';
import { readPartSound } from './partSound.js';
import { planMusic } from '../music/musicPlan.js';
import { fetchForMoods, RENDER_FETCH_BUDGET_MS } from '../music/fetchMusic.js';
import type { Mood } from '../music/moods.js';
import { readCues, thaiLines } from '../translate/review.js';
import type { Options } from './options.js';
import type { Episode } from '../core/progress.js';
import { probeDuration } from '../media/ffprobe.js';
import { lookOf } from './subtitles.js';
import { partNumber } from '../library/covers.js';
import { linkEpisode } from '../library/library.js';
import { makeFinishedPart, partFiles } from './finishedPart.js';
import { dropDubNote, noteDub, takeReusedDub } from './reuse.js';
import { readAudit, trimReport } from './syncAudit.js';
import { cliffhangerCopy } from '../library/cliffhanger.js';
import { savedKey } from '../core/keys.js';
import { writeTextAtomic, swapFile } from '../core/atomic.js';
import { bedOf, bedSource, findPauses, prepareBed, type BedSource, type MusicAfterCuts } from './pauses.js';
import { lengthAfterEdits, mergePauses, readEdit, type PartEdit } from './partEdit.js';

export type EpisodeResult =
  | { ok: true; output: string; missingClips: number }
  | { ok: true; review: true }
  | { ok: false; error: string; interrupted?: true; heard?: string };

export interface ProcessOptions {
  holdsLock?: boolean;
  jobsDir?: string;
  libraryDir?: string;
  musicDir?: string;
  fetch?: typeof fetch;
}

// A Subtitles only part stopped after Translate. It waits for the check when a line has Thai or Chinese letters (the
// runner stops for those even with the check off) or the check is on and not yet approved; otherwise it is burned.
export const subtitlesOnlyNext = (o: Options, ep: Pick<Episode, 'reviewed'>, thai: readonly number[]): 'review' | 'burn' =>
  thai.length > 0 || (o.translation.review && !ep.reviewed) ? 'review' : 'burn';

export async function processEpisode(videoId: string, epId: string, opts: ProcessOptions = {}): Promise<EpisodeResult> {
  const release = opts.holdsLock ? () => {} : acquireLock();
  try {
    return await processLocked(videoId, epId, opts.jobsDir, opts.libraryDir, opts);
  } finally {
    release();
  }
}

async function processLocked(videoId: string, epId: string, jobsDir?: string, libraryDir?: string, opts: Pick<ProcessOptions, 'musicDir' | 'fetch'> = {}): Promise<EpisodeResult> {
  const p = await readProgress(videoId, jobsDir);
  if (!p) throw new Error(`no such job: ${videoId}`);
  const dir = jobDir(videoId, jobsDir);

  const fail = async (error: string, heard?: string): Promise<EpisodeResult> => {
    await patchEpisode(videoId, epId, { status: 'failed', stage: undefined, error, ...(heard ? { heard } : {}) }, jobsDir);
    return { ok: false, error, ...(heard ? { heard } : {}) };
  };

  const target = targetOf(p.options);
  const workOf = path.join(dir, 'work', epId);
  const kept = takeReusedDub(workOf, target);
  const ran = kept ? { ok: true as const, ...kept } : await runEpisode(videoId, epId, jobsDir);
  if (!ran.ok && ran.interrupted) return ran;
  if (!ran.ok) return fail(ran.error, ran.heard);
  if (!kept && 'output' in ran) noteDub(workOf, ran.output, ran.missingClips, target);
  const ep = p.episodes.find((e) => e.id === epId);
  const off = !!p.options.voice.off;
  let r: { output: string; targetSrt: string; missingClips: number };
  if ('review' in ran) {
    const read = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
    const source = path.join(path.dirname(ran.targetSrt), `${p.options.recognition.sourceLanguage}.srt`);
    if (!off || !ep?.file || subtitlesOnlyNext(p.options, ep, thaiLines(readCues(read(ran.targetSrt), read(source)))) === 'review') {
      await patchEpisode(videoId, epId, { status: 'review', stage: undefined, error: undefined }, jobsDir);
      return { ok: true, review: true };
    }
    r = { output: path.join(dir, ep.file), targetSrt: ran.targetSrt, missingClips: 0 };
  } else r = ran;

  const rel = `out/${epId}/${epId}.mp4`;
  const outFile = path.join(dir, rel);
  const outDir = path.dirname(outFile);
  const files = partFiles(path.dirname(dir), videoId, epId, target);
  const finished = makeFinishedPart(opts.musicDir ? { musicDir: opts.musicDir } : {});
  const timed = (stage: string, t0: number) => recordTiming(videoId, { ep: epId, stage, sec: since(t0), videoSec: ep ? ep.end - ep.start : 0 }, jobsDir);
  let t0 = Date.now();
  const dubbedFile = r.output;
  let soundFile: string | null = null;
  const { audio: partAudioSet, loop } = partAudio(p.options.audio, readPartSound(dir, epId, p.options.audio, !!p.options.voice.off));
  const music = partAudioSet.music;
  const voice = path.join(path.dirname(r.output), `${target}.m4a`); // The Khmer voice with gaps: keys the music's dip
  let pauses: PartEdit | null = null;
  const pauseMode = p.options.audio.cutPauses ? 'cut' : p.options.audio.speedPauses ? 'speed' : null;
  if (pauseMode && !off) {
    try {
      const length = Math.round((await probeDuration(r.output)) * 1000);
      const { cuts, speeds } = await findPauses(voice, length, pauseMode);
      if (cuts.length || speeds.length) pauses = { lineCount: readCues(fs.readFileSync(r.targetSrt, 'utf8'), '').length, length, lines: {}, cuts, ...(speeds.length ? { speeds } : {}), saved: new Date().toISOString() };
      const shorter = ((length - lengthAfterEdits(length, cuts, speeds)) / 1000).toFixed(1);
      console.log(`pauses ${epId}: ${pauseMode === 'cut' ? `${cuts.length} cut` : `${speeds.length} sped up`}, ${shorter} s shorter`);
    } catch (e) {
      return fail((e as Error).message);
    }
  }
  let bedSrc: BedSource | null = null;
  let bed: Bed | undefined;
  if (bedMode(p.options.audio) && !off) {
    await patchEpisode(videoId, epId, { status: 'running', stage: 'music' }, jobsDir);
    try {
      const lengthSec = await probeDuration(r.output);
      await prepareBed(workOf, outDir, lengthSec);
      bedSrc = bedSource(outDir, partAudioSet.backgroundVolume);
      if (!bedSrc) throw new Error('background: bg.m4a or zh-speech.json is missing after it was made');
      if (!pauses) bed = await bedOf(bedSrc, voice, lengthSec);
    } catch (e) {
      return fail((e as Error).message);
    }
  }
  let laid: MusicAfterCuts | null = null;
  if (music || bed) {
    await patchEpisode(videoId, epId, { status: 'running', stage: 'music' }, jobsDir);
    try {
      if (!music) soundFile = await addBed(r.output, bed!, 'sound');
      else {
        if (isAutoMusic(music)) {
          const workDir = path.dirname(r.output);
          const read = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
          const [km, zh] = [read(r.targetSrt), read(path.join(workDir, `${p.options.recognition.sourceLanguage}.srt`))];
          const log = (line: string) => console.log(line);
          const net = opts.fetch ? { fetch: opts.fetch } : {};
          const dirs = opts.musicDir ? { musicDir: opts.musicDir } : {};
          const fill = async (missing: Mood[]) => {
            const got = await fetchForMoods(missing, { ...(opts.musicDir ? { dir: opts.musicDir } : {}), ...net, budgetMs: RENDER_FETCH_BUDGET_MS, log });
            for (const reason of got.failed) log(`WARNING music: ${reason}`);
          };
          const plan = await planMusic(
            { key: savedKey('deepseek'), ...net },
            { jobDir: dir, epId, cues: readCues(km, zh), linesText: km + zh, durationSec: await probeDuration(r.output), ...dirs, log, ...(music.fetch ? { fill } : {}) },
          );
          console.log(`music ${epId}: ${plan.sections.map((s) => `${s.start.toFixed(0)}s ${s.mood} (${s.file})`).join(', ')}`);
          laid = { sections: plan.sections, volume: music.volume };
        } else {
          laid = { file: music.file, volume: music.volume, ...(loop ? {} : { loop: false as const }) };
        }
        if (!pauses) {
          soundFile = 'sections' in laid
            ? await addSceneMusic(r.output, laid.sections, laid.volume, voice, opts.musicDir, 'sound', bed)
            : await addMusic(r.output, laid.file, laid.volume, voice, opts.musicDir, 'sound', laid.loop !== false, bed);
        }
      }
    } catch (e) {
      return fail((e as Error).message);
    }
    timed('music', t0);
    t0 = Date.now();
  }
  if (p.options.audio.loudness && !pauses) {
    await patchEpisode(videoId, epId, { status: 'running', stage: 'loudness' }, jobsDir);
    try {
      soundFile = await evenLoudness(soundFile ?? dubbedFile, 'sound');
    } catch (e) {
      return fail((e as Error).message);
    }
    timed('loudness', t0);
  }
  await patchEpisode(videoId, epId, { status: 'running', stage: 'burn' }, jobsDir);
  t0 = Date.now();
  let burnSaved: Promise<unknown> = Promise.resolve();
  let burnAt = 0;
  const burnProgress = (done: number) => {
    if (Date.now() - burnAt < 2000) return;
    burnAt = Date.now();
    burnSaved = burnSaved.then(() => patchEpisode(videoId, epId, { detail: `Burned ${Math.round(done * 100)}%` }, jobsDir)).catch(() => {});
  };
  try {
    const look = lookOf(p.options, partNumber(epId));
    const make = { src: dubbedFile, sound: soundFile, srt: r.targetSrt, look, loud: !!p.options.audio.loudness, bed: bedSrc, onProgress: burnProgress };
    if (pauses) {
      fs.mkdirSync(outDir, { recursive: true });
      const editFile = path.join(outDir, 'edit.json');
      const edit = mergePauses(fs.existsSync(editFile) ? readEdit(fs.readFileSync(editFile, 'utf8')) : null, pauses);
      await writeTextAtomic(editFile, `${JSON.stringify(edit, null, 2)}\n`);
      await finished.make(files, { ...make, edit, picture: 'burn', after: { laid, voice } });
    } else await finished.make(files, { ...make, edit: null, picture: p.options.subtitles.burn ? 'burn' : 'hide', after: null });
  } catch (e) {
    await burnSaved; // A late "Burned N%" write must not land on top of the failure
    return fail(`burn: ${(e as Error).message}`);
  }
  timed('burn', t0);

  await burnSaved;
  await patchEpisode(videoId, epId, { stage: 'copy', detail: undefined }, jobsDir);
  t0 = Date.now();
  try {
    const workDir = off ? path.dirname(r.targetSrt) : path.dirname(r.output);
    const copies = [[`${target}.srt`, `${target}.srt`], [`${p.options.recognition.sourceLanguage}.srt`, 'source.srt'], ...(off ? [] : [[`${target}.m4a`, `${target}.m4a`]])];
    for (const [from, to] of copies) fs.copyFileSync(path.join(workDir, from!), path.join(outDir, to!));
    const voiceWav = path.join(workDir, 'voice-only.wav');
    if (fs.existsSync(voiceWav)) {
      const part = path.join(outDir, 'voice-only.part.m4a');
      const enc = await run('ffmpeg', ['-y', '-nostats', '-hide_banner', '-i', voiceWav, '-vn', '-c:a', 'aac', '-b:a', '192k', part]);
      if (enc.code === 0) {
        await swapFile(part, path.join(outDir, 'voice-only.m4a'));
        fs.rmSync(voiceWav, { force: true });
      } else fs.rmSync(part, { force: true });
    }
    // Optional (the runner's audit may have failed): kept with the finished part, because "Free space" trashes work/.
    // voices-report.json: lines per voice gender (auto voices), for the movie report's one-gender warning.
    for (const f of ['sync-report.json', 'voices-report.json']) {
      if (fs.existsSync(path.join(workDir, f))) fs.copyFileSync(path.join(workDir, f), path.join(outDir, f));
      else fs.rmSync(path.join(outDir, f), { force: true }); // An older run's report must not describe this one
    }
  } catch (e) {
    return fail(`copy: ${(e as Error).message}`);
  }
  timed('copy', t0);

  if (!fs.existsSync(outFile)) return fail(`burn: ${rel} is missing after the burn step`);
  fs.rmSync(path.join(outDir, `${epId}_full.mp4`), { force: true });
  fs.rmSync(path.join(outDir, `${target}_full.srt`), { force: true });

  // Cliffhanger switch: every part but the last ends on DeepSeek's pick; the full video stays as <ep>_full.mp4. The
  // part is already good without it, so a failure here is a note on the row, never a failed part.
  let cliffNote: string | undefined;
  if (p.options.episodes.cliffhanger && epId !== p.episodes[p.episodes.length - 1]?.id) {
    await patchEpisode(videoId, epId, { stage: 'cliffhanger' }, jobsDir);
    t0 = Date.now();
    try {
      const c = await cliffhangerCopy({ key: savedKey('deepseek') }, { video: outFile, km: path.join(outDir, `${target}.srt`), source: path.join(outDir, 'source.srt'), epId });
      await swapFile(outFile, path.join(outDir, `${epId}_full.mp4`));
      await swapFile(path.join(outDir, c.file), outFile);
      // The primary subtitle must match the trimmed video; the full-length one stays beside the full video.
      await swapFile(path.join(outDir, `${target}.srt`), path.join(outDir, `${target}_full.srt`));
      await swapFile(path.join(outDir, `${target}_cliffhanger.srt`), path.join(outDir, `${target}.srt`));
      const reportFile = path.join(outDir, 'sync-report.json');
      if (fs.existsSync(reportFile)) {
        try {
          fs.writeFileSync(reportFile, JSON.stringify(trimReport(JSON.parse(fs.readFileSync(reportFile, 'utf8')), c.n, c.cutAt), null, 2));
        } catch (e) {
          fs.rmSync(reportFile, { force: true });
          console.error(`sync report not trimmed: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      cliffNote = `Cliffhanger skipped: ${(e as Error).message}`;
    }
    timed('cliffhanger', t0);
  }
  const dubbed = path.relative(dir, dubbedFile);
  const dubbedSound = soundFile ? path.relative(dir, soundFile) : undefined;
  const audit = readAudit(outDir);
  if (cliffNote) Object.assign(audit, { audit: [cliffNote, audit.audit].filter(Boolean).join(' · '), auditSevere: audit.auditSevere ?? 0 });
  await patchEpisode(videoId, epId, { status: 'done', stage: undefined, error: undefined, output: rel, missingClips: r.missingClips, dubbed, dubbedSound, ...audit }, jobsDir);
  dropDubNote(workOf);
  // The library copy is a convenience: a failure there is reported but never undoes "done" (backfill repairs it).
  await linkEpisode(videoId, epId, jobsDir, libraryDir).catch((e: Error) => console.error(`library: ${e.message}`));
  return { ok: true, output: rel, missingClips: r.missingClips };
}
