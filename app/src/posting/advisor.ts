import path from 'node:path';
import { JOBS_DIR } from '../core/config.js';
import { readJson, writeJsonAtomic } from '../core/atomic.js';
import { formatTable, MIN_GROUP, WEEKDAYS, zoned, type InsightsView, type Weekday } from './insights.js';
import { PLATFORMS, type Platform } from './zernio.js';
import type { PartView, ShownPost } from './schedule.js';

// The best-time advisor. One DeepSeek call (the key saved for translation) gets the insights table (plain code,
// insights.ts), the parts waiting to be posted and the posts already planned, and answers with the best times per
// platform and a suggested time for each part. Its answer is checked here before the page sees it: unknown parts,
// platforms, past times or times too far ahead are dropped. Nothing is planned from it until the user presses "Add as
// draft", and nothing is posted until they press Schedule. The rule a group the table calls "too few to tell" is
// never described as a pattern. With too little data the advice says so and gives general times for a Khmer audience,
// marked "general".

export const API_URL = 'https://api.deepseek.com/chat/completions';
export const MODEL = 'deepseek-v4-flash';
export const NO_THINKING = { type: 'disabled' } as const;
const TIMEOUT_MS = 60_000;
const MAX_PARTS = 20;
const PLAN_DAYS = 60;
const DAY_MS = 86_400_000;

export const NO_KEY = 'Add a DeepSeek key in Settings → AI keys to get suggested times.';
export const NO_PARTS = 'Every finished part is already planned or posted. Finish more parts to get suggestions.';
export const BAD_ANSWER = 'DeepSeek gave an answer that could not be used. Try again.';

export interface AdviceTime {
  platform: Platform;
  weekday: Weekday;
  hour: number;
  why: string;
}
export interface AdviceSuggestion {
  videoId: string;
  ep: string;
  platform: Platform;
  at: string;
  why: string;
}
export interface Advice {
  createdAt: string;
  basis: 'your data' | 'general';
  summary: string;
  times: AdviceTime[];
  suggestions: AdviceSuggestion[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function prompt(insights: InsightsView, parts: PartView[], planned: ShownPost[], platforms: Platform[], now: Date): { system: string; user: string } {
  const system = [
    'You advise a creator in Cambodia who posts Khmer-dubbed Chinese short-drama episodes to Facebook, TikTok and YouTube.',
    'You decide when each episode should go out. Answer only with one JSON object, no other text.',
    `Rules: use the results table first. A group marked "too few to tell" (under ${MIN_GROUP} posts) is never a pattern: never call it best or worse.`,
    'If no group has enough posts, set basis to "general" and give general good times for a Cambodian audience on each platform, and say in the summary that these are not from their own results yet.',
    'Episodes of the same movie go out in order (Part 1 before Part 2), at most two parts of one movie per day and platform, and never two posts on one platform at the same hour.',
    'Every time is local time in the creator\'s time zone, written YYYY-MM-DDTHH:MM, later than now and within 14 days.',
    'JSON shape: {"basis":"your data"|"general","summary":"2-3 plain sentences","times":[{"platform":"facebook"|"tiktok"|"youtube","weekday":"monday".."sunday","hour":0-23,"why":"one short sentence"}],"suggestions":[{"videoId":"…","ep":"ep01","platform":"facebook"|"tiktok"|"youtube","at":"YYYY-MM-DDTHH:MM","why":"one short sentence"}]}',
    'Give at most 3 times per platform, and one suggestion per part and platform.',
  ].join('\n');
  const user = [
    `Now: ${zoned(now)} (${WEEKDAYS[(now.getDay() + 6) % 7]}).`,
    `Connected platforms: ${platforms.join(', ') || 'none yet (suggest for facebook, tiktok and youtube)'}.`,
    '',
    `Results of their posts (${insights.posts} posts read${insights.readAt ? ` at ${insights.readAt}` : ', never read'}), grouped:`,
    formatTable(insights.groups),
    '',
    'Already planned (do not use these hours again on the same platform):',
    planned.length ? planned.map((p) => `${p.at} ${p.platforms.join('+')} ${p.title} · ${p.partTitle}`).join('\n') : 'nothing',
    '',
    'Parts waiting to be planned:',
    parts.map((p) => `videoId=${p.videoId} ep=${p.ep} "${p.title} · ${p.partTitle}" ${Math.round(p.durationSec / 60)} min${p.ready ? '' : ' (still being made)'}`).join('\n'),
  ].join('\n');
  return { system, user };
}

// The model's answer as the page may show it: anything that doesn't fit is dropped, never guessed.
export function checkAnswer(raw: unknown, parts: PartView[], platforms: Platform[], now: Date): Advice {
  if (!isObj(raw)) throw new Error(BAD_ANSWER);
  const allowed = platforms.length ? platforms : [...PLATFORMS];
  const times: AdviceTime[] = (Array.isArray(raw.times) ? raw.times : []).flatMap((t) => {
    if (!isObj(t) || !allowed.includes(t.platform as Platform) || !WEEKDAYS.includes(t.weekday as Weekday)) return [];
    const hour = Number(t.hour);
    return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? [{ platform: t.platform as Platform, weekday: t.weekday as Weekday, hour, why: text(t.why) }] : [];
  });
  const known = new Set(parts.map((p) => `${p.videoId}/${p.ep}`));
  const seen = new Set<string>();
  const suggestions: AdviceSuggestion[] = (Array.isArray(raw.suggestions) ? raw.suggestions : []).flatMap((s) => {
    if (!isObj(s) || typeof s.videoId !== 'string' || typeof s.ep !== 'string' || !known.has(`${s.videoId}/${s.ep}`) || !allowed.includes(s.platform as Platform)) return [];
    const m = typeof s.at === 'string' ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s.at) : null;
    if (!m) return [];
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
    if (Number.isNaN(d.getTime()) || d.getTime() <= now.getTime() + 5 * 60_000 || d.getTime() > now.getTime() + PLAN_DAYS * DAY_MS) return [];
    const k = `${s.videoId}/${s.ep}/${s.platform}`;
    if (seen.has(k)) return [];
    seen.add(k);
    return [{ videoId: s.videoId, ep: s.ep, platform: s.platform as Platform, at: zoned(d), why: text(s.why) }];
  });
  const basis = raw.basis === 'your data' && times.length ? 'your data' : 'general';
  const summary = text(raw.summary, 600);
  if (!summary && !times.length && !suggestions.length) throw new Error(BAD_ANSWER);
  return { createdAt: now.toISOString(), basis, summary, times, suggestions };
}

export function makeAdvisor(deps: { jobsDir?: string; key: () => string | undefined; fetch?: typeof fetch; now?: () => Date }) {
  const file = path.join(deps.jobsDir ?? JOBS_DIR, 'advice.json');
  // Movies the user said never to suggest again ("Never suggest again"): left out of every question and answer.
  const skipFile = path.join(deps.jobsDir ?? JOBS_DIR, 'advice-skip.json');
  const skipped = async (): Promise<string[]> => {
    const raw = await readJson(skipFile).catch(() => undefined);
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  };
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? (() => new Date());

  return {
    async last(): Promise<Advice | null> {
      const raw = await readJson(file).catch(() => undefined);
      if (!isObj(raw) || typeof raw.createdAt !== 'string') return null;
      const skip = new Set(await skipped());
      const a = raw as unknown as Advice;
      return { ...a, suggestions: a.suggestions.filter((s) => !skip.has(s.videoId)) };
    },
    skipped,
    // Never suggest this movie again (on) or let it be suggested again (off).
    async skip(videoId: string, on: boolean): Promise<string[]> {
      const cur = new Set(await skipped());
      if (on) cur.add(videoId);
      else cur.delete(videoId);
      await writeJsonAtomic(skipFile, [...cur]);
      return [...cur];
    },

    async ask(insights: InsightsView, allParts: PartView[], planned: ShownPost[], platforms: Platform[]): Promise<Advice> {
      const key = deps.key();
      if (!key) throw Object.assign(new Error(NO_KEY), { status: 503 });
      const taken = new Set(planned.filter((p) => p.state !== 'failed').map((p) => `${p.videoId}/${p.ep}`));
      const skip = new Set(await skipped());
      const parts = allParts.filter((p) => !p.posted && !skip.has(p.videoId) && !taken.has(`${p.videoId}/${p.ep}`)).slice(0, MAX_PARTS);
      if (!parts.length) throw Object.assign(new Error(NO_PARTS), { status: 409 });
      const t = now();
      const { system, user } = prompt(insights, parts, planned.filter((p) => p.state !== 'failed'), platforms, t);
      let r: Response;
      try {
        r = await doFetch(API_URL, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: MODEL, thinking: NO_THINKING, temperature: 0.3, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        throw Object.assign(new Error('No internet connection, or DeepSeek did not answer in 60 s.'), { status: 502 });
      }
      if (r.status === 401 || r.status === 403) throw Object.assign(new Error('DeepSeek refused the key. Check it in Settings → AI keys.'), { status: 502 });
      if (r.status === 402) throw Object.assign(new Error('The DeepSeek account has no balance left.'), { status: 502 });
      if (!r.ok) throw Object.assign(new Error(`DeepSeek answered ${r.status}. Try again later.`), { status: 502 });
      let content: unknown;
      try {
        const body = (await r.json()) as { choices?: { message?: { content?: string } }[] };
        content = JSON.parse(body.choices?.[0]?.message?.content ?? '');
      } catch {
        throw Object.assign(new Error(BAD_ANSWER), { status: 502 });
      }
      let advice: Advice;
      try {
        advice = checkAnswer(content, parts, platforms, t);
      } catch (e) {
        throw Object.assign(e as Error, { status: 502 });
      }
      await writeJsonAtomic(file, advice);
      return advice;
    },
  };
}
