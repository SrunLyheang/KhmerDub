import { PLATFORMS, type AnalyticsPost, type Platform } from './zernio.js';
import { Busy, moment, type Reading, type SocialReadings } from './socialReadings.js';

// Py: what worked, as the results of the user's posts grouped by when they went out. Plain code, no AI. The advisor
// (advisor.ts) is *fed* this table and may not describe a group the table calls "too few to tell". One data point is
// one post on one platform. Platforms are never pooled: a view on TikTok and a view on Facebook are not the same
// thing. The posts are every post on the connected accounts as Zernio's analytics reports it, the ones made through
// Zernio and the ones the user made by hand, as stored by socialReadings.ts (jobs/social/readings.jsonl), the same
// numbers the Analytics board shows.

export const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const SLOTS = [['morning', 0], ['afternoon', 12 * 60], ['evening', 17 * 60]] as const;
export const FACTORS = ['weekday', 'slot', 'hour'] as const;
export type Factor = (typeof FACTORS)[number];
export const MIN_GROUP = 5; // A group of fewer posts is "too few to tell", never described as a pattern
const DAY_MS = 86_400_000;

export interface Point {
  ref: string;
  platform: Platform;
  views: number;
  factors: Record<Factor, string>;
}
export interface Group {
  platform: Platform;
  factor: Factor;
  value: string;
  n: number;
  medianViews: number;
  enough: boolean;
}
export interface Readings {
  readAt: string | null;
  error: string | null;
  posts: AnalyticsPost[];
}
export interface PlatformBest {
  hours: Group[];
  weekdays: Group[];
  next: string[];
}
export interface InsightsView {
  readAt: string | null;
  error: string | null;
  posts: number;
  minGroup: number;
  groups: Group[];
  best: Record<Platform, PlatformBest>;
  top: TopPost[];
  trend: Trend | null;
}
export interface Trend {
  recent: number;
  before: number;
  nRecent: number;
  nBefore: number;
}
export interface TopPost {
  platform: Platform;
  title: string;
  views: number;
  postedAt: string | null;
  engagement: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function zoned(d: Date): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

export function when(moment: Date): Record<Factor, string> {
  const minute = moment.getHours() * 60 + moment.getMinutes();
  const slot = SLOTS.filter(([, start]) => start <= minute).at(-1)![0];
  return { weekday: WEEKDAYS[(moment.getDay() + 6) % 7]!, slot, hour: String(moment.getHours()) };
}

export function points(posts: AnalyticsPost[]): Point[] {
  return posts.flatMap((p) => {
    const t = p.postedAt ? Date.parse(p.postedAt) : NaN;
    return Number.isNaN(t) ? [] : [{ ref: p.ref, platform: p.platform, views: p.views, factors: when(new Date(t)) }];
  });
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

// Each (platform, factor, value) with its post count and median views, best first, the groups too small to tell after
// the others: a lucky post in a group of two must not top the list.
export function groups(found: Point[]): Group[] {
  const views = new Map<string, { platform: Platform; factor: Factor; value: string; seen: number[] }>();
  for (const p of found) {
    for (const factor of FACTORS) {
      const value = p.factors[factor];
      const k = `${p.platform}|${factor}|${value}`;
      if (!views.has(k)) views.set(k, { platform: p.platform, factor, value, seen: [] });
      views.get(k)!.seen.push(p.views);
    }
  }
  const out = [...views.values()].map(({ platform, factor, value, seen }) => ({ platform, factor, value, n: seen.length, medianViews: median(seen), enough: seen.length >= MIN_GROUP }));
  return out.sort(
    (a, b) =>
      a.platform.localeCompare(b.platform) || FACTORS.indexOf(a.factor) - FACTORS.indexOf(b.factor) || Number(b.enough) - Number(a.enough) || b.medianViews - a.medianViews || a.value.localeCompare(b.value),
  );
}

export function best(grouped: Group[], platform: Platform, from: Date): PlatformBest {
  const pick = (factor: Factor) => grouped.filter((g) => g.platform === platform && g.factor === factor && g.enough).slice(0, 3);
  const hours = pick('hour');
  const weekdays = pick('weekday');
  const next: Date[] = [];
  const top = hours[0];
  if (top) {
    const rank = (d: Date) => {
      const i = weekdays.findIndex((w) => w.value === WEEKDAYS[(d.getDay() + 6) % 7]);
      return i < 0 ? weekdays.length : i;
    };
    for (let i = 0; i <= 7; i++) {
      const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, Number(top.value), 0);
      if (d.getTime() - from.getTime() >= 30 * 60_000 && d.getTime() - from.getTime() <= 7 * DAY_MS) next.push(d);
    }
    next.sort((a, b) => rank(a) - rank(b) || a.getTime() - b.getTime());
  }
  return { hours, weekdays, next: next.slice(0, 3).sort((a, b) => a.getTime() - b.getTime()).map(zoned) };
}

export function trend(posts: AnalyticsPost[], from: Date): Trend | null {
  const at = (p: AnalyticsPost) => (p.postedAt ? Date.parse(p.postedAt) : NaN);
  const week = 7 * DAY_MS;
  const recent = posts.filter((p) => from.getTime() - at(p) >= 0 && from.getTime() - at(p) < week).map((p) => p.views ?? 0);
  const before = posts.filter((p) => from.getTime() - at(p) >= week && from.getTime() - at(p) < 2 * week).map((p) => p.views ?? 0);
  return recent.length && before.length ? { recent: median(recent), before: median(before), nRecent: recent.length, nBefore: before.length } : null;
}

export function insightsView(r: Readings, from: Date): InsightsView {
  const grouped = groups(points(r.posts));
  return {
    readAt: r.readAt,
    error: r.error,
    posts: r.posts.length,
    minGroup: MIN_GROUP,
    groups: grouped,
    best: Object.fromEntries(PLATFORMS.map((p) => [p, best(grouped, p, from)])) as Record<Platform, PlatformBest>,
    top: [...r.posts].sort((a, b) => (b.views ?? 0) - (a.views ?? 0)).slice(0, 3).map((x) => ({ platform: x.platform, title: (x.caption ?? '').split('\n')[0]!.slice(0, 80), views: x.views ?? 0, postedAt: x.postedAt, engagement: (x.likes ?? 0) + (x.comments ?? 0) + (x.shares ?? 0) + (x.saves ?? 0) })),
    trend: trend(r.posts, from),
  };
}

export function formatTable(grouped: Group[]): string {
  if (!grouped.length) return 'No results yet.';
  return grouped
    .map((g) => `${g.platform} · ${g.factor} = ${g.value}: n=${g.n}, ${g.enough ? `median ${Math.round(g.medianViews)} views` : `too few to tell (median ${Math.round(g.medianViews)} views)`}`)
    .join('\n');
}

export function makeInsights(deps: { readings: SocialReadings; now?: () => Date }) {
  const now = deps.now ?? (() => new Date());
  let lastError: string | null = null;

  function load(): Readings {
    const latest = new Map<string, Reading>();
    for (const r of deps.readings.load()) {
      const k = `${r.platform}|${r.postId}`;
      const old = latest.get(k);
      if (!old || moment(r.takenAt).getTime() >= moment(old.takenAt).getTime()) latest.set(k, r);
    }
    const posts: AnalyticsPost[] = [...latest.values()].map((r) => ({
      ref: r.postId, platform: r.platform, caption: r.title || null, postedAt: r.postedAt, url: r.url, views: r.views, likes: r.likes, comments: r.comments, shares: r.shares, saves: r.saves,
    }));
    return { readAt: deps.readings.updated(), error: lastError, posts };
  }

  return {
    load,
    readAt: (): string | null => deps.readings.updated(),
    async refresh(): Promise<Readings> {
      try {
        const out = await deps.readings.fetch(false);
        const failed = out.find((o) => o.read === null);
        lastError = failed ? `${failed.account}: ${failed.reason}` : null;
      } catch (e) {
        if (e instanceof Busy) return load();
        lastError = (e as Error).message;
        if ((e as { status?: number }).status === 503) throw e;
      }
      return load();
    },
    async view(): Promise<InsightsView> {
      return insightsView(load(), now());
    },
  };
}

export type Insights = ReturnType<typeof makeInsights>;
