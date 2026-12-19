import path from 'node:path';
import { JOBS_DIR } from './config.js';
import { readJson, writeJsonAtomic } from './atomic.js';
import { validateOptions, type Options } from '../render/options.js';

export type EpisodeStatus = 'pending' | 'running' | 'done' | 'failed' | 'cancelled' | 'review';
const STATUSES: readonly EpisodeStatus[] = ['pending', 'running', 'done', 'failed', 'cancelled', 'review'];

export const REVIEW_EXIT = 3;
export const TEST_PART_EXIT = 4;
export const YIELD_EXIT = 5;

export interface Episode {
  id: string;
  title: string;
  start: number;
  end: number;
  file: string;
  status: EpisodeStatus;
  stage?: string;
  detail?: string;
  error?: string;
  output?: string;
  missingClips?: number;
  audit?: string;
  auditSevere?: number;
  reviewed?: boolean;
  heard?: string;
  dubbed?: string;
  dubbedSound?: string;
}

export interface Progress {
  videoId: string;
  url: string;
  title: string;
  durationSec: number;
  createdAt: string;
  options: Options;
  episodes: Episode[];
  libraryFolder?: string;
  languageOk?: true;
  testPart?: 'waiting' | 'approved';
  loaded?: true; // Video loaded for a preview, never queued; Start replaces the options and drops this
  seedFrom?: string;
  replaces?: string;
  hashes?: { glossary: string; style: string; dub?: string };
  reuse?: { from: string; stages: string[] };
}

// Ids become folder names, so anything outside these forms is refused (no "./"). "-r2" marks a re-render.
export function assertVideoId(id: string): void {
  if (!/^(?:[A-Za-z0-9_-]{11}|local-[a-f0-9]{8}|[a-z]{4,8}-[A-Za-z0-9_]{6,64})(?:-r\d{1,3})?$/.test(id)) throw new Error(`invalid video id: ${JSON.stringify(id)}`);
}

export function jobDir(videoId: string, jobsDir = JOBS_DIR): string {
  assertVideoId(videoId);
  return path.join(jobsDir, videoId);
}

const progressFile = (videoId: string, jobsDir?: string) => path.join(jobDir(videoId, jobsDir), 'progress.json');

export function writeProgress(p: Progress, jobsDir?: string): Promise<void> {
  return writeJsonAtomic(progressFile(p.videoId, jobsDir), p);
}

function field<T>(o: Record<string, unknown>, key: string, type: 'string' | 'number', where: string): T {
  if (typeof o[key] !== type) throw new Error(`${where}.${key}: must be a ${type}`);
  return o[key] as T;
}

function optional<T>(o: Record<string, unknown>, key: string, type: 'string' | 'number', where: string): T | undefined {
  return o[key] === undefined ? undefined : field<T>(o, key, type, where);
}

const badField = (message: string): never => {
  throw new Error(message);
};

function toEpisode(raw: unknown, i: number): Episode {
  const where = `episodes[${i}]`;
  if (typeof raw !== 'object' || raw === null) throw new Error(`${where}: must be an object`);
  const o = raw as Record<string, unknown>;
  const status = o.status as EpisodeStatus;
  if (!STATUSES.includes(status)) throw new Error(`${where}.status: must be one of ${STATUSES.join(', ')}`);
  const episode = {
    id: field(o, 'id', 'string', where),
    title: field(o, 'title', 'string', where),
    start: field(o, 'start', 'number', where),
    end: field(o, 'end', 'number', where),
    file: field(o, 'file', 'string', where),
    status,
    stage: optional(o, 'stage', 'string', where),
    detail: optional(o, 'detail', 'string', where),
    error: optional(o, 'error', 'string', where),
    output: optional(o, 'output', 'string', where),
    missingClips: optional(o, 'missingClips', 'number', where),
    audit: optional(o, 'audit', 'string', where),
    auditSevere: optional(o, 'auditSevere', 'number', where),
    dubbed: optional(o, 'dubbed', 'string', where),
    dubbedSound: optional(o, 'dubbedSound', 'string', where),
    heard: optional(o, 'heard', 'string', where),
    reviewed: o.reviewed === undefined || typeof o.reviewed === 'boolean' ? o.reviewed : badField(`${where}.reviewed: must be true or false`),
  };
  return Object.fromEntries(Object.entries(episode).filter(([, v]) => v !== undefined)) as unknown as Episode;
}

export const ONE_PART_TITLE = 'Full movie';

export async function readProgress(videoId: string, jobsDir?: string): Promise<Progress | null> {
  const raw = await readJson(progressFile(videoId, jobsDir));
  if (raw === undefined) return null;
  if (typeof raw !== 'object' || raw === null) throw new Error('progress.json: must be an object');
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.episodes)) throw new Error('episodes: must be an array');
  const p: Progress = {
    videoId: field(o, 'videoId', 'string', 'progress'),
    url: field(o, 'url', 'string', 'progress'),
    title: field(o, 'title', 'string', 'progress'),
    durationSec: field(o, 'durationSec', 'number', 'progress'),
    createdAt: field(o, 'createdAt', 'string', 'progress'),
    options: validateOptions(o.options),
    episodes: o.episodes.map(toEpisode),
  };
  if (o.libraryFolder !== undefined) p.libraryFolder = field<string>(o, 'libraryFolder', 'string', 'progress');
  if (o.testPart === 'waiting' || o.testPart === 'approved') p.testPart = o.testPart;
  else if (o.testPart !== undefined && o.testPart !== 'off') throw new Error('progress.testPart: must be off, waiting or approved');
  if (o.languageOk === true) p.languageOk = true;
  else if (o.languageOk !== undefined) throw new Error('progress.languageOk: must be true');
  if (o.loaded === true) p.loaded = true;
  else if (o.loaded !== undefined && o.loaded !== false) throw new Error('progress.loaded: must be true or false');
  if (o.seedFrom !== undefined) {
    p.seedFrom = field<string>(o, 'seedFrom', 'string', 'progress');
    assertVideoId(p.seedFrom);
  }
  if (o.replaces !== undefined) {
    p.replaces = field<string>(o, 'replaces', 'string', 'progress');
    assertVideoId(p.replaces);
  }
  const h = o.hashes as { glossary?: unknown; style?: unknown; dub?: unknown } | undefined;
  if (h !== undefined) {
    if (typeof h?.glossary !== 'string' || typeof h.style !== 'string') throw new Error('progress.hashes: must be { glossary, style }');
    p.hashes = { glossary: h.glossary, style: h.style, ...(typeof h.dub === 'string' ? { dub: h.dub } : {}) };
  }
  const r = o.reuse as { from?: unknown; stages?: unknown } | undefined;
  if (r !== undefined) {
    if (typeof r?.from !== 'string' || !Array.isArray(r.stages) || r.stages.some((s) => typeof s !== 'string')) throw new Error('progress.reuse: must be { from, stages }');
    p.reuse = { from: r.from, stages: r.stages as string[] };
  }
  // A movie kept in one part is the whole movie: never "Part 1" (older progress files saved that name).
  if (p.episodes.length === 1 && /^Part \d+$/.test(p.episodes[0]!.title)) p.episodes[0]!.title = ONE_PART_TITLE;
  if (p.videoId !== videoId) throw new Error(`videoId: file says ${p.videoId}, folder is ${videoId}`);
  return p;
}

export function resetStale(p: Progress): Progress {
  return { ...p, episodes: p.episodes.map((e) => (e.status === 'running' ? { ...e, status: 'pending' } : e)) };
}

export function updateEpisode(p: Progress, id: string, patch: Partial<Episode>): Progress {
  if (!p.episodes.some((e) => e.id === id)) throw new Error(`no such episode: ${id}`);
  return { ...p, episodes: p.episodes.map((e) => (e.id === id ? { ...e, ...patch } : e)) };
}

// Read, patch one episode, write back. Callers hold the job lock, so there is one writer. A key set to undefined is
// dropped by JSON.stringify, which is how a patch clears `stage` / `error`.
export async function patchEpisode(videoId: string, id: string, patch: Partial<Episode>, jobsDir?: string): Promise<Progress> {
  const p = await readProgress(videoId, jobsDir);
  if (!p) throw new Error(`no such job: ${videoId}`);
  const next = updateEpisode(p, id, patch);
  await writeProgress(next, jobsDir);
  return next;
}

export const firstPart = (p: Progress): Episode | undefined => p.episodes.find((e) => e.status !== 'cancelled');

export function summarize(p: Progress): { done: Episode[]; failed: Episode[]; left: Episode[]; cancelled: Episode[]; review: Episode[] } {
  return {
    done: p.episodes.filter((e) => e.status === 'done'),
    failed: p.episodes.filter((e) => e.status === 'failed'),
    left: p.episodes.filter((e) => e.status === 'pending' || e.status === 'running'),
    cancelled: p.episodes.filter((e) => e.status === 'cancelled'),
    review: p.episodes.filter((e) => e.status === 'review'),
  };
}
