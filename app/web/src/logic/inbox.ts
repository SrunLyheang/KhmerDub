// "Needs you": what is waiting for the user, newest first within each kind. Pure.
import type { HistoryJob, QueueRow, Snapshot } from '../api/types.js';
import { lastLine } from './format.js';
import { isOpen } from './status.js';

export type InboxItem =
  | { kind: 'part1'; videoId: string; title: string; createdAt: string; stopped?: true }
  | { kind: 'review'; videoId: string; title: string; createdAt: string; count: number; firstEp: string }
  | { kind: 'failed'; videoId: string; title: string; createdAt: string; epId: string; epTitle: string; reason: string }
  | { kind: 'startFailed'; videoId: string; rowId: string; title: string; createdAt: string; reason: string; download?: true }
  | { kind: 'look'; videoId: string; row: QueueRow; title: string; createdAt: string };

const newest = (a: { createdAt: string }, b: { createdAt: string }) => b.createdAt.localeCompare(a.createdAt);

export function needsYou(history: HistoryJob[], snap: Snapshot | null): InboxItem[] {
  const items = snap?.queue.items ?? [];
  const busy = (id: string) => !!snap && snap.running && snap.videoId === id;
  const open = (id: string) => items.some((i) => i.videoId === id && isOpen(i));
  const jobs = history.filter((j) => !j.loaded);

  const part1: InboxItem[] = [];
  const review: InboxItem[] = [];
  const failed: InboxItem[] = [];
  for (const j of jobs) {
    const eps = j.episodes.filter((e) => e.status !== 'cancelled');
    const base = { videoId: j.videoId, title: j.title, createdAt: j.createdAt };
    if (j.testPart === 'waiting' && eps[0]?.status === 'done' && !busy(j.videoId)) part1.push({ kind: 'part1', ...base });
    else if (j.testPart === 'waiting' && (eps[0]?.status === 'pending' || eps[0]?.status === 'running') && !busy(j.videoId) && !open(j.videoId)) part1.push({ kind: 'part1', ...base, stopped: true });
    const rv = eps.filter((e) => e.status === 'review');
    if (rv.length > 0 && !busy(j.videoId)) review.push({ kind: 'review', ...base, count: rv.length, firstEp: rv[0]!.id });
    const bad = eps.find((e) => e.status === 'failed');
    // A Render again of this movie is on its way: its own card shows if it fails too.
    const redone = history.some((r) => r.replaces === j.videoId);
    if (bad && !busy(j.videoId) && !open(j.videoId) && !redone) failed.push({ kind: 'failed', ...base, epId: bad.id, epTitle: bad.title, reason: lastLine(bad.error) || 'No reason was saved.' });
  }

  const startFailed: InboxItem[] = [];
  const seen = new Set<string>();
  items.forEach((row, idx) => {
    if (row.status !== 'failed' || seen.has(row.videoId)) return;
    const job = jobs.find((j) => j.videoId === row.videoId);
    if (job && job.episodes.length > 0) return;
    if (items.slice(idx + 1).some((r) => r.videoId === row.videoId && isOpen(r))) return;
    seen.add(row.videoId);
    startFailed.push({ kind: 'startFailed', videoId: row.videoId, rowId: row.id, title: row.title, createdAt: row.addedAt, reason: lastLine(row.error) || 'It stopped before it began.', ...(row.fetch ? { download: true as const } : {}) });
  });
  const look: InboxItem[] = items.filter((r) => r.status === 'look').map((row) => ({ kind: 'look', videoId: row.videoId, row, title: row.title, createdAt: row.addedAt }));

  return [...part1.sort(newest), ...review.sort(newest), ...look, ...failed.sort(newest), ...startFailed.sort(newest)];
}
