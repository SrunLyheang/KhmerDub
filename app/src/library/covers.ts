import fs from 'node:fs';
import path from 'node:path';
import { FONTS_DIR, JOBS_DIR, LOGO_FILE } from '../core/config.js';
import { jobDir, readProgress } from '../core/progress.js';
import { oneAtATime, run } from '../core/proc.js';
import { probeDuration, probeSize } from '../media/ffprobe.js';
import { ffFilterPath } from '../media/ffpath.js';
import { readJson, writeJsonAtomic, renameRetryingSync } from '../core/atomic.js';
import { PLATFORMS, type Platform } from '../posting/zernio.js';

// Addition one cover image per movie, and each part gets it with its own number, big, in the middle ("1", "2" … "6").
// YouTube gets it as the custom thumbnail (Zernio: `mediaItems[].thumbnail`, JPEG ≤ 2 MB). the cover is no longer the
// video's first second (viewers saw it every time they opened the video); user, same day: a public TikTok post gets
// it as its cover (Zernio's videoCoverImageUrl, one stitched frame on a creator account); Facebook and TikTok drafts
// can't take one through the API, so their cover is picked in the app. Files: jobs/<id>/cover/source.<jpg|png|webp>
// (the upload), cover/epNN.jpg (the numbered cover at the part's own size), cover/epNN.thumb.jpg (the same, at most
// 1280 px wide, for YouTube). A render is up to date when it is newer than the source; a new upload makes every one
// out of date, and they are made again when needed.

export const MAX_BYTES = 15 * 2 ** 20;
const FONT = path.join(FONTS_DIR, 'KantumruyPro-VariableFont_wght.ttf');

export class CoverError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

// The image kind from its first bytes (never trust a name or a header from the page).
export function sniffImage(b: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export const LOGO_SPOTS = ['top-left', 'top-center', 'bottom-left', 'bottom-center', 'bottom-right', 'none'] as const;
export type LogoSpot = (typeof LOGO_SPOTS)[number];
export const DEFAULT_SPOT: LogoSpot = 'bottom-center';
export interface LogoPoint {
  x: number;
  y: number;
}
export type LogoPos = LogoSpot | LogoPoint;

export function readLogoPos(v: unknown): LogoPos | null {
  if (typeof v === 'string') return LOGO_SPOTS.find((s) => s === v) ?? null;
  const o = typeof v === 'object' && v !== null ? (v as { x?: unknown; y?: unknown }) : {};
  if (typeof o.x !== 'number' || typeof o.y !== 'number' || !Number.isFinite(o.x) || !Number.isFinite(o.y)) return null;
  const r = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
  return { x: r(o.x), y: r(o.y) };
}

export function logoOverlay(spot: LogoPos, margin: number, inset: number): string {
  if (typeof spot !== 'string') return `min(max(0\\,${spot.x}*W-w/2)\\,W-w):min(max(0\\,${spot.y}*H-h/2)\\,H-h)`;
  const x = spot.endsWith('left') ? String(margin) : spot.endsWith('right') ? `W-w-${margin}` : '(W-w)/2';
  const y = spot.startsWith('top') ? String(margin + inset) : `H-h-${margin + inset}`;
  return `${x}:${y}`;
}

export const partNumber = (ep: string): number => Number(ep.replace(/\D/g, '')) || 1;

export const safeInset = (width: number, height: number): number => (height > width ? Math.max(0, Math.round((height - (width * 4) / 3) / 2)) : 0);

// The ffmpeg filter that fills W×H with the cover (cropping what doesn't fit, never stretching) and writes the part
// number big in the top-right corner the middle holds the faces and the headline): white, a thick dark outline and a
// soft shadow, so it reads on any picture. n null: a movie with one part gets no number "do not mark 1 if there is
// only 1 part").
export function coverFilter(width: number, height: number, n: number | null, font = FONT): string {
  const size = Math.round(Math.min(width, height) * 0.3);
  const margin = Math.round(Math.min(width, height) * 0.05);
  const border = Math.max(3, Math.round(size * 0.06));
  const shadow = Math.max(2, Math.round(size * 0.03));
  const fill = [`scale=${width}:${height}:force_original_aspect_ratio=increase`, `crop=${width}:${height}`, 'setsar=1'];
  if (n === null) return fill.join(',');
  return [
    ...fill,
    `drawtext=fontfile=${ffFilterPath(font)}:text=${n}:fontsize=${size}:fontcolor=white:borderw=${border}:bordercolor=black@0.85:shadowx=${shadow}:shadowy=${shadow}:shadowcolor=black@0.6:x=w-text_w-${margin}:y=${margin + safeInset(width, height)}`,
  ].join(',');
}

export interface CoverPaths {
  dir: string;
  source: string | null;
  landscape: string | null;
  image: (ep: string) => string;
  thumb: (ep: string) => string;
  intro: (ep: string) => string;
  partVideo: (ep: string) => string;
}

export function coverPaths(videoId: string, jobsDir = JOBS_DIR): CoverPaths {
  const job = jobDir(videoId, jobsDir);
  const dir = path.join(job, 'cover');
  const find = (name: string) => ['jpg', 'png', 'webp'].map((e) => path.join(dir, `${name}.${e}`)).find((f) => fs.existsSync(f)) ?? null;
  return {
    dir,
    source: find('source'),
    landscape: find('landscape'),
    image: (ep) => path.join(dir, `${ep}.safe.jpg`),
    thumb: (ep) => path.join(dir, `${ep}.safe.thumb.jpg`),
    intro: (ep) => path.join(job, 'out', ep, `${ep}_cover.mp4`),
    partVideo: (ep) => path.join(job, 'out', ep, `${ep}.mp4`),
  };
}

const fresh = (file: string, source: string) => fs.existsSync(file) && fs.statSync(file).mtimeMs >= fs.statSync(source).mtimeMs;

async function ffmpeg(args: string[], out: string, what: string): Promise<void> {
  const part = out.replace(/(\.\w+)$/, '.part$1');
  const { code, stderrTail } = await run('ffmpeg', ['-y', '-nostats', '-hide_banner', ...args, part]);
  if (code !== 0) {
    fs.rmSync(part, { force: true });
    throw new CoverError(`ffmpeg could not make the ${what} (exit ${code}): ${stderrTail.slice(-4).join(' | ')}`, 500);
  }
  renameRetryingSync(part, out);
}

export function makeCovers(deps: { jobsDir?: string } = {}) {
  const jobsDir = deps.jobsDir ?? JOBS_DIR;
  const queue = oneAtATime();
  const layoutFile = (videoId: string) => path.join(coverPaths(videoId, jobsDir).dir, 'layout.json');
  const renderBase = (videoId: string) => {
    const p = coverPaths(videoId, jobsDir);
    return Math.max(...[p.source, path.join(p.dir, 'numbering'), layoutFile(videoId)].map((f) => (f && fs.existsSync(f) ? fs.statSync(f).mtimeMs : 0)));
  };
  const thumbsFile = (videoId: string) => path.join(jobDir(videoId, jobsDir), 'cover-thumbs.json');
  async function thumbPlatforms(videoId: string): Promise<Platform[]> {
    const raw = (await readJson(thumbsFile(videoId)).catch(() => readJson(path.join(coverPaths(videoId, jobsDir).dir, 'thumbs.json'))).catch(() => undefined)) as { platforms?: unknown } | undefined;
    return Array.isArray(raw?.platforms) ? PLATFORMS.filter((p) => (raw!.platforms as unknown[]).includes(p)) : [...PLATFORMS];
  }
  async function logoSpot(videoId: string): Promise<LogoPos> {
    const raw = (await readJson(layoutFile(videoId)).catch(() => undefined)) as { logo?: unknown } | undefined;
    return readLogoPos(raw?.logo) ?? DEFAULT_SPOT;
  }

  async function sizeOf(videoId: string, ep: string) {
    const p = coverPaths(videoId, jobsDir);
    const video = fs.existsSync(p.partVideo(ep)) ? p.partVideo(ep) : path.join(jobDir(videoId, jobsDir), 'source.mp4');
    return probeSize(video);
  }

  async function dummy(videoId: string): Promise<void> {
    const p = coverPaths(videoId, jobsDir);
    if (p.source) return;
    const prog = await readProgress(videoId, jobsDir).catch(() => null);
    const ep = prog?.episodes.find((e) => e.status === 'done' && fs.existsSync(p.partVideo(e.id)));
    if (!ep) return;
    const video = p.partVideo(ep.id);
    const at = (await probeDuration(video)) / 3;
    fs.mkdirSync(p.dir, { recursive: true });
    const frame = path.join(p.dir, 'frame.jpg');
    await queue(() => ffmpeg(['-ss', at.toFixed(2), '-i', video, '-frames:v', '1', '-q:v', '2'], frame, 'cover from the video'));
    if (coverPaths(videoId, jobsDir).source) fs.rmSync(frame, { force: true });
    else renameRetryingSync(frame, path.join(p.dir, 'source.jpg'));
  }

  async function images(videoId: string, ep: string): Promise<void> {
    const p = coverPaths(videoId, jobsDir);
    if (!p.source) throw new CoverError('This movie has no cover yet.', 404);
    const prog = await readProgress(videoId, jobsDir);
    const numbered = (prog?.episodes ?? []).filter((x) => x.status !== 'cancelled').length > 1;
    const marker = path.join(p.dir, 'numbering');
    if (!fs.existsSync(marker) || fs.readFileSync(marker, 'utf8') !== String(numbered)) fs.writeFileSync(marker, String(numbered));
    const base = renderBase(videoId);
    const upToDate = (f: string) => fs.existsSync(f) && fs.statSync(f).mtimeMs >= base;
    if (upToDate(p.image(ep)) && upToDate(p.thumb(ep))) return;
    const { width, height } = await sizeOf(videoId, ep);
    const logo = prog?.options.subtitles.logo;
    if (logo && (await logoSpot(videoId)) !== 'none' && !fs.existsSync(LOGO_FILE)) throw new CoverError(`the logo is on but ${LOGO_FILE} is missing: upload one in Settings → Logo`, 500);
    const margin = Math.round(Math.min(width, height) * 0.05);
    const spot = await logoSpot(videoId);
    const logoWidth = Math.round((typeof spot === 'string' && spot.endsWith('center') ? 0.6 : 0.35) * width / 2) * 2;
    const draw = logo && spot !== 'none'
      ? ['-i', LOGO_FILE, '-filter_complex', `[0:v]${coverFilter(width, height, numbered ? partNumber(ep) : null)}[c];[1:v]scale=${logoWidth}:-1[l];[c][l]overlay=${logoOverlay(spot, margin, safeInset(width, height))}`]
      : ['-vf', coverFilter(width, height, numbered ? partNumber(ep) : null)];
    await queue(() => ffmpeg(['-i', p.source!, ...draw, '-frames:v', '1', '-q:v', '2'], p.image(ep), 'cover image'));
    await queue(() => ffmpeg(['-i', p.image(ep), '-vf', 'scale=min(1280\\,iw):-2', '-frames:v', '1', '-q:v', '4'], p.thumb(ep), 'thumbnail'));
  }

  const api = {
    async fullThumb(videoId: string): Promise<string | null> {
      await dummy(videoId);
      const p = coverPaths(videoId, jobsDir);
      const src = p.landscape ?? p.source;
      if (!src) return null;
      const out = path.join(p.dir, 'full.thumb.jpg');
      await queue(() => ffmpeg(['-i', src, '-vf', 'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,setsar=1', '-frames:v', '1', '-q:v', '4'], out, 'full-video thumbnail'));
      return out;
    },

    async setLogoSpot(videoId: string, pos: unknown): Promise<void> {
      const spot = readLogoPos(pos);
      if (!spot) throw new CoverError(`The logo position must be one of: ${LOGO_SPOTS.join(', ')}, or a point {x, y} between 0 and 1.`, 400);
      if (!(await readProgress(videoId, jobsDir))) throw new CoverError('No such movie.', 404);
      fs.mkdirSync(coverPaths(videoId, jobsDir).dir, { recursive: true });
      await writeJsonAtomic(layoutFile(videoId), { logo: spot });
    },

    thumbPlatforms,
    async setThumbPlatforms(videoId: string, platforms: unknown): Promise<void> {
      if (!Array.isArray(platforms) || !platforms.every((p) => PLATFORMS.includes(p as Platform))) throw new CoverError(`platforms must be a list of: ${PLATFORMS.join(', ')}.`, 400);
      if (!(await readProgress(videoId, jobsDir))) throw new CoverError('No such movie.', 404);
      await writeJsonAtomic(thumbsFile(videoId),{ platforms: PLATFORMS.filter((p) => platforms.includes(p)) });
    },

    async save(videoId: string, data: Buffer, shape: 'portrait' | 'landscape' = 'portrait'): Promise<void> {
      const name = shape === 'landscape' ? 'landscape' : 'source';
      if (!(await readProgress(videoId, jobsDir))) throw new CoverError('No such movie.', 404);
      if (data.length > MAX_BYTES) throw new CoverError('The cover must be at most 15 MB.', 413);
      const kind = sniffImage(data);
      if (!kind) throw new CoverError('Pick a JPEG, PNG or WebP picture.', 415);
      const p = coverPaths(videoId, jobsDir);
      fs.mkdirSync(p.dir, { recursive: true });
      const tmp = path.join(p.dir, `.upload.${process.pid}`);
      fs.writeFileSync(tmp, data);
      for (const e of ['jpg', 'png', 'webp']) if (e !== kind) fs.rmSync(path.join(p.dir, `${name}.${e}`), { force: true });
      renameRetryingSync(tmp, path.join(p.dir, `${name}.${kind}`));
    },

    async prepare(videoId: string): Promise<void> {
      await dummy(videoId);
      const prog = await readProgress(videoId, jobsDir);
      for (const e of (prog?.episodes ?? []).filter((x) => x.status !== 'cancelled')) await images(videoId, e.id);
    },

    async ensure(videoId: string, ep: string): Promise<{ video: string; thumb: string } | null> {
      await dummy(videoId);
      const p = coverPaths(videoId, jobsDir);
      if (!p.source) return null;
      if (!fs.existsSync(p.partVideo(ep))) throw new CoverError(`${ep} is not finished yet.`, 409);
      await images(videoId, ep);
      return { video: p.partVideo(ep), thumb: p.thumb(ep) };
    },

    async status(videoId: string) {
      const prog = await readProgress(videoId, jobsDir);
      const p = coverPaths(videoId, jobsDir);
      const src = p.source;
      const base = renderBase(videoId);
      return {
        cover: !!src,
        at: src ? new Date(base).toISOString() : null,
        landscape: !!p.landscape,
        landscapeAt: p.landscape ? fs.statSync(p.landscape).mtime.toISOString() : null,
        logo: prog?.options.subtitles.logo ? await logoSpot(videoId) : null,
        spots: LOGO_SPOTS,
        thumbs: await thumbPlatforms(videoId),
        aspect: await sizeOf(videoId, prog?.episodes.find((e) => e.status !== 'cancelled')?.id ?? 'ep01').then((s) => s.width / s.height, () => null),
        parts: (prog?.episodes ?? [])
          .filter((e) => e.status !== 'cancelled')
          .map((e) => ({ ep: e.id, title: e.title, number: partNumber(e.id), image: !!src && fs.existsSync(p.image(e.id)) && fs.statSync(p.image(e.id)).mtimeMs >= base })),
      };
    },
  };
  return api;
}

export type Covers = ReturnType<typeof makeCovers>;
