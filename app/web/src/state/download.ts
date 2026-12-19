import { fileUrl, head } from '../api/client.js';
import type { DownloadFile } from './prefs.js';
import { createStore } from './store.js';
import { toast } from './toast.js';

export const speedWord = (speed: string): string => `${Number(speed)}×`;

export interface CopyJob { key: string; videoId: string; ep: string; partTitle: string; partSec: number; speed: string; kind?: string }
export const copyStore = createStore<{ jobs: CopyJob[] }>({ jobs: [] });
// One key per copy file, so the parts table and the Download panel see the same copy as one job.
export const copyKey = (videoId: string, ep: string, speed: string, music = true) => `${videoId}/${ep}/${speed}${music ? '' : '/no-music'}`;

export async function inBackground(job: CopyJob, fn: () => Promise<void>): Promise<void> {
  if (copyStore.get().jobs.some((j) => j.key === job.key)) {
    const why = 'This copy is already being made. It downloads by itself when ready.';
    toast(why, { kind: 'error' });
    throw new Error(why);
  }
  copyStore.set((s) => ({ jobs: [...s.jobs, job] }));
  try {
    await fn();
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), { kind: 'error' });
    throw e;
  } finally {
    copyStore.set((s) => ({ jobs: s.jobs.filter((j) => j !== job) }));
  }
}

export async function downloadPart(videoId: string, ep: { id: string; title: string }, speed: string, onMade?: () => void): Promise<void> {
  const url = fileUrl(videoId, ep.id, speed === '1' ? `${ep.id}.mp4` : `${ep.id}_${speed}x.mp4`);
  if (speed !== '1') {
    const { status } = await head(url);
    if (status !== 200) throw new Error(`${ep.title}: the ${speedWord(speed)} copy could not be made (${status}). Try again, or download at 1×.`);
  }
  onMade?.();
  save(url);
}

export async function downloadChoice(videoId: string, ep: string, pick: { file: DownloadFile; speed: string; music: boolean }, onMade?: () => void): Promise<void> {
  const url = `${fileUrl(videoId, ep, 'download')}?file=${pick.file}&speed=${pick.speed}&music=${pick.music ? 1 : 0}`;
  const r = await head(url);
  if (r.status !== 200) {
    const why = r.headers.get('X-Error');
    throw new Error(why ? decodeURIComponent(why) : `The file could not be made (${r.status}). Try again.`);
  }
  onMade?.();
  save(url);
}

export async function downloadFull(videoId: string): Promise<void> {
  const url = `/files/${encodeURIComponent(videoId)}/full.mp4`;
  const { status } = await head(url);
  if (status !== 200) throw new Error(`The full video could not be made (${status}). Every part must be finished.`);
  save(url);
}

function save(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  document.body.append(a);
  a.click();
  a.remove();
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
