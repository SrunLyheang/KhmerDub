// What the Library shows of each movie: one mark per part (is it out, scheduled, waiting for you to post, or
// broken?), a summary line, and the counts behind the filter chips. Pure: the view only draws what this says.
import type { HistoryEpisode, HistoryJob, Platform, PlannedPost } from '../api/types.js';
import { planKey, type PartPlan } from './posted.js';
import { activeParts } from './status.js';

export type PartMark = 'posted' | 'scheduled' | 'drafted' | 'ready' | 'failed' | 'working' | 'waiting' | 'review';
export const MARK_WORD: Record<PartMark, string> = {
  posted: 'Posted',
  scheduled: 'Scheduled',
  drafted: 'Draft',
  ready: 'Ready to post',
  failed: 'Failed',
  working: 'Being made',
  waiting: 'Waiting',
  review: 'To check',
};

export function failedPostKeys(posts: PlannedPost[], plans: Map<string, PartPlan>): Set<string> {
  const out = new Set<string>();
  for (const p of posts) if (p.state === 'failed' && !plans.has(planKey(p.videoId, p.ep))) out.add(planKey(p.videoId, p.ep));
  return out;
}

export function partMark(videoId: string, e: HistoryEpisode, plans: Map<string, PartPlan>, failedPosts: Set<string>): PartMark {
  if (e.status === 'failed') return 'failed';
  if (e.status === 'running') return 'working';
  if (e.status === 'pending') return 'waiting';
  if (e.status === 'review') return 'review';
  const key = planKey(videoId, e.id);
  const plan = plans.get(key);
  if (e.posted || e.marked?.length || plan?.state === 'posted') return 'posted';
  if (plan?.state === 'scheduled') return 'scheduled';
  if (plan?.state === 'drafted') return 'drafted';
  return failedPosts.has(key) ? 'failed' : 'ready';
}

export interface MovieMarks {
  parts: { id: string; title: string; mark: PartMark }[];
  counts: Record<PartMark, number>;
  youtube: PartMark | null;
}

export function youtubeMark(job: HistoryJob, plans: Map<string, PartPlan>, failedPosts: Set<string>): PartMark | null {
  const active = activeParts(job.episodes);
  if (active.length < 2) return null;
  if (job.youtubeAt) return 'posted';
  const key = planKey(job.videoId, 'full');
  const plan = plans.get(key);
  if (plan) return plan.state;
  if (failedPosts.has(key)) return 'failed';
  return active.every((e) => e.status === 'done') ? 'ready' : 'waiting';
}

export function movieMarks(job: HistoryJob, plans: Map<string, PartPlan>, failedPosts: Set<string>): MovieMarks {
  const counts: Record<PartMark, number> = { posted: 0, scheduled: 0, drafted: 0, ready: 0, failed: 0, working: 0, waiting: 0, review: 0 };
  const parts = activeParts(job.episodes).map((e) => {
    const mark = partMark(job.videoId, e, plans, failedPosts);
    counts[mark]++;
    return { id: e.id, title: e.title, mark };
  });
  return { parts, counts, youtube: youtubeMark(job, plans, failedPosts) };
}

export function postedPlatforms(posts: PlannedPost[]): Map<string, Platform[]> {
  const sets = new Map<string, Set<Platform>>();
  for (const p of posts) {
    if (p.state !== 'posted') continue;
    const s = sets.get(p.videoId) ?? new Set<Platform>();
    for (const pl of p.platforms) s.add(pl);
    sets.set(p.videoId, s);
  }
  const order: Platform[] = ['tiktok', 'facebook', 'youtube'];
  return new Map([...sets].map(([id, s]) => [id, order.filter((pl) => s.has(pl))]));
}

export function marksText(c: Record<PartMark, number>): string {
  const bits: [number, string][] = [
    [c.failed, 'failed'],
    [c.review, 'to check'],
    [c.ready, 'ready to post'],
    [c.drafted, c.drafted === 1 ? 'draft' : 'drafts'],
    [c.scheduled, 'scheduled'],
    [c.posted, 'posted'],
    [c.working + c.waiting, 'being made'],
  ];
  return bits.filter(([n]) => n > 0).map(([n, w]) => `${n} ${w}`).join(' · ');
}

export type LibShow = 'all' | 'needs' | 'new' | 'ready' | 'scheduled' | 'posted' | 'problems';
export const SHOW_LABEL: Record<LibShow, string> = { all: 'All', needs: 'Needs you', new: 'New', ready: 'Ready to post', scheduled: 'Scheduled', posted: 'Posted', problems: 'Problems' };

export function inShow(show: LibShow, m: Pick<MovieMarks, 'counts' | 'youtube'>, needsYou: boolean): boolean {
  const c = m.counts;
  switch (show) {
    case 'all':
      return true;
    case 'needs':
      return needsYou;
    case 'new':
      return c.ready > 0 && c.scheduled + c.drafted + c.posted === 0 && !['posted', 'scheduled', 'drafted'].includes(m.youtube ?? '');
    case 'ready':
      return c.ready > 0 || m.youtube === 'ready';
    case 'scheduled':
      return c.scheduled + c.drafted > 0 || m.youtube === 'scheduled' || m.youtube === 'drafted';
    case 'posted': // A scheduled part counts as out unless it fails
      return c.posted + c.scheduled > 0 && c.ready + c.drafted + c.failed + c.review + c.working + c.waiting === 0;
    case 'problems':
      return c.failed > 0 || m.youtube === 'failed';
  }
}

export function showCounts(rows: { marks: MovieMarks; needsYou: boolean }[]): Record<LibShow, number> {
  const out: Record<LibShow, number> = { all: rows.length, needs: 0, new: 0, ready: 0, scheduled: 0, posted: 0, problems: 0 };
  for (const r of rows) for (const s of ['needs', 'new', 'ready', 'scheduled', 'posted', 'problems'] as const) if (inShow(s, r.marks, r.needsYou)) out[s]++;
  return out;
}

// The Library table's TikTok and Facebook columns: of a movie's parts (skipped ones left out), how many are posted on
// that platform, planned for it, or failed there; "free" when a finished part is not on it yet. a planned part counts
// as posted unless it fails; planned says how many of those are not out yet.
export interface PlatformCount { posted: number; planned: number; failed: number; total: number }
export function platformCount(job: HistoryJob, posts: PlannedPost[], platform: Platform): PlatformCount {
  const c: PlatformCount = { posted: 0, planned: 0, failed: 0, total: 0 };
  for (const it of platformItems(job, posts, platform)) {
    c.total += 1;
    if (it.state === 'sent' || it.state === 'marked') c.posted += 1;
    else if (it.state === 'failed') c.failed += 1;
    else if (it.state === 'planned') { c.posted += 1; c.planned += 1; }
  }
  return c;
}
export interface PlatformItem { ep: string; title: string; made: boolean; state: 'sent' | 'marked' | 'failed' | 'planned' | 'draft' | 'free' }
export function platformItems(job: HistoryJob, posts: PlannedPost[], platform: Platform): PlatformItem[] {
  const parts = activeParts(job.episodes);
  const full = platform === 'youtube' && parts.length >= 2;
  const allMade = parts.every((e) => e.status === 'done');
  const eps: { id: string; title: string; status: string; marked?: Platform[] | undefined }[] = full
    ? [{ id: 'full', title: 'Full video', status: allMade ? 'done' : 'pending', marked: job.youtubeMarked ? [platform] : [] }, ...parts]
    : parts;
  const wholeOnYt = platform === 'youtube' && parts.length === 1 && !!job.youtubeAt;
  return eps.map((e) => {
    const mine = posts.filter((p) => p.videoId === job.videoId && p.ep === e.id && p.platforms.includes(platform));
    const marked = !!e.marked?.includes(platform);
    const here = (p: PlannedPost) => p.results.filter((r) => r.platform === platform);
    const sent = wholeOnYt || (e.id === 'full' && !!job.youtubeAt && !job.youtubeMarked) || mine.some((p) => (here(p).length ? here(p).some((r) => r.status === 'posted') : p.state === 'posted'));
    const live = mine.some((p) => p.state !== 'draft' && !here(p).some((r) => r.error) && !(p.state === 'failed' && here(p).length === 0));
    const state = sent ? 'sent' : marked ? 'marked' : live ? 'planned' : mine.some((p) => p.state !== 'draft') ? 'failed' : mine.length > 0 ? 'draft' : 'free';
    return { ep: e.id, title: e.title, made: e.status === 'done', state };
  });
}
export function platformWord(c: PlatformCount): string {
  if (c.total === 0) return '';
  if (c.failed > 0) return 'failed';
  if (c.planned > 0) return `${c.planned} scheduled`;
  if (c.posted === c.total) return 'posted';
  return 'free';
}

export type LibGroup = 'toPost' | 'unmade' | 'posted';
export const LIB_GROUPS: readonly LibGroup[] = ['toPost', 'unmade', 'posted'];
export const GROUP_LABEL: Record<LibGroup, string> = { toPost: 'Made, not posted yet', unmade: 'Parts still to make', posted: 'Made and posted' };
export function libGroup(job: Pick<HistoryJob, 'episodes'>, marks: Pick<MovieMarks, 'parts'>): LibGroup {
  if (job.episodes.some((e) => e.status !== 'done')) return 'unmade';
  return marks.parts.length > 0 && marks.parts.every((p) => p.mark === 'posted' || p.mark === 'scheduled') ? 'posted' : 'toPost';
}

export function notPostedOn(job: HistoryJob, posts: PlannedPost[], platform: Platform): boolean {
  return platformItems(job, posts, platform).some((it) => it.made && (it.state === 'free' || it.state === 'failed' || it.state === 'draft'));
}

export function partlyPosted(job: HistoryJob, posts: PlannedPost[]): boolean {
  const on = (['tiktok', 'facebook', 'youtube'] as const).map((p) => platformItems(job, posts, p).some((it) => it.state === 'sent' || it.state === 'marked' || it.state === 'planned'));
  return on.some(Boolean) && (['tiktok', 'facebook', 'youtube'] as const).some((p) => notPostedOn(job, posts, p));
}
