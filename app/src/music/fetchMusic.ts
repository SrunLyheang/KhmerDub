import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic, renameRetryingSync } from '../core/atomic.js';
import { MUSIC_DIR } from '../core/config.js';
import { probeDuration } from '../media/ffprobe.js';
import type { Mood } from './moods.js';

export const CATALOG_URL = 'https://incompetech.com/music/royalty-free/pieces.json';
const FILE_BASE = 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/';
const PAGE_BASE = 'https://incompetech.com/music/royalty-free/index.html?isrc=';
export const LICENSES = ['cc0', 'by'] as const;
export type License = (typeof LICENSES)[number];
export const PER_MOOD = 2;
export const MIN_SEC = 60;
export const MAX_SEC = 600;
export const MAX_BYTES = 25 * 1024 * 1024;
const SEARCH_TIMEOUT_MS = 120_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;
export const RENDER_FETCH_BUDGET_MS = 60_000;

export const MOOD_MATCH: Record<Mood, RegExp> = {
  tense: /suspenseful|unnerving|\btense\b/i,
  action: /\baction\b|aggressive|\bepic\b/i,
  sad: /somber|\bsad\b/i,
  romantic: /romantic|\blove\b|tender/i,
  happy: /uplifting|bouncy|\bhappy\b/i,
  calm: /calming|relaxed/i,
  mysterious: /mysterious|mystical|eerie/i,
};

export interface Found {
  id: string;
  title: string;
  creator: string;
  license: License;
  licenseVersion: string;
  sourceUrl: string;
  fileUrl: string;
  provider: string;
  ext: 'mp3' | 'ogg';
}

export interface DownloadRecord {
  id?: string;
  license: License;
  licenseVersion: string;
  creator: string;
  title: string;
  sourceUrl: string;
  fileUrl: string;
  provider: string;
  at: string;
}
export type Downloaded = Record<string, DownloadRecord>;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const seconds = (hms: string) => hms.split(':').reduce((t, n) => t * 60 + Number(n), 0);

// The catalog tracks worth downloading for a mood (pure): a title, an mp3, the mood's feel, a length inside 60-600 s,
// not downloaded before (by id) and not already in app/music/ under his name (`already` holds lower-case titles too).
export function usable(catalog: unknown, mood: Mood, already: Set<string>): Found[] {
  if (!Array.isArray(catalog)) return [];
  const out: Found[] = [];
  for (const p of catalog as Record<string, unknown>[]) {
    const title = str(p?.title);
    const file = str(p?.filename);
    const id = str(p?.isrc) || file;
    if (!title || !/\.mp3$/i.test(file) || already.has(id) || already.has(title.toLowerCase())) continue;
    if (!MOOD_MATCH[mood].test(`${str(p.feel)} | ${title} | ${str(p.description)}`)) continue;
    const sec = seconds(str(p.length));
    if (!(sec >= MIN_SEC && sec <= MAX_SEC)) continue;
    const fileUrl = FILE_BASE + encodeURIComponent(file);
    out.push({ id, title, creator: 'Kevin MacLeod', license: 'by', licenseVersion: '4.0', sourceUrl: str(p.isrc) ? PAGE_BASE + encodeURIComponent(str(p.isrc)) : fileUrl, fileUrl, provider: 'incompetech', ext: 'mp3' });
  }
  return out;
}

// "<title> - <creator> (CC0).mp3": no characters a file system or the music picker refuses, at most 100 characters.
export function fileNameFor(f: Pick<Found, 'title' | 'creator' | 'license' | 'ext'>): string {
  const tag = f.license === 'cc0' ? '(CC0)' : '(CC BY)';
  const clean = (s: string) => s.replace(/[/\\:*?"<>|\x00-\x1f]/g, ' ').replace(/^\.+/, '').replace(/\s+/g, ' ').trim();
  const end = ` ${tag}.${f.ext}`;
  const base = clean(`${clean(f.title)} - ${clean(f.creator)}`);
  return `${[...base].slice(0, 100 - end.length).join('').trim()}${end}`;
}

export const downloadedFile = (dir = MUSIC_DIR) => path.join(dir, 'downloaded.json');

// The record; a missing or broken file is no record. Entries whose licence is not CC0 or CC BY are dropped (never
// free).
export function loadDownloaded(dir = MUSIC_DIR): Downloaded {
  try {
    const raw = JSON.parse(fs.readFileSync(downloadedFile(dir), 'utf8')) as Record<string, Partial<DownloadRecord>>;
    return Object.fromEntries(Object.entries(raw).filter(([, r]) => (LICENSES as readonly string[]).includes(r?.license as string) && typeof r.title === 'string' && typeof r.sourceUrl === 'string')) as Downloaded;
  } catch {
    return {};
  }
}

export async function downloadOne(f: Found, dir: string, doFetch: typeof fetch = fetch, timeoutMs = DOWNLOAD_TIMEOUT_MS): Promise<string> {
  const name = fileNameFor(f);
  const final = path.join(dir, name);
  if (fs.existsSync(final)) throw new Error(`${name} is already in app/music/`);
  const part = `${final}.part`;
  try {
    const r = await doFetch(f.fileUrl, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok || !r.body) throw new Error(`the download answered ${r.status}`);
    if (Number(r.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('the file is over 25 MB');
    const out = fs.createWriteStream(part);
    let bytes = 0;
    try {
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) throw new Error('the file is over 25 MB');
        if (!out.write(chunk)) await new Promise((res) => out.once('drain', res));
      }
    } finally {
      await new Promise((res) => out.end(res));
    }
    let sec: number;
    try {
      sec = await probeDuration(part);
    } catch {
      throw new Error('the file is not audio');
    }
    if (!(sec >= MIN_SEC && sec <= MAX_SEC)) throw new Error(`the track is ${Math.round(sec)} s long (60-600 s are kept)`);
    renameRetryingSync(part, final);
    return name;
  } catch (e) {
    fs.rmSync(part, { force: true });
    throw e;
  }
}

// Downloads up to `perMood` usable tracks for each mood and records them. A search or download that fails is a line
// in `failed`, never a thrown error: missing music falls back to the nearest mood. `budgetMs` caps the whole call.
export async function fetchForMoods(moods: Mood[], o: { dir?: string; fetch?: typeof fetch; perMood?: number; budgetMs?: number; log?: (s: string) => void } = {}): Promise<{ added: string[]; failed: string[] }> {
  const deadline = o.budgetMs === undefined ? Infinity : Date.now() + o.budgetMs;
  const left = (cap: number) => Math.max(1, Math.min(cap, deadline - Date.now()));
  const dir = o.dir ?? MUSIC_DIR;
  const doFetch = o.fetch ?? fetch;
  const added: string[] = [];
  const failed: string[] = [];
  fs.mkdirSync(dir, { recursive: true });
  let catalog: unknown;
  try {
    const r = await doFetch(CATALOG_URL, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(left(SEARCH_TIMEOUT_MS)) });
    if (!r.ok) throw new Error(`incompetech answered ${r.status}`);
    catalog = await r.json();
  } catch (e) {
    return { added, failed: moods.map((m) => `${m}: the search failed (${(e as Error).message})`) };
  }
  for (const mood of moods) {
    const record = loadDownloaded(dir);
    const mine = fs.readdirSync(dir).map((n) => /^(.+?) - Kevin MacLeod\b/i.exec(n)?.[1]?.toLowerCase() ?? '');
    const already = new Set([...Object.values(record).flatMap((r) => [r.id ?? '', r.fileUrl, r.title.toLowerCase()]), ...mine].filter(Boolean));
    const found = usable(catalog, mood, already);
    let got = 0;
    for (const f of found) {
      if (got >= (o.perMood ?? PER_MOOD)) break;
      if (Date.now() >= deadline) {
        failed.push(`${mood}: the download time limit was reached`);
        break;
      }
      try {
        const name = await downloadOne(f, dir, doFetch, left(DOWNLOAD_TIMEOUT_MS));
        const { ext: _ext, ...rest } = f;
        const next = { ...loadDownloaded(dir), [name]: { ...rest, at: new Date().toISOString() } };
        await writeJsonAtomic(downloadedFile(dir), next);
        added.push(name);
        got++;
        o.log?.(`music: downloaded ${name} for ${mood} (${f.license === 'cc0' ? 'CC0' : `CC BY ${f.licenseVersion}`.trim()}, ${f.sourceUrl})`);
      } catch (e) {
        failed.push(`${mood}: ${f.title}: ${(e as Error).message}`);
      }
    }
    if (!got) failed.push(`${mood}: no usable free track was found`);
  }
  return { added, failed };
}
