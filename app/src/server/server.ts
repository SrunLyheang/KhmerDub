import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { JOBS_DIR, LOGO_FILE, MUSIC_DIR, ROOT } from '../core/config.js';
import { readJson, writeFileAtomic, writeJsonAtomic, swapFile } from '../core/atomic.js';
import { collect, reconcile, setFixed, type Issue, type Store, type VoicesRaw } from '../translate/issues.js';
import { lockHolder } from '../core/lock.js';
import { bandToCrop, checkPartSound, defaultOptions, partAudio, defaultsFor, EPISODE_PRESETS, loadSettings, MY_VOICE, saveSettings, targetOf, validateOptions, type Crop, type Options } from '../render/options.js';
import { assertVideoId, jobDir, patchEpisode, readProgress, resetStale, type Progress } from '../core/progress.js';
import { readPartSound, writePartSound } from '../render/partSound.js';
import { oneAtATime, run, stopTree } from '../core/proc.js';
import type { ChildProcess } from 'node:child_process';
import { download, downloadOriginal, fetchSiteCover, loadLine, SITE_COVER, type LoadProgress } from '../source/ytdlp.js';
import { parseVideoUrl } from '../source/sources.js';
import { saveUpload, UploadError } from '../source/upload.js';
import { readTimings, stageRates, stageSums, timeLeft, type StageRates, type StageSums } from '../core/timings.js';
import { findPicture } from '../media/cropdetect.js';
import { TEMPLATE_IDS, type TemplateId } from '../render/templates.js';
import { burn, lookOf, plainFrame, previewFrame, SAMPLE_LOOKS, sampleAss, sampleFrame, speedUp, type Look, type SampleLook } from '../render/subtitles.js';
import { findText } from '../media/findtext.js';
import { measureBlurStrength } from '../media/blurstrength.js';
import { currentHashes, reusePlan, UNKNOWN_HASHES } from '../render/reuse.js';
import { createRerun, diskUsage, downloadName, findDubbed, freeBytes, fullName, history, joinParts, linkEpisode, listJobs, moveToTrash, parseSpeed, safeFolderName, setPosted, speedCopyFiles, thumbnail, trashSpeedCopies, trashWorkFiles } from '../library/library.js';
import { checkMovieText, deletePreset, ENGINE_MODELS, LOGO_CORNERS, loadPresets, modelFile, FX_FLAGS, savePreset, validateCrop, validateFx, validateHide, validateStrength, TEXT_SIZES, type Engine, type LogoCorner, type TextSize } from '../render/options.js';
import { loadUiSettings, makeNotifier, saveUiSettings, validateProxy, type Notifier } from './notify.js';
import { openCommand, PRESETS_FILE, TRASH_DIR, UI_SETTINGS_FILE } from '../core/config.js';
import { KEYS_FILE, publicKeys, removeKey, saveKey, savedKey, testKey } from '../core/keys.js';
import { makeZernio, PLATFORMS, PublishError, type Platform, type Zernio } from '../posting/zernio.js';
import { FULL, makePosting } from '../posting/posting.js';
import { checkedYoutubeText, makeSchedule } from '../posting/schedule.js';
import { makeFinishedPart, partFiles, readPartEdit } from '../render/finishedPart.js';
import type { Answer, ScheduleRoutes } from '../posting/scheduleApi.js';
import { makeInsights } from '../posting/insights.js';
import { makeSocialReadings } from '../posting/socialReadings.js';
import { board as analyticsBoard, localDay, postsFrom, postsPage } from '../posting/analytics.js';
import { makeAdvisor } from '../posting/advisor.js';
import { CAPTIONS_FILE, DEFAULT_CAPTIONS, isFull, makeCaptions, readOriginalTitle, saveOriginalTitle, youtubeFullText } from '../posting/captions.js';
import { makeAgent } from '../posting/agent.js';
import { makeAgentNotes } from '../posting/agentNotes.js';
import { CoverError, coverPaths, makeCovers, MAX_BYTES as COVER_MAX_BYTES, partNumber } from '../library/covers.js';
import { isCoverStyle, makeCoverPrompt, readStory } from '../library/coverPrompt.js';
import { GLOSSARY_FILE, LIBRARY_DIR, PYVT_DIR, styleFileFor } from '../core/config.js';
import { ENGINES, retranslateLine, viaGoogle, type TranslateEngine } from '../translate/retranslate.js';
import { cliffhangerCopy, trimVideo } from '../library/cliffhanger.js';
import { shortCopy } from '../library/shortCut.js';
import { editClip, handClip, makeClips, parseClipRequest, readClipSet } from '../library/clips.js';
import { isMood, MOODS, publicMoods, refreshMoods, setOwnerMoods, type MoodFile } from '../music/moods.js';
import { readPlan } from '../music/musicPlan.js';
import { fetchForMoods, loadDownloaded } from '../music/fetchMusic.js';
import { badRange, cutVideo } from '../library/trim.js';
import { probeDuration } from '../media/ffprobe.js';
import { freeTracks, isMusicName, listMusic, musicLabels } from '../music/music.js';
import { writeTextAtomic } from '../core/atomic.js';
import { makeCopies } from '../library/copies.js';
import { makeMovies, type JobHandle } from './movies.js';

export type { JobHandle };
import { attachment, isVideoId, serveFile, TYPES } from './httpfiles.js';
import { writeProgress } from '../core/progress.js';
import { addTerm, applyEdits, checkGenders, checkGlossary, readCues, thaiLines } from '../translate/review.js';
import { addLinks, dropStarted, isStarted, loadSaved, removeLink, saveSaved, type SavedLink } from '../source/saved.js';
import { checkCuts, checkLineEdits, checkMusic, checkPartSpeed, checkSpeeds, checkSplits, checkTexts, editSrt, foldSpeeds, isStale, lengthAfterEdits, MIN_LEFT_MS, readEdit, stripPlan, type PartEdit } from '../render/partEdit.js';
import { stripImage } from '../render/editorStrip.js';
import { guessWords, hasSavedClip, parseCut, prepareClip, saveClip, voiceLang, voiceState, VOICE_DIR, VoiceError, pendingFiles, savedFiles, type Guess } from '../translate/voice.js';

const APP_DIR = path.join(ROOT, 'app');
const WEB_DIST = path.join(APP_DIR, 'dist', 'web');
const CLI = path.join(APP_DIR, 'src', 'cli.ts');
const LOGO_MAX_BYTES = 5_000_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Part 1 is made and checked before the rest. A movie in one part ("Keep in one part", or a file kept as one) has no
// rest, so it never stops for that check, whoever asks: start, start-loaded and upload all route through here.
const checksPart1 = (asked: boolean, options: Options, episodes: readonly unknown[] = []) => asked && !options.episodes.onePart && episodes.length !== 1;

export interface ServerDeps {
  jobsDir?: string;
  musicDir?: string; // Tests pass a temp folder instead of app/music/
  spawnJob?: (args: string[]) => JobHandle;
  lockHolder?: () => number | null;
  // Tests pass temp folders and a fake, so they never touch the real library, Trash or Finder.
  libraryDir?: string;
  trashDir?: string;
  openFolder?: (dir: string) => void;
  speedUp?: (videoIn: string, videoOut: string, speed: number, onProgress?: (done: number) => void) => Promise<void>;
  presetsFile?: string;
  settingsFile?: string;
  uiSettingsFile?: string;
  notifySend?: (script: string) => Promise<number>;
  notifyPlatform?: NodeJS.Platform; // Tests: the Mac's notifier on any system (Windows has none,
  keysFile?: string;
  captionsFile?: string;
  fetch?: typeof fetch; // The key test; tests pass a fake
  glossaryFile?: string;
  burn?: (videoIn: string, srtFile: string, videoOut: string, look: Look, edit?: PartEdit | null) => Promise<unknown>;
  probeDuration?: (file: string) => Promise<number>;
  trim?: (src: string, out: string, endSec: number) => Promise<void>;
  findText?: typeof findText;
  blurStrength?: typeof measureBlurStrength;
  sample?: typeof sampleFrame;
  download?: (url: string, options?: Options, onProgress?: (p: LoadProgress) => void, signal?: AbortSignal) => Promise<unknown>;
  grab?: (url: string, onProgress?: (p: LoadProgress) => void) => Promise<string>;
  modelsDir?: string;
  webDir?: string;
  zernio?: Zernio;
  postCheckMs?: number;
  // `serve --resume-queue` (the Windows auto-start). After a restart the queue goes on by itself instead of waiting
  // paused for the user; the interrupted job continues from its last finished part.
  resumeQueue?: boolean;
  voiceDir?: string; // The user's voice clip folder; tests pass a temp folder instead of app/voice/
  logoFile?: string; // Tests pass a temp file instead of app/logo.png
  guessWords?: Guess;
}

export interface Snapshot {
  running: boolean;
  videoId: string | null;
  progress: Progress | null;
  message?: string;
  startedAt?: number;
  load?: LoadProgress & { videoId: string };
  queue: { paused: boolean; items: Record<string, unknown>[] };
}

// New options from the page: checked as validateOptions does, and the music track must be in app/music/ now, so a
// missing one is refused at the start, not after the dub. (validateOptions also loads saved jobs and settings, where
// a track deleted since must not break the load.) "My voice (cloned)" needs a saved clip, so a dub with it is refused
// here, not minutes later in the runner.
function checkedOptions(raw: unknown, voiceDir = VOICE_DIR): Options {
  const o = validateOptions(raw);
  if (o.audio.music && 'file' in o.audio.music && !listMusic().includes(o.audio.music.file)) throw new Error(`options.audio.music.file: The music track "${o.audio.music.file}" is not in app/music/: add it there or pick another track (Look & sound → Sound).`);
  if (o.voice.role === MY_VOICE && !o.voice.off && !hasSavedClip('km', voiceDir)) throw new Error('options.voice.role: My voice (cloned) has no saved clip yet: upload one under Voice → Your voice, or pick another voice.');
  return o;
}

function realSpawn(args: string[]): JobHandle {
  let child: ChildProcess | undefined;
  const tail: string[] = [];
  const keep = (l: string) => {
    tail.push(l);
    if (tail.length > 40) tail.shift();
  };
  const h = { kill: (sig: NodeJS.Signals) => void (child && stopTree(child, sig)) } as JobHandle; // On Windows the whole tree, GPU freed
  h.done = run(process.execPath, ['--import', 'tsx', CLI, ...args], {
    cwd: APP_DIR,
    onSpawn: (c) => (child = c),
    onStdoutLine: (l) => {
      const p = loadLine(l);
      if (p) h.load = p;
      else keep(l);
    },
    onStderrLine: keep,
  }).then(({ code }) => ({ code, tail }));
  return h;
}

export interface App {
  server: http.Server;
  stop(): void;
  startBackground(): () => void; // The schedule's sender and the results refresher; `serve` only, never in tests
}

export function createApp(deps: ServerDeps = {}): App {
  const jobsDir = deps.jobsDir ?? JOBS_DIR;
  fs.mkdirSync(jobsDir, { recursive: true });
  const spawnJob = deps.spawnJob ?? realSpawn;
  const holder = deps.lockHolder ?? (() => lockHolder());
  const libraryDir = deps.libraryDir ?? LIBRARY_DIR;
  const trashDir = deps.trashDir ?? TRASH_DIR;
  const openFolder = deps.openFolder ?? ((dir: string) => void run(openCommand(process.platform), [dir])); // Explorer on Windows
  const makeSpeedCopy = deps.speedUp ?? speedUp;
  const presetsFile = deps.presetsFile ?? PRESETS_FILE;
  const savedFile = path.join(jobsDir, 'saved.json');
  const uiFile = deps.uiSettingsFile ?? UI_SETTINGS_FILE;
  const keysFile = deps.keysFile ?? KEYS_FILE;
  const glossaryFile = deps.glossaryFile ?? GLOSSARY_FILE;
  const burnFn = deps.burn ?? burn;
  const trimFn = deps.trim ?? trimVideo;
  const lengthOf = deps.probeDuration ?? probeDuration;
  const findTextFn = deps.findText ?? findText;
  const blurStrengthFn = deps.blurStrength ?? measureBlurStrength;
  const sampleFn = deps.sample ?? sampleFrame;
  let sampling: Promise<unknown> = Promise.resolve();
  let measuring: Promise<unknown> = Promise.resolve();
  const modelsDir = deps.modelsDir ?? path.join(PYVT_DIR, 'models');
  const musicDir = deps.musicDir ?? MUSIC_DIR;
  const finished = makeFinishedPart({ burn: burnFn, trim: trimFn, probe: lengthOf, musicDir });
  const filesOf = (p: Progress, epId: string) => partFiles(jobsDir, p.videoId, epId, targetOf(p.options));
  const voiceDir = deps.voiceDir ?? VOICE_DIR;
  const logoFile = deps.logoFile ?? LOGO_FILE;
  let voiceBusy = false;
  const webDir = deps.webDir ?? WEB_DIST;
  let findingText = false;
  const downloadFn = deps.download ?? download;
  const grabFn = deps.grab ?? downloadOriginal;
  let loading: string | null = null;
  let loadProgress: (LoadProgress & { videoId: string }) | null = null;
  // One Download only at a time (a second is refused), so this one slot always belongs to the running one.
  let grabProgress: (LoadProgress & { videoId: string }) | null = null;
  let loadDone: Promise<unknown> | null = null;
  let loadAbort: AbortController | null = null;
  const notify: Notifier = makeNotifier({ enabled: async () => (await loadUiSettings(uiFile)).notify, send: deps.notifySend, platform: deps.notifyPlatform });
  const zernio = deps.zernio ?? makeZernio(() => [savedKey('zernio', keysFile), savedKey('zernio2', keysFile)], deps.fetch);
  const covers = makeCovers({ jobsDir });
  const coverPrompt = makeCoverPrompt({ jobsDir, key: () => savedKey('deepseek', keysFile), ...(deps.fetch ? { fetch: deps.fetch } : {}) });
  const short = async (videoId: string, epId: string, maxSec: number, noMusicCopy?: string, first?: boolean): Promise<string> => {
    const { km, source } = await finishedLines(videoId, epId);
    const video = noMusicCopy ?? path.join(jobsDir, videoId, 'out', epId, `${epId}.mp4`);
    const r = await shortCopy({ key: savedKey('deepseek', keysFile), ...(deps.fetch ? { fetch: deps.fetch } : {}) }, { video, km, source, epId, maxSec, first, lane: (fn) => renderNext(fn) });
    console.log(`posting ${videoId} ${epId}: YouTube Short = lines ${r.from}-${r.to} (${r.start.toFixed(1)}-${r.end.toFixed(1)} s): ${r.reason}`);
    return r.file;
  };
  const posting = makePosting({ jobsDir, zernio, covers, short, ...(deps.postCheckMs ? { checkEveryMs: deps.postCheckMs } : {}) });
  const titleCache = new Map<string, string>();
  const captions = makeCaptions({ jobsDir, file: deps.captionsFile ?? CAPTIONS_FILE, key: () => savedKey('deepseek', keysFile), ...(deps.fetch ? { fetch: deps.fetch } : {}) });
  const plan = makeSchedule({ jobsDir, zernio, posting, captions });
  const readings = makeSocialReadings({ jobsDir, zernio });
  const insights = makeInsights({ readings });
  const advisor = makeAdvisor({ jobsDir, key: () => savedKey('deepseek', keysFile), ...(deps.fetch ? { fetch: deps.fetch } : {}) });
  const agentNotes = makeAgentNotes({ jobsDir, key: () => savedKey('deepseek', keysFile), ...(deps.fetch ? { fetch: deps.fetch } : {}) });
  const agent = makeAgent({ jobsDir, key: () => savedKey('deepseek', keysFile), ...(deps.fetch ? { fetch: deps.fetch } : {}), readings, insights, posting, notes: agentNotes });
  const agentView = () => ({ ok: true, turns: agent.turns().slice(-100), busy: agent.busy(), ready: !!savedKey('deepseek', keysFile) });
  // What the page needs to offer posting: is it set up, and which accounts a post can go to. Never throws.
  async function setup() {
    const view = { configured: zernio.configured(), accounts: [] as Awaited<ReturnType<Zernio['accounts']>>, error: null as string | null };
    if (!view.configured) return view;
    try {
      view.accounts = await zernio.accounts();
    } catch (e) {
      view.error = e instanceof PublishError ? e.message : 'Something went wrong. Try again.';
    }
    return view;
  }
  async function scheduleView(): Promise<Answer<'GET /api/schedule'>['body']> {
    const [s, p, parts, i, advice, adviceSkip] = await Promise.all([setup(), plan.view(), plan.parts(), insights.view(), advisor.last(), advisor.skipped()]);
    const ids = [...new Set([...parts.map((x) => x.videoId), ...p.posts.map((x) => x.videoId)])];
    const titles = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await captions.titles(id).catch(() => null)] as const)));
    return { ok: true, setup: s, plan: p, parts, insights: i, advice, adviceSkip, titles };
  }

  const movies = makeMovies({
    jobsDir, trashDir, libraryDir, spawnJob, holder, download: downloadFn, notify, plan,
    previewLoad: () => (loading ? { videoId: loading, done: loadDone } : null),
    reviewProblem: (p, epId) => reviewProblem(p, epId),
    ...(deps.resumeQueue ? { resumeQueue: true } : {}),
  });
  const isRunning = movies.isRunning;

  let rateCache: { at: number; rates: StageRates | undefined } = { at: 0, rates: undefined };
  function rates(): StageRates | undefined {
    if (Date.now() - rateCache.at < 60_000) return rateCache.rates;
    const sums: StageSums = { fresh: new Map(), cached: new Map() };
    for (const d of fs.existsSync(jobsDir) ? fs.readdirSync(jobsDir) : []) {
      try {
        stageSums(readTimings(d, jobsDir), sums);
      } catch {
      }
    }
    rateCache = { at: Date.now(), rates: stageRates(sums) };
    return rateCache.rates;
  }

  const pctOf = (p: LoadProgress | null): number | null => (p?.downloaded !== undefined && p.total ? Math.min(100, Math.floor((100 * p.downloaded) / p.total)) : null);

  async function queueView() {
    const r = rates();
    const queue = movies.queue();
    const current = movies.current();
    const fetching = movies.fetching();
    const items = await Promise.all(
      queue.items.map(async (it) => {
        const p = await readProgress(it.videoId, jobsDir).catch(() => null);
        const todo = p?.episodes.filter((e) => e.status !== 'done' && e.status !== 'cancelled') ?? [];
        const left = p?.testPart === 'waiting' || it.testPart ? todo.slice(0, 1) : todo;
        const one = p?.episodes.length === 1 && p.episodes[0]!.start === 0 && Math.abs(p.episodes[0]!.end - p.durationSec) < 0.5;
        const open = it.status === 'waiting' || it.status === 'running' || it.status === 'interrupted';
        const running = current?.running && current.videoId === it.videoId;
        const parts = !p ? [] : p.episodes.length > 0
          ? left.map((e) => ({ id: e.id, videoSec: e.end - e.start, running: !!running && e.status === 'running' }))
          : [{ id: '', videoSec: p.durationSec, running: false }];
        const lines = (() => { try { return readTimings(it.videoId, jobsDir); } catch { return []; } })();
        const est = r && parts.length > 0 ? timeLeft(r, lines, parts, current?.startedAt ?? Date.now()) : undefined;
        return {
          id: it.id, kind: it.kind, videoId: it.videoId, status: it.status, addedAt: it.addedAt,
          title: p?.title ?? it.url ?? it.videoId,
          ...(it.error ? { error: it.error } : {}),
          ...(it.held ? { held: true } : {}),
          ...(it.fetch ? { fetch: true } : {}),
          ...(fetching?.itemId === it.id ? { fetchPct: pctOf(fetching.progress) } : {}),
          ...(it.status === 'look' ? { url: it.url, options: it.options } : {}),
          ...(queue.nextId === it.id ? { next: true } : {}),
          ...(p ? { durationSec: p.durationSec, mode: one ? 'single' : 'cut' } : {}),
          ...(open && est ? { etaSec: est.sec, pct: Math.round(est.done * 100) } : {}),
        };
      }),
    );
    return { paused: queue.paused, items };
  }

  function latestJob(): string | null {
    let best: { id: string; t: number } | null = null;
    for (const d of fs.existsSync(jobsDir) ? fs.readdirSync(jobsDir, { withFileTypes: true }) : []) {
      if (!d.isDirectory()) continue;
      try {
        assertVideoId(d.name);
        const file = path.join(jobsDir, d.name, 'progress.json');
        const t = fs.statSync(file).mtimeMs;
        if (JSON.parse(fs.readFileSync(file, 'utf8')).loaded === true) continue;
        if (!best || t > best.t) best = { id: d.name, t };
      } catch {
      }
    }
    return best?.id ?? null;
  }

  async function snapshot(view?: string): Promise<Snapshot> {
    const running = isRunning();
    const current = movies.current();
    const videoId = view ?? (running ? current?.videoId : movies.focus()) ?? latestJob();
    let progress: Progress | null = null;
    let message = current?.message;
    if (videoId) {
      try {
        const p = await readProgress(videoId, jobsDir);
        progress = p && (running && (view === undefined || videoId === current?.videoId) ? p : resetStale(p));
      } catch (e) {
        message = (e as Error).message;
      }
    }
    const q = await queueView();
    const load = running && current?.running && videoId === current.videoId && !progress && current.job.load ? { videoId: current.videoId, ...current.job.load } : undefined;
    return { running, videoId, progress, queue: q, ...(message ? { message } : {}), ...(running && current?.running ? { startedAt: current.startedAt } : {}), ...(load ? { load } : {}) };
  }

  // Links saved for later. Every read drops the ones whose movie was started since, so the list never shows a movie
  // the Library already has. ponytail: read-modify-write with no lock; one user on one page, add one if that changes.
  async function savedView(change?: (list: SavedLink[]) => SavedLink[]): Promise<(SavedLink & { downloaded: boolean })[]> {
    const before = await loadSaved(savedFile);
    const list = dropStarted(change ? change(before) : before, (id) => isStarted(id, jobsDir));
    if (change || list.length !== before.length) await saveSaved(savedFile, list);
    // Downloaded = source.mp4 is there (only renamed from.part once complete). Worked out on each read, never stored.
    return list.map((s) => ({ ...s, downloaded: fs.existsSync(path.join(jobsDir, s.videoId, 'source.mp4')) }));
  }

  const scheduleRoutes: { [K in Exclude<keyof ScheduleRoutes, 'GET /api/schedule'>]: (b: Record<string, unknown>) => Promise<Answer<K>> } = {
    'POST /api/schedule/add': async (b) => {
      const added = await plan.add(b);
      return { status: 200, body: { ...(await scheduleView()), postId: added.id } };
    },
    'POST /api/schedule/change': async (b) => {
      await plan.change(b);
      return { status: 200, body: await scheduleView() };
    },
    'POST /api/schedule/remove': async (b) => {
      await plan.remove(b);
      return { status: 200, body: await scheduleView() };
    },
    'POST /api/schedule/confirm': async (b) => {
      const queued = await plan.confirm(b);
      return { status: 200, body: { ...(await scheduleView()), queued } };
    },
  };
  const JSON_ROUTES: Record<string, (body: Record<string, unknown>) => Promise<{ status: number; body: unknown }>> = {
    'POST /api/voice/save': async (b) => {
      const lang = voiceLang(b.lang);
      const r = await saveClip(lang, b.words, b.mine, voiceDir);
      console.log(`voice clip saved (${lang})`); // Never the words: they are the user's
      return { status: 200, body: { ok: true, ...r, ...(await voiceState(lang, voiceDir)) } };
    },
    'POST /api/reuse': async (b) => {
      const p = await jobOf(b);
      return { status: 200, body: { ok: true, ...reusePlan(p.options, checkedOptions(b.options, voiceDir), currentHashes(), p.hashes ?? UNKNOWN_HASHES) } };
    },
    'POST /api/saved/add': async (b) => {
      if (!Array.isArray(b.links) || !b.links.every((l) => typeof l === 'string')) throw new Error('links: must be a list of links');
      let skipped: unknown[] = [];
      const links = await savedView((list) => {
        const r = addLinks(list, b.links as string[], (id) => isStarted(id, jobsDir));
        skipped = r.skipped;
        return r.list;
      });
      return { status: 200, body: { ok: true, links, skipped } };
    },
    'POST /api/saved/remove': async (b) => {
      if (typeof b.videoId !== 'string') throw new Error('videoId: must be a string');
      return { status: 200, body: { ok: true, links: await savedView((list) => removeLink(list, b.videoId as string)) } };
    },
    'PUT /api/presets': async (b) => {
      await savePreset(b.name, b.options, b.replace === true, presetsFile);
      return { status: 200, body: { ok: true, presets: await loadPresets(presetsFile) } };
    },
    'DELETE /api/logo': async () => {
      fs.rmSync(logoFile, { force: true });
      return { status: 200, body: { ok: true } };
    },
    'DELETE /api/presets': async (b) => {
      await deletePreset(b.name, presetsFile);
      return { status: 200, body: { ok: true, presets: await loadPresets(presetsFile) } };
    },
    'POST /api/report/fixed': async (b) => {
      if (typeof b.key !== 'string' || typeof b.fixed !== 'boolean') throw new Error('need videoId, key and fixed (true or false)');
      const p = await jobOf(b);
      const file = path.join(jobsDir, p.videoId, 'issues.json');
      // Ponytail: read-modify-write with no lock; one user clicking one box at a time, add a lock if that ever
      // changes
      await writeJsonAtomic(file, setFixed(((await readJson(file)) ?? {}) as Store, b.key, b.fixed, new Date().toISOString()));
      return { status: 200, body: { ok: true } };
    },
    'POST /api/posted': async (b) => {
      if (typeof b.videoId !== 'string' || typeof b.ep !== 'string' || typeof b.posted !== 'boolean') throw new Error('need videoId, ep and posted (true or false)');
      if (b.platform !== undefined && !PLATFORMS.includes(b.platform as Platform)) throw new Error('platform must be facebook, tiktok or youtube');
      assertVideoId(b.videoId);
      return { status: 200, body: { ok: true, posted: await setPosted(b.videoId, b.ep, b.posted, jobsDir, new Date(), b.platform as Platform | undefined) } };
    },
    ...scheduleRoutes,
    'PUT /api/captions': async (b) => ({ status: 200, body: { ok: true, captions: await captions.saveSettings(b), defaults: DEFAULT_CAPTIONS } }),
    'POST /api/captions/render': async (b) => {
      if (typeof b.videoId !== 'string' || typeof b.ep !== 'string' || !(b.ep === 'full' || /^ep\d{2}$/.test(b.ep))) throw new Error('need videoId and ep');
      assertVideoId(b.videoId);
      const p = await readProgress(b.videoId, jobsDir);
      if (!p) throw Object.assign(new Error('no such movie'), { status: 404 });
      if (b.write === true) await captions.writeTitles(b.videoId);
      const c = await captions.platformCaptions(b.videoId, b.ep, p.title, typeof b.full === 'boolean' ? b.full : undefined);
      return { status: 200, body: { ok: true, ...c, caption: Object.values(c.captions)[0] ?? '' } };
    },
    'PUT /api/captions/part': async (b) => {
      if (typeof b.videoId !== 'string' || typeof b.ep !== 'string' || !(b.ep === 'full' || /^ep\d{2}$/.test(b.ep))) throw new Error('need videoId and ep');
      assertVideoId(b.videoId);
      const p = await readProgress(b.videoId, jobsDir);
      if (!p) throw Object.assign(new Error('no such movie'), { status: 404 });
      await captions.savePartTexts(b.videoId, b.ep, b.captions);
      return { status: 200, body: { ok: true, ...(await captions.platformCaptions(b.videoId, b.ep, p.title)) } };
    },
    'POST /api/captions/youtube-description': async (b) => {
      if (typeof b.videoId !== 'string' || typeof b.ep !== 'string' || !(b.ep === 'full' || /^ep\d{2}$/.test(b.ep))) throw new Error('need videoId and ep');
      assertVideoId(b.videoId);
      return { status: 200, body: { ok: true, description: await captions.youtubeDescription(b.videoId, b.ep) } };
    },
    'POST /api/post-full': async (b) => {
      const p = await jobOf(b);
      const t = (await captions.titles(p.videoId)) ?? { en: p.title, km: '' };
      const everywhere = b.all === true;
      const speed = b.speed === undefined || b.speed === '1' ? '1' : typeof b.speed === 'string' ? parseSpeed(b.speed) : null;
      if (!speed) throw new Error('speed must be like 1.25, between 0.5 and 2');
      let text = youtubeFullText(t, await captions.settings());
      if (b.caption !== undefined) text = checkedYoutubeText(b.caption);
      await posting.start(p.videoId, FULL, { accounts: null, at: null, tiktokDraft: everywhere, text, speed, everywhere, hold: b.ytDraft === true ? ['youtube'] : [] });
      return { status: 200, body: { ok: true } };
    },
    'POST /api/post/cancel': async (b) => {
      const p = await jobOf(b);
      if (typeof b.ep !== 'string') throw new Error('need ep');
      return { status: 200, body: { ok: true, cancelled: posting.cancel(p.videoId, b.ep) } };
    },
    'POST /api/post-full/view': async (b) => {
      const p = await jobOf(b);
      return { status: 200, body: { ok: true, posts: await posting.view(p.videoId, FULL), busy: posting.isPosting(p.videoId, FULL) } };
    },
    // A YouTube title shown with its English translation from Google (no key). Kept in memory per text.
    'POST /api/translate-title': async (b) => {
      if (typeof b.text !== 'string' || !b.text.trim() || b.text.length > 300) throw new Error('need text (1 to 300 characters)');
      let en = titleCache.get(b.text);
      if (en === undefined) {
        en = await viaGoogle(b.text, 'auto', [], deps.fetch, 'en');
        if (en) titleCache.set(b.text, en);
      }
      return { status: 200, body: { ok: true, en } };
    },
    'POST /api/titles/write': async (b) => {
      if (typeof b.videoId !== 'string') throw new Error('need videoId');
      assertVideoId(b.videoId);
      await captions.writeTitles(b.videoId, b.kind === 'youtube' ? 'youtube' : 'facebook');
      return { status: 200, body: await scheduleView() };
    },
    // The user's own mood tags for one track (1-2 moods); measuring never overwrites them while the file is the same.
    // downloads free music (CC0 / CC BY) for the moods asked, or for every mood with fewer than 2 safe-to-post
    // tracks; then the new files are measured. In the music line, so it never runs beside a measure.
    'POST /api/music/fetch': async (b) => {
      if (b.moods !== undefined && (!Array.isArray(b.moods) || !b.moods.length || !b.moods.every(isMood))) return { status: 400, body: { ok: false, error: `moods: a list of ${MOODS.join(', ')}` } };
      const r = await measureMusic(async () => {
        const { moods } = await refreshMoods(musicDir);
        const free = freeTracks(musicDir);
        const want = (b.moods as typeof MOODS[number][] | undefined) ?? MOODS.filter((m) => free.filter((f) => moods[f]?.moods.includes(m)).length < 2);
        const got = await fetchForMoods(want, { dir: musicDir, ...(deps.fetch ? { fetch: deps.fetch } : {}), log: (line) => console.log(line) });
        return { ...got, asked: want, moods: (await refreshMoods(musicDir)).moods };
      });
      return { status: 200, body: { ok: true, added: r.added, failed: r.failed, asked: r.asked, ...musicList(musicDir, r.moods) } };
    },
    'PUT /api/music/moods': async (b) => ({ status: 200, body: { ok: true, moods: publicMoods(await measureMusic(() => setOwnerMoods(b.file, b.moods, musicDir))) } }),
    'PUT /api/original-title': async (b) => {
      if (typeof b.videoId !== 'string') throw new Error('need videoId');
      assertVideoId(b.videoId);
      if (!(await readProgress(b.videoId, jobsDir))) throw Object.assign(new Error('no such movie'), { status: 404 });
      return { status: 200, body: { ok: true, originalTitle: await saveOriginalTitle(b.videoId, b.title, jobsDir) } };
    },
    'PUT /api/titles': async (b) => {
      if (typeof b.videoId !== 'string') throw new Error('need videoId');
      assertVideoId(b.videoId);
      if (!(await readProgress(b.videoId, jobsDir))) throw Object.assign(new Error('no such movie'), { status: 404 });
      await captions.saveTitles(b.videoId, b);
      return { status: 200, body: await scheduleView() };
    },
    'POST /api/insights/refresh': async () => {
      if (!zernio.configured()) throw Object.assign(new Error("Reading results isn't set up. Add a Zernio key in Settings."), { status: 503 });
      await insights.refresh();
      return { status: 200, body: await scheduleView() };
    },
    'POST /api/agent/send': async (b) => {
      await agent.send(b.message);
      return { status: 200, body: agentView() };
    },
    'POST /api/agent/clear': async () => {
      agent.clear();
      return { status: 200, body: agentView() };
    },
    'POST /api/analytics/refresh': async () => {
      const outcomes = await readings.fetch(false);
      return { status: 200, body: { ok: true, outcomes } };
    },
    'POST /api/cover/remove': async (b) => {
      if (typeof b.videoId !== 'string') throw new Error('need videoId');
      const p = await jobOf(b);
      const c = coverPaths(p.videoId, jobsDir);
      moveToTrash([c.dir, ...p.episodes.map((e) => c.intro(e.id))], trashDir);
      return { status: 200, body: { ok: true, ...(await covers.status(p.videoId)) } };
    },
    'POST /api/cover/site': async (b) => {
      const p = await jobOf(b);
      await fetchSiteCover(p.videoId, p.url);
      return { status: 200, body: { ok: true } };
    },
    'POST /api/cover/logo': async (b) => {
      const p = await jobOf(b);
      await covers.setLogoSpot(p.videoId, b.spot);
      await covers.prepare(p.videoId).catch(() => undefined);
      return { status: 200, body: { ok: true, ...(await covers.status(p.videoId)) } };
    },
    'POST /api/cover/preview': async (b) => {
      const p = await jobOf(b);
      const ep = typeof b.ep === 'string' && (b.ep === 'full' || /^ep\d{2}$/.test(b.ep)) ? b.ep : '';
      if (!ep) throw new Error('need ep');
      const on = await covers.thumbPlatforms(p.videoId);
      const whole = ep === 'full' || isFull(p);
      const base = `/files/${encodeURIComponent(p.videoId)}/cover`;
      const at = String(Date.now());
      const partPic = async () => ((await covers.ensure(p.videoId, ep)) ? `${base}/${ep}.thumb.jpg?v=${at}` : null);
      const fullPic = async () => ((await covers.fullThumb(p.videoId)) ? `${base}/full.thumb.jpg?v=${at}` : null);
      const pick = async (platform: 'facebook' | 'tiktok' | 'youtube', how: () => Promise<string | null>, why: string) => {
        if (!on.includes(platform)) return { url: null, note: 'Switched off above: this app posts without a cover.' };
        if (why) return { url: null, note: why };
        const url = await how();
        return { url, note: url ? '' : 'No cover picture yet.' };
      };
      const apps = {
        facebook: await pick('facebook', ep === 'full' ? fullPic : partPic, ''),
        tiktok: await pick('tiktok', partPic, ep === 'full' ? 'TikTok gets the parts, not the full video.' : ''),
        youtube: await pick('youtube', fullPic, whole ? '' : 'A part goes to YouTube as a Short, which cannot take a thumbnail.'),
      };
      return { status: 200, body: { ok: true, apps } };
    },
    'POST /api/cover/platforms': async (b) => {
      const p = await jobOf(b);
      await covers.setThumbPlatforms(p.videoId, b.platforms);
      return { status: 200, body: { ok: true, ...(await covers.status(p.videoId)) } };
    },
    'POST /api/cover/prompt': async (b) => {
      const p = await jobOf(b);
      if (b.mode === 'default') return { status: 200, body: { ok: true, prompt: await coverPrompt.useDefault(p.videoId) } };
      return { status: 200, body: { ok: true, prompt: await coverPrompt.write(p.videoId, b.retell === true, isCoverStyle(b.style) ? b.style : 'anime', b.storyOnly !== true) } };
    },
    'POST /api/advice/skip': async (b) => {
      if (typeof b.videoId !== 'string' || typeof b.skip !== 'boolean') throw new Error('need videoId and skip (true or false)');
      assertVideoId(b.videoId);
      await advisor.skip(b.videoId, b.skip);
      return { status: 200, body: await scheduleView() };
    },
    'POST /api/advice': async () => {
      const [s, p, parts, i] = await Promise.all([setup(), plan.view(), plan.parts(), insights.view()]);
      const platforms = [...new Set(s.accounts.map((a) => a.platform))].filter((x) => x !== 'youtube'); // Parts never go to YouTube
      await advisor.ask(i, parts, p.posts, platforms);
      return { status: 200, body: await scheduleView() };
    },
    'PUT /api/ui-settings': async (b) => {
      const cur = await loadUiSettings(uiFile);
      if (b.notify !== undefined && typeof b.notify !== 'boolean') throw new Error('notify: must be true or false');
      const next = { notify: (b.notify as boolean | undefined) ?? cur.notify, proxy: b.proxy === undefined ? cur.proxy : validateProxy(b.proxy) };
      await saveUiSettings(next, uiFile);
      return { status: 200, body: { ok: true, ...next, blocked: notify.blocked(), supported: notify.supported } };
    },
    // A key goes in and never comes back out: answers carry only "saved" and the date.
    'PUT /api/keys': async (b) => {
      saveKey(b.name, b.key, keysFile);
      return { status: 200, body: { ok: true, keys: publicKeys(keysFile) } };
    },
    'DELETE /api/keys': async (b) => {
      removeKey(b.name, keysFile);
      return { status: 200, body: { ok: true, keys: publicKeys(keysFile) } };
    },
    'POST /api/keys/test': async (b) => ({ status: 200, body: { ok: true, result: await testKey(b.name, keysFile, deps.fetch) } }),
    'POST /api/notify-test': async () => {
      await notify({ kind: 'test' });
      return { status: 200, body: { ok: true, blocked: notify.blocked(), supported: notify.supported } };
    },
    // The translation check. Only the text of km.srt changes (review.ts refuses anything else).
    'PUT /api/srt': async (b) => {
      const { km, copies, genders } = await reviewFiles(b.videoId, b.ep);
      const text = applyEdits(await fs.promises.readFile(km, 'utf8'), b.cues, b.allowEmpty === true);
      const marks = genders && b.genders !== undefined ? checkGenders(b.genders, (b.cues as unknown[]).length) : null;
      for (const f of [km, ...copies]) await writeTextAtomic(f, text);
      if (marks) await writeTextAtomic(genders!, JSON.stringify(marks));
      return { status: 200, body: { ok: true } };
    },
    'PUT /api/part-sound': async (b) => {
      const { p, ep } = await reviewPart(b.videoId, b.ep);
      const sound = checkPartSound(b.sound, p.options.audio, !!p.options.voice.off, listMusic(musicDir));
      await writePartSound(path.join(jobsDir, p.videoId), ep, sound);
      return { status: 200, body: { ok: true, part: sound } };
    },
    'POST /api/retranslate': async (b) => {
      if (!ENGINES.includes(b.engine as TranslateEngine)) throw new Error(`engine: one of ${ENGINES.join(', ')}`);
      if (!Number.isInteger(b.n)) throw new Error('n: must be a line number');
      if (b.maxLength !== undefined && !(Number.isInteger(b.maxLength) && (b.maxLength as number) >= 4 && (b.maxLength as number) <= 400)) throw new Error('maxLength: a whole number from 4 to 400');
      // Why the check flagged the line (DeepSeek is told; absent when the line is not flagged).
      if (b.why !== undefined && !(typeof b.why === 'string' && b.why.length <= 400)) throw new Error('why: text of at most 400 characters');
      // The draft in the box (not yet saved), so the prompt repairs the same text `why` describes.
      if (b.current !== undefined && !(typeof b.current === 'string' && b.current.length <= 2000)) throw new Error('current: text of at most 2000 characters');
      if (targetOf((await jobOf(b)).options) !== 'km') throw new Error('Regenerate is only for Khmer movies');
      const { km, source } = await reviewFiles(b.videoId, b.ep);
      const read = (f: string) => (fs.existsSync(f) ? fs.promises.readFile(f, 'utf8') : Promise.resolve(''));
      const cues = readCues(await read(km), await read(source));
      const p = await jobOf(b);
      const text = await retranslateLine(
        { key: savedKey('deepseek', keysFile), ...(deps.fetch ? { fetch: deps.fetch } : {}), glossary: await read(glossaryFile), style: await read(styleFileFor(p.options.recognition.sourceLanguage)), sourceLanguage: p.options.recognition.sourceLanguage },
        b.engine as TranslateEngine,
        cues,
        (b.n as number) - 1,
        b.maxLength as number | undefined,
        b.why as string | undefined,
        b.current as string | undefined,
      );
      return { status: 200, body: { ok: true, text } };
    },
    // A copy of a finished part that ends on its most suspenseful line (picked by DeepSeek from the last 2 minutes).
    // The original mp4 and srt are never touched. ffmpeg runs in the speed copies' one-at-a-time line, so it may run
    // while a job runs.
    'POST /api/cliffhanger': async (b) => {
      const p = await jobOf(b);
      const ep = p.episodes.find((e) => e.id === b.ep);
      if (!ep) return { status: 404, body: { ok: false, error: `no such part: ${String(b.ep)}` } };
      if (ep.status !== 'done') return { status: 409, body: { ok: false, error: `${ep.title} is not finished` } };
      const timing = await timingOfPart(p.videoId, ep.id);
      if (timing.cuts.length) return { status: 409, body: { ok: false, error: `${ep.title} has pieces cut out in the editor: end it in the editor instead (delete its tail)` } };
      if (timing.speeds.length) return { status: 409, body: { ok: false, error: `${ep.title} has sped-up pieces in the editor: end it in the editor instead (delete its tail)` } };
      const { km, source } = await reviewFiles(b.videoId, b.ep);
      const f = filesOf(p, ep.id);
      const video = fs.existsSync(f.full) ? f.full : f.video;
      if (!fs.existsSync(video)) return { status: 409, body: { ok: false, error: `${ep.title} has no video file` } };
      const r = await cliffhangerCopy({ key: savedKey('deepseek', keysFile), ...(deps.fetch ? { fetch: deps.fetch } : {}) }, { video, km, source, epId: ep.id, lane: renderNext });
      return { status: 200, body: { ok: true, ...r } };
    },
    // 1-5 teaser clips of the whole film (DeepSeek picks from every finished part), each with a hook line and an end
    // line burned on top, as out/<ep>/<ep>_clipN.mp4 and clips.json. The parts are never touched. ffmpeg runs in the
    // speed copies' one-at-a-time line, so it may run while a job runs.
    'POST /api/clips': async (b) => {
      const p = await jobOf(b);
      const req = parseClipRequest(b);
      if (typeof req === 'string') return { status: 400, body: { ok: false, error: req } };
      const parts = [];
      for (const ep of p.episodes.filter((e) => e.status === 'done')) {
        const { km, source } = await finishedLines(p.videoId, ep.id);
        const video = await teaserSource(p.videoId, ep.id);
        if (video) parts.push({ ep: ep.id, video, km, source });
      }
      if (!parts.length) return { status: 409, body: { ok: false, error: 'No part of this movie is finished yet' } };
      const set = await makeClips(
        { key: savedKey('deepseek', keysFile), ...(deps.fetch ? { fetch: deps.fetch } : {}) },
        { jobDir: path.join(jobsDir, p.videoId), parts, ...req, lang: targetOf(p.options), subtitlesOnTop: p.options.subtitles.position === 'top', lane: renderNext },
      );
      return { status: 200, body: { ok: true, set } };
    },
    'POST /api/clips/edit': async (b) => {
      const p = await jobOf(b);
      const clip = (await readClipSet(path.join(jobsDir, p.videoId)))?.clips.find((c) => c.n === b.n);
      if (!clip) return { status: 404, body: { ok: false, error: `no teaser ${String(b.n)} in the last set` } };
      const video = await teaserSource(p.videoId, clip.ep);
      if (!video) return { status: 409, body: { ok: false, error: `${clip.ep} has no video file` } };
      const set = await editClip({ jobDir: path.join(jobsDir, p.videoId), n: b.n, start: b.start, end: b.end, video, cues: await partCues(p.videoId, clip.ep), lang: targetOf(p.options), subtitlesOnTop: p.options.subtitles.position === 'top', lane: renderNext });
      return { status: 200, body: { ok: true, set } };
    },
    'POST /api/clips/hand': async (b) => {
      const p = await jobOf(b);
      const ep = p.episodes.find((e) => e.id === b.ep && e.status === 'done');
      const video = ep && (await teaserSource(p.videoId, ep.id));
      if (!ep || !video) return { status: 409, body: { ok: false, error: 'pick a finished part' } };
      const req = parseClipRequest({ ...b, count: 1, length: 'auto', hook: false });
      if (typeof req === 'string') return { status: 400, body: { ok: false, error: req } };
      const set = await handClip({ jobDir: path.join(jobsDir, p.videoId), ep: ep.id, seconds: b.seconds, cta: req.cta, video, cues: await partCues(p.videoId, ep.id), lang: targetOf(p.options), subtitlesOnTop: p.options.subtitles.position === 'top', lane: renderNext });
      return { status: 200, body: { ok: true, set } };
    },
    // A hand-cut copy of a finished part (start.end seconds) as <ep>_cut.mp4. The original is never touched. ffmpeg
    // runs in the speed copies' one-at-a-time line, so it may run while a job runs.
    'POST /api/trim': async (b) => {
      const p = await jobOf(b);
      const ep = p.episodes.find((e) => e.id === b.ep);
      if (!ep) return { status: 404, body: { ok: false, error: `no such part: ${String(b.ep)}` } };
      if (ep.status !== 'done') return { status: 409, body: { ok: false, error: `${ep.title} is not finished` } };
      const out = path.join(jobsDir, p.videoId, 'out', ep.id);
      const video = filesOf(p, ep.id).video;
      if (!fs.existsSync(video)) return { status: 409, body: { ok: false, error: `${ep.title} has no video file` } };
      const durationSec = await probeDuration(video);
      const bad = badRange(b.start, b.end, durationSec);
      if (bad) return { status: 400, body: { ok: false, error: bad } };
      const file = `${ep.id}_cut.mp4`;
      await renderNext(() => cutVideo(video, path.join(out, file), b.start as number, b.end as number));
      return { status: 200, body: { ok: true, file, length: (b.end as number) - (b.start as number) } };
    },
    'POST /api/reburn': async (b) => {
      const p = await jobOf(b);
      const ep = p.episodes.find((e) => e.id === b.ep);
      if (!ep) return { status: 404, body: { ok: false, error: `no such part: ${String(b.ep)}` } };
      if (ep.status !== 'done') return { status: 409, body: { ok: false, error: `${ep.title} is not finished` } };
      const dubbed = findDubbed(p, ep.id, jobsDir);
      if (!dubbed) {
        const removed = !fs.existsSync(path.join(jobsDir, p.videoId, 'work'));
        return { status: 409, body: { ok: false, error: removed ? 'The work files of this movie were removed to free space, so its lines cannot be fixed any more' : 'This part was made before line fixes were possible: render it again' } };
      }
      const sound = ep.dubbedSound ? path.join(jobsDir, p.videoId, ep.dubbedSound) : null;
      if (sound && !fs.existsSync(sound)) return { status: 409, body: { ok: false, error: `${ep.title}'s music track is missing from its work files: render it again` } };
      const files = filesOf(p, ep.id);
      const prep = await finished.prepare(files, { p, epId: ep.id, dubbed, sound, look: lookOf(p.options, partNumber(ep.id)) });
      const trashed = await renderNext(async () => {
        const stale = p.options.subtitles.burn ? speedCopyFiles(p, ep.id, jobsDir, libraryDir) : [];
        await finished.reburn(files, prep);
        return moveToTrash(stale, trashDir).length;
      });
      await linkEpisode(p.videoId, ep.id, jobsDir, libraryDir).catch((e: Error) => console.error(`library: ${e.message}`));
      return { status: 200, body: { ok: true, trashed, soundOnly: prep.fast, burned: p.options.subtitles.burn } };
    },
    'PUT /api/part-edit': async (b) => {
      const { p, ep, out, srt } = await editablePart(b.videoId, b.ep);
      const cues = readCues(await fs.promises.readFile(srt, 'utf8'), '');
      const length = await uncutLength(out, ep.id, srt);
      const edit: PartEdit = {
        lineCount: cues.length,
        length,
        lines: checkLineEdits(b.lines, cues, length),
        splits: checkSplits(b.splits, length),
        cuts: checkCuts(b.cuts, length),
        texts: checkTexts(b.texts, length, targetOf(p.options)),
        speeds: checkSpeeds(b.speeds, length),
        ...(b.captions === false && { captions: false as const }),
        ...(b.music != null && { music: checkMusic(b.music, (f) => listMusic(musicDir).includes(f)) }),
        saved: new Date().toISOString(),
      };
      const partSpeed = checkPartSpeed(b.partSpeed, edit.speeds ?? []);
      if (partSpeed !== 1) edit.partSpeed = partSpeed;
      if (lengthAfterEdits(length, edit.cuts ?? [], foldSpeeds(edit.cuts ?? [], edit.speeds ?? [], partSpeed, length)) < MIN_LEFT_MS) throw new Error(`at least ${MIN_LEFT_MS / 1000} s of the part must stay after cuts and speeds`);
      await writeTextAtomic(path.join(out, 'edit.json'), `${JSON.stringify(edit, null, 2)}\n`);
      return { status: 200, body: { ok: true, edit, burn: p.options.subtitles.burn } };
    },
    // Where the burned-in subtitle text sits. Only reads source.mp4 (never changes after download): no job lock.
    'POST /api/find-text': async (b) => {
      const p = await jobOf(b);
      const crop = b.crop === undefined ? undefined : validateCrop(b.crop, 'body.crop');
      const jobDir = path.join(jobsDir, p.videoId);
      if (!fs.existsSync(path.join(jobDir, 'source.mp4'))) return { status: 404, body: { ok: false, error: 'this movie has no video yet' } };
      if (findingText) return { status: 409, body: { ok: false, error: 'already looking' } };
      findingText = true;
      try {
        const found = await findTextFn(jobDir, p.durationSec);
        if (!found) return { status: 200, body: { ok: false, error: 'No subtitle text found in 12 frames: set the strip by hand.' } };
        const band = crop ? bandToCrop(found.band, crop) : found.band;
        if (!band) return { status: 200, body: { ok: false, outside: true, error: 'The subtitle text is outside the picture box: no strip needed, or move the box.' } };
        // How strong the blur must be on this strip. A failed measure leaves the fixed rule (no blurStrength).
        const strength = await strengthOf(path.join(jobDir, 'source.mp4'), band, p.durationSec, crop).catch((e: Error) => {
          console.error(`blur strength: ${e.message}`);
          return null;
        });
        return { status: 200, body: { ok: true, ...found, band, ...(strength && { blurStrength: strength.strength, tooStrong: strength.tooStrong }) } };
      } finally {
        findingText = false;
      }
    },
    'POST /api/find-picture': async (b) => {
      const p = await jobOf(b);
      const src = path.join(jobsDir, p.videoId, 'source.mp4');
      if (!fs.existsSync(src)) return { status: 404, body: { ok: false, error: 'this movie has no video yet' } };
      const found = await findPicture(src, p.durationSec);
      if (!found) return { status: 200, body: { ok: false, error: 'No black bars found: the picture fills the frame. Drag the box by hand if you still want to cut.' } };
      return { status: 200, body: { ok: true, ...found } };
    },
    'POST /api/blur-strength': async (b) => {
      const p = await jobOf(b);
      const { band } = validateHide('blur', b.band, 'frostedSoft', 'body');
      const crop = b.crop === undefined ? undefined : validateCrop(b.crop, 'body.crop');
      const src = path.join(jobsDir, p.videoId, 'source.mp4');
      if (!fs.existsSync(src)) return { status: 404, body: { ok: false, error: 'this movie has no video yet' } };
      const r = await strengthOf(src, band, p.durationSec, crop);
      return { status: 200, body: { ok: true, blurStrength: r.strength, tooStrong: r.tooStrong } };
    },
    'POST /api/free-space': async (b) => {
      let moved: string[] = [];
      let skipped: string[] = [];
      if (b.what === 'all-speed') {
        const jobs = await listJobs(jobsDir);
        skipped = jobs.filter((p) => busy(p)).map((p) => p.title);
        moved = await renderNext(async () => jobs.filter((p) => !busy(p)).flatMap((p) => trashSpeedCopies(p, jobsDir, libraryDir, trashDir)));
      } else if (b.what === 'speed' || b.what === 'work') {
        const p = await jobOf(b);
        const why = busy(p);
        if (why) return { status: 409, body: { ok: false, error: why } };
        if (b.what === 'speed') moved = await renderNext(async () => trashSpeedCopies(p, jobsDir, libraryDir, trashDir));
        else {
          if (p.episodes.length === 0 || p.episodes.some((e) => e.status !== 'done')) return { status: 409, body: { ok: false, error: `${p.title} is not done: work files are needed to finish it` } };
          await thumbnail(p.videoId, jobsDir);
          moved = trashWorkFiles(p, jobsDir, trashDir);
        }
      } else throw new Error('what: must be "speed", "work" or "all-speed"');
      diskCache = null;
      return { status: 200, body: { ok: true, moved: moved.length, skipped } };
    },
    // Download a link before Start so the subtitle preview and find-text work on it. Not queued: no job lock is
    // taken, so it may run while another movie runs, but never for a movie that is queued or running.
    'POST /api/load': async (b) => {
      if (typeof b.url !== 'string') throw new Error('url: must be a string');
      const { id: videoId, url } = parseVideoUrl(b.url);
      const options = checkedOptions(b.options, voiceDir);
      if (loading && loading !== videoId) return { status: 409, body: { ok: false, error: `already loading another video (${loading}): wait for it or cancel it` } };
      const queued = () => movies.inLine(videoId) || (movies.current()?.running === true && movies.current()!.videoId === videoId);
      if (queued()) return { status: 409, body: { ok: false, error: 'this video is already in the queue' } };
      const line = movies.fetching();
      if (line?.videoId === videoId) await line.done.catch(() => undefined);
      const before = await readProgress(videoId, jobsDir);
      // Already loading this one (the page was reloaded): wait for that download instead of refusing.
      if (!loading) {
        loading = videoId;
        loadAbort = new AbortController();
        loadProgress = { videoId, stage: 'info' };
        const onProgress = (p: LoadProgress) => void (loadProgress = { videoId, ...p });
        loadDone = downloadFn(url, before ? undefined : options, onProgress, loadAbort.signal).finally(() => {
          loading = null;
          loadProgress = null;
          loadDone = null;
          loadAbort = null;
        });
      }
      const ac = loadAbort!;
      try {
        await loadDone;
      } catch (e) {
        if (ac.signal.aborted) return { status: 409, body: { ok: false, error: 'loading was cancelled' } };
        throw e;
      }
      const p = (await readProgress(videoId, jobsDir))!;
      if (!before && !queued()) await writeProgress({ ...p, loaded: true }, jobsDir);
      return { status: 200, body: { ok: true, videoId, existing: before !== null && !before.loaded, loaded: !before || before.loaded === true, title: p.title, durationSec: p.durationSec } };
    },
    'POST /api/quick-queue': async (b) => {
      if (!Array.isArray(b.urls) || b.urls.length === 0 || b.urls.length > 50 || !b.urls.every((u) => typeof u === 'string')) throw new Error('urls: must be 1 to 50 links');
      const options = checkedOptions(b.options, voiceDir);
      const links = (b.urls as string[]).map((u) => parseVideoUrl(u));
      await saveSettings(options, deps.settingsFile);
      let added = 0;
      let skipped = 0;
      for (const { id: videoId, url } of links) {
        const p = await readProgress(videoId, jobsDir);
        if (p && !p.loaded) {
          const r = (await start({ url, options })).body;
          if ('added' in r && r.added) added++;
          else skipped++;
          continue;
        }
        if (movies.addDownload({ url, videoId, options })) added++;
        else skipped++;
      }
      return { status: 200, body: { ok: true, added, skipped } };
    },
    'POST /api/grab': async (b) => {
      if (typeof b.url !== 'string') throw new Error('url: must be a string');
      const { id: videoId } = parseVideoUrl(b.url);
      if (grabProgress) return { status: 409, body: { ok: false, error: `already downloading another video (${grabProgress.videoId}): wait for it` } };
      grabProgress = { videoId, stage: 'info' };
      let file: string;
      try {
        file = await grabFn(b.url, (p) => void (grabProgress = { videoId, ...p }));
      } finally {
        grabProgress = null;
      }
      openFolder(path.dirname(file));
      return { status: 200, body: { ok: true, path: file } };
    },
    'POST /api/load/cancel': async () => {
      if (!loadAbort) return { status: 200, body: { ok: true, cancelled: false } };
      loadAbort.abort();
      return { status: 200, body: { ok: true, cancelled: true } };
    },
    'POST /api/start-loaded': async (b) => {
      const p = await jobOf(b);
      const options = checkedOptions(b.options, voiceDir);
      if (loading === p.videoId) return { status: 409, body: { ok: false, error: 'this video is still loading: Start when it is loaded' } };
      if (!p.loaded) return { status: 409, body: { ok: false, error: `${p.title} has already started` } };
      const testPart = checksPart1(b.testPart === true, options, p.episodes);
      await saveSettings(options, deps.settingsFile);
      await unload(p, options, testPart);
      return { status: 200, body: { ok: true, videoId: p.videoId, existing: false, ...enqueue({ kind: 'job', videoId: p.videoId, options }) } };
    },
    // Part 1 was checked. Options may change here only (invariant 13), never the episode length.
    'POST /api/test-part/continue': async (b) => {
      const p = await jobOf(b);
      const options = b.options === undefined ? p.options : checkedOptions(b.options, voiceDir);
      return { status: 200, body: { ok: true, ...(await movies.continuePart1(p, options, b.redoPart1)) } };
    },
    'POST /api/test-part/stop': async (b) => {
      const p = await jobOf(b);
      if (!(await movies.stopPart1(p))) return { status: 409, body: { ok: false, error: `${p.title} is not making its Part 1 now` } };
      return { status: 200, body: { ok: true } };
    },
    'POST /api/test-part/cancel': async (b) => {
      await movies.cancelRest(await jobOf(b));
      return { status: 200, body: { ok: true } };
    },
    'POST /api/approve': async (b) => {
      const p = await jobOf(b);
      if (b.all !== true && typeof b.ep !== 'string') throw new Error('need ep or all: true');
      return { status: 200, body: { ok: true, ...(await movies.approve(p, b.all === true ? { all: true } : { ep: b.ep as string })) } };
    },
    'POST /api/part/redo': async (b) => {
      const p = await jobOf(b);
      if (typeof b.ep !== 'string' || !/^ep\d{2}$/.test(b.ep)) throw new Error('ep: must look like ep01');
      return { status: 200, body: { ok: true, ...(await movies.redoPart(p, b.ep)) } };
    },
    'PUT /api/glossary': async (b) => {
      const text = checkGlossary(b.text);
      await writeTextAtomic(glossaryFile, text);
      return { status: 200, body: { ok: true, text } };
    },
    'POST /api/glossary': async (b) => {
      const old = fs.existsSync(glossaryFile) ? await fs.promises.readFile(glossaryFile, 'utf8') : '';
      const r = addTerm(old, b.zh, b.km);
      if (r.added) await writeTextAtomic(glossaryFile, r.text);
      return { status: 200, body: { ok: true, added: r.added, line: r.line } };
    },
  };

  // The files of one part waiting for its translation check or finished. Paths come from progress.json, never from
  // the request. a part waiting for the translation check (409 for any other state).
  async function reviewPart(videoId: unknown, epId: unknown): Promise<{ p: Progress; ep: string }> {
    const p = await jobOf({ videoId });
    if (typeof epId !== 'string' || !/^ep\d{2}$/.test(epId)) throw new Error('ep: must look like ep01');
    const e = p.episodes.find((x) => x.id === epId);
    if (!e) throw Object.assign(new Error(`no such part: ${epId}`), { status: 404 });
    if (e.status !== 'review') throw Object.assign(new Error(`${e.title} is not waiting for a translation check`), { status: 409 });
    return { p, ep: epId };
  }

  // Why a part's checked lines may not be approved yet, or null. An empty Khmer line would make its subtitle and
  // voice vanish, and Thai letters never reach a translation (the user's rule).
  async function reviewProblem(p: Progress, epId: string): Promise<string | null> {
    const { km, source } = await reviewFiles(p.videoId, epId);
    if (!fs.existsSync(km)) return null;
    const text = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
    const empty = readCues(text(km), text(source)).filter((c) => c.km === '' && c.zh.trim() !== '').map((c) => c.n);
    if (empty.length > 0) return `line${empty.length === 1 ? '' : 's'} ${empty.join(', ')} ${empty.length === 1 ? 'is' : 'are'} still empty: fill ${empty.length === 1 ? 'it' : 'them'} before Approve`;
    const thai = thaiLines(readCues(text(km), text(source)));
    if (thai.length > 0) return `line${thai.length === 1 ? '' : 's'} ${thai.join(', ')} ${thai.length === 1 ? 'has' : 'have'} Thai or Chinese letters: write ${thai.length === 1 ? 'it' : 'them'} in Khmer before Approve`;
    return null;
  }

  async function reviewFiles(videoId: unknown, epId: unknown) {
    const p = await jobOf({ videoId });
    if (typeof epId !== 'string' || !/^ep\d{2}$/.test(epId)) throw new Error('ep: must look like ep01');
    const ep = p.episodes.find((e) => e.id === epId);
    if (!ep) throw Object.assign(new Error(`no such part: ${epId}`), { status: 404 });
    const work = path.join(jobsDir, p.videoId, 'work', ep.id);
    if (ep.status === 'done') {
      const f = filesOf(p, ep.id);
      const copies = fs.existsSync(path.join(work, path.basename(f.srt))) ? [path.join(work, path.basename(f.srt))] : [];
      return { km: f.srt, source: f.source, copies, genders: null };
    }
    if (ep.status !== 'review') throw Object.assign(new Error(`${ep.title} is not waiting for a translation check`), { status: 409 });
    return { km: path.join(work, `${targetOf(p.options)}.srt`), source: path.join(work, `${p.options.recognition.sourceLanguage}.srt`), copies: [],
      genders: path.join(work, 'genders.json') };
  }

  const enqueue = movies.enqueue;

  const send = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const fail = (res: http.ServerResponse, status: number, error: string) => send(res, status, { ok: false, error });

  async function readBody(req: http.IncomingMessage, limit = 10_000): Promise<Record<string, unknown>> {
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > limit) throw new Error('request body too large');
      chunks.push(c as Buffer);
    }
    let v: unknown;
    try {
      v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new Error('body must be JSON');
    }
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('body must be a JSON object');
    return v as Record<string, unknown>;
  }

  async function start(body: Record<string, unknown>) {
    if (typeof body.url !== 'string') throw new Error('url: must be a string');
    const { id: videoId, url } = parseVideoUrl(body.url);
    // Checked here and again in the CLI (the lock), so two quick clicks cannot start two jobs. Checked before
    // anything starts, also for an existing job, so a bad panel never silently "works".
    const options = checkedOptions(body.options, voiceDir);
    if (loading === videoId || movies.fetching()?.videoId === videoId) return { status: 409, body: { ok: false, error: 'this video is still loading: Start when it is loaded' } };
    const p = await readProgress(videoId, jobsDir);
    const testPart = checksPart1(body.testPart === true, options, p?.episodes);
    const existing = p !== null && !p.loaded;
    if (!existing) await saveSettings(options, deps.settingsFile);
    if (p?.loaded) await unload(p, options, testPart);
    const r = enqueue({ kind: 'url', url, videoId, options, ...(p === null && testPart ? { testPart: true as const } : {}) });
    return { status: 200, body: { ok: true, videoId, existing, ...r } };
  }

  async function unload(p: Progress, options: Options, testPart: boolean) {
    const { loaded: _, ...rest } = p;
    await writeProgress({ ...rest, options, ...(testPart ? { testPart: 'waiting' as const } : {}) }, jobsDir);
  }

  async function resume(body: Record<string, unknown>) {
    if (typeof body.videoId !== 'string') throw new Error('videoId: must be a string');
    assertVideoId(body.videoId);
    const p = await readProgress(body.videoId, jobsDir);
    if (!p) return { status: 404, body: { ok: false, error: `no such job: ${body.videoId}` } };
    if (body.languageOk !== undefined && body.languageOk !== true) throw new Error('languageOk: must be true');
    if (body.languageOk === true && !p.languageOk) await writeProgress({ ...p, languageOk: true }, jobsDir);
    const r = movies.resume(p);
    return { status: 200, body: { ok: true, videoId: body.videoId, ...r } };
  }

  async function setFocus(body: Record<string, unknown>) {
    if (typeof body.videoId !== "string") throw new Error('videoId: must be a string');
    assertVideoId(body.videoId);
    if (!(await readProgress(body.videoId, jobsDir))) return { status: 404, body: { ok: false, error: `no such job: ${body.videoId}` } };
    movies.setFocus(body.videoId);
    return { status: 200, body: { ok: true } };
  }

  async function queueAction(action: string, body: Record<string, unknown>) {
    const r = await movies.queueAction(action, body);
    if (!r) return { status: 404, body: { ok: false, error: 'not found' } };
    return { status: 200, body: { ok: true, ...r } };
  }

  async function upload(req: http.IncomingMessage, url: URL) {
    const name = url.searchParams.get('name') ?? '';
    if (name === '' || name.length > 255 || /[/\\\0]/.test(name)) throw new Error('name: must be a file name');
    const mode = url.searchParams.get('mode');
    if (mode !== 'cut' && mode !== 'single' && mode !== 'ready') throw new Error('mode: must be cut, single or ready');
    if (mode === 'ready') {
      const { videoId, existing } = await saveUpload(req, name, mode, await loadSettings(deps.settingsFile), jobsDir);
      return { status: 200, body: { ok: true, videoId, existing, started: false, added: false } };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(String(req.headers['x-options'] ?? ''));
    } catch {
      throw new Error('X-Options: must be JSON');
    }
    const options = checkedOptions(raw, voiceDir);
    const load = url.searchParams.get('load') === '1';
    const { videoId, existing } = await saveUpload(req, name, mode, options, jobsDir, load);
    if (load) {
      const p = (await readProgress(videoId, jobsDir))!;
      return { status: 200, body: { ok: true, videoId, existing, loaded: p.loaded === true, title: p.title, durationSec: p.durationSec } };
    }
    if (existing) {
      if (!isRunning()) movies.setFocus(videoId);
      return { status: 200, body: { ok: true, videoId, existing, started: false, added: false } };
    }
    const p = (await readProgress(videoId, jobsDir))!;
    if (checksPart1(url.searchParams.get('testPart') === '1', options, p.episodes)) await writeProgress({ ...p, testPart: 'waiting' }, jobsDir);
    const r = enqueue({ kind: 'job', videoId, options });
    // The upload is saved and queued by now, so a failed "Last used" write must not report the upload as failed.
    await saveSettings(options, deps.settingsFile).catch((e) => console.error(`could not save the settings: ${(e as Error).message}`));
    return { status: 200, body: { ok: true, videoId, existing: false, ...r } };
  }

  // Cancel (cancelled: true) or restore (false) one part, or with all: true every unfinished part (every cancelled
  // one). make: ['ep01',] instead: those parts get made and every other unfinished one is skipped, in one write.
  // Refused only while this movie runs (or a command-line job holds the lock): its own process is then writing
  // progress.json.
  async function setCancelled(body: Record<string, unknown>) {
    if (typeof body.videoId !== 'string') throw new Error('videoId: must be a string');
    assertVideoId(body.videoId);
    if (body.make !== undefined && (!Array.isArray(body.make) || !body.make.every((x) => typeof x === 'string' && /^ep\d{2}$/.test(x)))) throw new Error('make: must be a list like ["ep01"]');
    const make = body.make as string[] | undefined;
    const all = body.all === true;
    if (!make && !all && (typeof body.epId !== 'string' || !/^ep\d{2}$/.test(body.epId))) throw new Error('epId: must look like ep01');
    if (!make && typeof body.cancelled !== 'boolean') throw new Error('cancelled: must be true or false');
    if (movies.writerBusy(body.videoId)) return { status: 409, body: { ok: false, error: 'this movie is running: stop it before skipping or restoring parts' } };
    const p = await readProgress(body.videoId, jobsDir);
    if (!p) return { status: 404, body: { ok: false, error: `no such movie: ${body.videoId}` } };
    if (make) {
      const episodes = p.episodes.map((e) =>
        e.status === 'done' || e.status === 'running' ? e
          : make.includes(e.id) ? e.status === 'cancelled' ? { ...e, status: 'pending' as const } : e
          : e.status === 'cancelled' ? e : { ...e, status: 'cancelled' as const, stage: undefined, error: undefined },
      );
      await writeProgress({ ...p, episodes }, jobsDir);
    } else if (all) {
      const episodes = p.episodes.map((e) =>
        body.cancelled
          ? e.status === 'done' || e.status === 'cancelled' ? e : { ...e, status: 'cancelled' as const, stage: undefined, error: undefined }
          : e.status === 'cancelled' ? { ...e, status: 'pending' as const } : e,
      );
      await writeProgress({ ...p, episodes }, jobsDir);
    } else {
      const ep = p.episodes.find((e) => e.id === body.epId);
      if (!ep) return { status: 404, body: { ok: false, error: `no such episode: ${body.videoId} ${body.epId}` } };
      if (body.cancelled) {
        if (ep.status === 'done') return { status: 400, body: { ok: false, error: `${ep.title} is already done` } };
        await patchEpisode(p.videoId, ep.id, { status: 'cancelled', stage: undefined, error: undefined }, jobsDir);
      } else {
        if (ep.status !== 'cancelled') return { status: 400, body: { ok: false, error: `${ep.title} is not cancelled` } };
        await patchEpisode(p.videoId, ep.id, { status: 'pending' }, jobsDir);
      }
    }
    const now = await readProgress(p.videoId, jobsDir);
    if (now && !now.episodes.some((e) => e.status === 'pending' || e.status === 'failed' || e.status === 'running')) {
      movies.dropRows(p.videoId, ['waiting', 'interrupted']);
    }
    return { status: 200, body: { ok: true } };
  }

  // -- History. Paths always come from progress.json, never from the request. --- strength measures run one after
  // another (each reads 12 frames with ffmpeg).
  function strengthOf(src: string, band: { top: number; height: number }, durationSec: number, crop?: Crop) {
    const job = measuring.catch(() => undefined).then(() => blurStrengthFn(src, band, durationSec, crop));
    measuring = job;
    return job;
  }

  async function jobOf(body: Record<string, unknown>): Promise<Progress> {
    if (typeof body.videoId !== 'string') throw new Error('videoId: must be a string');
    assertVideoId(body.videoId);
    const p = await readProgress(body.videoId, jobsDir);
    if (!p) throw Object.assign(new Error(`no such job: ${body.videoId}`), { status: 404 });
    return p;
  }

  async function reveal(body: Record<string, unknown>) {
    const p = await jobOf(body);
    const dir = p.libraryFolder ? path.join(libraryDir, p.libraryFolder) : null;
    if (!dir || !fs.existsSync(dir)) return { status: 404, body: { ok: false, error: 'no library folder yet: no part of this movie is finished' } };
    openFolder(dir);
    return { status: 200, body: { ok: true } };
  }

  const busy = movies.busy;

  async function deleteMovie(body: Record<string, unknown>) {
    return { status: 200, body: { ok: true, moved: await movies.deleteMovie(await jobOf(body)) } };
  }

  async function rerun(body: Record<string, unknown>) {
    const p = await jobOf(body);
    const options = checkedOptions(body.options, voiceDir);
    const videoId = await createRerun(p.videoId, options, jobsDir, new Date(), trashDir, await plan.videoIds());
    const r = enqueue({ kind: 'job', videoId, options });
    return { status: 200, body: { ok: true, videoId, ...r } };
  }

  let diskCache: { at: number; value: ReturnType<typeof diskUsage> } | null = null;
  function disk() {
    if (!diskCache || Date.now() - diskCache.at > 60_000) {
      const value = diskUsage(jobsDir, libraryDir);
      diskCache = { at: Date.now(), value };
      value.catch(() => (diskCache = null));
    }
    return diskCache.value;
  }

  const thumbs = new Map<string, Promise<string | null>>();
  const previews = new Map<string, Promise<unknown>>();

  const { making, copyDone, renderNext, shared, speedCopy, downloadFile } = makeCopies({ jobsDir, libraryDir, makeSpeedCopy, finishedLines, timingOfPart, uncutLength });
  const teaserSource = async (videoId: string, ep: string): Promise<string | null> => {
    const out = path.join(jobsDir, videoId, 'out', ep);
    const full = path.join(out, `${ep}_full.mp4`);
    const timing = fs.existsSync(full) ? await timingOfPart(videoId, ep) : null;
    const video = timing && !timing.cuts.length && !timing.speeds.length ? full : path.join(out, `${ep}.mp4`);
    return fs.existsSync(video) ? video : null;
  };
  async function editablePart(videoId: unknown, epId: unknown) {
    const p = await jobOf({ videoId });
    if (typeof epId !== 'string' || !/^ep\d{2}$/.test(epId)) throw new Error('ep: must look like ep01');
    const ep = p.episodes.find((e) => e.id === epId);
    if (!ep) throw Object.assign(new Error(`no such part: ${epId}`), { status: 404 });
    if (ep.status !== 'done') throw Object.assign(new Error(`${ep.title} is not finished`), { status: 409 });
    const { out, srt, video } = filesOf(p, ep.id);
    const dubbed = findDubbed(p, ep.id, jobsDir);
    if (!dubbed || !fs.existsSync(srt) || !fs.existsSync(video)) {
      const removed = !fs.existsSync(path.join(jobsDir, p.videoId, 'work'));
      throw Object.assign(new Error(removed ? 'The work files of this movie were removed to free space, so this part cannot be edited any more' : 'This part was made before line fixes were possible: render it again'), { status: 409 });
    }
    return { p, ep, out, srt, dubbed };
  }
  const partEditOf = (out: string, srt: string) => readPartEdit({ edit: path.join(out, 'edit.json'), srt });
  async function uncutLength(out: string, epId: string, srt: string): Promise<number> {
    const edit = await partEditOf(out, srt);
    return edit?.length ?? Math.round((await lengthOf(path.join(out, `${epId}.mp4`))) * 1000);
  }
  async function timingOfPart(videoId: string, epId: string) {
    const p = await readProgress(videoId, jobsDir);
    if (!p || p.episodes.find((e) => e.id === epId)?.status !== 'done') return { cuts: [], speeds: [] };
    const e = await readPartEdit(filesOf(p, epId));
    return { cuts: e?.cuts ?? [], speeds: e?.speeds ?? [] };
  }
  async function finishedLines(videoId: string, epId: string) {
    const files = await reviewFiles(videoId, epId);
    const { cuts, speeds } = await timingOfPart(videoId, epId);
    if (!cuts.length && !speeds.length) return files;
    // Both files: the readers keep a line that has text in either, so a line inside a cut must be empty in both.
    const [km, source] = [files.km, files.source].map((f) => f.replace(/\.srt$/, '_edited.srt')) as [string, string];
    await writeTextAtomic(km, editSrt(await fs.promises.readFile(files.km, 'utf8'), cuts, speeds));
    if (fs.existsSync(files.source)) await writeTextAtomic(source, editSrt(await fs.promises.readFile(files.source, 'utf8'), cuts, speeds));
    return { ...files, km, source: fs.existsSync(files.source) ? source : files.source };
  }
  const partCues = async (videoId: string, ep: string) => {
    const { km, source } = await finishedLines(videoId, ep);
    const text = (f: string) => (fs.existsSync(f) ? fs.promises.readFile(f, 'utf8') : Promise.resolve(''));
    return readCues(await text(km), await text(source)).filter((c) => c.km.trim() || c.zh.trim());
  };
  const measureMusic = oneAtATime();
  const musicList = (dir: string, moods: MoodFile) => ({
    files: listMusic(dir),
    ...musicLabels(dir),
    moods: publicMoods(moods),
    downloaded: Object.fromEntries(Object.entries(loadDownloaded(dir)).map(([k, r]) => [k, { license: r.license, licenseVersion: r.licenseVersion, creator: r.creator, sourceUrl: r.sourceUrl }])),
  }); // One track measured at a time, apart from the render line so the picker never waits for a render

  function events(req: http.IncomingMessage, res: http.ServerResponse) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    let last = '';
    let ticks = 0;
    const tick = async () => {
      try {
        const json = JSON.stringify(await snapshot());
        if (json !== last) {
          last = json;
          res.write(`data: ${json}\n\n`);
        } else if (++ticks % 15 === 0) res.write(': keep-alive\n\n');
      } catch {
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 1000);
    req.on('close', () => clearInterval(timer));
  }

  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        const port = (server.address() as AddressInfo).port;
        const host = req.headers.host;
        if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return fail(res, 403, 'bad Host header');
        // The Host check passes an <img src="http://127.0.0.1:3000/files/."> on any other website, and a GET can
        // start a full-video join or a cover render. Browsers mark such requests; our own page sends 'same-origin',
        // the address bar 'none', and curl or the CLI send nothing. 'same-site' is refused too: it covers other ports
        // on localhost.
        const fetchSite = req.headers['sec-fetch-site'];
        if (fetchSite === 'cross-site' || fetchSite === 'same-site') return fail(res, 403, 'request from another site');
        const url = new URL(req.url ?? '/', `http://${host}`);
        const route = `${req.method} ${url.pathname}`;

        if (req.method === 'GET' && (url.pathname === '/' || /^\/assets\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(url.pathname))) {
          const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
          const file = path.join(webDir, name);
          if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
            if (url.pathname !== '/') return fail(res, 404, 'not found');
            res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
            return res.end('The page is not built yet. Stop this server and run: npm run serve (it builds the page first).');
          }
          res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
          return res.end(fs.readFileSync(file));
        }
        if (route === 'GET /api/settings') {
          return send(res, 200, { ok: true, options: await loadSettings(deps.settingsFile), defaults: defaultsFor(listMusic()), presets: EPISODE_PRESETS });
        }
        if (route === 'GET /api/job') {
          const view = url.searchParams.get('videoId');
          if (view !== null) {
            if (!isVideoId(view)) return fail(res, 404, 'not found');
          }
          return send(res, 200, { ok: true, ...(await snapshot(view ?? undefined)) });
        }
        if (route === 'GET /api/copy-progress') {
          const id = url.searchParams.get('videoId') ?? '';
          const ep = url.searchParams.get('ep') ?? '';
          const speed = parseSpeed(url.searchParams.get('speed') ?? '');
          if (!isVideoId(id)) return fail(res, 404, 'not found');
          if (!/^ep\d{2}$/.test(ep) || !speed) return fail(res, 400, 'ep and speed: like ep01 and 1.25');
          const file = path.join(jobsDir, id, 'out', ep, `${ep}_${speed}x.mp4`);
          return send(res, 200, { ok: true, making: making.has(file), done: copyDone.get(file) ?? null });
        }
        if (route === 'GET /api/music-plan') {
          const id = url.searchParams.get('videoId') ?? '';
          const ep = url.searchParams.get('ep') ?? '';
          if (!isVideoId(id)) return fail(res, 404, 'not found');
          if (!/^ep\d{2}$/.test(ep)) return fail(res, 400, 'ep: must look like ep01');
          return send(res, 200, { ok: true, plan: readPlan(path.join(jobsDir, id), ep) });
        }
        // What the part editor needs: every line (empty ones too, the numbers are the key), the edit list, the
        // length.
        if (route === 'GET /api/part-edit') {
          try {
            const { p, ep, out, srt } = await editablePart(url.searchParams.get('videoId'), url.searchParams.get('ep'));
            const file = path.join(out, 'edit.json');
            const saved = fs.existsSync(file) ? readEdit(await fs.promises.readFile(file, 'utf8')) : null;
            const source = path.join(out, 'source.srt');
            const lines = readCues(await fs.promises.readFile(srt, 'utf8'), fs.existsSync(source) ? await fs.promises.readFile(source, 'utf8') : '');
            const stale = !!saved && isStale(saved, lines.length);
            const edit = saved && !stale ? { lines: saved.lines, splits: saved.splits ?? [], cuts: saved.cuts ?? [], texts: saved.texts ?? [], speeds: saved.speeds ?? [], captions: saved.captions !== false, music: saved.music ?? null, partSpeed: saved.partSpeed ?? 1 } : null;
            const durationSec = (await uncutLength(out, ep.id, srt)) / 1000;
            const madeMusic = partAudio(p.options.audio, readPartSound(path.join(jobsDir, p.videoId), ep.id, p.options.audio, !!p.options.voice.off)).audio.music ?? null;
            return send(res, 200, { ok: true, durationSec, burn: p.options.subtitles.burn, lines, edit, stale, preview: 'dubbed.mp4', strip: stripPlan(durationSec), madeMusic });
          } catch (e) {
            return fail(res, (e as { status?: number }).status ?? 400, (e as Error).message);
          }
        }
        if (route === 'GET /api/part-strip') {
          const kind = url.searchParams.get('kind');
          if (kind !== 'frames' && kind !== 'wave') return fail(res, 400, 'kind: frames or wave');
          let file;
          try {
            const { ep, out, srt, dubbed } = await editablePart(url.searchParams.get('videoId'), url.searchParams.get('ep'));
            file = await stripImage(kind, dubbed, out, (await uncutLength(out, ep.id, srt)) / 1000);
          } catch (e) {
            return fail(res, (e as { status?: number }).status ?? 409, (e as Error).message);
          }
          return serveFile(req, res, file);
        }
        if (route === 'GET /api/check-audio') {
          const id = url.searchParams.get('videoId') ?? '';
          const ep = url.searchParams.get('ep') ?? '';
          const track = url.searchParams.get('track');
          if (!isVideoId(id)) return fail(res, 404, 'not found');
          if (!/^ep\d{2}$/.test(ep)) return fail(res, 400, 'ep: must look like ep01');
          if (track !== 'bg' && track !== 'zh') return fail(res, 404, 'track: bg or zh');
          const file = path.join(jobsDir, id, 'out', ep, `check-${track}.m4a`);
          return fs.existsSync(file) ? serveFile(req, res, file) : fail(res, 404, 'not found');
        }
        if (route === 'GET /api/part-sound') {
          try {
            const { p, ep } = await reviewPart(url.searchParams.get('videoId'), url.searchParams.get('ep'));
            const part = readPartSound(path.join(jobsDir, p.videoId), ep, p.options.audio, !!p.options.voice.off);
            return send(res, 200, { ok: true, movie: p.options.audio, part });
          } catch (e) {
            return fail(res, (e as { status?: number }).status ?? 400, (e as Error).message);
          }
        }
        if (route === 'GET /api/clip') {
          const id = url.searchParams.get('videoId') ?? '';
          if (!isVideoId(id)) return fail(res, 404, 'not found');
          const set = await readClipSet(path.join(jobsDir, id));
          const clip = set?.clips.find((c) => c.n === Number(url.searchParams.get('n')));
          if (!set || !clip) return fail(res, 404, 'no such teaser');
          const video = await teaserSource(id, clip.ep);
          if (!video) return fail(res, 409, `${clip.ep} has no video file`);
          const lines = (await partCues(id, clip.ep)).map((c) => ({ n: c.n, start: c.start / 1000, end: c.end / 1000, text: c.km }));
          return send(res, 200, { ok: true, clip, cta: set.cta, hand: set.length === 'hand', video: path.basename(video), durationSec: await lengthOf(video), lines });
        }
        if (route === 'GET /api/clips') {
          const id = url.searchParams.get('videoId') ?? '';
          if (!isVideoId(id)) return fail(res, 404, 'not found');
          return send(res, 200, { ok: true, set: await readClipSet(path.join(jobsDir, id)) });
        }
        if (route === 'GET /api/events') return events(req, res);
        if (route === 'GET /api/load/progress') return send(res, 200, { ok: true, progress: loadProgress });
        if (route === 'GET /api/grab/progress') return send(res, 200, { ok: true, progress: grabProgress });
        if (route === 'GET /api/schedule') return send(res, 200, await scheduleView());
        if (route === 'GET /api/analytics' || route === 'GET /api/analytics/posts') {
          const q = url.searchParams;
          const all = postsFrom(readings.load());
          const args = [localDay(new Date()), q.get('range') ?? '30d', q.get('platform') ?? 'all', q.get('start'), q.get('end')] as const;
          try {
            if (route === 'GET /api/analytics') return send(res, 200, { ok: true, board: analyticsBoard(all, readings.updated(), ...args) });
            return send(res, 200, { ok: true, ...postsPage(all, ...args, Number(q.get('page') ?? 1)) });
          } catch (e) {
            return fail(res, (e as { status?: number }).status ?? 400, (e as Error).message);
          }
        }
        if (route === 'GET /api/agent') return send(res, 200, agentView());
        if (route === 'GET /api/captions') return send(res, 200, { ok: true, captions: await captions.settings(), defaults: DEFAULT_CAPTIONS });
        if (route === 'GET /api/history') return send(res, 200, { ok: true, jobs: await history(jobsDir) });
        if (route === 'GET /api/disk') return send(res, 200, { ok: true, freeBytes: await freeBytes(jobsDir), ...(await disk()) });
        if (route === 'GET /api/keys') return send(res, 200, { ok: true, keys: publicKeys(keysFile) });
        if (route === 'GET /api/saved') return send(res, 200, { ok: true, links: await savedView() });
        if (route === 'GET /api/presets') return send(res, 200, { ok: true, presets: await loadPresets(presetsFile) });
        if (route === 'GET /api/models') {
          const models = Object.fromEntries(
            (Object.keys(ENGINE_MODELS) as Engine[]).map((e) => [
              e,
              ENGINE_MODELS[e].map((name) => {
                const f = modelFile(e, name);
                return { name, downloaded: f === undefined ? null : fs.existsSync(path.join(modelsDir, f)) };
              }),
            ]),
          );
          return send(res, 200, { ok: true, models });
        }
        if (route === 'GET /api/music') {
          const { moods, measured } = await measureMusic(() => refreshMoods(musicDir));
          return send(res, 200, { ok: true, ...musicList(musicDir, moods), measured });
        }
        if (route === 'GET /api/music/file') {
          const name = url.searchParams.get('name') ?? '';
          if (!isMusicName(name) || !listMusic(musicDir).includes(name)) return send(res, 404, { ok: false, error: `${name} is not in app/music/` });
          return serveFile(req, res, path.join(musicDir, name));
        }
        if (route === 'GET /api/glossary') return send(res, 200, { ok: true, text: fs.existsSync(glossaryFile) ? await fs.promises.readFile(glossaryFile, 'utf8') : '' });
        if (route === 'GET /api/ui-settings') return send(res, 200, { ok: true, ...(await loadUiSettings(uiFile)), blocked: notify.blocked(), supported: notify.supported });

        if (route === 'GET /api/srt') {
          try {
            const { km, source, genders } = await reviewFiles(url.searchParams.get('videoId'), url.searchParams.get('ep'));
            const text = (f: string) => (fs.existsSync(f) ? fs.promises.readFile(f, 'utf8') : Promise.resolve(''));
            // One damaged genders.json must not break the whole Lines page: read it in a try, fall back to no marks.
            let marks: unknown = {};
            if (genders && fs.existsSync(genders)) {
              try {
                marks = JSON.parse(await text(genders));
              } catch (e) {
                console.error(`genders.json unreadable: ${(e as Error).message}`);
              }
            }
            return send(res, 200, { ok: true, cues: readCues(await text(km), await text(source)), genders: marks });
          } catch (e) {
            return fail(res, (e as { status?: number }).status ?? 400, (e as Error).message);
          }
        }

        if (route === 'GET /api/sync') {
          try {
            const p = await jobOf({ videoId: url.searchParams.get('videoId') });
            const epId = url.searchParams.get('ep') ?? '';
            if (!/^ep\d{2}$/.test(epId) || !p.episodes.some((e) => e.id === epId)) throw Object.assign(new Error(`no such part: ${epId}`), { status: 404 });
            const kept = path.join(jobsDir, p.videoId, 'out', epId, 'sync-report.json');
            const file = fs.existsSync(kept) ? kept : path.join(jobsDir, p.videoId, 'work', epId, 'sync-report.json');
            if (!fs.existsSync(file)) throw Object.assign(new Error('This part has no sync report. Make the part again to get one.'), { status: 404 });
            let cues: unknown[] = [];
            try {
              const { km, source } = await reviewFiles(p.videoId, epId);
              const text = (f: string) => (fs.existsSync(f) ? fs.promises.readFile(f, 'utf8') : Promise.resolve(''));
              cues = readCues(await text(km), await text(source));
            } catch {
              // The lines cannot be read now (the part is running): the report still shows, without text.
            }
            return send(res, 200, { ok: true, report: JSON.parse(await fs.promises.readFile(file, 'utf8')), cues });
          } catch (e) {
            return fail(res, (e as { status?: number }).status ?? 400, (e as Error).message);
          }
        }

        if (route === 'GET /api/report') {
          try {
            const p = await jobOf({ videoId: url.searchParams.get('videoId') });
            const file = path.join(jobsDir, p.videoId, 'issues.json');
            const found: Issue[] = [];
            const known: string[] = [];
            const read = (f: string) => (fs.existsSync(f) ? fs.promises.readFile(f, 'utf8') : Promise.resolve(''));
            for (const e of p.episodes) {
              if (e.status === 'cancelled') continue;
              const out = path.join(jobsDir, p.videoId, 'out', e.id, 'sync-report.json');
              const syncText = await read(fs.existsSync(out) ? out : path.join(jobsDir, p.videoId, 'work', e.id, 'sync-report.json'));
              let sync;
              try {
                const parsed = syncText ? JSON.parse(syncText) : undefined;
                const ok = parsed && Array.isArray(parsed.flagged) && Array.isArray(parsed.missingSpeech) && parsed.flagged.every((r: { start?: unknown; end?: unknown }) => r && typeof r.start === 'number' && typeof r.end === 'number');
                sync = ok ? parsed : undefined;
              } catch {
              }
              let cues;
              try {
                const f = await reviewFiles(p.videoId, e.id);
                const kmText = await read(f.km);
                if (kmText) cues = readCues(kmText, await read(f.source)); // An unreadable file must not look like "all fixed"
              } catch {
              }
              let voices;
              try {
                const v = JSON.parse(await read(path.join(jobsDir, p.videoId, fs.existsSync(path.join(jobsDir, p.videoId, 'out', e.id, 'voices-report.json')) ? 'out' : 'work', e.id, 'voices-report.json')) || 'null');
                voices = v && [v.lines, v.male, v.female].every((x) => Number.isInteger(x)) ? (v as VoicesRaw) : undefined;
              } catch {
              }
              const c = collect(e, sync, cues, voices, targetOf(p.options) === 'km');
              found.push(...c.issues);
              known.push(...c.known);
            }
            const before = ((await readJson(file)) ?? {}) as Store;
            const store = reconcile(before, found, known, new Date().toISOString());
            if (JSON.stringify(store) !== JSON.stringify(before)) await writeJsonAtomic(file, store);
            const parts = p.episodes.filter((e) => e.status !== 'cancelled');
            const shown = new Set(parts.map((e) => e.id));
            return send(res, 200, { ok: true, parts: parts.map((e) => ({ id: e.id, title: e.title, status: e.status })), entries: Object.values(store).filter((x) => shown.has(x.issue.ep)) });
          } catch (e) {
            return fail(res, (e as { status?: number }).status ?? 400, (e as Error).message);
          }
        }

        if (route === 'GET /api/template-sample') {
          const q = url.searchParams;
          const id = q.get('id') ?? '';
          const lang = q.get('lang') ?? 'km';
          if (!(SAMPLE_LOOKS as readonly string[]).includes(id)) return fail(res, 400, 'id: unknown look');
          if (lang !== 'km' && lang !== 'en') return fail(res, 400, 'lang: km or en');
          const ass = sampleAss(id as SampleLook, lang);
          const file = path.join(jobsDir, '.cache', 'template-samples', `${id}-${lang}-${createHash('sha1').update(ass).digest('hex').slice(0, 12)}.jpg`);
          if (!fs.existsSync(file)) {
            const job = sampling.catch(() => undefined).then(() => (fs.existsSync(file) ? undefined : sampleFn(ass, file)));
            sampling = job;
            try {
              await job;
            } catch (e) {
              return fail(res, 500, (e as Error).message);
            }
          }
          res.setHeader('Cache-Control', 'max-age=3600');
          return serveFile(req, res, file);
        }

        if (route === 'GET /api/sub-preview') {
          const q = url.searchParams;
          const plain = q.get('plain') === '1';
          const style = q.get('style');
          const position = q.get('position');
          if (!plain && ((style !== 'outline' && style !== 'box') || (position !== 'bottom' && position !== 'top'))) return fail(res, 400, 'style or position: unknown value');
          const id = q.get('videoId') ?? '';
          if (!isVideoId(id)) return fail(res, 404, 'not found');
          const p = await readProgress(id, jobsDir);
          const src = path.join(jobsDir, id, 'source.mp4');
          if (!p || !fs.existsSync(src)) return fail(res, 404, 'this movie has no video yet');
          const at = Math.min(Math.max(0, Number(q.get('at')) || p.durationSec * 0.3), Math.max(0, p.durationSec - 1));
          let hidden: Partial<Look> | undefined;
          if (!plain) {
            try {
              hidden = validateHide(q.get('hide') ?? 'none', { top: Number(q.get('bandTop') ?? 0.78), height: Number(q.get('bandHeight') ?? 0.12) }, q.get('cover') ?? 'frostedSoft', 'hide');
              const logo = q.get('logo');
              if (logo !== null) {
                if (!(LOGO_CORNERS as readonly string[]).includes(logo)) throw new Error('logo: unknown corner');
                hidden = { ...hidden, logo: logo as LogoCorner };
              }
              if (q.get('balanced') === '1') hidden = { ...hidden, balanced: true as const };
              if (q.get('raised') === '1') hidden = { ...hidden, raised: true as const };
              const textSize = q.get('textSize');
              if (textSize !== null) {
                if (!(TEXT_SIZES as readonly string[]).includes(textSize)) throw new Error('textSize: must be auto, big or huge');
                hidden = { ...hidden, textSize: textSize as TextSize };
              }
              const fxQ = { ...Object.fromEntries(FX_FLAGS.filter((k) => q.get(k) === '1').map((k) => [k, true])), ...Object.fromEntries(['grade', 'clean', 'texture', 'border', 'light', 'punch', 'tilt'].filter((k) => q.get(k)).map((k) => [k, q.get(k)])) };
              if (Object.keys(fxQ).length) hidden = { ...hidden, fx: validateFx(fxQ, 'fx') };
              if (q.get('flip') === '1') hidden = { ...hidden, flip: true as const };
              if (q.get('glow') === '1') hidden = { ...hidden, glow: true as const };
              if (q.get('beside') === '1') hidden = { ...hidden, beside: true as const };
              if (q.get('lang') === 'en') hidden = { ...hidden, language: 'en' as const };
              const crop = q.get('crop');
              if (crop) {
                const [x, y, w, h] = crop.split(',').map(Number);
                hidden = { ...hidden, crop: validateCrop({ x, y, w, h }, 'crop') };
              }
              const template = q.get('template');
              if (template !== null) {
                if (!(TEMPLATE_IDS as readonly string[]).includes(template)) throw new Error('template: unknown look');
                if (style !== 'outline') throw new Error('template: a template sets its own look: style must be "outline"');
                hidden = { ...hidden, template: template as TemplateId };
              }
              const overlay = q.get('overlay');
              if (overlay !== null) hidden = { ...hidden, overlay: checkMovieText(JSON.parse(overlay), hidden.language ?? 'km', 'overlay') };
              const strength = q.get('blurStrength');
              if (strength !== null) hidden = { ...hidden, blurStrength: validateStrength(Number(strength), 'blurStrength') };
            } catch (e) {
              return fail(res, 400, (e as Error).message);
            }
          }
          const out = path.join(jobsDir, id, plain ? 'preview-plain.jpg' : `preview-${style}-${position}.jpg`);
          const make = (t: number) => (plain ? plainFrame(src, out, t) : previewFrame(src, out, t, { style: style as 'outline' | 'box', position: position as 'bottom' | 'top', ...hidden! }, q.get('text') !== '0'));
          // The real video can be shorter than the recorded length: then the first frame is shown instead of nothing.
          let pic = 1;
          const render = async (): Promise<number> => {
            try {
              pic = (await make(at)) ?? 1;
              return at;
            } catch (e) {
              if (at <= 0) throw e;
              pic = (await make(0)) ?? 1;
              return 0;
            }
          };
          const job = (previews.get(out) ?? Promise.resolve()).catch(() => undefined).then(render);
          previews.set(out, job);
          let used: number;
          try {
            used = await job;
          } finally {
            if (previews.get(out) === job) previews.delete(out);
          }
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('X-Preview-At', used.toFixed(1));
          res.setHeader('X-Preview-Pic', pic.toFixed(4));
          return serveFile(req, res, out);
        }

        const fullThumb = /^\/files\/([^/]+)\/cover\/full\.thumb\.jpg$/.exec(url.pathname);
        if ((req.method === 'GET' || req.method === 'HEAD') && fullThumb) {
          if (!isVideoId(fullThumb[1]!)) return fail(res, 404, 'not found');
          const file = path.join(coverPaths(fullThumb[1]!, jobsDir).dir, 'full.thumb.jpg');
          if (!fs.existsSync(file)) return fail(res, 404, 'not found');
          res.setHeader('Cache-Control', 'no-cache');
          return serveFile(req, res, file);
        }
        const coverFile = /^\/files\/([^/]+)\/cover\/(ep\d{2})(\.thumb)?\.jpg$/.exec(url.pathname);
        if ((req.method === 'GET' || req.method === 'HEAD') && coverFile) {
          if (!isVideoId(coverFile[1]!)) return fail(res, 404, 'not found');
          const p = coverPaths(coverFile[1]!, jobsDir);
          const file = coverFile[3] ? p.thumb(coverFile[2]!) : p.image(coverFile[2]!);
          if (!fs.existsSync(file)) return fail(res, 404, 'not found');
          res.setHeader('Cache-Control', 'no-cache');
          return serveFile(req, res, file);
        }
        const coverSource = /^\/files\/([^/]+)\/cover\/(source|landscape|site)$/.exec(url.pathname);
        if ((req.method === 'GET' || req.method === 'HEAD') && (coverSource || url.pathname === '/files/logo.png')) {
          let file: string | null = logoFile;
          if (coverSource) {
            if (!isVideoId(coverSource[1]!)) return fail(res, 404, 'not found');
            file = coverSource[2] === 'site' ? path.join(jobDir(coverSource[1]!, jobsDir), SITE_COVER) : coverPaths(coverSource[1]!, jobsDir)[coverSource[2] as 'source' | 'landscape'];
          }
          if (!file || !fs.existsSync(file)) return fail(res, 404, 'not found');
          res.setHeader('Cache-Control', 'no-cache');
          return serveFile(req, res, file);
        }
        if (route === 'GET /api/cover') {
          const id = url.searchParams.get('videoId') ?? '';
          try {
            assertVideoId(id);
          } catch {
            return fail(res, 400, 'need videoId');
          }
          await covers.prepare(id).catch(() => undefined);
          return send(res, 200, { ok: true, ...(await covers.status(id)), prompt: await coverPrompt.current(id), story: await readStory(id, jobsDir), originalTitle: readOriginalTitle(id, jobsDir) });
        }
        if (route === 'PUT /api/cover') {
          if (req.headers.origin && req.headers.origin !== `http://${host}`) return fail(res, 403, 'bad Origin header');
          if (!(req.headers['content-type'] ?? '').startsWith('image/')) return fail(res, 415, 'content-type must be an image');
          const id = url.searchParams.get('videoId') ?? '';
          try {
            assertVideoId(id);
          } catch {
            return fail(res, 400, 'need videoId');
          }
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const c of req) {
            size += (c as Buffer).length;
            if (size > COVER_MAX_BYTES) {
              res.setHeader('Connection', 'close');
              return fail(res, 413, 'The cover must be at most 15 MB.');
            }
            chunks.push(c as Buffer);
          }
          // ?shape=landscape: the full video's 16:9 YouTube picture; otherwise the cover the parts are made from.
          const shape = url.searchParams.get('shape') ?? 'portrait';
          if (shape !== 'portrait' && shape !== 'landscape') return fail(res, 400, 'shape must be portrait or landscape');
          const landscape = shape === 'landscape';
          try {
            await covers.save(id, Buffer.concat(chunks), shape);
            if (!landscape) await covers.prepare(id);
          } catch (e) {
            return fail(res, e instanceof CoverError ? e.status : 500, (e as Error).message);
          }
          return send(res, 200, { ok: true, ...(await covers.status(id)) });
        }

        const full = /^\/files\/([^/]+)\/full\.mp4$/.exec(url.pathname);
        if ((req.method === 'GET' || req.method === 'HEAD') && full) {
          const id = full[1]!;
          if (!isVideoId(id)) return fail(res, 404, 'not found');
          const p = await readProgress(id, jobsDir);
          if (!p) return fail(res, 404, 'not found');
          const key = path.join(jobsDir, id, 'out', 'full.mp4');
          let file;
          try {
            await shared(key, () => renderNext(() => joinParts(p, jobsDir)));
            file = await joinParts(p, jobsDir);
          } catch (e) {
            return fail(res, 409, (e as Error).message);
          }
          res.setHeader('Content-Disposition', attachment(fullName(p)));
          return serveFile(req, res, file);
        }

        const thumb = /^\/files\/([^/]+)\/thumb\.jpg$/.exec(url.pathname);
        if (req.method === 'GET' && thumb) {
          const id = thumb[1]!;
          if (!isVideoId(id)) return fail(res, 404, 'not found');
          if (!thumbs.has(id)) thumbs.set(id, thumbnail(id, jobsDir).finally(() => thumbs.delete(id)));
          const file = await thumbs.get(id);
          return file ? serveFile(req, res, file) : fail(res, 404, 'not found');
        }

        const dl = /^\/files\/([^/]+)\/(ep\d{2})\/download$/.exec(url.pathname);
        if ((req.method === 'GET' || req.method === 'HEAD') && dl) {
          const [, id, ep] = dl as unknown as [string, string, string];
          const what = url.searchParams.get('file');
          const asked = url.searchParams.get('speed') ?? '1';
          const speed = asked === '1' ? '1' : parseSpeed(asked);
          if (!isVideoId(id)) return fail(res, 404, 'not found');
          if (!speed || (what !== 'video' && what !== 'voice' && what !== 'srt')) return fail(res, 404, 'not found');
          const p = await readProgress(id, jobsDir);
          if (!p || p.episodes.find((e) => e.id === ep)?.status !== 'done') return fail(res, 404, 'not found');
          let got;
          try {
            got = await downloadFile(p, ep, what, speed, url.searchParams.get('music') !== '0');
          } catch (e) {
            res.setHeader('X-Error', encodeURIComponent((e as Error).message));
            return fail(res, (e as { status?: number }).status ?? 500, (e as Error).message);
          }
          res.setHeader('Content-Disposition', attachment(got.name));
          return serveFile(req, res, got.file);
        }

        if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/files/')) {
          const m = /^\/files\/([^/]+)\/(ep\d{2})\/([A-Za-z0-9._-]+)$/.exec(url.pathname);
          if (!m) return fail(res, 404, 'not found');
          const [, id, ep, name] = m as unknown as [string, string, string, string];
          if (!isVideoId(id)) return fail(res, 404, 'not found');
          if (name === 'dubbed.mp4') {
            const p = await readProgress(id, jobsDir);
            const file = p && findDubbed(p, ep, jobsDir);
            return file ? serveFile(req, res, file) : fail(res, 404, 'not found');
          }
          if (name === 'part-source.mp4') {
            const p = await readProgress(id, jobsDir);
            const e = p?.episodes.find((x) => x.id === ep);
            const dir = path.resolve(jobsDir, id);
            const file = e ? path.resolve(dir, e.file) : null;
            return file && file.startsWith(dir + path.sep) && fs.existsSync(file) ? serveFile(req, res, file) : fail(res, 404, 'not found');
          }
          const asked = name.startsWith(`${ep}_`) && name.endsWith('x.mp4') ? name.slice(ep.length + 1, -'x.mp4'.length) : null;
          const speed = asked === null ? null : parseSpeed(asked);
          if (asked !== null && !speed) return fail(res, 404, 'not found');
          const clip = /^ep\d{2}_clip([1-5])\.mp4$/.exec(name);
          if (!speed && !(clip && name.startsWith(`${ep}_`)) && ![`${ep}.mp4`, `${ep}_full.mp4`, `${ep}_cliffhanger.mp4`, `${ep}_cut.mp4`, 'km.srt', 'en.srt', 'source.srt', 'zh-cn.srt', 'km.m4a', 'en.m4a', 'voice-only.m4a'].includes(name)) return fail(res, 404, 'not found');
          const file = path.join(jobsDir, id, 'out', ep, speed ? `${ep}_${speed}x.mp4` : name);
          if (speed) await speedCopy(id, ep, speed).catch((e: Error) => console.error(`speed copy ${id} ${ep} ${speed}x failed: ${e.message}`));
          if (!fs.existsSync(file)) return fail(res, 404, 'not found');
          const p = name.endsWith('.mp4') ? await readProgress(id, jobsDir) : null;
          if (p && clip) res.setHeader('Content-Disposition', attachment(`${safeFolderName(p.title)} - Clip ${clip[1]}.mp4`));
          else if (p) res.setHeader('Content-Disposition', attachment(name.endsWith('_cliffhanger.mp4') ? downloadName(p, ep, speed).replace(/\.mp4$/, ' (cliffhanger).mp4') : name.endsWith('_cut.mp4') ? downloadName(p, ep, speed).replace(/\.mp4$/, ' (cut).mp4') : downloadName(p, ep, speed)));
          return serveFile(req, res, file);
        }

        if (route === 'GET /api/voice') {
          try {
            return send(res, 200, { ok: true, ...(await voiceState(voiceLang(url.searchParams.get('lang')), voiceDir)) });
          } catch (e) {
            return fail(res, e instanceof VoiceError ? e.status : 500, (e as Error).message);
          }
        }
        if (route === 'GET /api/voice/audio') {
          const which = url.searchParams.get('which');
          let lang;
          try {
            lang = voiceLang(url.searchParams.get('lang'));
          } catch (e) {
            return fail(res, 400, (e as Error).message);
          }
          const file = which === 'saved' ? savedFiles(lang, voiceDir).wav : which === 'pending' ? pendingFiles(lang, voiceDir).wav : null;
          if (!file || !fs.existsSync(file)) return fail(res, 404, 'not found');
          res.setHeader('Cache-Control', 'no-store');
          return serveFile(req, res, file);
        }
        if (route === 'PUT /api/logo') {
          res.setHeader('Connection', 'close'); // A refused upload must not keep the rest of the body coming
          if (req.headers.origin && req.headers.origin !== `http://${host}`) return fail(res, 403, 'bad Origin header');
          if (!(req.headers['content-type'] ?? '').startsWith('image/png')) return fail(res, 415, 'The logo must be a PNG file.');
          const chunks: Buffer[] = [];
          let bytes = 0;
          for await (const c of req as AsyncIterable<Buffer>) {
            if ((bytes += c.length) > LOGO_MAX_BYTES) return fail(res, 413, 'The logo must be under 5 MB.');
            chunks.push(c);
          }
          const png = Buffer.concat(chunks);
          if (!png.subarray(0, 8).equals(PNG_SIGNATURE)) return fail(res, 415, 'The logo must be a PNG file.');
          await writeFileAtomic(logoFile, png);
          return send(res, 200, { ok: true });
        }
        if (route === 'PUT /api/voice') {
          res.setHeader('Connection', 'close'); // A refused upload must not keep the rest of the body coming
          if (req.headers.origin && req.headers.origin !== `http://${host}`) return fail(res, 403, 'bad Origin header');
          const ct = req.headers['content-type'] ?? '';
          if (!/^(audio|video)\//.test(ct) && !ct.startsWith('application/octet-stream')) return fail(res, 415, 'content-type must be audio/*, video/* or application/octet-stream');
          if (voiceBusy) return fail(res, 409, 'Another clip is being converted: wait for it to finish.');
          let lang, cut;
          try {
            lang = voiceLang(url.searchParams.get('lang'));
            cut = parseCut(url.searchParams.get('from'), url.searchParams.get('to'));
          } catch (e) {
            return fail(res, 400, (e as Error).message);
          }
          voiceBusy = true;
          try {
            const pending = await prepareClip(req, lang, cut, { dir: voiceDir, guess: deps.guessWords ?? guessWords });
            console.log(`voice clip converted (${pending.seconds} s), waiting for Save`);
            return send(res, 200, { ok: true, pending });
          } catch (e) {
            return fail(res, e instanceof VoiceError ? e.status : 500, (e as Error).message);
          } finally {
            voiceBusy = false;
          }
        }

        if (route === 'PUT /api/upload') {
          res.setHeader('Connection', 'close'); // A refused upload must not keep the rest of a large body coming
          if (req.headers.origin && req.headers.origin !== `http://${host}`) return fail(res, 403, 'bad Origin header');
          const ct = req.headers['content-type'] ?? '';
          if (!ct.startsWith('application/octet-stream') && !ct.startsWith('video/')) return fail(res, 415, 'content-type must be application/octet-stream or video/*');
          let r;
          try {
            r = await upload(req, url);
          } catch (e) {
            const bad = e instanceof UploadError || /^(name|mode|X-Options|options)/.test((e as Error).message);
            return fail(res, bad ? 400 : 500, (e as Error).message);
          }
          return send(res, r.status, r.body);
        }

        const POSTS = ['/api/start', '/api/resume', '/api/cancel', '/api/focus', '/api/reveal', '/api/delete', '/api/rerun'];
        if ((req.method === 'POST' && (POSTS.includes(url.pathname) || url.pathname.startsWith('/api/queue/'))) || JSON_ROUTES[route]) {
          // A plain <form> from another site cannot send application/json, and a fetch from another site carries an
          // Origin.
          if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return fail(res, 415, 'content-type must be application/json');
          if (req.headers.origin && req.headers.origin !== `http://${host}`) return fail(res, 403, 'bad Origin header');
          let r;
          try {
            const body = await readBody(req, route === 'PUT /api/srt' || route === 'PUT /api/glossary' || route === 'PUT /api/part-edit' ? 2_000_000 : route.startsWith('POST /api/schedule/') || route === 'PUT /api/captions' || route === 'POST /api/quick-queue' || route === 'POST /api/agent/send' ? 100_000 : 10_000);
            r = await (JSON_ROUTES[route] ? JSON_ROUTES[route]!(body)
              : url.pathname === '/api/start' ? start(body)
              : url.pathname === '/api/resume' ? resume(body)
              : url.pathname === '/api/cancel' ? setCancelled(body)
              : url.pathname === '/api/focus' ? setFocus(body)
              : url.pathname === '/api/reveal' ? reveal(body)
              : url.pathname === '/api/delete' ? deleteMovie(body)
              : url.pathname === '/api/rerun' ? rerun(body)
              : queueAction(url.pathname.slice('/api/queue/'.length), body));
          } catch (e) {
            return fail(res, (e as { status?: number }).status ?? 400, (e as Error).message);
          }
          return send(res, r.status, r.body);
        }
        return fail(res, 404, 'not found');
      } catch (e) {
        if (!res.headersSent) fail(res, 500, (e as Error).message);
        else res.end();
      }
    })();
  });

  return {
    server,
    startBackground() {
      const stops = [plan.startSender(), readings.startAutoFetch()];
      return () => stops.forEach((s) => s());
    },
    stop() {
      movies.stop();
    },
  };
}
