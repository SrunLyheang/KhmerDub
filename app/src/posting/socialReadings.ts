import fs from 'node:fs';
import path from 'node:path';
import { JOBS_DIR } from '../core/config.js';
import { PLATFORMS, PublishError, NOT_CONFIGURED, type AnalyticsPost, type Platform, type TimelineDay, type Zernio } from './zernio.js';

export const HISTORY_DAYS = 180;
const MAX_TIMELINES = 200;
const TIMELINE_GAP_MS = 1000; // Pause between timeline calls, so a read never spends Zernio's rate limit in one burst
export const FETCH_EVERY_MS = 24 * 3600_000;
const RETRY_MS = 1800_000; // After a read that failed, or while no Zernio key is set, look again after this long
export const BUSY = 'The numbers are being read already. Try again in a moment.';
const COUNTS = ['likes', 'comments', 'shares', 'saves'] as const;

export interface Reading {
  platform: Platform;
  postId: string;
  title: string;
  url: string | null;
  postedAt: string;
  takenAt: string;
  views: number;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  source?: 'manual';
}
export interface Outcome {
  platform: Platform;
  account: string;
  read: number | null;
  reason: string | null; // Why not, or a note (no day-by-day numbers)
}

export class Busy extends Error {
  readonly status = 409;
}

export function moment(value: unknown): Date {
  if (typeof value !== 'string') throw new TypeError('not text');
  if (value.length === 10) {
    const [y, m, d] = value.split('-').map(Number);
    const t = new Date(y!, m! - 1, d!, 12);
    if (Number.isNaN(t.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new RangeError('not a date');
    return t;
  }
  const v = value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const t = new Date(v);
  if (Number.isNaN(t.getTime())) throw new RangeError('not a moment');
  return t;
}

const isCount = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;

export function valid(row: unknown): row is Reading {
  if (typeof row !== 'object' || row === null) return false;
  const r = row as Record<string, unknown>;
  if (!PLATFORMS.includes(r.platform as Platform) || typeof r.postId !== 'string' || !isCount(r.views)) return false;
  if (COUNTS.some((f) => r[f] !== null && r[f] !== undefined && !isCount(r[f]))) return false;
  try {
    moment(r.postedAt);
    moment(r.takenAt);
  } catch {
    return false;
  }
  return true;
}

const counts = (n: { views: number } & Partial<Record<(typeof COUNTS)[number], number | null>>) => [n.views, ...COUNTS.map((f) => n[f] ?? null)].join(',');

export function makeSocialReadings(deps: { jobsDir?: string; zernio: Zernio; now?: () => Date; timelineGapMs?: number }) {
  const dir = path.join(deps.jobsDir ?? JOBS_DIR, 'social');
  const file = path.join(dir, 'readings.jsonl');
  const lastRead = path.join(dir, 'last_read.txt');
  const lastFullRead = path.join(dir, 'last_full_read.txt'); // The last read with timelines: the daily schedule counts from it, so a quick Refresh never postpones it
  const now = deps.now ?? (() => new Date());
  let running = false;

  function load(): Reading[] {
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      return [];
    }
    const rows: Reading[] = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const row: unknown = JSON.parse(line);
        if (valid(row)) rows.push(row);
      } catch {
      }
    }
    return rows;
  }

  function append(rows: Reading[]): number {
    if (!rows.length) return 0;
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(file, rows.map((r) => JSON.stringify(r) + '\n').join(''));
    return rows.length;
  }

  function stored(): { days: Set<string>; latest: Map<string, string> } {
    const rows = load().sort((a, b) => moment(a.takenAt).getTime() - moment(b.takenAt).getTime());
    const days = new Set(rows.filter((r) => r.takenAt.length === 10).map((r) => `${r.platform}|${r.postId}|${r.takenAt}`));
    const latest = new Map(rows.filter((r) => r.takenAt.length > 10).map((r) => [`${r.platform}|${r.postId}`, counts(r)]));
    return { days, latest };
  }

  const reading = (platform: Platform, post: AnalyticsPost, nums: AnalyticsPost | TimelineDay, takenAt: string): Reading => ({
    platform, postId: post.ref, title: (post.caption ?? '').split(/\s+/).join(' ').slice(0, 200), url: post.url, postedAt: post.postedAt ?? takenAt, takenAt,
    views: nums.views, likes: nums.likes, comments: nums.comments, shares: nums.shares, saves: nums.saves,
  });

  async function read(timelines: boolean): Promise<Outcome[]> {
    const t = now();
    const since = new Date(t.getTime() - (HISTORY_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
    const { days, latest } = stored();
    const out: Outcome[] = [];
    let fullRead = false;
    for (const account of await deps.zernio.accounts()) {
      const pid = account.platform;
      let posts: AnalyticsPost[];
      try {
        const both = [...(await deps.zernio.analyticsPosts(pid, account.id, account.key, undefined, since)), ...(await deps.zernio.analyticsPosts(pid, account.id, account.key, 'external', since))];
        posts = [...new Map(both.map((p) => [p.ref, p])).values()];
      } catch (e) {
        out.push({ platform: pid, account: account.username, read: null, reason: (e as Error).message });
        continue;
      }
      const rows = posts.filter((p) => latest.get(`${pid}|${p.ref}`) !== counts(p)).map((p) => reading(pid, p, p, t.toISOString()));
      let note: string | null = null;
      if (timelines) {
        if (!posts.length) fullRead = true;
        for (const [i, post] of posts.slice(0, MAX_TIMELINES).entries()) {
          if (i) await new Promise((r) => setTimeout(r, deps.timelineGapMs ?? TIMELINE_GAP_MS));
          let daily: TimelineDay[];
          try {
            daily = await deps.zernio.postTimeline(post.ref, pid, account.key, since);
          } catch (e) {
            note = (e as Error).message; // The add-on missing, or one post refused: the lifetime numbers stay
            // No add-on, or the rate limit reached: the rest would be refused too, so the next read fills them in.
            if (e instanceof PublishError && (e.status === 402 || e.status === 429)) break;
            continue;
          }
          fullRead = true;
          rows.push(...daily.filter((d) => !days.has(`${pid}|${post.ref}|${d.date}`)).map((d) => reading(pid, post, d, d.date)));
        }
      }
      append(rows);
      out.push({ platform: pid, account: account.username, read: posts.length, reason: note });
    }
    if (out.some((o) => o.read !== null)) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(lastRead, t.toISOString());
      if (timelines && fullRead) fs.writeFileSync(lastFullRead, t.toISOString());
    }
    return out;
  }

  const api = {
    load,
    record(row: Reading): void {
      if (!valid(row)) throw new Error('not a valid reading');
      append([{ ...row, source: 'manual' }]);
    },
    // Read every connected account and store what Zernio says. One account failing never stops the others.
    // `timelines: false` reads the lifetime numbers only (a few seconds, for Refresh) and leaves the day by day to
    // the next full read.
    async fetch(timelines = true): Promise<Outcome[]> {
      if (!deps.zernio.configured()) throw Object.assign(new PublishError(NOT_CONFIGURED), { status: 503 });
      if (running) throw new Busy(BUSY);
      running = true;
      try {
        return await read(timelines);
      } finally {
        running = false;
      }
    },
    updated(): string | null {
      const rows = load();
      if (!rows.length) return null;
      try {
        const mark = fs.readFileSync(lastRead, 'utf8').trim();
        moment(mark);
        return mark;
      } catch {
        const taken = rows.filter((r) => r.takenAt.length > 10).map((r) => r.takenAt);
        return (taken.length ? taken : rows.map((r) => r.takenAt)).sort((a, b) => moment(a).getTime() - moment(b).getTime()).at(-1) ?? null;
      }
    },
    startAutoFetch(): () => void {
      let timer: ReturnType<typeof setTimeout>;
      let stopped = false;
      const age = () => {
        try {
          return Date.now() - fs.statSync(lastFullRead).mtimeMs;
        } catch {
          return FETCH_EVERY_MS;
        }
      };
      const loop = (wait: number) => {
        if (stopped) return;
        timer = setTimeout(async () => {
          let next = FETCH_EVERY_MS;
          try {
            if (!deps.zernio.configured()) next = RETRY_MS;
            else if ((await api.fetch()).every((o) => o.read === null)) next = RETRY_MS;
          } catch (e) {
            if (!(e instanceof Busy)) next = RETRY_MS;
          }
          loop(next);
        }, wait);
        timer.unref();
      };
      loop(Math.max(0, FETCH_EVERY_MS - age()));
      return () => {
        stopped = true;
        clearTimeout(timer);
      };
    },
  };
  return api;
}

export type SocialReadings = ReturnType<typeof makeSocialReadings>;
