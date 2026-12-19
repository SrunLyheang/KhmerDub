import fs from 'node:fs';
import path from 'node:path';
import { JOBS_DIR } from '../core/config.js';
import { localDay } from './analytics.js';
import { askJson, DeepSeekError, type Message } from '../translate/deepseek.js';
import { numbersIn, type AgentNotes } from './agentNotes.js';
import { formatTable, MIN_GROUP, WEEKDAYS, zoned, type Insights } from './insights.js';
import { listJobs } from '../library/library.js';
import { FULL, type Posting } from './posting.js';
import { FULL_TITLE } from './schedule.js';
import { moment, type Reading, type SocialReadings } from './socialReadings.js';
import { PLATFORMS, PLATFORM_NAMES, type Platform } from './zernio.js';
import { renameRetryingSync } from '../core/atomic.js';

// The results half of AI-fundamentals' chat agent a chat in a drawer that records the results the user types (or
// pastes as CSV) and reads them into insights. It never plans, sends or removes a post, never starts a movie, never
// changes a setting, and has no video ideas. Each message: one DeepSeek call in JSON mode fed the handbook, State
// (the movies, their parts and where each went), the results (the insights table, the notes on what works, each
// post's latest numbers) and the recent chat. The reply `{say, actions, options}` is checked here and sent back with
// what is wrong at most 2 times (deepseek.ts). Its actions are data, checked against State and what the user wrote,
// then carried out by this file through socialReadings.ts, the one writer of the results. No API key is ever in what
// DeepSeek is sent.

export const SAY_MAX = 1200;
export const MAX_ACTIONS = 20;
export const MAX_OPTIONS = 3;
export const OPTION_MAX = 60;
export const MESSAGE_MAX = 4000;
export const HISTORY_TURNS = 12;
const MAX_MOVIES = 30;
const MAX_POSTS = 60;
const COUNTS = ['views', 'likes', 'comments', 'shares', 'saves'] as const;
export const GIVE_UP = "I couldn't work that out. Try again, or ask me another way.";
export const BUSY = 'The assistant is still answering. Wait for it, then send again.';
export const NO_KEY = 'Add a DeepSeek key in Settings → AI keys to use the assistant.';

export interface Outcome {
  ok: boolean;
  text: string;
}
export interface Turn {
  role: 'user' | 'assistant';
  content: string;
  at: string;
  done?: Outcome[];
  options?: string[];
}
export interface StatePart {
  ep: string;
  title: string;
  posts: { platform: Platform; postId: string | null; url: string | null; at: string }[];
}
export interface StateMovie {
  videoId: string;
  title: string;
  parts: StatePart[];
}
export interface AgentState {
  now: string;
  movies: StateMovie[];
}
export interface Context {
  state: AgentState;
  said: string;
  today: string;
}
interface RecordAction {
  type: 'record_result';
  videoId: string;
  ep: string;
  platform: Platform;
  views: number;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  saves?: number | null;
  date?: string;
}
type Action = RecordAction | { type: 'refresh_results' };
export interface Reply {
  say: string;
  actions?: Action[];
  options?: string[];
}

export const HANDBOOK = `You are the assistant inside KhmerDub, a local app one person (the creator) uses to turn Chinese AI short dramas into Khmer-dubbed episodes ("parts") and post them to Facebook, TikTok and YouTube (YouTube gets the whole movie as one video). You help with one thing: their results. You record the numbers they give you and you read what their results show.

What you can do (and nothing else):
- record_result: store one post's numbers the creator gave you (views, and likes, comments, shares, saves when they give them). One action per post and platform. A pasted table (CSV) becomes one action per row.
- refresh_results: read the latest numbers of every post from Zernio now (the app also reads them once a day).
- Answer questions about their results from the results table, the notes and the latest numbers below.
You cannot plan, schedule, send, move or delete posts, start or stop movies, change settings, or suggest new videos. If asked, say so in one sentence and point to the right page (Schedule, Library, New movie, Settings).

Rules:
1. Every count you record is a number the creator wrote in this chat. "12 400", "12.400", "12,400", "12k" and Khmer digits are fine. Never guess, estimate or carry over a number; if a count is missing, leave it null; if views are missing, ask.
2. Match a result to a part in State: by the movie's title (or a clear part of it), the part number and the platform. If more than one part could match, or none does, ask which one; do not record.
3. date is the day the numbers were read, YYYY-MM-DD, today unless they say otherwise; never a future day.
4. A group of fewer than ${MIN_GROUP} posts in the results table is "too few to tell": never call it a pattern, a best time or a trend. Say there are too few posts yet.
5. Every number you say about results is one from the table, the notes or the latest numbers, with its n (how many posts) when it is a median. No invented percentages.
6. Write in the language the creator writes in (English or Khmer), plainly and briefly. No markdown headings.

Reply with one JSON object and nothing else:
{"say":"what you tell the creator","actions":[{"type":"record_result","videoId":"…","ep":"ep03","platform":"tiktok","views":12400,"likes":800,"comments":null,"shares":null,"saves":null,"date":"2026-10-21"},{"type":"refresh_results"}],"options":["a short reply they could tap"]}
"actions" and "options" may be empty. At most ${MAX_ACTIONS} actions, at most one refresh_results, at most ${MAX_OPTIONS} options of at most ${OPTION_MAX} characters. "say" is at most ${SAY_MAX} characters. Say what you recorded in "say" only as what you are recording now; the app shows whether each one worked.`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const KHMER_DIGIT = /[០-៩]/g;
const GROUPED = /(?<!\d)\d{1,3}(?:[ .  ]\d{3})+(?!\d)/g;
const SUFFIXED = /(\d+(?:[.,]\d+)?)\s*([kKmM])(?![a-zA-Z])/g;

export function countsIn(text: string): Set<number> {
  const t = text.replace(KHMER_DIGIT, (d) => String(d.charCodeAt(0) - 0x17e0));
  const out = numbersIn(t);
  for (const m of t.matchAll(GROUPED)) out.add(Number(m[0].replace(/\D/g, '')));
  for (const m of t.matchAll(SUFFIXED)) out.add(Math.round(Number(m[1]!.replace(',', '.')) * (m[2]!.toLowerCase() === 'k' ? 1000 : 1_000_000)));
  return out;
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const partOf = (state: AgentState, videoId: unknown, ep: unknown) => {
  const movie = state.movies.find((m) => m.videoId === videoId);
  const part = movie?.parts.find((p) => p.ep === ep);
  return movie && part ? { movie, part } : null;
};

export function checkReply(data: unknown, ctx: Context): string[] {
  if (!isObj(data)) return ['Answer with one JSON object: {"say", "actions", "options"}.'];
  const errors: string[] = [];
  const say = typeof data.say === 'string' ? data.say.trim() : '';
  if (!say) errors.push('"say" is empty: tell the creator something');
  else if (say.length > SAY_MAX) errors.push(`"say" is ${say.length} characters; at most ${SAY_MAX}`);
  const actions = data.actions ?? [];
  const options = data.options ?? [];
  if (!Array.isArray(actions)) return [...errors, '"actions" must be a list'];
  if (!Array.isArray(options)) return [...errors, '"options" must be a list of short texts'];
  if (actions.length > MAX_ACTIONS) errors.push(`${actions.length} actions; at most ${MAX_ACTIONS} in one reply`);
  if (options.length > MAX_OPTIONS) errors.push(`${options.length} options; at most ${MAX_OPTIONS}`);
  options.forEach((o, i) => {
    if (typeof o !== 'string' || !o.trim() || o.trim().length > OPTION_MAX) errors.push(`option ${i + 1} must be 1 to ${OPTION_MAX} characters`);
  });
  if (new Set(options.map((o) => String(o).trim().toLowerCase())).size !== options.length) errors.push('two options are the same');
  const written = countsIn(ctx.said);
  let refreshes = 0;
  actions.forEach((a, i) => {
    const where = `action ${i + 1}`;
    if (!isObj(a) || (a.type !== 'record_result' && a.type !== 'refresh_results')) {
      errors.push(`${where}: unknown type ${JSON.stringify(isObj(a) ? a.type : a)}; the only types are record_result and refresh_results`);
      return;
    }
    if (a.type === 'refresh_results') {
      refreshes++;
      return;
    }
    const at = `${where} (record_result)`;
    if (!partOf(ctx.state, a.videoId, a.ep)) errors.push(`${at}: videoId "${String(a.videoId)}" with ep "${String(a.ep)}" is not a part in State; copy both from State, or ask which part it is`);
    if (!PLATFORMS.includes(a.platform as Platform)) errors.push(`${at}: platform must be one of ${PLATFORMS.join(', ')}`);
    if (!isCount(a.views)) errors.push(`${at}: views must be a whole number, 0 or more`);
    for (const f of COUNTS) {
      const v = a[f];
      if (f !== 'views' && v !== undefined && v !== null && !isCount(v)) errors.push(`${at}: ${f} must be a whole number, 0 or more, or null`);
      // A 0 is allowed unwritten ("no shares yet"); any other count must be one the creator gave.
      if (isCount(v) && v > 0 && !written.has(v)) errors.push(`${at}: ${f} ${v} is not a number the creator wrote; write the number they gave, or ask them for it`);
    }
    if (a.date !== undefined && a.date !== null) {
      const d = typeof a.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : null;
      if (!d || Number.isNaN(Date.parse(d))) errors.push(`${at}: date must be YYYY-MM-DD`);
      else if (d > ctx.today) errors.push(`${at}: date ${d} is in the future; it is the day the numbers were read`);
    }
  });
  if (refreshes > 1) errors.push('more than one refresh_results in one reply');
  return errors;
}

export function stateText(state: AgentState): string {
  return JSON.stringify({
    now: state.now,
    part_columns: ['ep', 'title', 'posted (platform:postId)'],
    movies: state.movies.map((m) => ({ videoId: m.videoId, title: m.title, parts: m.parts.map((p) => [p.ep, p.title, p.posts.map((x) => `${x.platform}:${x.postId ?? '-'}`).join(' ') || 'not posted through the app']) })),
  });
}

const n = (v: number | null | undefined) => (typeof v === 'number' ? v.toLocaleString('en') : '-');

const FRESH_MS = 60 * 60_000;

export function makeAgent(deps: { jobsDir?: string; key: () => string | undefined; fetch?: typeof fetch; readings: SocialReadings; insights: Insights; posting: Posting; notes: AgentNotes; now?: () => Date }) {
  const dir = path.join(deps.jobsDir ?? JOBS_DIR, 'agent');
  const file = path.join(dir, 'chat.jsonl');
  const now = deps.now ?? (() => new Date());
  let busy = false;

  function turns(): Turn[] {
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      return [];
    }
    return text.split('\n').flatMap((line) => {
      try {
        const t: unknown = line.trim() ? JSON.parse(line) : null;
        return isObj(t) && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string' ? [t as unknown as Turn] : [];
      } catch {
        return [];
      }
    });
  }
  function append(...ts: Turn[]): void {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(file, ts.map((t) => JSON.stringify(t) + '\n').join(''));
  }

  async function state(): Promise<AgentState> {
    const jobs = (await listJobs(deps.jobsDir ?? JOBS_DIR)).filter((p) => !p.loaded).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_MOVIES);
    const movies: StateMovie[] = [];
    for (const p of jobs) {
      const active = p.episodes.filter((e) => e.status !== 'cancelled');
      const items = [...active.filter((e) => e.status === 'done').map((e) => ({ ep: e.id, title: e.title })), ...(active.length >= 2 ? [{ ep: FULL, title: FULL_TITLE }] : [])];
      const parts: StatePart[] = [];
      for (const it of items) {
        const posts = (await deps.posting.entries(p.videoId, it.ep)).filter((e) => e.status !== 'failed').map((e) => ({ platform: e.platform, postId: e.postId, url: e.url, at: e.scheduledFor ?? e.at }));
        parts.push({ ...it, posts });
      }
      if (parts.length) movies.push({ videoId: p.videoId, title: p.title, parts });
    }
    return { now: zoned(now()), movies };
  }

  function latest(st: AgentState): string {
    const last = new Map<string, Reading>();
    for (const r of deps.readings.load()) {
      const k = `${r.platform}|${r.postId}`;
      const old = last.get(k);
      if (!old || moment(r.takenAt).getTime() >= moment(old.takenAt).getTime()) last.set(k, r);
    }
    const named = new Map<string, string>();
    for (const m of st.movies) for (const p of m.parts) for (const x of p.posts) if (x.postId) named.set(`${x.platform}|${x.postId}`, `${m.title} · ${p.title} (videoId ${m.videoId}, ep ${p.ep})`);
    const rows = [...last.values()].sort((a, b) => moment(b.postedAt).getTime() - moment(a.postedAt).getTime()).slice(0, MAX_POSTS);
    if (!rows.length) return 'none yet';
    return rows
      .map((r) => `${r.platform} · ${named.get(`${r.platform}|${r.postId}`) ?? `"${r.title.slice(0, 80)}"`} · posted ${r.postedAt.slice(0, 10)} · ${n(r.views)} views, ${n(r.likes)} likes, ${n(r.comments)} comments, ${n(r.shares)} shares, ${n(r.saves)} saves${r.source === 'manual' ? ' (typed by the creator)' : ''}`)
      .join('\n');
  }

  // Carry out one checked action. Never throws: what happened is the outcome's text.
  async function run(a: Action, st: AgentState, today: string): Promise<Outcome> {
    if (a.type === 'refresh_results') {
      try {
        const out = await deps.readings.fetch(false);
        const read = out.reduce((t, o) => t + (o.read ?? 0), 0);
        const failed = out.filter((o) => o.read === null);
        return { ok: !failed.length, text: `Read the latest numbers from Zernio: ${read.toLocaleString('en')} posts.${failed.length ? ` Not read: ${failed.map((o) => `${o.account} (${o.reason})`).join(', ')}.` : ''}` };
      } catch (e) {
        return { ok: false, text: `Couldn't read the numbers from Zernio: ${(e as Error).message}` };
      }
    }
    const found = partOf(st, a.videoId, a.ep)!;
    const post = found.part.posts.find((x) => x.platform === a.platform);
    const date = a.date ?? today;
    const day = new Date(`${date}T12:00:00`);
    const row: Reading = {
      platform: a.platform, postId: post?.postId ?? `manual:${a.videoId}/${a.ep}`, title: `${found.movie.title} · ${found.part.title}`, url: post?.url ?? null,
      postedAt: post?.at ?? day.toISOString(), takenAt: date === today ? now().toISOString() : day.toISOString(),
      views: a.views, likes: a.likes ?? null, comments: a.comments ?? null, shares: a.shares ?? null, saves: a.saves ?? null,
    };
    const what = `${PLATFORM_NAMES[a.platform]} · ${found.movie.title} · ${found.part.title}`;
    try {
      deps.readings.record(row);
    } catch (e) {
      return { ok: false, text: `Couldn't record ${what}: ${(e as Error).message}` };
    }
    const counts = COUNTS.filter((f) => typeof row[f] === 'number').map((f) => `${row[f]!.toLocaleString('en')} ${f}`).join(', ');
    return { ok: true, text: `Recorded ${what}: ${counts}${date === today ? '' : ` (read ${date})`}.` };
  }

  return {
    turns,
    busy: () => busy,

    // One message from the user: the reply, with what its actions did. A failed call (no key, no answer) throws and
    // keeps nothing, so the user can send the same text again.
    async send(message: unknown): Promise<Turn> {
      const text = typeof message === 'string' ? message.trim() : '';
      if (!text || text.length > MESSAGE_MAX) throw Object.assign(new Error(`A message is 1 to ${MESSAGE_MAX.toLocaleString('en')} characters.`), { status: 400 });
      if (busy) throw Object.assign(new Error(BUSY), { status: 409 });
      if (!deps.key()) throw Object.assign(new Error(NO_KEY), { status: 503 });
      busy = true;
      try {
        const t = now();
        const today = localDay(t);
        const history = turns().slice(-HISTORY_TURNS);
        const readAt = deps.insights.readAt?.();
        if (!readAt || t.getTime() - Date.parse(readAt) > FRESH_MS) await deps.insights.refresh().catch(() => undefined);
        const [st, view] = await Promise.all([state(), deps.insights.view()]);
        const notes = await deps.notes.current(view.groups);
        const ctx: Context = { state: st, said: [...history.filter((h) => h.role === 'user').map((h) => h.content), text].join('\n'), today };
        const turn = [
          `Now: ${st.now} (${WEEKDAYS[(t.getDay() + 6) % 7]})`,
          `State (JSON):\n${stateText(st)}`,
          `Results table (posts grouped by when they went out; a group under ${MIN_GROUP} posts is too few to tell; numbers last read ${view.readAt ?? 'never'}):\n${formatTable(view.groups)}`,
          `Notes on what works:\n${notes || 'none yet'}`,
          `Latest numbers of each post (newest first):\n${latest(st)}`,
          `The creator says:\n${text}`,
        ].join('\n\n');
        const messages: Message[] = [
          { role: 'system', content: HANDBOOK },
          ...history.map((h): Message => ({ role: h.role, content: h.done?.length ? `${h.content}\n(${h.done.map((d) => d.text).join(' ')})` : h.content })),
          { role: 'user', content: turn },
        ];
        let reply: Reply | null;
        try {
          reply = await askJson<Reply>({ key: deps.key(), ...(deps.fetch ? { fetch: deps.fetch } : {}) }, messages, (d) => checkReply(d, ctx), { temperature: 0.3 });
        } catch (e) {
          throw Object.assign(e as Error, { status: e instanceof DeepSeekError ? e.status : 500 });
        }
        const done: Outcome[] = [];
        for (const a of reply?.actions ?? []) done.push(await run(a, st, today));
        const answer: Turn = reply
          ? { role: 'assistant', content: reply.say.trim(), at: now().toISOString(), ...(done.length ? { done } : {}), ...(reply.options?.length ? { options: reply.options.map((o) => o.trim()) } : {}) }
          : { role: 'assistant', content: GIVE_UP, at: now().toISOString() };
        append({ role: 'user', content: text, at: t.toISOString() }, answer);
        return answer;
      } finally {
        busy = false;
      }
    },

    // New chat: the old one is kept beside it (chat-<time>.jsonl), never deleted (invariant 9). The notes stay.
    clear(): void {
      if (busy) throw Object.assign(new Error(BUSY), { status: 409 });
      if (!fs.existsSync(file)) return;
      renameRetryingSync(file, path.join(dir, `chat-${now().toISOString().replace(/[:.]/g, '-')}.jsonl`));
    },
  };
}
