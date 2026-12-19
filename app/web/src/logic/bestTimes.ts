import type { InsightGroup, InsightsView, Platform } from '../api/types.js';
import { hourLabel, WEEKDAY_NAMES } from './schedule.js';

export const ALL_PLATFORMS: readonly Platform[] = ['facebook', 'tiktok', 'youtube'];
export type PlatformFilter = 'all' | Platform;
export const shownPlatforms = (f: PlatformFilter): Platform[] => (f === 'all' ? [...ALL_PLATFORMS] : [f]);

export const WEEK: readonly string[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
export const STEPS = 6;

export const compact = (n: number): string => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(Math.round(n)));
export const shortHour = (h: number): string => hourLabel(h).replace(':00', '');
export const axisHour = (h: number): string => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}`;
export const dayShort = (weekday: string): string => (WEEKDAY_NAMES[weekday] ?? weekday).slice(0, 3);

export interface Cell {
  key: string;
  n: number;
  median: number;
  enough: boolean;
  level: number;
  place: number;
}

// One cell per key, in order, from the groups of one platform and factor. Each platform gets its own scale: TikTok's
// views are many times Facebook's, so a shared scale would leave Facebook pale.
function cells(groups: InsightGroup[], platform: Platform, factor: 'hour' | 'weekday', keys: readonly string[]): Cell[] {
  const mine = new Map(groups.filter((g) => g.platform === platform && g.factor === factor).map((g) => [g.value, g]));
  const counted = [...mine.values()].filter((g) => g.enough);
  const max = Math.max(0, ...counted.map((g) => g.medianViews));
  const ranked = [...counted].sort((a, b) => b.medianViews - a.medianViews).slice(0, 3);
  return keys.map((key) => {
    const g = mine.get(key);
    const enough = !!g?.enough && max > 0;
    return {
      key,
      n: g?.n ?? 0,
      median: g?.medianViews ?? 0,
      enough,
      level: enough ? Math.max(1, Math.round((g!.medianViews / max) * STEPS)) : 0,
      place: enough ? ranked.indexOf(g!) + 1 : 0,
    };
  });
}

const HOURS = Array.from({ length: 24 }, (_, h) => String(h));
export const hourCells = (groups: InsightGroup[], platform: Platform): Cell[] => cells(groups, platform, 'hour', HOURS);
export const dayCells = (groups: InsightGroup[], platform: Platform): Cell[] => cells(groups, platform, 'weekday', WEEK);
export const dayShare = (row: Cell[], c: Cell): number => {
  const max = Math.max(0, ...row.map((x) => x.median));
  return max > 0 ? c.median / max : 0;
};

export function takeaway(ins: InsightsView, platform: Platform): { head: string; body: string } {
  const b = ins.best[platform];
  const top = b.hours[0];
  if (!top) {
    const n = ins.groups.filter((g) => g.platform === platform && g.factor === 'hour').reduce((s, g) => s + g.n, 0);
    return { head: 'Too early to tell', body: `${n} ${n === 1 ? 'post' : 'posts'} with a time so far; an hour counts once it has ${ins.minGroup}. Keep posting at a fixed time.` };
  }
  const rest = b.hours.slice(1).map((g) => shortHour(Number(g.value)));
  const head = rest.length ? `${shortHour(Number(top.value))}, then ${rest.join(' and ')}` : shortHour(Number(top.value));
  const days = b.weekdays.map((g) => WEEKDAY_NAMES[g.value] ?? g.value);
  const body = `${shortHour(Number(top.value))} leads with ${compact(top.medianViews)} median views.${days.length ? ` Best days: ${days.join(', ')}.` : ''}`;
  return { head, body };
}

export function nextTimes(ins: InsightsView, platforms: Platform[]): { at: string; platform: Platform }[] {
  return platforms.flatMap((p) => ins.best[p].next.map((at) => ({ at, platform: p }))).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export const nearZero = (ins: InsightsView, p: Platform): boolean => {
  const mine = ins.groups.filter((g) => g.platform === p);
  return mine.length > 0 && Math.max(...mine.map((g) => g.medianViews)) < 10;
};

export type TopSort = 'views' | 'engagement' | 'rate';
export type TopPost = InsightsView['top'][number];
export const rate = (t: TopPost): number => (t.views > 0 ? t.engagement / t.views : 0);
export function sortTop(top: TopPost[], platforms: Platform[], by: TopSort): TopPost[] {
  const key = by === 'views' ? (t: TopPost) => t.views : by === 'engagement' ? (t: TopPost) => t.engagement : rate;
  return top.filter((t) => t.views > 0 && platforms.includes(t.platform)).sort((a, b) => key(b) - key(a));
}
