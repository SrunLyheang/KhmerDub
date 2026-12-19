import { useEffect, useState } from 'preact/hooks';
import * as api from '../api/client.js';
import type { Progress, QueueRow, StartResult } from '../api/types.js';
import { refreshLibrary } from './data.js';
import { libraryKeyOf, liveStore } from './live.js';
import { useStore } from './store.js';

export function useMovieProgress(id: string): { progress: Progress | null; ready: boolean } {
  const live = useStore(liveStore, (s) => (s.snap?.running && s.snap.videoId === id ? s.snap.progress : null));
  const key = useStore(liveStore, (s) => (s.snap ? libraryKeyOf(s.snap) : ''));
  const [fetched, setFetched] = useState<{ id: string; progress: Progress | null } | null>(null);
  useEffect(() => {
    let alive = true;
    api.getJob(id).then(
      (j) => alive && setFetched({ id, progress: j.progress && j.progress.videoId === id ? j.progress : null }),
      () => alive && setFetched((f) => f ?? { id, progress: null }),
    );
    return () => void (alive = false);
  }, [id, key]);
  if (live) return { progress: live, ready: true };
  const mine = fetched && fetched.id === id ? fetched : null;
  return { progress: mine?.progress ?? null, ready: mine !== null };
}

export function useQueueRow(id: string): QueueRow | undefined {
  return useStore(liveStore, (s) => s.snap?.queue.items.find((i) => i.videoId === id && (i.status === 'waiting' || i.status === 'running' || i.status === 'interrupted')), (a, b) => JSON.stringify(a) === JSON.stringify(b));
}

export const resumeText = (r: StartResult): string => (r.started ? 'Resuming.' : r.added ? 'Added to the queue: it runs after the current one.' : 'Already in the queue.');

export async function resumeMovie(videoId: string, text: (r: StartResult) => string = resumeText, languageOk?: true): Promise<string> {
  const r = await api.resume(videoId, languageOk);
  void refreshLibrary();
  return text(r);
}

// Skip (cancel) or restore one part, or with epId null every unfinished / every skipped part. Refused while this
// movie runs.
export async function setPartSkipped(videoId: string, epId: string | null, skipped: boolean, message: string): Promise<string> {
  await (epId ? api.cancelPart(videoId, epId, skipped) : api.cancelRest(videoId, skipped));
  void refreshLibrary();
  return message;
}

export async function makeParts(videoId: string, episodes: { id: string; status: string }[], picked: Set<string>): Promise<string> {
  const make = episodes.filter((e) => e.status !== 'done' && e.status !== 'running' && picked.has(e.id)).map((e) => e.id);
  await api.makeOnly(videoId, make);
  if (make.length) return resumeMovie(videoId);
  void refreshLibrary();
  return 'All skipped: nothing more is made until you tick parts again.';
}
