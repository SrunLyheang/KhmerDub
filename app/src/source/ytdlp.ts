import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { COOKIES_FILE, settings } from '../core/config.js';
import { probeDuration } from '../media/ffprobe.js';
import { loadSettings, validateOptions, type Options } from '../render/options.js';
import { jobDir, readProgress, writeProgress } from '../core/progress.js';
import { run } from '../core/proc.js';
import { proxyEnv } from '../server/notify.js';
import { parseVideoUrl } from './sources.js';
import { writeJsonAtomic, renameRetryingSync } from '../core/atomic.js';

export interface VideoInfo {
  id: string;
  title: string;
  description?: string;
  duration?: number;
  width?: number;
  height?: number;
}

// Pure so it can be tested with canned JSON.
export function parseInfo(stdout: string): VideoInfo {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw new Error('yt-dlp info: not valid JSON');
  }
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  if (typeof o.id !== 'string' || !o.id) throw new Error('yt-dlp info: id missing');
  if (typeof o.title !== 'string') throw new Error('yt-dlp info: title missing');
  const description = typeof o.description === 'string' && o.description.trim() ? { description: o.description } : {};
  const size = typeof o.width === 'number' && o.width > 0 && typeof o.height === 'number' && o.height > 0 ? { width: o.width, height: o.height } : {};
  const title = fullTitle(o.title, description.description);
  if (o.duration == null) return { id: o.id, title, ...description, ...size };
  if (typeof o.duration !== 'number' || !(o.duration > 0)) throw new Error('yt-dlp info: duration not positive');
  return { id: o.id, title, ...description, duration: o.duration, ...size };
}

export function fullTitle(title: string, description?: string): string {
  if (!title.endsWith('...') || !description) return title;
  const head = title.slice(0, -3);
  if (!head.trim() || !description.startsWith(head)) return title;
  const end = /[.!?。！？]/.exec(description.slice(head.length));
  const full = (end ? description.slice(0, head.length + end.index + 1) : description.replace(/(\s+#\S+)+\s*$/, '')).trim();
  return full.length <= 200 ? full : title;
}

// Highest bitrate whose short side is at most `max`: the old "first 1080p" pick was a 0.6 Mbps AV1 stream when a 5
// Mbps H.264 existed. A hard filter, not a sort: with nothing small enough yt-dlp fails rather than take a bigger
// one. Short side, not height: a vertical TikTok's 1080p is 1080x1920 and its only file with sound is 720x1280, so a
// height limit left nothing with sound ("Requested format is not available"). Unknown shape: height, as for a
// landscape video. TikTok: its only audio-only format ("audio") is the post's music, not the film's sound, and its
// best picture (h265) has no sound. So skip "audio" and take the sound from the best file that has picture + sound;
// the multistreams flag keeps that second file and "-map -1:v" drops its smaller picture in the merge. No `max`: no
// size limit (Download only).
export function formatSelector(max: number | undefined, info: Pick<VideoInfo, 'width' | 'height'>): string {
  const side = info.width && info.height && info.height > info.width ? 'width' : 'height';
  const fit = max === undefined ? '' : `[${side}<=${max}]`;
  return `bv*${fit}+ba[format_id!=audio]/bv${fit}+b${fit}/b${fit}`;
}

// App/cookies.txt when it exists, otherwise the browser's own cookies, otherwise none.
export const loginCookies = (file = COOKIES_FILE, browser = settings.cookiesBrowser): string[] =>
  fs.existsSync(file) ? ['--cookies', file] : browser ? ['--cookies-from-browser', browser] : [];

// TikTok answers 403 to some browsers' cookies (Opera) and works without any, so it gets none.
const cookiesFor = (url: string) => (/(^|\.)tiktok\.com\//.test(url.replace(/^https?:\/\//, '')) ? [] : loginCookies());

const HAS_ARIA2 = spawnSync('aria2c', ['--version']).status === 0;
export const fastDownloader = (url: string, hasAria2 = HAS_ARIA2): string[] =>
  hasAria2 && /(^|\.)(bilibili\.com|b23\.tv)\//.test(url.replace(/^https?:\/\//, ''))
    ? ['--downloader', 'aria2c', '--downloader-args', 'aria2c:-x 16 -s 16 -k 1M --summary-interval=1']
    : [];

const LOGIN = 'app/cookies.txt, or the browser in MT_COOKIES_BROWSER';
const HINTS: [RegExp, string][] = [
  [/Sign in to confirm/i, `the site wants a login: log in to it in your browser and give yt-dlp the cookies (${LOGIN}).`],
  [/Fresh cookies|cookies are needed/i, `open the site once in your browser (log in if it asks), then try again; Douyin needs fresh cookies (${LOGIN}).`],
  [/No supported JavaScript runtime|n challenge|nsig/i, 'install Deno (`brew install deno`) and update yt-dlp (`brew upgrade yt-dlp`).'],
  [/\[TikTok\][^\n]*No video formats found/i, "the site gave no download link for this video (TikTok does this when the creator blocks downloads). Updating yt-dlp won't help; screen-record it and import the file, or use another source."],
  [/Log in for access/i, `log in to TikTok in your browser, then try again (${LOGIN}).`],
  [/Requested format is not available/i, `no file of this video fits the size limit (settings.maxHeight = ${settings.maxHeight}, the short side) with sound. Run \`yt-dlp -F <link>\` to see what the site offers; if it lists nothing usable, update yt-dlp (\`brew upgrade yt-dlp\`).`],
  [/HTTP Error 403/i, 'update yt-dlp (`brew upgrade yt-dlp`); the site changed something.'],
];

export function failure(what: string, stderrTail: string[]): Error {
  const tail = stderrTail.join('\n');
  const hint = HINTS.find(([re]) => re.test(tail));
  return new Error(`${what}\n${tail}${hint ? `\nHint: ${hint[1]}` : ''}`);
}

// Also returns the cookie args that worked, so the download uses the same ones. A TikTok marked sensitive ("Log in
// for access") needs the login, so it retries once with the browser's cookies.
export async function fetchInfo(url: string, signal?: AbortSignal): Promise<{ info: VideoInfo; cookies: string[] }> {
  let cookies = cookiesFor(url);
  for (;;) {
    const out: string[] = [];
    const { code, stderrTail } = await run('yt-dlp', ['--dump-json', '--no-playlist', ...cookies, url], {
      env: proxyEnv(),
      ...(signal && { signal }),
      onStdoutLine: (l) => out.push(l),
    });
    if (code === 0) return { info: parseInfo(out.join('\n')), cookies };
    if (!cookies.length && loginCookies().length && /Log in for access/i.test(stderrTail.join('\n'))) {
      cookies = loginCookies(); // No cookies to try: falls through to the error instead of looping
      continue;
    }
    throw failure(`yt-dlp could not read the video info (exit ${code})`, stderrTail);
  }
}

// "Download only": the original video at the best quality the site has, saved as ~/Downloads/<title>/<title>.mp4. No
// job, no size limit; same cookies and TikTok sound rule as download. yt-dlp makes the title safe for a file name;
// --print gives the final path once the merge is done. --no-quiet: --print alone hides the progress lines
// nextProgress reads.
export async function downloadOriginal(input: string, onProgress?: (p: LoadProgress) => void, root = path.join(os.homedir(), 'Downloads')): Promise<string> {
  const { url } = parseVideoUrl(input);
  onProgress?.({ stage: 'info' });
  const { info, cookies } = await fetchInfo(url);
  let progress: LoadProgress = { stage: 'info', title: info.title };
  onProgress?.(progress);
  const out: string[] = [];
  const template = path.join(root, '%(title).150B', '%(title).150B.%(ext)s');
  const stdout = (l: string) => {
    const next = nextProgress(progress, l);
    if (next !== progress) onProgress?.((progress = next));
    if (!l.startsWith('MTPROG ') && !ARIA2_LINE.test(l.trim())) out.push(l);
  };
  const { code, stderrTail } = await run('yt-dlp', [
    '-f', formatSelector(undefined, info), '-S', 'lang,res,br',
    '--video-multistreams', '--postprocessor-args', 'Merger+ffmpeg_o:-map -1:v?',
    '--merge-output-format', 'mp4',
    '--no-playlist', ...cookies, ...fastDownloader(url),
    '-o', template,
    '--no-quiet', '--newline', '--progress', '--progress-template', PROGRESS_TEMPLATE,
    '--print', 'after_move:filepath', url,
  ], { env: proxyEnv(), onStdoutLine: stdout });
  if (code !== 0) throw failure(`download failed (exit ${code})`, stderrTail);
  const file = out.at(-1);
  if (!file || !fs.existsSync(file)) throw new Error('download finished but yt-dlp did not say where the file is');
  // The cover picture next to the video, same name: its own run, so a thumbnail that cannot convert never fails the
  // video.
  await run('yt-dlp', ['--skip-download', '--write-thumbnail', '--convert-thumbnails', 'jpg', '--no-playlist', ...cookies, '-o', template, url], { env: proxyEnv() }).catch(() => undefined);
  return file;
}

export interface DownloadResult {
  videoId: string;
  title: string;
  durationSec: number;
  path: string;
  skipped: boolean;
}

export type LoadStage = 'info' | 'video' | 'audio' | 'merging' | 'checking';
export interface LoadProgress {
  stage: LoadStage;
  title?: string;
  downloaded?: number;
  total?: number;
  speed?: number;
  eta?: number;
}
export const LOAD_TAG = 'MTLOAD ';
export function loadLine(line: string): LoadProgress | null {
  if (!line.startsWith(LOAD_TAG)) return null;
  try {
    const p = JSON.parse(line.slice(LOAD_TAG.length)) as LoadProgress;
    return p && typeof p.stage === 'string' ? p : null;
  } catch {
    return null;
  }
}
export const PROGRESS_TEMPLATE = 'download:MTPROG %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s';
const num = (s: string | undefined): number | undefined => {
  const n = Number(s);
  return s !== undefined && s !== 'NA' && s !== 'None' && Number.isFinite(n) && n >= 0 ? n : undefined;
};
export const ARIA2_LINE = /^\[#\w+ ([\d.]+)(B|KiB|MiB|GiB)\/([\d.]+)(B|KiB|MiB|GiB)\(\d+%\)(?:.*? DL:([\d.]+)(B|KiB|MiB|GiB))?(?:.*? ETA:(\w+))?/;
const UNIT: Record<string, number> = { B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 };
const ariaSeconds = (s: string) => [...s.matchAll(/(\d+)([hms])/g)].reduce((t, [, n, u]) => t + Number(n) * (u === 'h' ? 3600 : u === 'm' ? 60 : 1), 0);
export function nextProgress(prev: LoadProgress, line: string): LoadProgress {
  const a = ARIA2_LINE.exec(line.trim());
  if (a) {
    const bytes = (n: string | undefined, u: string | undefined) => (n && u ? Math.round(Number(n) * UNIT[u]!) : 'NA');
    return nextProgress(prev, `MTPROG ${bytes(a[1], a[2])} ${bytes(a[3], a[4])} NA ${bytes(a[5], a[6])} ${a[7] ? ariaSeconds(a[7]) : 'NA'}`);
  }
  const m = /^MTPROG (\S+) (\S+) (\S+) (\S+) (\S+)$/.exec(line.trim());
  if (m) {
    const p: LoadProgress = { stage: prev.stage === 'info' ? 'video' : prev.stage, ...(prev.title ? { title: prev.title } : {}) };
    const downloaded = num(m[1]), total = num(m[2]) ?? num(m[3]), speed = num(m[4]), eta = num(m[5]);
    return { ...p, ...(downloaded !== undefined && { downloaded }), ...(total !== undefined && { total }), ...(speed !== undefined && { speed }), ...(eta !== undefined && { eta }) };
  }
  const base = prev.title ? { title: prev.title } : {};
  if (/^\[download\] Destination: /.test(line)) return { ...base, stage: prev.stage === 'video' && prev.downloaded !== undefined ? 'audio' : 'video' };
  if (/^\[(Merger|Fixup\w*|VideoRemuxer)\]/.test(line)) return { ...base, stage: 'merging' };
  return prev;
}

// The site's own cover picture (YouTube/Bilibili thumbnail), saved as jobs/<id>/site-cover.jpg so it can be sent to
// Gemini with the cover prompt. yt-dlp warns, not fails, when a site has none.
export const SITE_COVER = 'site-cover.jpg';
export const coverArgs = (dir: string): string[] => ['--write-thumbnail', '--convert-thumbnails', 'jpg', '-P', `temp:${dir}`, '-o', `thumbnail:${path.join(dir, 'site-cover')}.%(ext)s`];

// The cover has its own yt-dlp run: --convert-thumbnails runs before the download, so a thumbnail ffmpeg cannot read
// would fail the whole video. Best effort, except a cancel, which goes on to the caller. yt-dlp leaves a.jpeg as it
// is (it counts as jpg), so that one is renamed.
async function fetchCover(dir: string, cookies: string[], url: string, signal?: AbortSignal): Promise<void> {
  await run('yt-dlp', ['--skip-download', ...coverArgs(dir), '--no-playlist', ...cookies, url], { env: proxyEnv(), ...(signal && { signal }) }).catch((e) => {
    if (signal?.aborted) throw e;
  });
  signal?.throwIfAborted();
  const jpeg = path.join(dir, 'site-cover.jpeg');
  try {
    if (fs.existsSync(jpeg) && !fs.existsSync(path.join(dir, SITE_COVER))) fs.renameSync(jpeg, path.join(dir, SITE_COVER));
  } catch (e) {
    console.error(`site cover skipped: ${(e as Error).message}`);
  }
}

// The Download-cover button for a movie whose cover was never fetched (or failed): the same yt-dlp run, but the user
// is told why when it fails, in words (yt-dlp's last lines plus a hint), not a silent hidden row.
export async function fetchSiteCover(id: string, url: string): Promise<void> {
  const dir = jobDir(id);
  if (fs.existsSync(path.join(dir, SITE_COVER))) return;
  const { code, stderrTail } = await run('yt-dlp', ['--skip-download', ...coverArgs(dir), '--no-playlist', ...cookiesFor(url), url], { env: proxyEnv() });
  if (code !== 0) throw failure(`Could not get the cover from ${url}.`, stderrTail);
  const jpeg = path.join(dir, 'site-cover.jpeg');
  if (fs.existsSync(jpeg) && !fs.existsSync(path.join(dir, SITE_COVER))) fs.renameSync(jpeg, path.join(dir, SITE_COVER));
  if (!fs.existsSync(path.join(dir, SITE_COVER))) throw new Error(`The site has no cover picture for this video (yt-dlp found none at ${url}). Upload a picture yourself instead.`);
}

// `options` only matters for a new job. Passing different ones for an existing job is refused (invariant 13).
// `signal` stops yt-dlp (Cancel on New movie); the partial file is kept so the next try resumes.
export async function download(input: string, options?: Options, onProgress?: (p: LoadProgress) => void, signal?: AbortSignal): Promise<DownloadResult> {
  const { id, url } = parseVideoUrl(input);
  const dir = jobDir(id);
  const existing = await readProgress(id);
  if (existing && options && !isDeepStrictEqual(existing.options, validateOptions(options))) {
    throw new Error(`job ${id} already exists with different options; options are locked once a job exists`);
  }

  onProgress?.({ stage: 'info' });
  const { info, cookies } = await fetchInfo(url, signal);
  let progress: LoadProgress = { stage: 'info', title: info.title };
  onProgress?.(progress);
  const source = path.join(dir, 'source.mp4');

  let skipped = false;
  if (fs.existsSync(source)) {
    skipped = info.duration === undefined || Math.abs((await probeDuration(source)) - info.duration) <= 2;
  }

  if (!skipped) {
    fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
    const log = fs.createWriteStream(path.join(dir, 'logs', 'download.log'), { flags: 'a' });
    const part = `${source}.part.mp4`; // Never named source.mp4 until it is complete
    const args = [
      '-f', formatSelector(settings.maxHeight, info), '-S', 'lang,br',
      '--video-multistreams', '--postprocessor-args', 'Merger+ffmpeg_o:-map -1:v?',
      '--merge-output-format', 'mp4',
      '--no-playlist', ...cookies, ...fastDownloader(url),
      '--newline', '--progress', '--progress-template', PROGRESS_TEMPLATE,
      '-o', part, url,
    ];
    const line = (l: string) => log.write(l + '\n');
    const stdout = (l: string) => {
      const next = nextProgress(progress, l);
      if (next !== progress) onProgress?.((progress = next));
      if (!l.startsWith('MTPROG ') && !ARIA2_LINE.test(l.trim())) line(l);
    };
    const { code, stderrTail } = await run('yt-dlp', args, { env: proxyEnv(), onStdoutLine: stdout, onStderrLine: line, ...(signal && { signal }) })
      .finally(() => new Promise((r) => log.end(r)));
    if (code !== 0) throw failure(`download failed (exit ${code}); see jobs/${id}/logs/download.log`, stderrTail);
    if (!fs.existsSync(part)) throw new Error(`download finished but ${part} is missing`);
    renameRetryingSync(part, source);
  }
  // Also a job downloaded before the cover was kept. A missing cover never fails a load.
  if (!fs.existsSync(path.join(dir, SITE_COVER))) await fetchCover(dir, cookies, url, signal);

  onProgress?.({ stage: 'checking', title: info.title });
  const durationSec = await probeDuration(source);
  const result = { videoId: id, title: info.title, durationSec, path: source };

  if (!existing) {
    await writeProgress({
      videoId: id,
      url,
      title: info.title,
      durationSec,
      createdAt: new Date().toISOString(),
      options: options ? validateOptions(options) : await loadSettings(),
      episodes: [],
    });
  }
  return { ...result, skipped };
}
