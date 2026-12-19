import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJsonAtomic } from '../core/atomic.js';
import { parseVideoUrl } from './sources.js';

export interface SavedLink {
  videoId: string;
  url: string;
  site: string;
  savedAt: string;
}

export interface Skipped {
  link: string;
  why: string;
}

export function isStarted(videoId: string, jobsDir: string): boolean {
  try {
    return JSON.parse(fs.readFileSync(path.join(jobsDir, videoId, 'progress.json'), 'utf8')).loaded !== true;
  } catch {
    return false;
  }
}

export function addLinks(list: SavedLink[], links: string[], started: (id: string) => boolean, now = new Date()): { list: SavedLink[]; skipped: Skipped[] } {
  const out = [...list];
  const skipped: Skipped[] = [];
  for (const link of links.map((l) => l.trim()).filter(Boolean)) {
    let src;
    try {
      src = parseVideoUrl(link);
    } catch (e) {
      skipped.push({ link, why: e instanceof Error ? e.message : String(e) });
      continue;
    }
    if (out.some((s) => s.videoId === src.id)) skipped.push({ link, why: 'already saved' });
    else if (started(src.id)) skipped.push({ link, why: 'already in Library' });
    else out.push({ videoId: src.id, url: src.url, site: src.site, savedAt: now.toISOString() });
  }
  return { list: out, skipped };
}

export const dropStarted = (list: SavedLink[], started: (id: string) => boolean) => list.filter((s) => !started(s.videoId));
export const removeLink = (list: SavedLink[], videoId: string) => list.filter((s) => s.videoId !== videoId);

export async function loadSaved(file: string): Promise<SavedLink[]> {
  const d = await readJson(file);
  // A file that is not valid JSON throws in readJson (never an empty list a later add would overwrite); odd entries
  // are dropped.
  if (!Array.isArray(d)) return [];
  const str = (v: unknown) => typeof v === 'string';
  return d.filter((s): s is SavedLink => !!s && typeof s === 'object' && str(s.videoId) && str(s.url) && str(s.site) && str(s.savedAt));
}

export const saveSaved = (file: string, list: SavedLink[]) => writeJsonAtomic(file, list);
