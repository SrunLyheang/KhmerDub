import type { Advice, PlannedPost, PlanPart, Platform, PostState, TiktokMode, Weekday } from '../api/types.js';
import type { Tone } from './status.js';
import { CAPTION_MAX, LIMITS } from '../../../src/posting/platforms.js';

export const SHORTS_MAX_SEC = 180;
export const PLATFORMS: readonly Platform[] = ['facebook', 'tiktok'];
export const FULL_EP = 'full';
export const platformsFor = (ep: string, onePart = false): Platform[] => (ep === FULL_EP ? ['youtube'] : [...PLATFORMS, ...(onePart ? (['youtube'] as const) : [])]);
export const PLATFORM_NAMES: Record<Platform, string> = { facebook: 'Facebook', tiktok: 'TikTok', youtube: 'YouTube' };
// The server's own limits (src/posting/platforms.ts is pure).
export { CAPTION_MAX } from '../../../src/posting/platforms.js';
export const TIKTOK_LONG_SEC = LIMITS.tiktok.maxMinutes! * 60;
export const tiktokTooLong = (durationSec: number, speed: string): boolean => durationSec / (Number(speed) || 1) > TIKTOK_LONG_SEC;
export const aiHint = (tiktok: TiktokMode | null, ai = true): string =>
  tiktok === 'draft'
    ? 'Not sent with a draft: turn on AI-generated content in the TikTok app when you finish it.'
    : ai
      ? 'Tells TikTok the video is AI-generated. The films and voices are AI-made, so leave it on.'
      : 'TikTok will not label this video as AI. The films and voices are AI-made, so turn it back on unless this one is not.';

export interface Band {
  id: 'morning' | 'afternoon' | 'evening';
  name: string;
  from: number;
  to: number;
  at: number;
  lo: number;
  hi: number;
}
export const BANDS: readonly Band[] = [
  { id: 'morning', name: 'Morning', from: 0, to: 12 * 60, at: 5 * 60, lo: 4 * 60, hi: 11 * 60 + 30 },
  { id: 'afternoon', name: 'Afternoon', from: 12 * 60, to: 17 * 60, at: 12 * 60 + 30, lo: 12 * 60, hi: 16 * 60 + 30 },
  { id: 'evening', name: 'Evening', from: 17 * 60, to: 24 * 60, at: 18 * 60, lo: 17 * 60, hi: 23 * 60 + 30 },
];
export const HOVER_STEP = 30;

export const STATE_WORD: Record<PostState, string> = { draft: 'Draft', hold: 'On hold', sending: 'Sending', scheduled: 'Scheduled', posted: 'Posted', failed: 'Failed' };
export const STATE_TONE: Record<PostState, Tone> = { draft: 'muted', hold: 'muted', sending: 'accent', scheduled: 'accent', posted: 'success', failed: 'error' };
export const MOVABLE: ReadonlySet<PostState> = new Set(['draft', 'hold', 'sending', 'failed']);

export const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const WEEKDAY_NAMES: Record<string, string> = { monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday', saturday: 'Saturday', sunday: 'Sunday' };

export const pad = (n: number) => String(n).padStart(2, '0');
export function monday(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
export function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function parseDay(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
}
export const minutesOf = (d: Date) => d.getHours() * 60 + d.getMinutes();
export function timeOfDay(min: number): string {
  const hr = Math.floor(min / 60) % 24;
  return `${((hr + 11) % 12) + 1}:${pad(min % 60)} ${hr < 12 ? 'AM' : 'PM'}`;
}
export const hourLabel = (h: number) => timeOfDay(h * 60);
export const dayName = (d: Date) => `${DOW[d.getDay()]}, ${MON[d.getMonth()]} ${d.getDate()}`;
export const whenText = (d: Date) => `${dayName(d)}, ${timeOfDay(minutesOf(d))}`;
export const bandOf = (min: number): Band => BANDS.find((b) => min >= b.from && min < b.to) ?? BANDS[2]!;

export function atIso(day: string, min: number): string {
  const d = parseDay(day);
  d.setMinutes(min);
  const off = -d.getTimezoneOffset();
  return `${day}T${pad(Math.floor(min / 60))}:${pad(min % 60)}${off >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

export function cellOpen(day: string, band: Band, now: Date): boolean {
  const today = isoDay(now);
  if (day < today) return false;
  return day !== today || band.to - 30 > minutesOf(now);
}

export function dropTime(posts: PlannedPost[], day: string, band: Band, now: Date, except: string | null = null): number {
  const taken = new Set(posts.filter((p) => isoDay(new Date(p.at)) === day && p.id !== except).map((p) => minutesOf(new Date(p.at))));
  const soon = day === isoDay(now) ? minutesOf(now) + 30 : -1;
  let t = Math.max(band.at, Math.ceil(soon / 30) * 30);
  while (taken.has(t) && t + 30 < band.to) t += 30;
  return t;
}

export function slotRange(day: string, band: Band, now: Date): { lo: number; hi: number; mid: number } {
  const lo = day === isoDay(now) ? Math.max(band.lo, Math.ceil((minutesOf(now) + 30) / HOVER_STEP) * HOVER_STEP) : band.lo;
  const hi = Math.max(lo, band.hi);
  return { lo, hi, mid: Math.max(lo, Math.min(hi, band.at)) };
}

export function slotFrac(r: { lo: number; hi: number; mid: number }, t: number): number {
  return r.hi > r.lo ? Math.max(0, Math.min(1, (t - r.lo) / (r.hi - r.lo))) : 0;
}

export function dropAt(posts: PlannedPost[], day: string, band: Band, f: number, now: Date, except: string | null = null): number {
  const { lo, hi } = slotRange(day, band, now);
  const g = Math.max(0, Math.min(1, f));
  const raw = lo + g * (hi - lo);
  const base = Math.min(hi, lo + Math.round((raw - lo) / HOVER_STEP) * HOVER_STEP);
  const taken = new Set(posts.filter((p) => isoDay(new Date(p.at)) === day && p.id !== except).map((p) => minutesOf(new Date(p.at))));
  const free = (m: number) => m >= lo && m <= hi && !taken.has(m);
  const side = raw < base ? -1 : 1;
  let t = base;
  for (let k = 1; !free(t) && k <= 48; k++) t = [base + side * k * HOVER_STEP, base - side * k * HOVER_STEP].find(free) ?? t;
  return t;
}

export const openBand = (day: string, now: Date): Band | null => BANDS.find((b) => cellOpen(day, b, now)) ?? null;

export function stateCounts(posts: PlannedPost[]): Record<PostState, number> {
  const out: Record<PostState, number> = { draft: 0, hold: 0, sending: 0, scheduled: 0, posted: 0, failed: 0 };
  for (const p of posts) out[p.state]++;
  return out;
}

export function counts(posts: PlannedPost[], now: Date) {
  const week = now.getTime() - 7 * 86_400_000;
  return {
    drafts: posts.filter((p) => p.state === 'draft').length,
    waiting: posts.filter((p) => p.state === 'hold' || p.state === 'sending').length,
    withZernio: posts.filter((p) => p.state === 'scheduled').length,
    postedWeek: posts.filter((p) => p.state === 'posted' && Date.parse(p.at) >= week).length,
    failed: posts.filter((p) => p.state === 'failed').length,
  };
}

export function tiktokWay(post: PlannedPost): 'public' | 'draft' | null {
  if (!post.platforms.includes('tiktok')) return null;
  const sent = post.results.find((r) => r.platform === 'tiktok');
  if (sent) return sent.status === 'failed' ? null : sent.draft ? 'draft' : 'public';
  return post.tiktok === 'post' ? 'public' : post.tiktok === 'draft' ? 'draft' : null;
}

export function partPlatforms(part: PlanPart, posts: PlannedPost[], connected: Platform[]): { platform: Platform; on: 'sent' | 'marked' | 'planned' | null }[] {
  const planned = new Set(posts.filter((p) => p.videoId === part.videoId && p.ep === part.ep && p.state !== 'failed').flatMap((p) => p.platforms));
  return platformsFor(part.ep, true).filter((pl) => connected.includes(pl)).map((platform) => ({
    platform,
    on: part.sent.includes(platform) ? 'sent' : part.marked.includes(platform) ? 'marked' : planned.has(platform) ? 'planned' : null,
  }));
}

export function partsToPlan(parts: PlanPart[], posts: PlannedPost[], connected: Platform[]): PlanPart[] {
  return parts
    .filter((p) => !(p.posted && !p.sent.length && !p.marked.length))
    .filter((p) => { const on = partPlatforms(p, posts, connected); return !on.length ? !p.posted : on.some((x) => !x.on); })
    .sort((a, b) => Number(b.ready) - Number(a.ready));
}

export function postedParts(parts: PlanPart[], posts: PlannedPost[], connected: Platform[]): PlanPart[] {
  return parts.filter((p) => {
    if (!p.ready) return false;
    if (p.posted && !p.sent.length && !p.marked.length) return true;
    const waiting = new Set(posts.filter((x) => x.videoId === p.videoId && x.ep === p.ep && x.state !== 'failed' && x.state !== 'posted').flatMap((x) => x.platforms));
    const on = partPlatforms(p, posts, connected);
    return on.length ? on.every((x) => x.on && !(x.on === 'planned' && waiting.has(x.platform))) : !!p.posted;
  });
}

export function isNewPart(part: PlanPart, posts: PlannedPost[], connected: Platform[]): boolean {
  return part.ready && !part.posted && partPlatforms(part, posts, connected).every((x) => !x.on);
}
export function newMovies(all: PlanPart[], posts: PlannedPost[], connected: Platform[]): Set<string> {
  const out = new Set(all.filter((p) => p.ready).map((p) => p.videoId));
  for (const p of all) if (p.ready && !isNewPart(p, posts, connected)) out.delete(p.videoId);
  return out;
}

export function weekCells(posts: PlannedPost[], start: Date): Map<string, Map<Band['id'], PlannedPost[]>> {
  const out = new Map<string, Map<Band['id'], PlannedPost[]>>();
  for (let i = 0; i < 7; i++) out.set(isoDay(addDays(start, i)), new Map(BANDS.map((b) => [b.id, []])));
  for (const p of [...posts].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const d = new Date(p.at);
    out.get(isoDay(d))?.get(bandOf(minutesOf(d)).id)?.push(p);
  }
  return out;
}

export function textProblem(text: string, platform: Platform): string {
  const n = text.trim().length;
  if (n === 0) return `Write the ${PLATFORM_NAMES[platform]} text.`;
  if (n > CAPTION_MAX[platform]) return `The ${PLATFORM_NAMES[platform]} text is over ${CAPTION_MAX[platform].toLocaleString('en')} characters.`;
  return platform === 'youtube' && /[<>]/.test(text) ? "YouTube doesn't allow < or > in the title or description." : '';
}
export function captionsProblem(texts: Partial<Record<Platform, string>>, platforms: Platform[]): string {
  for (const p of platforms) {
    const problem = textProblem(texts[p] ?? '', p);
    if (problem) return problem;
  }
  return '';
}

export const views = (n: number) => `${n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : Math.round(n)} views`;

export interface Suggestion {
  videoId: string;
  ep: string;
  at: string;
  platforms: Platform[];
  why: string;
}
export function groupSuggestions(list: Advice['suggestions']): Suggestion[] {
  const out = new Map<string, Suggestion>();
  for (const s of list) {
    if (s.platform === 'youtube') continue; // A part is never posted to YouTube
    const k = `${s.videoId}/${s.ep}/${Date.parse(s.at)}`;
    const g = out.get(k);
    if (g) {
      if (!g.platforms.includes(s.platform)) g.platforms = PLATFORMS.filter((p) => p === s.platform || g.platforms.includes(p));
    } else out.set(k, { videoId: s.videoId, ep: s.ep, at: s.at, platforms: [s.platform], why: s.why });
  }
  return [...out.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.ep.localeCompare(b.ep));
}

export const shortWhen = (weekday: Weekday, hour: number): string => `${WEEKDAY_NAMES[weekday]!.slice(0, 3)} ${hourLabel(hour).replace(':00', '')}`;

// The time the pointer asked for at height `f`, before a taken time moved it (dropAt); the ghost says why.
export function dropWanted(day: string, band: Band, f: number, now: Date): number {
  const { lo, hi } = slotRange(day, band, now);
  return Math.min(hi, lo + Math.round((Math.max(0, Math.min(1, f)) * (hi - lo)) / HOVER_STEP) * HOVER_STEP);
}

// The rule-of-thumb best windows (the same as Best times says): shaded on the ruler while dragging.
export const PEAKS: readonly { from: number; to: number; name: string }[] = [
  { from: 11 * 60 + 30, to: 13 * 60, name: 'Peak 11:30 AM–1 PM' },
  { from: 19 * 60, to: 22 * 60, name: 'Peak 7–10 PM' },
];
export const peakAt = (min: number) => PEAKS.find((p) => min >= p.from && min < p.to) ?? null;

export function tintOf(videoId: string): number {
  let h = 0;
  for (const c of videoId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (h % 6) + 1;
}

export const partNumber = (ep: string): number | null => (/^ep(\d+)$/.exec(ep) ? Number(/^ep(\d+)$/.exec(ep)![1]) : null);

export function zoneText(offsetMin = -new Date().getTimezoneOffset()): string {
  const h = `UTC${offsetMin >= 0 ? '+' : '-'}${Math.floor(Math.abs(offsetMin) / 60)}${Math.abs(offsetMin) % 60 ? `:${pad(Math.abs(offsetMin) % 60)}` : ''}`;
  return offsetMin === 7 * 60 ? `Cambodia time (${h})` : `This computer's time (${h})`;
}

export const RULE_TIMES: readonly number[] = [12 * 60, 19 * 60, 20 * 60, 21 * 60];
export function bestTimeChips(best: Partial<Record<Platform, { hours: { value: string }[] }>>, platforms: Platform[]): { times: number[]; from: Platform[] } {
  const from = platforms.filter((p) => (best[p]?.hours.length ?? 0) > 0);
  const hours = [...new Set(from.flatMap((p) => best[p]!.hours.map((g) => Number(g.value))).filter((h) => Number.isInteger(h) && h >= 0 && h < 24))];
  if (!hours.length) return { times: [...RULE_TIMES], from: [] };
  return { times: hours.sort((a, b) => a - b).slice(0, 4).map((h) => h * 60), from };
}

export function sendLabel(mode: 'now' | 'schedule', platforms: number, when: Date): string {
  if (!platforms) return 'Tick a platform first';
  if (mode === 'now') return `Post now to ${platforms === 1 ? '1 platform' : `${platforms} platforms`}`;
  return `Save to the plan · ${DOW[when.getDay()]} ${timeOfDay(minutesOf(when))}`;
}

export const isSending = (p: Pick<PlannedPost, 'state' | 'results'> & { immediate?: boolean }) =>
  p.state === 'sending' || p.results.some((r) => r.status === 'posting' || (r.status === 'processing' && p.immediate !== false));
export const isGoingLive = (p: Pick<PlannedPost, 'results'> & { immediate?: boolean }) =>
  p.immediate === false && p.results.some((r) => r.status === 'processing');
