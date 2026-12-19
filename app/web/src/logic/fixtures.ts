import type { HistoryJob, QueueRow, Snapshot } from '../api/types.js';

const ep = (n: number, status: HistoryJob['episodes'][number]['status'], error?: string): HistoryJob['episodes'][number] => ({
  id: `ep${String(n).padStart(2, '0')}`, title: `Part ${n}`, status, speeds: [], ...(error ? { error } : {}),
});

export const aaa: HistoryJob = { videoId: 'aaaaaaaaaaa', title: 'The Bodyguard Reborn', url: 'u', createdAt: '2026-10-19T03:04:56Z', durationSec: 2400, episodes: [ep(1, 'done'), ep(2, 'done'), ep(3, 'done'), ep(4, 'done')] };
export const bbb: HistoryJob = {
  videoId: 'bbbbbbbbbbb', title: 'Flash Marriage', url: 'u', createdAt: '2026-10-19T03:05:02Z', durationSec: 3000,
  episodes: [ep(1, 'done'), ep(2, 'done'), ep(3, 'failed', 'log line\n\ndubbing: Edge TTS made 3 of 120 clips missing (throttled)\n'), ep(4, 'pending'), ep(5, 'pending')],
};
export const ccc: HistoryJob = { videoId: 'ccccccccccc', title: 'Episode collection', url: 'u', createdAt: '2026-10-19T03:05:07Z', durationSec: 1800, testPart: 'waiting', episodes: [ep(1, 'done'), ep(2, 'pending'), ep(3, 'pending')] };

export const row = (over: Partial<QueueRow> & Pick<QueueRow, 'videoId' | 'status'>): QueueRow => ({ id: `q-${over.videoId}`, kind: 'job', addedAt: '2026-10-19T00:00:00Z', title: over.videoId, ...over });
export const snap = (over: Partial<Snapshot> = {}): Snapshot => ({ running: false, videoId: null, progress: null, queue: { paused: false, items: [] }, ...over });
