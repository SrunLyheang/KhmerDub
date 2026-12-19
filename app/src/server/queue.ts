import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { JOBS_DIR } from '../core/config.js';
import { writeJsonAtomic } from '../core/atomic.js';
import { validateOptions, type Options } from '../render/options.js';
import { assertVideoId, REVIEW_EXIT, TEST_PART_EXIT, YIELD_EXIT } from '../core/progress.js';

// Jobs/queue.json. The server owns it; these functions never touch a job. "review" the job stopped with parts waiting
// for the user's translation check; the queue moved on. "test-part" the job stopped after Part 1 for the user's
// check; the queue moved on. "download" / "look", Quick queue): a link waiting for (or in) the server's background
// download, then waiting for the user's strip & crop check. next never picks either: nothing renders until Continue
// makes it "waiting".
export type ItemStatus = 'waiting' | 'running' | 'done' | 'failed' | 'interrupted' | 'review' | 'test-part' | 'download' | 'look';
const STATUSES: readonly ItemStatus[] = ['waiting', 'running', 'done', 'failed', 'interrupted', 'review', 'test-part', 'download', 'look'];

export interface QueueItem {
  id: string;
  kind: 'url' | 'job';
  url?: string;
  videoId: string;
  options: Options;
  testPart?: true;
  held?: true;
  fetch?: true; // Added by Quick queue; a failed row of it downloads again on Retry (it never renders)
  status: ItemStatus;
  error?: string;
  addedAt: string;
}

export interface Queue {
  paused: boolean;
  items: QueueItem[];
  nextId?: string;
}

export const emptyQueue = (): Queue => ({ paused: false, items: [] });

const active = (i: QueueItem) => i.status === 'waiting' || i.status === 'running' || i.status === 'interrupted';
const fetching = (i: QueueItem) => i.status === 'download' || i.status === 'look';

export function add(q: Queue, item: Pick<QueueItem, 'kind' | 'url' | 'videoId' | 'options' | 'testPart'>, now = new Date()): { queue: Queue; item: QueueItem; added: boolean } {
  const dup = q.items.find((i) => i.videoId === item.videoId && active(i));
  if (dup) return { queue: q, item: dup, added: false };
  const it: QueueItem = { id: `q-${randomUUID().slice(0, 8)}`, ...item, status: 'waiting', addedAt: now.toISOString() };
  if (it.url === undefined) delete it.url;
  if (!it.testPart) delete it.testPart;
  const kept = q.items.filter((i) => !(i.videoId === item.videoId && (i.status === 'review' || i.status === 'test-part' || fetching(i))));
  return { queue: { ...q, items: [...kept, it] }, item: it, added: true };
}

export function addDownload(q: Queue, item: { url: string; videoId: string; options: Options }, now = new Date()): { queue: Queue; added: boolean } {
  if (q.items.some((i) => i.videoId === item.videoId && (active(i) || fetching(i)))) return { queue: q, added: false };
  const it: QueueItem = { id: `q-${randomUUID().slice(0, 8)}`, kind: 'url', ...item, fetch: true, status: 'download', addedAt: now.toISOString() };
  return { queue: { ...q, items: [...q.items, it] }, added: true };
}

function waitingIndex(q: Queue, id: string): number {
  const i = q.items.findIndex((x) => x.id === id);
  if (i < 0) throw new Error(`no such queue item: ${id}`);
  if (q.items[i]!.status !== 'waiting') throw new Error('only a waiting item can be moved or removed');
  return i;
}

export function remove(q: Queue, id: string): Queue {
  const i = q.items.findIndex((x) => x.id === id);
  if (i < 0) throw new Error(`no such queue item: ${id}`);
  if (!['waiting', 'download', 'failed'].includes(q.items[i]!.status)) throw new Error('only a waiting, downloading or failed item can be removed');
  const { nextId, ...rest } = q;
  return { ...rest, ...(nextId && nextId !== id ? { nextId } : {}), items: q.items.filter((_, k) => k !== i) };
}

function openIndex(q: Queue, id: string): number {
  const i = q.items.findIndex((x) => x.id === id);
  if (i < 0) throw new Error(`no such queue item: ${id}`);
  if (q.items[i]!.status !== 'waiting' && q.items[i]!.status !== 'interrupted') throw new Error('only a waiting or stopped movie can be picked or switched off');
  return i;
}

export function hold(q: Queue, id: string, held: boolean): Queue {
  const i = openIndex(q, id);
  const { held: _, ...it } = q.items[i]!;
  const items = q.items.map((x, k) => (k === i ? (held ? { ...it, held: true as const } : it) : x));
  const { nextId, ...rest } = q;
  return { ...rest, ...(nextId && !(held && nextId === id) ? { nextId } : {}), items };
}

export function pickNext(q: Queue, id: string): Queue {
  return { ...hold(q, id, false), nextId: id, paused: false };
}

export function move(q: Queue, id: string, to: number): Queue {
  const i = waitingIndex(q, id);
  const items = [...q.items];
  const [it] = items.splice(i, 1);
  items.splice(Math.max(0, Math.min(items.length, Math.floor(to))), 0, it!);
  return { ...q, items };
}

export function next(q: Queue): QueueItem | undefined {
  if (q.paused || q.items.some((i) => i.status === 'running')) return undefined;
  const can = (i: QueueItem) => !i.held && (i.status === 'interrupted' || i.status === 'waiting');
  return q.items.find((i) => i.id === q.nextId && can(i)) ?? q.items.find((i) => can(i) && i.status === 'interrupted') ?? q.items.find((i) => can(i) && i.status === 'waiting');
}

export function setStatus(q: Queue, id: string, status: ItemStatus, error?: string): Queue {
  const { nextId, ...rest } = q;
  return {
    ...rest,
    ...(nextId && !(nextId === id && status === 'running') ? { nextId } : {}),
    items: q.items.map((i) => {
      if (i.id !== id) return i;
      const { error: _old, ...rest } = i;
      return error === undefined ? { ...rest, status } : { ...rest, status, error };
    }),
  };
}

export function finish(q: Queue, id: string, code: number, error = ''): Queue {
  if (code === 0) return setStatus(q, id, 'done');
  if (code === REVIEW_EXIT) return setStatus(q, id, 'review');
  if (code === TEST_PART_EXIT) return setStatus(q, id, 'test-part');
  if (code === 130) return { ...setStatus(q, id, 'interrupted'), paused: true };
  if (code === YIELD_EXIT) return setStatus(q, id, 'interrupted');
  return setStatus(q, id, 'failed', error || `exit code ${code}`);
}

export const clearFinished = (q: Queue, completeIds: ReadonlySet<string> = new Set()): Queue => ({
  ...q,
  items: q.items.filter((i) => i.status !== 'done' && !(i.status === 'failed' && completeIds.has(i.videoId))),
});

export const queueFile = (jobsDir = JOBS_DIR) => path.join(jobsDir, 'queue.json');

export function loadQueue(jobsDir = JOBS_DIR): Queue {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(queueFile(jobsDir), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return emptyQueue();
    throw new Error(`queue.json: ${(e as Error).message}`);
  }
  const o = raw as { items?: unknown };
  if (typeof raw !== 'object' || raw === null || !Array.isArray(o.items)) throw new Error('queue.json: must have an items array');
  const items = o.items.map((x, n): QueueItem => {
    const i = x as Record<string, unknown>;
    const where = `queue.json items[${n}]`;
    if (typeof i.id !== 'string' || (i.kind !== 'url' && i.kind !== 'job') || typeof i.videoId !== 'string' || typeof i.addedAt !== 'string') throw new Error(`${where}: bad shape`);
    if (!STATUSES.includes(i.status as ItemStatus)) throw new Error(`${where}.status: bad value`);
    assertVideoId(i.videoId);
    const it: QueueItem = { id: i.id, kind: i.kind, videoId: i.videoId, options: validateOptions(i.options, `${where}.options`), status: i.status as ItemStatus, addedAt: i.addedAt };
    if (typeof i.url === 'string') it.url = i.url;
    if (typeof i.error === 'string') it.error = i.error;
    if (i.testPart === true) it.testPart = true;
    if (i.held === true) it.held = true;
    if (i.fetch === true) it.fetch = true;
    if (it.status === 'running') it.status = 'interrupted';
    return it;
  });
  const paused = items.some((i) => i.status === 'waiting' || i.status === 'interrupted'); // Downloads and checks never pause it
  const nextId = (o as { nextId?: unknown }).nextId;
  return { paused, items, ...(typeof nextId === 'string' && items.some((i) => i.id === nextId) ? { nextId } : {}) };
}

export const saveQueue = (q: Queue, jobsDir = JOBS_DIR) => writeJsonAtomic(queueFile(jobsDir), q);
