import { moment, type Reading } from './socialReadings.js';
import { PLATFORM_NAMES, PLATFORMS, type Platform } from './zernio.js';

// Py: every platform's numbers for a time range, set against the range before it, and the insights read from them.
// Plain code, no AI. The page only draws what this returns, so the totals, the comparison, the ranking and every
// insight are worked out here, once. The numbers are the user's posts as read through Zernio (socialReadings.ts).
// Before the first reading the board is empty, never made up. An insight never states a number the board does not
// hold, and a group of fewer than MIN_GROUP posts is never called a pattern. Left out from the original: the "engine"
// grouping (reels had engines; movie parts don't) and the "Suggest a video" prompt (this app has no chat assistant).

export const RANGES: Record<string, number> = { '7d': 7, '30d': 30, '90d': 90 };
export const MAX_DAYS = 90;
const LOOKBACK_DAYS = 90;
export const PAGE_SIZE = 8;
export const MIN_GROUP = 3;
const NOTABLE = 0.1;
const COUNTS = ['likes', 'comments', 'shares', 'saves'] as const;
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export class BadRange extends Error {
  readonly status = 422;
}

type Nums = [number, number, number, number, number];
export interface Post {
  id: string;
  platform: Platform;
  topic: string;
  url: string | null;
  postedOn: string;
  days: Map<string, Nums>;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toUtc = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
export const addDays = (day: string, n: number) => new Date(toUtc(day) + n * 86_400_000).toISOString().slice(0, 10);
const span = (first: string, last: string) => Math.round((toUtc(last) - toUtc(first)) / 86_400_000) + 1;
const weekday = (day: string) => (new Date(toUtc(day)).getUTCDay() + 6) % 7;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (day: string) => `${MON[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;

export function postsFrom(rows: Reading[]): Post[] {
  const byPost = new Map<string, Reading[]>();
  for (const r of rows) {
    const k = `${r.platform}:${r.postId}`;
    if (!byPost.has(k)) byPost.set(k, []);
    byPost.get(k)!.push(r);
  }
  return [...byPost.values()].map((list) => {
    const sorted = [...list].sort((a, b) => moment(a.takenAt).getTime() - moment(b.takenAt).getTime());
    const last = sorted.at(-1)!;
    const posted = localDay(moment(last.postedAt));
    const days = new Map<string, Nums>();
    let before: Nums = [0, 0, 0, 0, 0];
    sorted.forEach((row, k) => {
      const nums = [row.views, ...COUNTS.map((f) => row[f] ?? 0)] as Nums;
      const taken = localDay(moment(row.takenAt));
      const day = k === 0 ? (posted < taken ? posted : taken) : posted > taken ? posted : taken;
      const gained = nums.map((n, i) => Math.max(0, n - before[i]!)) as Nums;
      const cur = days.get(day) ?? [0, 0, 0, 0, 0];
      days.set(day, cur.map((a, i) => a + gained[i]!) as Nums);
      before = nums.map((n, i) => Math.max(n, before[i]!)) as Nums;
    });
    return { id: `${last.platform}:${last.postId}`, platform: last.platform, topic: displayTitle(last.title), url: last.url, postedOn: posted, days };
  });
}

const KEYCAP = /[#*0-9]️?⃣/gu;
const HASHTAG = /(?<![\p{L}\p{N}_])#[^\s#]+/gu;
const SYMBOLS = /[\p{So}\p{Sk}\p{Cs}\p{Co}\p{Cn}‍︎️⃣]/gu;
const plain = (t: string) => t.replace(SYMBOLS, ' ').replace(/\s+/g, ' ').trim().replace(/^[\s*\-–—|•·,;:]+|[\s*\-–—|•·,;:]+$/g, '');

export function displayTitle(caption: string): string {
  const text0 = caption.replace(KEYCAP, ' ');
  const tags = [...text0.matchAll(HASHTAG)].map((m) => m[0].slice(1));
  let text = plain(text0.replace(HASHTAG, ' '));
  if (!/[\p{L}\p{N}]/u.test(text)) text = tags.map(plain).filter((t) => /[\p{L}\p{N}]/u.test(t)).join(' ');
  return text || 'Untitled post';
}

export function period(today: string, rangeId: string | null, start?: string | null, end?: string | null, earliest?: string | null): [string, string, string] {
  if (rangeId && rangeId in RANGES) return [addDays(today, -(RANGES[rangeId]! - 1)), today, `Last ${RANGES[rangeId]} days`];
  if (rangeId === 'all') return [earliest && earliest < today ? earliest : today, today, 'All time'];
  if (rangeId !== 'custom') throw new BadRange('Pick a time range: 7 days, 30 days, 90 days, all or custom.');
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!start || !end || !iso.test(start) || !iso.test(end) || Number.isNaN(toUtc(start)) || Number.isNaN(toUtc(end))) throw new BadRange('A custom range needs a start and an end date.');
  if (start > end) throw new BadRange('The start date must be before the end date.');
  if (end > today) throw new BadRange("The end date can't be in the future.");
  if (span(start, end) > MAX_DAYS) throw new BadRange(`A custom range can be at most ${MAX_DAYS} days.`);
  return [start, end, `${short(start)} – ${short(end)}`];
}

function sum(posts: Post[], first: string, last: string): Nums {
  const out: Nums = [0, 0, 0, 0, 0];
  for (const p of posts) for (const [day, nums] of p.days) if (first <= day && day <= last) nums.forEach((n, i) => (out[i] = out[i]! + n));
  return out;
}
function totals(posts: Post[], first: string, last: string) {
  const [views, ...acts] = sum(posts, first, last);
  const total = acts.reduce((a, b) => a + b, 0);
  return { views, interactions: total, rate: views ? total / views : null, posts: posts.filter((p) => first <= p.postedOn && p.postedOn <= last).length, ...Object.fromEntries(COUNTS.map((k, i) => [k, acts[i]!])) } as {
    views: number; interactions: number; rate: number | null; posts: number; likes: number; comments: number; shares: number; saves: number;
  };
}
const change = (now: number | null, then: number | null) => (now === null || !then ? null : (now - then) / then);
const metric = (id: string, label: string, now: number | null, then: number | null, kind: 'count' | 'percent' = 'count', breakdown: Record<string, number> | null = null) => ({ id, label, kind, value: now, previous: then, change: change(now, then), breakdown });

function postRow(p: Post, first: string, last: string) {
  const [views, ...acts] = sum([p], first, last);
  const total = acts.reduce((a, b) => a + b, 0);
  return {
    id: p.id, topic: p.topic, url: p.url, platform: p.platform, platformName: PLATFORM_NAMES[p.platform], postedOn: p.postedOn, views,
    totalViews: [...p.days.values()].reduce((a, n) => a + n[0], 0), interactions: total, rate: views ? total / views : null,
    series: Array.from({ length: span(first, last) }, (_, i) => ({ date: addDays(first, i), views: p.days.get(addDays(first, i))?.[0] ?? 0 })),
  };
}
const ranked = (posts: Post[], first: string, last: string) => {
  const v = new Map(posts.map((p) => [p.id, sum([p], first, last)[0]]));
  return posts.filter((p) => v.get(p.id)! > 0).sort((a, b) => v.get(b.id)! - v.get(a.id)!);
};

function scope(all: Post[], today: string, rangeId: string | null, platform: string, start?: string | null, end?: string | null) {
  if (platform !== 'all' && !PLATFORMS.includes(platform as Platform)) throw new BadRange('Pick a platform from the list.');
  const earliest = all.flatMap((p) => [...p.days.keys()]).sort()[0] ?? null;
  const [first, last, label] = period(today, rangeId, start, end, earliest);
  return { first, last, label, posts: all.filter((p) => platform === 'all' || p.platform === platform) };
}

export function postsPage(all: Post[], today: string, rangeId: string | null, platform = 'all', start?: string | null, end?: string | null, page = 1) {
  const s = scope(all, today, rangeId, platform, start, end);
  const r = ranked(s.posts, s.first, s.last);
  const pages = Math.max(1, Math.ceil(r.length / PAGE_SIZE));
  if (!(page >= 1 && page <= pages)) throw new BadRange("That page doesn't exist.");
  return { page, pages, total: r.length, posts: r.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((p) => postRow(p, s.first, s.last)) };
}

export function board(all: Post[], updated: string | null, today: string, rangeId: string | null, platform = 'all', start?: string | null, end?: string | null) {
  const { first, last, label, posts } = scope(all, today, rangeId, platform, start, end);
  const days = span(first, last);
  const before: [string, string] = [addDays(first, -days), addDays(first, -1)];
  const now = totals(posts, first, last);
  const then = totals(posts, ...before);
  const daily = new Map<string, number>();
  for (const p of posts) for (const [day, nums] of p.days) daily.set(day, (daily.get(day) ?? 0) + nums[0]);
  const series = Array.from({ length: days }, (_, i) => ({ date: addDays(first, i), views: daily.get(addDays(first, i)) ?? 0, previous: daily.get(addDays(before[0], i)) ?? 0 }));
  const platforms = PLATFORMS.map((pid) => {
    const mine = all.filter((p) => p.platform === pid);
    const t = totals(mine, first, last);
    const b = totals(mine, ...before);
    return { id: pid, name: PLATFORM_NAMES[pid], views: t.views, interactions: t.interactions, rate: t.rate, change: change(t.views, b.views) };
  });
  const r = ranked(posts, first, last);
  return {
    updated,
    range: { id: rangeId, label, start: first, end: last, days, previousStart: before[0], previousEnd: before[1] },
    platform,
    platforms,
    metrics: [
      metric('views', 'Views gained', now.views, then.views),
      metric('interactions', 'Interactions', now.interactions, then.interactions, 'count', { likes: now.likes, comments: now.comments, shares: now.shares, saves: now.saves }),
      metric('rate', 'Engagement rate', now.rate, then.rate, 'percent'),
      metric('posts', 'Posts published', now.posts, then.posts),
    ],
    series,
    topPosts: r.slice(0, PAGE_SIZE).map((p) => postRow(p, first, last)),
    postsTotal: r.length,
    postsPages: Math.max(1, Math.ceil(r.length / PAGE_SIZE)),
    insights: insights(posts, platforms, now, then, first, last, platform),
  };
}

const pct = (x: number) => `${Math.round(Math.abs(x) * 100)}%`;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const fmt = (n: number) => Math.round(n).toLocaleString('en');
const lifetime = (p: Post) => [...p.days.values()].reduce((a, n) => a + n[0], 0);

export interface Insight {
  id: string;
  kind: 'trend' | 'weekday' | 'platform' | 'post';
  tone: 'up' | 'down';
  headline: string;
  body: string;
  evidence: string[];
  actions: string[];
}

export function insights(posts: Post[], platforms: { id: Platform; name: string; views: number; interactions: number; rate: number | null }[], now: { views: number }, then: { views: number }, first: string, last: string, platform: string): Insight[] {
  const out: Insight[] = [];
  const where = platform === 'all' ? '' : ` on ${PLATFORM_NAMES[platform as Platform]}`;
  const ch = change(now.views, then.views);
  if (ch !== null && Math.abs(ch) >= NOTABLE) {
    const up = ch > 0;
    out.push({
      id: 'trend', kind: 'trend', tone: up ? 'up' : 'down',
      headline: `Views${where} ${up ? 'up' : 'down'} ${pct(ch)} on the period before`,
      body: `${fmt(now.views)} views in this range against ${fmt(then.views)} in the ${span(first, last)} days before.`,
      evidence: [`${fmt(now.views)} views now`, `${fmt(then.views)} before`],
      actions: [up ? 'Keep the posting rhythm that got you here.' : 'Post at least as often as in the period before.', 'Post the top part from this range on a second platform.'],
    });
  }
  const published = posts.filter((p) => addDays(last, -(LOOKBACK_DAYS - 1)) <= p.postedOn && p.postedOn <= last);
  const byDay = new Map<number, number[]>();
  for (const p of published) byDay.set(weekday(p.postedOn), [...(byDay.get(weekday(p.postedOn)) ?? []), lifetime(p)]);
  const overall = mean([...byDay.values()].flat());
  const enough = [...byDay.entries()].filter(([, vs]) => vs.length >= MIN_GROUP);
  if (enough.length && overall) {
    const [d, vs] = enough.reduce((a, b) => (mean(b[1]) > mean(a[1]) ? b : a));
    const lift = mean(vs) / overall - 1;
    if (lift >= NOTABLE) {
      const name = WEEKDAYS[d]!;
      out.push({
        id: 'weekday', kind: 'weekday', tone: 'up',
        headline: `Posts published on ${name}s get ${pct(lift)} more views`,
        body: `Across ${published.length} posts from the last ${LOOKBACK_DAYS} days${where}, the ${vs.length} published on a ${name} averaged ${fmt(mean(vs))} views, against ${fmt(overall)} for all of them.`,
        evidence: [`${vs.length} posts on ${name}s`, `${fmt(mean(vs))} average views`, `${fmt(overall)} overall`],
        actions: [`Plan your strongest part of the week for ${name}.`, `Move one post from a slow day to ${name} on the Schedule.`],
      });
    }
  }
  const rated = platforms.filter((p) => p.rate !== null && p.views);
  if (platform === 'all' && rated.length >= 2) {
    const best = rated.reduce((a, b) => (b.rate! > a.rate! ? b : a));
    const rest = rated.filter((p) => p !== best);
    const others = rest.reduce((a, p) => a + p.interactions, 0) / Math.max(1, rest.reduce((a, p) => a + p.views, 0));
    if (others && best.rate! / others - 1 >= NOTABLE) {
      out.push({
        id: 'platform', kind: 'platform', tone: 'up',
        headline: `${best.name} engages best`,
        body: `${(best.rate! * 100).toFixed(1)}% of ${best.name} views became a like, comment, share or save, against ${(others * 100).toFixed(1)}% on your other platforms.`,
        evidence: [`${(best.rate! * 100).toFixed(1)}% on ${best.name}`, `${(others * 100).toFixed(1)}% elsewhere`],
        actions: [`Post to ${best.name} first.`, `Reply to comments on ${best.name} within the first hour.`],
      });
    }
  }
  const top = [...posts].sort((a, b) => sum([b], first, last)[0] - sum([a], first, last)[0])[0];
  const v = top ? sum([top], first, last)[0] : 0;
  if (top && v) {
    const share = now.views ? v / now.views : 0;
    out.push({
      id: 'post', kind: 'post', tone: 'up',
      headline: `“${top.topic}” led this range`,
      body: `It brought ${fmt(v)} views on ${PLATFORM_NAMES[top.platform]}, ${pct(share)} of all views in the range.`,
      evidence: [`${fmt(v)} views`, `${pct(share)} of the range`],
      actions: ['Post the next part of that movie soon, at the same time of day.', 'Post it again on a platform it has not been on.'],
    });
  }
  return out;
}

export type Board = ReturnType<typeof board>;
export type PostsPage = ReturnType<typeof postsPage>;
