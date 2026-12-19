import fs from 'node:fs/promises';
import path from 'node:path';
import { PLATFORMS, PLATFORM_NAMES, stripAngles, type Platform } from './platforms.js';
import { randomUUID } from 'node:crypto';

// Py. The Zernio API (https://zernio.com/api/v1): list the connected accounts, upload a video, post it now or at a
// time (TikTok: as a draft in the creator's TikTok inbox, or public). Zernio holds the OAuth tokens for the accounts
// connected on its dashboard and has passed the TikTok audit, so posts can be public. An optional second Zernio login
// (AI-fundamentals its accounts are listed beside the first's, and a post goes out with the key of the login that
// holds the account. One post per account, so a failure on one platform never blocks the other and a retry only
// repeats the ones that failed. The key goes only in the Authorization header: never in a log, an error or a reply.

export const API = 'https://zernio.com/api/v1';
export { PLATFORMS, PLATFORM_NAMES, type Platform } from './platforms.js';
export type KeyNo = 1 | 2;
const YOUTUBE_FILM = '1';
const TIMEOUT_MS = 30_000;
const ACCOUNTS_TTL_MS = 10 * 60_000;
const MAX_ANALYTICS_PAGES = 20; // Of 100 posts: more than a person posts in years; the loop cannot run on
const POST_TIMEOUT_MS = 300_000;
const UPLOAD_TIMEOUT_MS = 30 * 60_000;
// A full movie is GBs: 30 minutes cut it off and the retry started again from 0. The limit grows with the file,
// allowing 1 MB/s plus the 30 minutes. ponytail: a fixed floor speed; an idle timer if links get slower.
export const uploadTimeout = (bytes: number) => UPLOAD_TIMEOUT_MS + Math.ceil(bytes / 1_000_000) * 1000;
const UPLOAD_WAITS_MS = [5_000, 20_000];
// Why a fetch got no answer, in a word for the log and the message: ECONNRESET, ENOTFOUND, TimeoutError,
const noAnswer = (e: unknown): string => {
  const x = e as { name?: string; cause?: { code?: string } } | null;
  return x?.cause?.code ?? x?.name ?? 'unknown';
};

const NOT_ASKED = Symbol('no login asked yet');
export const NOT_CONFIGURED = "Posting isn't set up. Add a Zernio key in Settings.";
export const UNREACHABLE = "Couldn't reach Zernio. Check the connection and try again.";
export const BAD_KEY = 'Zernio refused the API key. Save the right one in Settings.';
export const UNREADABLE = 'Zernio gave an unreadable answer. Try again.';

export class PublishError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export interface Account {
  id: string;
  platform: Platform;
  username: string;
  key: KeyNo;
}

export interface PostText {
  title: string;
  caption: string;
}

// Covers: YouTube's custom thumbnail (a public URL, JPEG ≤ 2 MB), also a public TikTok's cover image. On a creator
// account Zernio stitches it in as one frame at the start; the video is otherwise as it is.
export interface PostCover {
  thumbnail?: string;
}

export type PostStatus = 'posted' | 'scheduled' | 'processing' | 'failed';
export interface PostResult {
  status: PostStatus;
  url: string | null;
  postId: string | null;
  error: string | null;
  scheduledFor?: string;
}

export interface TimelineDay {
  date: string;
  views: number;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
}

export interface AnalyticsPost {
  ref: string;
  platform: Platform;
  caption: string | null;
  postedAt: string | null;
  url: string | null;
  views: number;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface Zernio {
  configured(): boolean;
  accounts(): Promise<Account[]>;
  upload(file: string, key: KeyNo, contentType?: string, onSent?: (bytes: number) => void, stop?: AbortSignal): Promise<string>;
  post(account: Account, videoUrl: string, text: PostText, postAt: string | null, tiktokDraft: boolean, cover?: PostCover, idempotencyKey?: string, tiktokAi?: boolean, hold?: boolean): Promise<PostResult>;
  status(postId: string, platform: Platform): Promise<PostResult>;
  analyticsPosts(platform: Platform, accountId: string, key: KeyNo, source?: 'external', fromDate?: string): Promise<AnalyticsPost[]>;
  postTimeline(postId: string, platform: Platform, key: KeyNo, fromDate?: string): Promise<TimelineDay[]>;
}

// `keys` gives the two logins' keys, read at call time: Settings can replace them while the server runs.
export function makeZernio(keys: () => [string | undefined, string | undefined], doFetch: typeof fetch = fetch, uploadWaits: readonly number[] = UPLOAD_WAITS_MS): Zernio {
  const keyNos = (): KeyNo[] => ([1, 2] as const).filter((n) => !!keys()[n - 1]); // The logins whose key is set
  let cached: { keys: string; at: number; accounts: Account[] } | null = null;
  async function send(method: string, p: string, body?: unknown, timeout = TIMEOUT_MS, headers: Record<string, string> = {}, key: KeyNo = 1): Promise<[number, unknown]> {
    const k = keys()[key - 1];
    if (!k) throw new PublishError(NOT_CONFIGURED);
    let r: Response;
    try {
      r = await doFetch(API + p, {
        method,
        headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeout),
      });
    } catch (e) {
      console.error(`zernio: ${method} ${p}: no answer (${noAnswer(e)})`);
      throw new PublishError(UNREACHABLE);
    }
    const text = await r.text().catch(() => '');
    if (!r.ok) throw new PublishError(refusal(r.status, text), r.status);
    try {
      return [r.status, JSON.parse(text || '{}')];
    } catch {
      throw new PublishError(UNREADABLE);
    }
  }

  async function call(method: string, p: string, body?: unknown, timeout?: number, headers?: Record<string, string>, key: KeyNo = 1): Promise<Json> {
    const [, reply] = await send(method, p, body, timeout, headers, key);
    if (!isObj(reply)) throw new PublishError(UNREADABLE);
    return reply;
  }

  // One try at putting the file in the storage of the login `key`: ask Zernio for an upload URL, then send the bytes
  // there. The file is read from disk 1 MB at a time as the connection takes it, never whole: Node can't hold a file
  // over 2 GiB in one Buffer, and a one-part movie's ep01 can be bigger (a 14.5 GB one failed in fs.readFile,
  async function uploadOnce(file: string, key: KeyNo, contentType: string, onSent?: (bytes: number) => void, stop?: AbortSignal): Promise<string> {
    const name = path.basename(file);
    const size = (await fs.stat(file)).size;
    const body = await call('POST', '/media/presign', { filename: name, contentType, size }, undefined, undefined, key);
    const { uploadUrl, publicUrl } = body;
    if (typeof uploadUrl !== 'string' || typeof publicUrl !== 'string') throw new PublishError(UNREADABLE);
    const fh = await fs.open(file, 'r');
    try {
      let sent = 0;
      const stream = new ReadableStream<Uint8Array>({
        async pull(c) {
          if (sent >= size) return c.close();
          const chunk = Buffer.allocUnsafe(Math.min(1 << 20, size - sent));
          const { bytesRead } = await fh.read(chunk, 0, chunk.length, sent);
          if (!bytesRead) return c.error(new Error(`${name} got shorter while it was uploading`));
          sent += bytesRead;
          c.enqueue(chunk.subarray(0, bytesRead));
          onSent?.(sent);
        },
      });
      let r: Response;
      try {
        r = await doFetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType, 'Content-Length': String(size) }, body: stream, duplex: 'half', signal: AbortSignal.any([AbortSignal.timeout(uploadTimeout(size)), ...(stop ? [stop] : [])]) } as RequestInit);
      } catch (e) {
        throw new PublishError(`Couldn't reach Zernio's storage (${noAnswer(e)}). Check the connection and try again.`);
      }
      if (!r.ok) throw new PublishError(`Uploading the video failed (${r.status}). Try again.`, r.status);
      return publicUrl;
    } finally {
      await fh.close();
    }
  }

  return {
    configured: () => keyNos().length > 0,

    // Connected, active Facebook, TikTok and YouTube accounts of every key that is set. Other connected accounts are
    // left alone. One key failing is raised only when no key answers, so a bad second key doesn't stop posts to the
    // first login's accounts. Kept for ACCOUNTS_TTL_MS the Schedule page asks every 30 s); a changed key asks again
    // at once.
    async accounts() {
      const ks = keys().join('\n');
      if (cached && cached.keys === ks && Date.now() - cached.at < ACCOUNTS_TTL_MS) return [...cached.accounts];
      const found: Account[] = [];
      const seen = new Set<string>();
      let error: unknown = null;
      for (const n of keyNos().length ? keyNos() : [1 as KeyNo]) {
        let body: Json;
        try {
          body = await call('GET', '/accounts?status=connected', undefined, undefined, undefined, n);
        } catch (e) {
          error ??= e;
          continue;
        }
        if (!Array.isArray(body.accounts)) {
          error ??= new PublishError(UNREADABLE); // Never cached as "no accounts"; an empty array is a real answer
          continue;
        }
        for (const a of body.accounts) {
          if (!isObj(a) || !PLATFORMS.includes(a.platform as Platform) || a._id === undefined) continue;
          if (a.isActive === false || a.needsReconnection || a.enabled === false) continue;
          const id = String(a._id);
          if (seen.has(id)) continue; // A repeated key, or two keys for one login: listed once, under the first
          seen.add(id);
          const name = a.username || a.displayName || '';
          found.push({ id, platform: a.platform as Platform, username: String(name), key: n });
        }
      }
      if (!found.length && error) throw error;
      if (!error) cached = { keys: ks, at: Date.now(), accounts: [...found] };
      return found;
    },

    // Put the MP4 in the storage of the login `key` and return its public URL (valid for posts). onSent hears the
    // bytes handed to the connection so far: the body goes out 1 MB at a time, with its full size set, so the store
    // accepts it. A dropped connection, a rate limit or a Zernio-side error is tried again (from the start: the store
    // just takes the file again); a refusal (4xx) is not.
    async upload(file, key, contentType = 'video/mp4', onSent, stop) {
      for (let i = 0; ; i++) {
        try {
          return await uploadOnce(file, key, contentType, onSent, stop);
        } catch (e) {
          const st = e instanceof PublishError ? e.status : 0;
          if (stop?.aborted || i >= uploadWaits.length || !(st === undefined || st === 429 || st! >= 500)) throw e;
          console.error(`zernio: uploading ${path.basename(file)} failed (${(e as Error).message}); try ${i + 2} in ${uploadWaits[i]! / 1000} s`);
          await new Promise((r) => setTimeout(r, uploadWaits[i]));
        }
      }
    },

    async post(account, videoUrl, text, postAt, tiktokDraft, cover, idempotencyKey = randomUUID(), tiktokAi = true, hold = false) {
      const thumbnail = (account.platform === 'youtube' || account.platform === 'facebook') && cover?.thumbnail ? { thumbnail: cover.thumbnail } : {};
      const body: Json = {
        mediaItems: [{ type: 'video', url: videoUrl, ...thumbnail }],
        platforms: [target(account, text, tiktokDraft, cover?.thumbnail, tiktokAi, hold)],
        content: text.caption,
        ...(postAt ? { scheduledFor: postAt } : { publishNow: true }),
      };
      const reply = await call('POST', '/posts', body, POST_TIMEOUT_MS, { 'Idempotency-Key': idempotencyKey }, account.key);
      return result(reply.post, account.platform);
    },

    async status(postId, platform) {
      let error: unknown = NOT_ASKED;
      for (const n of keyNos()) {
        try {
          const reply = await call('GET', `/posts/${encodeURIComponent(postId)}`, undefined, undefined, undefined, n);
          return result(reply.post ?? reply, platform);
        } catch (e) {
          // A login that doesn't hold the post answers 404. Only when every login says 404 is the post gone; any
          // other failure is reported instead, so a network error never reads as "deleted".
          const gone = e instanceof PublishError && e.status === 404;
          if (!gone || (error instanceof PublishError && error.status === 404) || error === NOT_ASKED) error = e;
        }
      }
      throw error === NOT_ASKED ? new PublishError(NOT_CONFIGURED) : error;
    },

    async analyticsPosts(platform, accountId, key, source, fromDate) {
      const found: AnalyticsPost[] = [];
      for (let page = 1; ; page++) {
        const q = new URLSearchParams({ platform, accountId, limit: '100', ...(source ? { source } : {}), ...(page > 1 ? { page: String(page) } : {}), ...(fromDate ? { fromDate } : {}) });
        const [, reply] = await send('GET', `/analytics?${q}`, undefined, undefined, undefined, key);
        if (!isObj(reply) || !Array.isArray(reply.posts)) throw new PublishError(UNREADABLE);
        for (const p of reply.posts) {
          const read = readPost(p, platform);
          if (read) found.push(read);
        }
        const pages = isObj(reply.pagination) ? reply.pagination.pages : undefined;
        if (typeof pages !== 'number' || page >= Math.min(pages, MAX_ANALYTICS_PAGES)) return found;
      }
    },

    // Read-only: one post's numbers day by day for `platform` only (a post sent to several platforms has a row per
    // platform and day). Each row is the post's total as of that day. Needs Zernio's Analytics add-on (402 otherwise,
    // raised as a PublishError with status 402). A row with no date or no whole-number views is skipped.
    async postTimeline(postId, platform, key, fromDate) {
      const q = new URLSearchParams({ postId, ...(fromDate ? { fromDate } : {}) });
      const [, reply] = await send('GET', `/analytics/post-timeline?${q}`, undefined, undefined, undefined, key);
      if (!isObj(reply) || !Array.isArray(reply.timeline)) throw new PublishError(UNREADABLE);
      return reply.timeline.flatMap((row): TimelineDay[] => {
        if (!isObj(row) || row.platform !== platform) return [];
        const views = count(row.views);
        if (typeof row.date !== 'string' || row.date.length !== 10 || views === null) return [];
        return [{ date: row.date, views, likes: count(row.likes), comments: count(row.comments), shares: count(row.shares), saves: count(row.saves) }];
      });
    },
  };
}

// The platform entry: Zernio's per-platform options. TikTok is a draft in the creator's TikTok inbox unless the user
// chose Post publicly: a draft lets them pick the sound, caption and privacy in TikTok's own editor. Post publicly is
// public; its consent flags are true because the user pressed Schedule and confirmed. `ai` is the post's AI-content
// switch, on unless the user turned it off): a public TikTok post only, since a draft is finished in the TikTok app.
// `hold` Facebook and YouTube only. Facebook keeps the post as a draft in Publishing Tools; YouTube uploads it
// Private. Either way the user reviews it there and publishes it by hand.
export function target(account: Account, text: PostText, tiktokDraft: boolean, coverUrl?: string, ai = true, hold = false): Json {
  let data: Json;
  if (account.platform === 'youtube') {
    data = { title: stripAngles(text.title).slice(0, 100), visibility: hold ? 'private' : 'public', madeForKids: false, containsSyntheticMedia: true, categoryId: YOUTUBE_FILM };
  } else if (account.platform === 'tiktok' && tiktokDraft) {
    data = { draft: true, tiktokSettings: { draft: true } };
  } else if (account.platform === 'tiktok') {
    const settings = { privacyLevel: 'PUBLIC_TO_EVERYONE', allowComment: true, allowDuet: true, allowStitch: true, videoMadeWithAi: ai, contentPreviewConfirmed: true, expressConsentGiven: true, ...(coverUrl ? { videoCoverImageUrl: coverUrl } : {}) };
    data = { ...settings, tiktokSettings: settings };
  } else {
    data = { title: text.title.slice(0, 255), ...(hold ? { facebookSettings: { draft: true } } : {}) };
  }
  return { platform: account.platform, accountId: account.id, platformSpecificData: data };
}

export function result(post: unknown, platform: Platform): PostResult {
  if (!isObj(post)) throw new PublishError(UNREADABLE);
  const entries = (Array.isArray(post.platforms) ? post.platforms : []).filter(isObj);
  const entry = entries.find((p) => p.platform === platform) ?? entries[0] ?? {};
  const state = entry.status ?? post.status;
  const when = typeof post.scheduledFor === 'string' && !Number.isNaN(Date.parse(post.scheduledFor)) ? { scheduledFor: new Date(post.scheduledFor).toISOString() } : {};
  const base = { postId: post._id ? String(post._id) : null, url: typeof entry.platformPostUrl === 'string' && entry.platformPostUrl ? entry.platformPostUrl : null, error: null, ...when };
  if (state === 'published') return { ...base, status: 'posted' };
  if (post.status === 'scheduled') return { ...base, status: 'scheduled' };
  if (state === 'failed' || state === 'cancelled') {
    const reason = typeof entry.errorMessage === 'string' && entry.errorMessage ? entry.errorMessage : 'the platform refused the post';
    return { ...base, status: 'failed', error: `${PLATFORM_NAMES[platform]}: ${reason}` };
  }
  return { ...base, status: 'processing' };
}

function count(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
}

export function readPost(post: unknown, platform: Platform): AnalyticsPost | null {
  if (!isObj(post) || !post._id) return null;
  const stats = isObj(post.analytics) ? post.analytics : {};
  const views = count(stats.views);
  if (views === null) return null;
  const entries = (Array.isArray(post.platforms) ? post.platforms : []).filter(isObj);
  const caption = typeof post.content === 'string' ? post.content.trim() || null : null;
  const url = (typeof post.platformPostUrl === 'string' && post.platformPostUrl) || entries.map((e) => e.platformPostUrl).find((u): u is string => typeof u === 'string' && !!u) || null;
  return {
    ref: String(post._id),
    platform,
    caption,
    postedAt: typeof post.publishedAt === 'string' ? post.publishedAt : null,
    url,
    views,
    likes: count(stats.likes),
    comments: count(stats.comments),
    shares: count(stats.shares),
    saves: count(stats.saves),
  };
}

export function refusal(status: number, text: string): string {
  if (status === 401 || status === 403) return BAD_KEY;
  let message: unknown;
  try {
    const d: unknown = JSON.parse(text || '{}');
    message = isObj(d) ? d.error || d.message : undefined;
  } catch {
    message = undefined;
  }
  if (status === 402) return typeof message === 'string' && message ? `Zernio: ${message.slice(0, 300)}` : "Zernio's Analytics add-on is needed for this. Turn it on at zernio.com.";
  if (status === 409) return 'Zernio says this part was already posted to that account in the last 24 hours.';
  if (status === 429) return "Zernio's rate limit is reached. Wait a minute and try again.";
  if (typeof message === 'string' && message) return `Zernio refused the post: ${message.slice(0, 300)}`;
  return `Zernio answered ${status}. Try again.`;
}
