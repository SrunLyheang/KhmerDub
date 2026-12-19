import fs from 'node:fs';
import path from 'node:path';
import { JOBS_DIR, LIBRARY_DIR, PYVT_DIR, TRASH_DIR } from '../core/config.js';
import type { Options } from '../render/options.js';
import { run } from '../core/proc.js';
import { writeJsonAtomic, swapFile, renameRetryingSync } from '../core/atomic.js';
import { assertVideoId, jobDir, readProgress, writeProgress, type Progress } from '../core/progress.js';

// File-name-safe movie title: no /: \ * ? " < > | or control characters, trimmed, at most 80 characters. On Windows a
// reserved device name (CON, NUL, COM1, "aux.txt".) can't be a file or folder, so it gets a leading "_".
export function safeFolderName(title: string, platform: NodeJS.Platform = process.platform): string {
  const s = title
    .replace(/[/:\\*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const name = Array.from(s).slice(0, 80).join('').replace(/[\s.]+$/, '') || 'Untitled';
  return platform === 'win32' && /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i.test(name) ? `_${name}` : name;
}

export const partName = (epId: string) => `Part ${epId.slice(2)}`;

export function libraryName(epId: string, file: string): string | null {
  if (file === `${epId}.mp4`) return `${partName(epId)}.mp4`;
  if (file === 'km.srt') return `${partName(epId)}.km.srt`;
  const m = new RegExp(`^${epId}_(\\d+(?:\\.\\d+)?)x\\.mp4$`).exec(file);
  return m ? `${partName(epId)} (${m[1]}x).mp4` : null;
}

export function downloadName(p: Pick<Progress, 'title' | 'episodes'>, epId: string, speed: string | null): string {
  const parts = p.episodes.filter((e) => e.status !== 'cancelled');
  const ep = p.episodes.find((e) => e.id === epId);
  const base = parts.length === 1 ? safeFolderName(p.title) : `${safeFolderName(p.title)} - ${ep?.title ?? partName(epId)}`;
  return `${base}${speed && Number(speed) !== 1 ? ` (${Number(speed)}x)` : ''}.mp4`;
}

export const fullName = (p: Pick<Progress, 'title'>): string => `${safeFolderName(p.title)} - Full.mp4`;

const joining = new Map<string, Promise<string>>();

// The whole movie as one file for YouTube: the finished parts joined in order. No re-encode: every part comes from
// the same render settings. Made again when a part is newer (a line fix re-renders it). Cancelled parts are left out.
// A second call while a join of the same movie runs waits for that join instead of starting its own. Not async: an
// async function wraps what it returns in a new promise, and callers here must get the shared one.
export function joinParts(p: Progress, jobsDir = JOBS_DIR): Promise<string> {
  const parts = p.episodes.filter((e) => e.status !== 'cancelled');
  if (parts.length === 0 || parts.some((e) => e.status !== 'done')) return Promise.reject(new Error('not every part is finished'));
  let out: string;
  try {
    out = path.join(jobDir(p.videoId, jobsDir), 'out');
  } catch (e) {
    return Promise.reject(e);
  }
  const files = parts.map((e) => path.join(out, e.id, `${e.id}.mp4`));
  if (files.length === 1) return Promise.resolve(files[0]!);
  const full = path.join(out, 'full.mp4');
  const running = joining.get(full);
  if (running) return running;
  const job = joinFiles(files, out, full).finally(() => joining.delete(full));
  joining.set(full, job);
  return job;
}

async function joinFiles(files: string[], out: string, full: string): Promise<string> {
  if (fs.existsSync(full) && fs.statSync(full).mtimeMs >= Math.max(...files.map((f) => fs.statSync(f).mtimeMs))) return full;
  const list = path.join(out, 'full.txt');
  fs.writeFileSync(list, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
  const tmp = `${full}.part.mp4`;
  const { code, stderrTail } = await run('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', tmp]);
  fs.rmSync(list, { force: true });
  if (code !== 0) {
    fs.rmSync(tmp, { force: true });
    throw new Error(`could not join the parts: ${stderrTail.slice(-3).join(' | ')}`);
  }
  await swapFile(tmp, full);
  return full;
}

export async function ensureFolder(videoId: string, jobsDir = JOBS_DIR, libraryDir = LIBRARY_DIR): Promise<string> {
  const p = await readProgress(videoId, jobsDir);
  if (!p) throw new Error(`no such job: ${videoId}`);
  if (p.libraryFolder) {
    fs.mkdirSync(path.join(libraryDir, p.libraryFolder), { recursive: true });
    return p.libraryFolder;
  }
  const base = safeFolderName(p.title);
  let name = base;
  for (let n = 2; fs.existsSync(path.join(libraryDir, name)); n++) name = `${base} (${n})`;
  fs.mkdirSync(path.join(libraryDir, name), { recursive: true });
  await writeProgress({ ...p, libraryFolder: name }, jobsDir);
  return name;
}

function place(from: string, to: string): void {
  if (fs.existsSync(to)) {
    if (fs.statSync(to).ino === fs.statSync(from).ino) return;
    fs.rmSync(to);
  }
  try {
    fs.linkSync(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    fs.copyFileSync(from, to);
  }
}

export async function linkEpisode(videoId: string, epId: string, jobsDir = JOBS_DIR, libraryDir = LIBRARY_DIR): Promise<string[]> {
  const folder = path.join(libraryDir, await ensureFolder(videoId, jobsDir, libraryDir));
  const out = path.join(jobDir(videoId, jobsDir), 'out', epId);
  const placed: string[] = [];
  for (const file of fs.existsSync(out) ? fs.readdirSync(out) : []) {
    const name = libraryName(epId, file);
    if (!name) continue;
    place(path.join(out, file), path.join(folder, name));
    placed.push(name);
  }
  return placed;
}

export async function listJobs(jobsDir = JOBS_DIR): Promise<Progress[]> {
  const jobs: Progress[] = [];
  for (const d of fs.existsSync(jobsDir) ? fs.readdirSync(jobsDir, { withFileTypes: true }) : []) {
    if (!d.isDirectory()) continue;
    try {
      assertVideoId(d.name);
      const p = await readProgress(d.name, jobsDir);
      if (p) jobs.push(p);
    } catch {
    }
  }
  return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function backfill(jobsDir = JOBS_DIR, libraryDir = LIBRARY_DIR): Promise<{ videoId: string; folder: string; files: number }[]> {
  const done = [];
  for (const p of await listJobs(jobsDir)) {
    const eps = p.episodes.filter((e) => e.status === 'done');
    if (eps.length === 0) continue;
    let files = 0;
    for (const e of eps) files += (await linkEpisode(p.videoId, e.id, jobsDir, libraryDir)).length;
    done.push({ videoId: p.videoId, folder: (await readProgress(p.videoId, jobsDir))!.libraryFolder!, files });
  }
  return done;
}

export function parseSpeed(s: string): string | null {
  if (!/^\d\.\d{1,2}$/.test(s)) return null;
  const n = Number(s);
  return n >= 0.5 && n <= 2 ? n.toFixed(2) : null;
}

export function speedCopies(videoId: string, epId: string, jobsDir = JOBS_DIR): { speed: string; bytes: number }[] {
  const out = path.join(jobDir(videoId, jobsDir), 'out', epId);
  const re = new RegExp(`^${epId}_(\\d+(?:\\.\\d+)?)x\\.mp4$`);
  return (fs.existsSync(out) ? fs.readdirSync(out) : [])
    .flatMap((f) => {
      const speed = re.exec(f)?.[1];
      return speed ? [{ speed, bytes: fs.statSync(path.join(out, f)).size }] : [];
    })
    .sort((a, b) => Number(a.speed) - Number(b.speed));
}

// -- Posting checklist jobs/<id>/posted.json = {"ep01": "<ISO time>"}. Its own file, not progress.json, because a
// running job rewrites progress.json and two writers could lose a tick. Missing or broken = nothing posted. a part
// posted outside the app is marked per platform, as "ep01/tiktok" (the whole movie on YouTube: "full/youtube") in the
// same file. "ep01" alone stays the whole-part tick.
const POSTED_KEY = /^(ep\d{2}|full)(\/(facebook|tiktok|youtube))?$/;
function readPostedAll(videoId: string, jobsDir: string): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(path.join(jobDir(videoId, jobsDir), 'posted.json'), 'utf8'));
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter(([k, v]) => POSTED_KEY.test(k) && k !== 'full' && typeof v === 'string'));
  } catch {
    return {};
  }
}
export function readPosted(videoId: string, jobsDir = JOBS_DIR): Record<string, string> {
  return Object.fromEntries(Object.entries(readPostedAll(videoId, jobsDir)).filter(([k]) => /^ep\d{2}$/.test(k)));
}
export function readMarked(videoId: string, ep: string, jobsDir = JOBS_DIR): ('facebook' | 'tiktok' | 'youtube')[] {
  return Object.keys(readPostedAll(videoId, jobsDir)).filter((k) => k.startsWith(`${ep}/`)).map((k) => k.slice(ep.length + 1) as 'facebook' | 'tiktok' | 'youtube');
}

const postedLocks = new Map<string, Promise<unknown>>();
export function setPosted(videoId: string, epId: string, on: boolean, jobsDir = JOBS_DIR, now = new Date(), platform?: 'facebook' | 'tiktok' | 'youtube'): Promise<Record<string, string>> {
  const key = path.join(jobsDir, videoId);
  const next = (postedLocks.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => writePosted(videoId, epId, on, jobsDir, now, platform));
  postedLocks.set(key, next);
  void next.catch(() => undefined).finally(() => postedLocks.get(key) === next && postedLocks.delete(key));
  return next;
}
async function writePosted(videoId: string, epId: string, on: boolean, jobsDir: string, now: Date, platform?: 'facebook' | 'tiktok' | 'youtube'): Promise<Record<string, string>> {
  const p = await readProgress(videoId, jobsDir);
  if (!p) throw new Error(`no such job: ${videoId}`);
  if (epId === 'full') {
    if (platform !== 'youtube') throw new Error('the full video is marked on YouTube only');
  } else {
    const ep = p.episodes.find((e) => e.id === epId);
    if (!ep) throw new Error(`no such part: ${epId}`);
    if (ep.status !== 'done') throw new Error(`${ep.title} is not finished`);
  }
  const key = platform ? `${epId}/${platform}` : epId;
  const posted = readPostedAll(videoId, jobsDir);
  if (on) posted[key] = now.toISOString();
  else delete posted[key];
  await writeJsonAtomic(path.join(jobDir(videoId, jobsDir), 'posted.json'), posted);
  return Object.fromEntries(Object.entries(posted).filter(([k]) => /^ep\d{2}$/.test(k)));
}

export function readFullYoutube(videoId: string, jobsDir = JOBS_DIR): string | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(jobDir(videoId, jobsDir), 'publish.json'), 'utf8')) as Record<string, Record<string, { platform?: string; status?: string; at?: string }>>;
    return Object.values(raw.full ?? {}).find((e) => e.platform === 'youtube' && e.status === 'posted')?.at;
  } catch {
    return undefined;
  }
}

export async function history(jobsDir = JOBS_DIR) {
  return (await listJobs(jobsDir)).map((p) => {
    const posted = readPosted(p.videoId, jobsDir);
    const youtubeMarkedAt = readPostedAll(p.videoId, jobsDir)['full/youtube'];
    const youtubeAt = readFullYoutube(p.videoId, jobsDir) ?? youtubeMarkedAt;
    return {
    videoId: p.videoId,
    title: p.title,
    url: p.url,
    createdAt: p.createdAt,
    durationSec: p.durationSec,
    ...(p.libraryFolder ? { libraryFolder: p.libraryFolder } : {}),
    ...(p.loaded ? { loaded: true } : {}),
    ...(p.testPart ? { testPart: p.testPart } : {}),
    ...(p.replaces ? { replaces: p.replaces } : {}),
    ...(youtubeAt ? { youtubeAt } : {}),
    ...(youtubeMarkedAt ? { youtubeMarked: true as const } : {}),
    episodes: p.episodes.map((e) => ({
      id: e.id,
      title: e.title,
      status: e.status,
      ...(e.output ? { output: e.output } : {}),
      ...(e.error ? { error: e.error } : {}), // Why a part failed, shown in the inbox
      speeds: e.status === 'done' ? speedCopies(p.videoId, e.id, jobsDir) : [],
      ...(posted[e.id] ? { posted: posted[e.id] } : {}),
      ...(readMarked(p.videoId, e.id, jobsDir).length ? { marked: readMarked(p.videoId, e.id, jobsDir) } : {}),
    })),
    };
  });
}

export function findDubbed(p: Progress, epId: string, jobsDir = JOBS_DIR): string | null {
  const dir = jobDir(p.videoId, jobsDir);
  const ep = p.episodes.find((e) => e.id === epId);
  if (ep?.dubbed) return fs.existsSync(path.join(dir, ep.dubbed)) ? path.join(dir, ep.dubbed) : null;
  const work = path.join(dir, 'work', epId);
  const mp4s = (fs.existsSync(work) ? fs.readdirSync(work) : []).filter((f) => f.endsWith('.mp4') && !f.includes('.part'));
  return mp4s.length === 1 ? path.join(work, mp4s[0]!) : null;
}

export function speedCopyFiles(p: Progress, epId: string, jobsDir = JOBS_DIR, libraryDir = LIBRARY_DIR): string[] {
  const out = path.join(jobDir(p.videoId, jobsDir), 'out', epId);
  return speedCopies(p.videoId, epId, jobsDir).flatMap(({ speed }) => {
    const file = `${epId}_${speed}x.mp4`;
    const lib = p.libraryFolder && path.join(libraryDir, p.libraryFolder, libraryName(epId, file)!);
    return [path.join(out, file), ...(lib && fs.existsSync(lib) ? [lib] : [])];
  });
}

// Pyvideotrans scratch folders (pyvideotrans/tmp/<pid>/<id>) that this movie's runs left behind; the runner notes
// each in work/<part>/scratch.txt. Only paths inside tmpRoot count, so a bad note can never point Delete at anything
// else.
export function scratchFolders(videoId: string, jobsDir = JOBS_DIR, tmpRoot = path.join(PYVT_DIR, 'tmp')): string[] {
  const work = path.join(jobDir(videoId, jobsDir), 'work');
  if (!fs.existsSync(work)) return [];
  if (!fs.existsSync(tmpRoot) || !fs.statSync(tmpRoot).isDirectory()) return [];
  const root = fs.realpathSync(tmpRoot) + path.sep;
  return fs.readdirSync(work).flatMap((part) => {
    const note = path.join(work, part, 'scratch.txt');
    const paths = fs.existsSync(note) ? fs.readFileSync(note, 'utf8').split(/\r?\n/) : [];
    return paths.flatMap((candidate) => {
      if (!candidate.trim()) return [];
      const resolved = path.resolve(candidate.trim());
      if (!fs.existsSync(resolved)) return [];
      const dir = fs.realpathSync(resolved);
      return dir.startsWith(root) && fs.statSync(dir).isDirectory() ? [dir] : [];
    });
  });
}

// The user's Delete: moves each path into the macOS Trash so it can be put back from Finder. Never removes.
export function moveToTrash(paths: string[], trashDir = TRASH_DIR, now = new Date()): string[] {
  const moved: string[] = [];
  if (paths.length > 0 && !fs.existsSync(trashDir)) fs.mkdirSync(trashDir, { recursive: true }); // Windows' Trash folder is ours to make
  for (const from of paths) {
    if (!fs.existsSync(from)) continue;
    let to = path.join(trashDir, path.basename(from));
    if (fs.existsSync(to)) to = `${to} ${now.toTimeString().slice(0, 8).replace(/:/g, '.')}`;
    const timed = to;
    for (let n = 2; fs.existsSync(to); n++) to = `${timed} ${n}`;
    try {
      renameRetryingSync(from, to);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
      fs.cpSync(from, to, { recursive: true });
      fs.rmSync(from, { recursive: true, force: true });
    }
    moved.push(to);
  }
  return moved;
}

// "Render again with new options": a new job <id>-rN sharing the original's source.mp4 (hard link), with no episodes,
// so its first run plans and cuts. The original is never changed (invariant 13) and stays in the Library no longer
// trashed when the new render finishes; the user is told it finished and deletes the old one himself).
export async function createRerun(videoId: string, options: Options, jobsDir = JOBS_DIR, now = new Date(), trashDir = TRASH_DIR, taken: string[] = []): Promise<string> {
  const p = await readProgress(videoId, jobsDir);
  if (!p) throw new Error(`no such job: ${videoId}`);
  const src = path.join(jobDir(videoId, jobsDir), 'source.mp4');
  if (!fs.existsSync(src)) throw new Error(`${p.title} has no source video to render again (its work files were removed to free space, or it was never downloaded)`);
  const base = videoId.replace(/-r\d+$/, '');
  const title = (await readProgress(base, jobsDir).catch(() => null))?.title ?? p.title.replace(/ \(\d+\)$/, '');
  // A number is never reused: a movie may be deleted to the Trash, and an id seen in jobs/, the Trash (named "<id>",
  // "<id> 12.00.01" …) or `taken` (the schedule's) would hand the new render that movie's posts and saved edits.
  const ls = (d: string) => {
    try {
      return fs.readdirSync(d);
    } catch {
      return []; // No Trash folder yet, or macOS refuses to list it
    }
  };
  const used = [...ls(jobsDir), ...ls(trashDir), ...taken].filter((x) => x.startsWith(`${base}-r`)).map((x) => parseInt(x.slice(base.length + 2), 10) || 0);
  const n = Math.max(1, ...used) + 1;
  const id = `${base}-r${n}`;
  const dir = jobDir(id, jobsDir); // Also refuses n > 999
  fs.mkdirSync(path.join(dir, 'episodes'), { recursive: true });
  fs.linkSync(src, path.join(dir, 'source.mp4'));
  const silences = path.join(jobDir(videoId, jobsDir), 'silences.json');
  if (fs.existsSync(silences)) fs.copyFileSync(silences, path.join(dir, 'silences.json'));
  await writeProgress({ videoId: id, url: p.url, title: `${title} (${n})`, durationSec: p.durationSec, createdAt: now.toISOString(), options, episodes: [], seedFrom: videoId, replaces: videoId }, jobsDir);
  return id;
}

export const thumbTimes = (durationSec: number): number[] => (durationSec * 0.1 > 0 ? [durationSec * 0.1, 0] : [0]);

export async function thumbnail(videoId: string, jobsDir = JOBS_DIR): Promise<string | null> {
  const dir = jobDir(videoId, jobsDir);
  const out = path.join(dir, 'thumb.jpg');
  if (fs.existsSync(out)) return out;
  const src = path.join(dir, 'source.mp4');
  if (!fs.existsSync(src)) return null;
  const tmp = `${out}.part.jpg`;
  for (const at of thumbTimes((await readProgress(videoId, jobsDir))?.durationSec ?? 0)) {
    const { code } = await run('ffmpeg', ['-y', '-v', 'error', '-ss', at.toFixed(2), '-i', src, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '4', tmp]);
    if (code === 0 && fs.existsSync(tmp)) {
      renameRetryingSync(tmp, out);
      return out;
    }
    fs.rmSync(tmp, { force: true });
  }
  return null;
}

const SPEED_FILE = /^out\/ep\d{2}\/ep\d{2}_\d+(?:\.\d+)?x\.mp4$/;
const isWork = (rel: string) => rel === 'source.mp4' || rel.startsWith('work/') || rel.startsWith('episodes/');

async function walk(root: string, visit: (rel: string, st: fs.Stats) => void, rel = ''): Promise<void> {
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(path.join(root, rel), { withFileTypes: true });
  } catch {
    return;
  }
  for (const d of entries) {
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (d.isDirectory()) await walk(root, visit, r);
    else if (d.isFile()) visit(r, await fs.promises.lstat(path.join(root, r)));
  }
}

export type MovieDisk = { bytes: number; speedBytes: number; workBytes: number };

export async function diskUsage(jobsDir = JOBS_DIR, libraryDir = LIBRARY_DIR) {
  const all = new Set<string>();
  const speed = new Set<string>();
  const perMovie: Record<string, MovieDisk> = {};
  let totalBytes = 0;
  let speedCopyBytes = 0;
  for (const p of await listJobs(jobsDir)) {
    const mine = new Set<string>();
    const m: MovieDisk = { bytes: 0, speedBytes: 0, workBytes: 0 };
    const visit = (lib: boolean) => (rel: string, st: fs.Stats) => {
      const key = `${st.dev}:${st.ino}`;
      const size = st.blocks * 512;
      if (!all.has(key)) (all.add(key), (totalBytes += size));
      if (mine.has(key)) return; // The job folder is walked first, so a library link is never the one classified
      mine.add(key);
      m.bytes += size;
      if (!lib && SPEED_FILE.test(rel)) {
        m.speedBytes += size;
        if (!speed.has(key)) (speed.add(key), (speedCopyBytes += size));
      } else if (!lib && isWork(rel)) m.workBytes += size;
    };
    await walk(jobDir(p.videoId, jobsDir), visit(false));
    if (p.libraryFolder) await walk(path.join(libraryDir, p.libraryFolder), visit(true));
    perMovie[p.videoId] = m;
  }
  return { totalBytes, speedCopyBytes, perMovie };
}

export async function freeBytes(dir = JOBS_DIR): Promise<number> {
  const s = await fs.promises.statfs(dir);
  return s.bavail * s.bsize;
}

export function trashSpeedCopies(p: Progress, jobsDir = JOBS_DIR, libraryDir = LIBRARY_DIR, trashDir?: string): string[] {
  const moved: string[] = [];
  for (const e of p.episodes) {
    for (const { speed } of speedCopies(p.videoId, e.id, jobsDir)) {
      const name = `${e.id}_${speed}x.mp4`;
      const file = path.join(jobDir(p.videoId, jobsDir), 'out', e.id, name);
      const lib = p.libraryFolder ? path.join(libraryDir, p.libraryFolder, libraryName(e.id, name)!) : null;
      if (lib && fs.existsSync(lib)) {
        const a = fs.statSync(lib);
        const b = fs.statSync(file);
        if (a.dev === b.dev && a.ino === b.ino) fs.rmSync(lib);
      }
      moved.push(...moveToTrash([file, ...(lib && fs.existsSync(lib) ? [lib] : [])], trashDir));
    }
    // The editor's download copies (no music, voice, subtitles at a speed); never in the library.
    const out = path.join(jobDir(p.videoId, jobsDir), 'out', e.id);
    const made = new RegExp(`^${e.id}_(nomusic|voice|srt)_[\\d.]+x\\.(mp4|m4a|srt)$`);
    if (fs.existsSync(out)) moved.push(...moveToTrash(fs.readdirSync(out).filter((f) => made.test(f)).map((f) => path.join(out, f)), trashDir));
  }
  return moved;
}

export function trashWorkFiles(p: Progress, jobsDir = JOBS_DIR, trashDir?: string): string[] {
  if (p.episodes.length === 0 || p.episodes.some((e) => e.status !== 'done')) throw new Error(`${p.title}: every part must be done before its work files can go`);
  const dir = jobDir(p.videoId, jobsDir);
  const there = ['work', 'episodes', 'source.mp4'].filter((f) => fs.existsSync(path.join(dir, f)));
  if (there.length === 0) return [];
  const bundle = path.join(dir, `${safeFolderName(p.title)} - work files`);
  fs.mkdirSync(bundle, { recursive: true });
  for (const f of there) renameRetryingSync(path.join(dir, f), path.join(bundle, f));
  return moveToTrash([bundle], trashDir);
}
