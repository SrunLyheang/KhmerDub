// What the page says about a job, a movie or the queue. Pure.
import type { EpisodeStatus, HistoryJob, Progress, LoadProgress, QueueRow, Snapshot } from '../api/types.js';
import { LOAD_STEPS } from './loading.js';
import { about, cap, clock, lastLine, partNo } from './format.js';
import type { InboxItem } from './inbox.js';

export type Tone = 'muted' | 'accent' | 'success' | 'error' | 'warn';
export type Connection = 'connecting' | 'open' | 'reconnecting';

export const STAGE: Record<string, string> = {
  starting: 'starting',
  prepare: 'preparing audio',
  recogn: 'recognising speech',
  diariz: 'speaker check',
  trans: 'translating',
  voices: 'choosing a voice per speaker',
  dubbing: 'making the Khmer voice',
  check_clips: 'checking voice clips',
  align: 'fitting voice to video',
  recogn2pass: 'second pass',
  assembling: 'assembling video',
  task_done: 'finishing',
  music: 'adding your music',
  loudness: 'evening the loudness',
  burn: 'burning subtitles',
  copy: 'copying files',
  cliffhanger: 'cutting the cliffhanger ending',
};

export const STEPS: readonly (readonly [string, readonly string[]])[] = [
  ['Prepare', ['starting', 'prepare']],
  ['Recognise', ['recogn', 'diariz']],
  ['Translate', ['trans']],
  ['Voice', ['voices', 'dubbing', 'check_clips']],
  ['Fit', ['align', 'recogn2pass', 'assembling', 'task_done']],
  ['Subtitles', ['music', 'loudness', 'burn', 'copy', 'cliffhanger']],
];
export const stepOf = (stage: string | undefined): number => (stage ? STEPS.findIndex(([, keys]) => keys.includes(stage)) : -1);
export const stageWord = (stage: string | undefined): string => cap(STAGE[stage ?? ''] ?? stage ?? 'running');

export function modelDownload(detail: string | undefined, stage?: string): { text: string; leftSec?: number } | null {
  if (!detail?.startsWith('Downloading')) return null;
  const raw = detail.match(/(\d+(?:\.\d+)?)%/)?.[1];
  if (raw === undefined || Number(raw) >= 100) return null;
  const pct = String(Math.floor(Number(raw)));
  const size = detail.match(/\/(\d+(?:\.\d+)?)([KMGT])/);
  const left = detail.match(/<(\d+(?::\d+)+)/)?.[1]?.split(':').reduce((s, n) => s * 60 + Number(n), 0);
  const what = stage === 'dubbing' ? 'the voice model' : 'a model';
  return { text: `Downloading ${what} (first use only) · ${pct}%${size ? ` of ${size[1]} ${size[2]}B` : ''}`, leftSec: left };
}

export const STATUS_WORD: Record<EpisodeStatus, string> = { pending: 'Waiting', running: 'Running', done: 'Done', failed: 'Failed', cancelled: 'Skipped', review: 'To check' };
export const STATUS_TONE: Record<EpisodeStatus, Tone> = { pending: 'muted', running: 'accent', done: 'success', failed: 'error', cancelled: 'muted', review: 'warn' };

export const isOpen = (i: Pick<QueueRow, 'status'>): boolean => i.status === 'waiting' || i.status === 'running' || i.status === 'interrupted';
export const activeParts = <T extends { status: EpisodeStatus }>(eps: T[]): T[] => eps.filter((e) => e.status !== 'cancelled');

export function partOneCard(p: Progress, runningThis: boolean, queued: boolean): 'check' | 'stopped' | 'failed' | null {
  const first = activeParts(p.episodes)[0];
  if (p.testPart !== 'waiting' || runningThis || !first) return null;
  if (first.status === 'done') return 'check';
  if (queued) return null;
  if (first.status === 'failed') return 'failed';
  return first.status === 'pending' || first.status === 'running' ? 'stopped' : null;
}

export function phase(progress: Progress | null, load?: LoadProgress): string {
  if (!progress) return load ? `${LOAD_STEPS.find((s) => s.stage === load.stage)!.label}…` : 'Downloading the video…';
  const eps = progress.episodes;
  if (eps.length === 0) return 'Finding cut points…';
  const uncut = eps.filter((e) => !e.file).length;
  if (uncut > 0) return `Cutting parts (${eps.length - uncut} of ${eps.length} cut)…`;
  const run = eps.find((e) => e.status === 'running');
  if (run) return `${run.title}: ${STAGE[run.stage ?? ''] ?? run.stage ?? 'running'}…`;
  return 'Preparing the next part…';
}

export interface HeaderStatus {
  text: string;
  wide?: string;
  tone: Tone;
}

export function headerStatus(snap: Snapshot | null, inboxCount: number, connection: Connection): HeaderStatus {
  if (connection === 'reconnecting') return { text: 'Reconnecting…', tone: 'error' };
  if (!snap) return { text: 'Connecting…', tone: 'muted' };
  if (snap.running) {
    const p = snap.progress;
    const eps = p?.episodes ?? [];
    if (!p) return { text: 'Downloading…', tone: 'accent' };
    if (eps.length === 0) return { text: 'Finding cut points…', tone: 'accent' };
    const uncut = eps.filter((e) => !e.file).length;
    if (uncut > 0) return { text: `Cutting parts (${eps.length - uncut} of ${eps.length})…`, tone: 'accent' };
    const run = eps.find((e) => e.status === 'running');
    if (run) {
      const step = stepOf(run.stage);
      const eta = snap.queue.items.find((i) => i.videoId === p.videoId && i.etaSec !== undefined)?.etaSec;
      return {
        text: `Part ${partNo(run)}/${eps.length} · ${step >= 0 ? STEPS[step]![0] : stageWord(run.stage)}`,
        ...(eta !== undefined ? { wide: ` · ${about(eta)} left` } : {}),
        tone: 'accent',
      };
    }
    return { text: snap.startedAt ? 'Preparing the next part…' : 'Running from the terminal', tone: 'accent' };
  }
  if (inboxCount > 0) return { text: inboxCount === 1 ? '1 needs you' : `${inboxCount} need you`, tone: 'warn' };
  if (snap.queue.paused && snap.queue.items.some((i) => i.status === 'waiting' || i.status === 'interrupted')) return { text: 'Queue paused', tone: 'muted' };
  return { text: 'Nothing running', tone: 'muted' };
}

export function movieStatus(job: HistoryJob, snap: Snapshot | null, inbox: InboxItem[]): [string, Tone] {
  const eps = activeParts(job.episodes);
  const done = eps.filter((e) => e.status === 'done');
  const rows = snap?.queue.items.filter((i) => i.videoId === job.videoId) ?? [];
  if (snap?.running && snap.videoId === job.videoId) return ['Running', 'accent'];
  const p1 = inbox.find((i) => i.kind === 'part1' && i.videoId === job.videoId);
  if (p1) return [p1.kind === 'part1' && p1.stopped ? 'Part 1 stopped' : 'Part 1 ready', 'warn'];
  if (eps.some((e) => e.status === 'review')) return ['To check', 'warn'];
  if (eps.some((e) => e.status === 'failed')) return ['Failed', 'error'];
  if (rows.some((i) => i.status === 'interrupted')) return ['Stopped', 'muted'];
  if (rows.some((i) => i.status === 'waiting')) return ['Waiting', 'muted'];
  if (eps.length > 0 && done.length === eps.length) return done.every((e) => e.posted) ? ['Posted', 'success'] : ['Done', 'success'];
  if (done.length > 0) return ['Partly done', 'muted'];
  return ['Not started', 'muted'];
}

export function queueWord(it: QueueRow): [string, Tone] {
  if (it.status === 'running') return ['Running', 'accent'];
  if (it.status === 'review') return ['To check', 'warn'];
  if (it.status === 'test-part') return ['Part 1 ready', 'warn'];
  if (it.status === 'download') return it.fetchPct !== undefined ? ['Downloading', 'accent'] : ['To download', 'muted'];
  if (it.status === 'look') return ['Set strip & crop', 'warn'];
  if (it.held) return ['Off', 'muted'];
  if (it.next) return ['Next', 'accent'];
  if (it.status === 'interrupted') return ['Stopped', 'muted'];
  return ['Up next', 'muted'];
}

export function queueBits(it: QueueRow): string[] {
  const bits: string[] = [];
  if (it.durationSec) bits.push(clock(it.durationSec));
  if (it.mode) bits.push(it.mode === 'single' ? 'one part' : 'cut into parts');
  if (it.held) bits.push('off: skipped until you switch it on');
  else if (it.status === 'interrupted') bits.push('stopped: runs first when resumed');
  if (it.etaSec !== undefined) bits.push(about(it.etaSec));
  if (it.status === 'download') bits.push(it.fetchPct === undefined ? 'waits for the download before it' : it.fetchPct === null ? 'downloading' : `downloading ${it.fetchPct}%`);
  if (it.error) bits.push(lastLine(it.error));
  return bits;
}
