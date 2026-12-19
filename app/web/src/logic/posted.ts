import type { HistoryJob, PlannedPost } from '../api/types.js';
import { activeParts } from './status.js';

export interface PostedCount {
  total: number;
  posted: number;
  planned: number;
  drafted: number;
}

export function postedText(c: PostedCount): string {
  if (!c.total) return '';
  if (c.posted >= c.total) return c.total === 1 ? 'Posted' : `All ${c.total} posted`;
  if (!c.posted && !c.planned && !c.drafted) return 'Nothing posted yet';
  return [`${c.posted} of ${c.total} posted`, c.planned ? `${c.planned} scheduled` : '', c.drafted ? `${c.drafted} drafted` : ''].filter(Boolean).join(' · ');
}

export type PartPlan = { state: 'posted' | 'scheduled' | 'drafted'; at: string };
const RANK = { drafted: 1, scheduled: 2, posted: 3 } as const;
export const planKey = (videoId: string, ep: string) => `${videoId}/${ep}`;

export function partPlans(posts: PlannedPost[]): Map<string, PartPlan> {
  const m = new Map<string, PartPlan>();
  for (const p of posts) {
    if (p.state === 'failed') continue;
    const state = p.state === 'posted' ? 'posted' : p.state === 'draft' ? 'drafted' : 'scheduled';
    const k = planKey(p.videoId, p.ep);
    const was = m.get(k);
    if (!was || RANK[state] > RANK[was.state] || (state === was.state && p.at < was.at)) m.set(k, { state, at: p.at });
  }
  return m;
}

// A part counts as posted when it is ticked or a post of it went out; otherwise as its schedule says.
function tally(parts: { videoId: string; ep: string; posted?: string }[], plans: Map<string, PartPlan>, c: PostedCount = { total: 0, posted: 0, planned: 0, drafted: 0 }): PostedCount {
  for (const part of parts) {
    const s = part.posted ? 'posted' : plans.get(planKey(part.videoId, part.ep))?.state;
    c = { total: c.total + 1, posted: c.posted + (s === 'posted' ? 1 : 0), planned: c.planned + (s === 'scheduled' ? 1 : 0), drafted: c.drafted + (s === 'drafted' ? 1 : 0) };
  }
  return c;
}

export function jobPosted(job: HistoryJob, plans: Map<string, PartPlan> = new Map()): PostedCount {
  return tally(activeParts(job.episodes).map((e) => ({ videoId: job.videoId, ep: e.id, ...(e.posted ? { posted: e.posted } : {}) })), plans);
}
