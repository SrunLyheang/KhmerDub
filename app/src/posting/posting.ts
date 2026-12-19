import fs from 'node:fs';
import path from 'node:path';
import { CAPTION_MAX, LIMITS } from './platforms.js';
import { randomUUID } from 'node:crypto';
import { JOBS_DIR } from '../core/config.js';
import { readJson, writeJsonAtomic } from '../core/atomic.js';
import { jobDir, readProgress } from '../core/progress.js';
import { joinParts, setPosted } from '../library/library.js';
import { fillCopy, speedUp } from '../render/subtitles.js';
import { voiceOnlyCopy } from '../music/music.js';
import type { Covers } from '../library/covers.js';
import { probeDuration, probeSize } from '../media/ffprobe.js';
import { isFull } from './captions.js';
import { THAI } from '../translate/review.js';
import { SHORT_TARGET_SEC, SHORT_TRIGGER_SEC } from '../library/shortCut.js';
import { NOT_CONFIGURED, PLATFORM_NAMES, PublishError, type Account, type KeyNo, type PostCover, type Platform, type PostResult, type PostText, type Zernio } from './zernio.js';

// Py. Posting a finished part to the connected accounts through Zernio. Nothing is posted on its own: only the
// schedule (schedule.ts) and the full video's Post now (server.ts POST /api/post-full) call start, for a post the
// user confirmed. start checks the part and the accounts, marks each account "posting" and returns at once; the
// upload and the posts run in the background (the Python original used a daemon thread). The record is
// jobs/<id>/publish.json, { "epNN": { "<accountId>": entry } }, so an account a part was posted to is never posted to
// again, and a retry only repeats failures. Entry status: "posting" (in this process), "processing" (the platform is
// still taking it), "scheduled" (Zernio posts it at its scheduledFor), "posted" (with its URL when the platform gives
// one; a TikTok draft has none) or "failed".

export const NOT_DONE = 'Only a finished part can be posted.';
export const SHORT_FAILED = 'Could not prepare the YouTube Short (3 minutes or less, no music if asked)';
export const FULL = 'full';
export const NOT_ALL_DONE = 'Every part must be finished before the full video can be posted.';
export const NO_YOUTUBE = 'No YouTube account is connected in Zernio. Connect one at zernio.com.';
export const ALREADY = 'This part is already being posted.';
export const NO_ACCOUNTS = 'No Facebook, TikTok or YouTube account is connected in Zernio. Connect one at zernio.com.';
export const ALL_POSTED = 'This part is already posted or scheduled on every connected account.';
export const PAST = 'Pick a time later than now.';
export const TOO_FAR = 'Pick a time within the next 7 days.';
export const NO_PICK = 'Pick at least one account.';
export const GONE = "That account isn't connected in Zernio any more. Reload the page.";
export const CANCELLED = 'Cancelled before it reached Zernio. Post it again when ready.';
export const HAS_THAI = 'The title or text has Thai or Chinese letters: write it in Khmer before posting.';
export const INTERRUPTED = 'Cut off before its result was saved. It may already be on Zernio: check zernio.com before scheduling it again.';
export const SCHEDULE_DAYS = 7;
const DAY_MS = 86_400_000;
// Posts that went out together: never posted again to the same account.
export const LATER_RECHECK_MS = 5 * 60_000;
export const TAKEN: readonly EntryStatus[] = ['posted', 'processing', 'scheduled'];
export { CAPTION_MAX } from './platforms.js';

export type EntryStatus = 'posting' | 'deleted' | PostResult['status'];
export const DELETED = 'Deleted on zernio.com.';
export interface Entry {
  platform: Platform;
  username: string;
  status: EntryStatus;
  draft: boolean;
  url: string | null;
  postId: string | null;
  error: string | null;
  at: string;
  scheduledFor: string | null;
  key?: string; // The Idempotency-Key of the send in flight; kept while Zernio may have the post but we never heard, so a retry cannot post twice
}
export type PartRecord = Record<string, Entry>;

type Who = Pick<Account, 'id' | 'platform' | 'username'>;

export class NotPostable extends Error {
  readonly status = 409;
}
export class NotConfigured extends Error {
  readonly status = 503;
}

export interface PostingDeps {
  jobsDir?: string;
  zernio: Zernio;
  covers?: Covers;
  checkEveryMs?: number;
  checks?: number;
  recheckMs?: number;
  now?: () => Date;
  short?: (videoId: string, ep: string, maxSec: number, source?: string, first?: boolean) => Promise<string>;
  duration?: (file: string) => Promise<number>;
  size?: (file: string) => Promise<{ width: number; height: number }>;
}

// What posting.start is asked to do. Named fields, so two booleans can't be swapped by position. Defaults: speed '1',
// tiktokAi on, everything else off.
export interface StartOptions {
  accounts: string[] | null;
  at: Date | null;
  tiktokDraft: boolean;
  text: PostText | Partial<Record<Platform, PostText>>;
  speed?: string;
  everywhere?: boolean;
  tiktokAi?: boolean;
  ytShort?: boolean;
  ytNoMusic?: boolean;
  hold?: readonly Platform[];
  ytFirst?: boolean;
  ytLong?: boolean;
}
const isText = (t: PostText | Partial<Record<Platform, PostText>>): t is PostText => typeof (t as PostText).caption === 'string';

export const partVideo = (videoId: string, ep: string, jobsDir = JOBS_DIR) => path.join(jobDir(videoId, jobsDir), 'out', ep, `${ep}.mp4`);
const publishFile = (videoId: string, jobsDir: string) => path.join(jobDir(videoId, jobsDir), 'publish.json');

export function makePosting(deps: PostingDeps) {
  const jobsDir = deps.jobsDir ?? JOBS_DIR;
  const zernio = deps.zernio;
  const checkEveryMs = deps.checkEveryMs ?? 15_000;
  const checks = deps.checks ?? 20;
  const recheckMs = deps.recheckMs ?? 60_000;
  const now = deps.now ?? (() => new Date());
  const posting = new Set<string>();
  const checking = new Map<string, Promise<void>>(); // Parts held only by a status check (recheckPart), by the same key
  const uploads = new Map<string, { sent: number; total: number }>(); // Bytes of the video sent to Zernio so far, by the same key
  const stops = new Map<string, AbortController>(); // The user's Cancel for each running part, by the same key
  const rechecked = new Map<string, number>();
  const locks = new Map<string, Promise<unknown>>();
  const running: Promise<void>[] = [];

  function serial<T>(videoId: string, fn: () => Promise<T>): Promise<T> {
    const next = (locks.get(videoId) ?? Promise.resolve()).catch(() => undefined).then(fn);
    locks.set(videoId, next);
    return next;
  }

  async function loadAll(videoId: string): Promise<Record<string, PartRecord>> {
    const raw = await readJson(publishFile(videoId, jobsDir)); // A torn file is refused, never read as "posted nowhere"
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, PartRecord>) : {};
  }
  const load = async (videoId: string, ep: string): Promise<PartRecord> => (await loadAll(videoId))[ep] ?? {};

  function save(videoId: string, ep: string, account: Who, result: Partial<PostResult> & { status: EntryStatus; key?: undefined }): Promise<void> {
    return serial(videoId, async () => {
      const all = await loadAll(videoId);
      const rec = all[ep] ?? {};
      const old = rec[account.id];
      const entry: Entry = { ...(old ?? entryFor(account, 'posting', true, null)), ...result, at: now().toISOString() };
      if (!result.postId && old?.postId) entry.postId = old.postId;
      if (entry.postId) delete entry.key; // Zernio has made the post: the key has done its job, a later retry is a new post
      rec[account.id] = entry;
      all[ep] = rec;
      await writeJsonAtomic(publishFile(videoId, jobsDir), all);
      if (entry.status === 'posted' && !entry.draft && ep !== FULL) await setPosted(videoId, ep, true, jobsDir).catch((e: Error) => console.error(`posting ${videoId} ${ep}: checklist tick not saved: ${e.message}`));
    });
  }

  // One account's post was deleted on Zernio: its entry stays as "deleted" (B3), so a platform where another account
  // still has the part is not read as done. Its Idempotency-Key goes, so posting it again is a new post.
  function tombstone(videoId: string, ep: string, accountId: string): Promise<void> {
    return serial(videoId, async () => {
      const all = await loadAll(videoId);
      const e = all[ep]?.[accountId];
      if (!e) return;
      const { key: _, ...rest } = e;
      all[ep]![accountId] = { ...rest, status: 'deleted', error: DELETED, at: now().toISOString() };
      await writeJsonAtomic(publishFile(videoId, jobsDir), all);
    });
  }

  function entryFor(account: Who, status: EntryStatus, tiktokDraft: boolean, scheduledFor: string | null, hold: readonly Platform[] = []): Entry {
    return { platform: account.platform, username: account.username, status, draft: account.platform === 'tiktok' ? tiktokDraft : hold.includes(account.platform), url: null, postId: null, error: null, at: now().toISOString(), scheduledFor };
  }

  const timeFor = (a: Who, at: string | null, tiktokDraft: boolean) => (a.platform === 'tiktok' && tiktokDraft ? null : at);

  function when(postAt: Date | null): string | null {
    if (postAt === null) return null;
    const t = now().getTime();
    if (postAt.getTime() <= t) throw new NotPostable(PAST);
    if (postAt.getTime() > t + SCHEDULE_DAYS * DAY_MS) throw new NotPostable(TOO_FAR);
    return postAt.toISOString();
  }

  // Why a part can't be posted, or null. The schedule asks this too.
  async function notReady(videoId: string, ep: string): Promise<string | null> {
    const p = await readProgress(videoId, jobsDir).catch(() => null);
    if (ep === FULL) {
      const parts = (p?.episodes ?? []).filter((x) => x.status !== 'cancelled');
      return parts.length > 0 && parts.every((x) => x.status === 'done') ? null : NOT_ALL_DONE;
    }
    const e = p?.episodes.find((x) => x.id === ep);
    return e?.status === 'done' && fs.existsSync(partVideo(videoId, ep, jobsDir)) ? null : NOT_DONE;
  }

  async function start(videoId: string, ep: string, { accounts: picked, at: postAt, tiktokDraft, text, speed = '1', everywhere = false, tiktokAi = true, ytShort = false, ytNoMusic = false, hold = [], ytFirst = false, ytLong = false }: StartOptions): Promise<void> {
    // The user's rule: Thai or Chinese letters never reach a post. Every post (schedule, Post now, full video) comes
    // through here.
    if ((isText(text) ? [text] : Object.values(text)).some((t) => t && THAI.test(`${t.title}\n${t.caption}`))) throw new NotPostable(HAS_THAI);
    const why = await notReady(videoId, ep);
    if (why) throw new NotPostable(why);
    if (picked !== null && picked.length === 0) throw new NotPostable(NO_PICK);
    const at = when(postAt);
    if (!zernio.configured()) throw new NotConfigured(NOT_CONFIGURED);
    const key = `${videoId}/${ep}`;
    // A status check holds the part only for a few quick Zernio calls: wait for it, rather than refuse and leave the
    // post queued a whole sender pass (60 s). Schedule starts one itself (claim reads the part's posts), so without
    // this a post for a part with another scheduled post was often held. A real post going still refuses. No await
    // between the last check and posting.add, so nothing can take the part in between.
    while (checking.has(key)) await checking.get(key);
    if (posting.has(key)) throw new NotPostable(ALREADY);
    posting.add(key);
    const stop = new AbortController();
    stops.set(key, stop);
    let todo: Account[];
    let recheck: Account[];
    try {
      let accounts = await zernio.accounts();
      if (!accounts.length) throw new NotPostable(NO_ACCOUNTS);
      if (picked !== null) {
        if (!picked.every((id) => accounts.some((a) => a.id === id))) throw new NotPostable(GONE);
        accounts = accounts.filter((a) => picked.includes(a.id));
      }
      if (!everywhere) accounts = accounts.filter((a) => (a.platform === 'youtube') === (ep === FULL));
      if (!accounts.length) throw new NotPostable(ep === FULL && !everywhere ? NO_YOUTUBE : NO_ACCOUNTS);
      const posts = await load(videoId, ep);
      todo = accounts.filter((a) => !TAKEN.includes(posts[a.id]?.status as EntryStatus));
      recheck = accounts.filter((a) => posts[a.id]?.status === 'processing');
      if (!todo.length && !recheck.length) throw new NotPostable(ALL_POSTED);
      await serial(videoId, async () => {
        const all = await loadAll(videoId);
        const rec = all[ep] ?? {};
        for (const a of todo) {
          const old = rec[a.id];
          // A send that was cut off (still "posting") or got no answer from Zernio (failed with its key kept) is
          // retried with the same key, even at a new time: if Zernio made the first post it hands that one back (its
          // time shows on the next status check) instead of making a second; if it never did, the new time is used. A
          // TikTok draft sent before drafts went at once kept the post's time: retried with its key, it is sent with
          // that same time, so Zernio sees the same post.
          const legacy = old?.key && a.platform === 'tiktok' && tiktokDraft && old.draft === true ? old.scheduledFor ?? null : null;
          rec[a.id] = { ...entryFor(a, 'posting', tiktokDraft, legacy ?? timeFor(a, at, tiktokDraft), hold), key: old?.key ?? randomUUID() };
        }
        all[ep] = rec;
        await writeJsonAtomic(publishFile(videoId, jobsDir), all);
      });
    } catch (e) {
      posting.delete(key);
      stops.delete(key);
      throw e;
    }
    const own = isText(text) ? null : text;
    const any = isText(text) ? text : Object.values(text).find((t): t is PostText => !!t) ?? { title: '', caption: '' };
    track(run(videoId, ep, (pl) => own?.[pl] ?? any, todo, recheck, at, { tiktokDraft, speed, tiktokAi, ytShort, ytNoMusic, hold, ytFirst, ytLong }, stop.signal).finally(() => {
      posting.delete(key);
      uploads.delete(key);
      stops.delete(key);
    }));
  }

  // Every background job goes through here. One that fails (say its result can't be saved) is logged, never left as
  // an unhandled rejection, which would stop the server.
  function track(job: Promise<void>): void {
    const safe = job.catch((e) => console.error(`posting: a background post stopped: ${(e as Error).message}`));
    running.push(safe);
    void safe.finally(() => running.splice(running.indexOf(safe), 1));
  }

  async function run(videoId: string, ep: string, text: (platform: Platform) => PostText, todo: Account[], recheck: Account[], at: string | null, { tiktokDraft, speed, tiktokAi, ytShort, ytNoMusic, hold, ytFirst, ytLong }: Required<Omit<StartOptions, 'accounts' | 'at' | 'text' | 'everywhere'>>, stop = new AbortController().signal): Promise<void> {
    // With a cover: the full video's YouTube thumbnail, and a public TikTok part's cover. If making it fails, the
    // part goes out without it.
    let video = partVideo(videoId, ep, jobsDir);
    let partThumb: string | null = null;
    let wideThumb: string | null = null;
    // YouTube gets a normal video (one that takes a thumbnail), not a Short: the full video, a part the user sent
    // whole (ytLong), or a one-part movie not made a Short. a one-part movie's landscape cover never reached YouTube.
    const ytWhole = ep === FULL || ytLong || (!ytShort && isFull(await readProgress(videoId, jobsDir).catch(() => null)));
    try {
      if (ep === FULL) {
        video = await joinParts((await readProgress(videoId, jobsDir))!, jobsDir);
        wideThumb = (await deps.covers?.fullThumb(videoId)) ?? null;
      } else {
        const c = (await deps.covers?.ensure(videoId, ep)) ?? null;
        if (c) [video, partThumb] = [c.video, c.thumb];
        if (ytWhole && todo.some((a) => a.platform === 'youtube')) wideThumb = (await deps.covers?.fullThumb(videoId)) ?? null;
      }
    } catch (e) {
      if (ep === FULL && !fs.existsSync(video)) {
        for (const a of todo) await save(videoId, ep, a, { status: 'failed', error: `Could not join the parts: ${(e as Error).message}` });
        return;
      }
      console.error(`posting ${videoId} ${ep}: the cover was not added: ${(e as Error).message}`);
    }
    let speedFile: string | null = null;
    let shortSpeedFile: string | null = null;
    let fillFile: string | null = null;
    let voiceFile: string | null = null;
    try {
      if (Number(speed) !== 1) {
        speedFile = path.join(path.dirname(video), `${ep}_${speed.replace('.', '_')}x_posting.mp4`);
        try {
          await speedUp(video, speedFile, Number(speed));
          video = speedFile;
        } catch (e) {
          const reason = `Could not prepare the ${speed}× video: ${(e as Error).message}`;
          for (const a of todo) await save(videoId, ep, a, { status: 'failed', error: reason });
          return;
        }
      }
      // YouTube makes a part a Short only at 3:00 or less, measured on the file it would get (the dub can make a part
      // longer than planned). A longer part's YouTube posts get a stretch of it cut by deps.short, on the 1× part,
      // then sped up like the part. The full video and a one-part movie are normal YouTube videos, never cut, unless
      // the user chose a Short for a one-part movie (ytShort, If the cut fails, only the YouTube posts fail: a
      // too-long part is never uploaded to YouTube. ytLong a part goes whole, as a normal video.
      let shortFile: string | null = null;
      const tube = todo.filter((a) => a.platform === 'youtube');
      if (!ytWhole && tube.length) {
        try {
          if (ytNoMusic) {
            const plain = partVideo(videoId, ep, jobsDir);
            voiceFile = path.join(path.dirname(plain), `${ep}_voice_posting.mp4`);
            await voiceOnlyCopy(plain, path.join(path.dirname(plain), 'voice-only.m4a'), voiceFile);
          }
          if ((await (deps.duration ?? probeDuration)(video)) > SHORT_TRIGGER_SEC) {
            if (!deps.short) throw new Error('cutting is not set up');
            shortFile = await deps.short(videoId, ep, SHORT_TARGET_SEC * Number(speed), voiceFile ?? undefined, ytFirst);
          } else shortFile = voiceFile;
          if (shortFile && Number(speed) !== 1) {
            shortSpeedFile = path.join(path.dirname(shortFile), `${ep}_short_${speed.replace('.', '_')}x_posting.mp4`);
            await speedUp(shortFile, shortSpeedFile, Number(speed));
            shortFile = shortSpeedFile;
          }
          const { width, height } = await (deps.size ?? probeSize)(shortFile ?? video);
          if (width > height) {
            fillFile = path.join(path.dirname(video), `${ep}_fill_posting.mp4`);
            await fillCopy(shortFile ?? video, fillFile);
            shortFile = fillFile;
          }
        } catch (e) {
          shortFile = null;
          for (const a of tube) await save(videoId, ep, a, { status: 'failed', error: `${SHORT_FAILED}: ${(e as Error).message}` });
          todo = todo.filter((a) => a.platform !== 'youtube');
        }
      }
      // A video can be too big or too long for a platform (Zernio's limits: Facebook and TikTok 5 GB, TikTok 60
      // minutes, both by user's choice; Zernio's docs say 4 GB and 10 minutes). Say so for those accounts now, rather
      // than upload hours of video to be refused; the rest go on. Every episode, not only the full one: a one-part
      // movie's ep01 is the whole movie (a 14.5 GB ep01 failed with no reason,
      {
        const gb = (fs.statSync(video, { throwIfNoEntry: false })?.size ?? 0) / 2 ** 30;
        const minutes = (await (deps.duration ?? probeDuration)(video).catch((e: Error) => {
          console.error(`posting ${videoId} ${ep}: length not read, length limits skipped: ${e.message}`);
          return 0;
        })) / 60;
        const refused = (a: Account): string | null => {
          const { maxMinutes, maxGb } = LIMITS[a.platform];
          if (maxMinutes !== null && minutes > maxMinutes) return `${PLATFORM_NAMES[a.platform]} takes videos up to ${maxMinutes} minutes; this one is ${Math.round(minutes)}.`;
          if (maxGb !== null && gb > maxGb) return `${PLATFORM_NAMES[a.platform]} takes videos up to ${maxGb} GB; this one is ${gb.toFixed(1)} GB.`;
          return null;
        };
        for (const a of todo) {
          const why = refused(a);
          if (why) await save(videoId, ep, a, { status: 'failed', error: why });
        }
        todo = todo.filter((a) => !refused(a));
      }
      const thumbOn = new Set<Platform>(partThumb || wideThumb ? await deps.covers?.thumbPlatforms(videoId) : []);
      // Each account's picture, if it gets one: a TikTok draft's cover is picked in the app, and a Short's thumbnail
      // can't be set.
      const thumbOf = (a: Account): string | null =>
        !thumbOn.has(a.platform) ? null
        : a.platform === 'youtube' ? (ytWhole ? wideThumb : null)
        : a.platform === 'facebook' ? (ep === FULL ? wideThumb : partThumb)
        : !tiktokDraft && ep !== FULL ? partThumb : null;
      const fileOf = (a: Account) => (a.platform === 'youtube' && shortFile ? shortFile : video);
      const slot = (a: Account) => `${a.key}|${fileOf(a)}`;
      const urls = new Map<string, string>();
      const covers = new Map<string, PostCover | null>();
      const slots = [...new Set(todo.map(slot))];
      const sizes = new Map(slots.map((s) => [s, fs.statSync(fileOf(todo.find((a) => slot(a) === s)!), { throwIfNoEntry: false })?.size ?? 0]));
      const up = { sent: 0, total: [...sizes.values()].reduce((n, x) => n + x, 0) };
      uploads.set(`${videoId}/${ep}`, up);
      for (const s of slots) {
        if (stop.aborted) break;
        const first = todo.find((a) => slot(a) === s)!;
        const n = first.key;
        const before = up.sent;
        try {
          urls.set(s, await zernio.upload(fileOf(first), n, undefined, (b) => (up.sent = before + b), stop));
          up.sent = before + sizes.get(s)!;
          for (const pic of new Set(todo.filter((a) => a.key === n).map(thumbOf))) {
            if (!pic || covers.has(`${n}|${pic}`)) continue;
            const thumb = await zernio.upload(pic, n, 'image/jpeg').catch((e: Error) => void console.error(`posting ${videoId} ${ep}: cover upload failed, posting without it: ${e.message}`));
            covers.set(`${n}|${pic}`, thumb ? { thumbnail: thumb } : null);
          }
        } catch (e) {
          if (stop.aborted) break;
          const reason = e instanceof PublishError ? e.message : 'Something went wrong. Try again.';
          if (!(e instanceof PublishError)) console.error(`posting ${videoId} ${ep}: upload failed: ${(e as Error).message}`);
          for (const a of todo.filter((x) => slot(x) === s)) await save(videoId, ep, a, { status: 'failed', error: reason });
          up.sent = before + sizes.get(s)!;
        }
      }
      for (const f of [speedFile, shortSpeedFile, voiceFile, fillFile]) if (f) fs.rmSync(f, { force: true });
      // Cancelled no post was asked of Zernio yet, so each account is free to post again with a new key.
      if (stop.aborted) {
        for (const a of todo) await save(videoId, ep, a, { status: 'failed', error: CANCELLED, key: undefined });
        return;
      }
      todo = todo.filter((a) => urls.has(slot(a)));
      const waiting: Account[] = [];
      for (const a of todo) {
        const url = urls.get(slot(a))!;
        let r: Partial<PostResult> & { status: EntryStatus; key?: undefined };
        if (stop.aborted) {
          await save(videoId, ep, a, { status: 'failed', error: CANCELLED, key: undefined });
          continue;
        }
        try {
          const mine = (await load(videoId, ep))[a.id];
          const sendAt = a.platform === 'tiktok' && tiktokDraft && mine?.key && mine.scheduledFor ? mine.scheduledFor : timeFor(a, at, tiktokDraft);
          r = await zernio.post(a, url, text(a.platform), sendAt, tiktokDraft, covers.get(`${a.key}|${thumbOf(a)}`) ?? undefined, mine?.key, tiktokAi, hold.includes(a.platform));
        } catch (e) {
          if (!(e instanceof PublishError)) console.error(`posting ${videoId} ${ep} to ${a.platform}: ${(e as Error).message}`);
          // Zernio answered with a refusal: nothing was made, so the next try gets a new key. No answer: keep the
          // key.
          r = { status: 'failed', error: e instanceof PublishError ? e.message : 'Something went wrong. Try again.', ...(e instanceof PublishError && e.status !== undefined ? { key: undefined } : {}) };
        }
        await save(videoId, ep, a, r);
        if (r.status === 'processing') waiting.push(a);
      }
      await wait(videoId, ep, [...waiting, ...recheck]);
    } finally {
      if (speedFile) fs.rmSync(speedFile, { force: true });
      if (shortSpeedFile) fs.rmSync(shortSpeedFile, { force: true });
      if (voiceFile) fs.rmSync(voiceFile, { force: true });
      if (fillFile) fs.rmSync(fillFile, { force: true });
    }
  }

  async function wait(videoId: string, ep: string, accounts: Account[]): Promise<void> {
    for (let i = 0; i < checks && accounts.length; i++) {
      await new Promise((r) => setTimeout(r, checkEveryMs));
      const still: Account[] = [];
      for (const a of accounts) {
        const postId = (await load(videoId, ep))[a.id]?.postId;
        if (!postId) continue;
        try {
          const r = await zernio.status(postId, a.platform);
          await save(videoId, ep, a, r);
          if (r.status === 'processing') still.push(a);
        } catch (e) {
          console.error(`posting ${videoId} ${ep}: status of ${a.platform} not read, trying again: ${(e as Error).message}`);
          still.push(a);
        }
      }
      accounts = still;
    }
  }

  async function recheckPart(videoId: string, ep: string, later: boolean): Promise<void> {
    const t = now().getTime();
    const due = Object.entries(await load(videoId, ep)).filter(([, e]) => {
      if (!e.postId || (e.status !== 'processing' && e.status !== 'scheduled')) return false;
      if ((e.status === 'scheduled' && (e.scheduledFor ?? '') > now().toISOString()) !== later) return false;
      return !rechecked.has(e.postId) || t - rechecked.get(e.postId)! >= (later ? LATER_RECHECK_MS : recheckMs);
    });
    const key = `${videoId}/${ep}`;
    if (!due.length || posting.has(key)) return;
    posting.add(key);
    let done!: () => void;
    checking.set(key, new Promise<void>((r) => (done = r))); // Start waits on this; it never rejects
    try {
      for (const [accountId, e] of due) {
        rechecked.set(e.postId!, t);
        try {
          const r = await zernio.status(e.postId!, e.platform);
          await save(videoId, ep, { id: accountId, platform: e.platform, username: e.username }, r);
        } catch (err) {
          if (err instanceof PublishError && err.status === 404) await tombstone(videoId, ep, accountId);
          else console.error(`posting ${videoId} ${ep}: recheck of ${e.platform} failed, asked again later: ${(err as Error).message}`);
        }
      }
    } finally {
      posting.delete(key);
      checking.delete(key);
      done();
    }
  }

  async function entries(videoId: string, ep: string): Promise<(Entry & { accountId: string })[]> {
    const busy = posting.has(`${videoId}/${ep}`);
    return Object.entries(await load(videoId, ep)).map(([accountId, e]) =>
      e.status === 'deleted' ? { ...e, accountId, status: 'failed' as const }
      : e.status === 'posting' && !busy ? { ...e, accountId, status: 'failed' as const, error: INTERRUPTED } : { ...e, accountId },
    );
  }

  async function view(videoId: string, ep: string): Promise<(Entry & { accountId: string })[]> {
    await recheckPart(videoId, ep, false);
    track(recheckPart(videoId, ep, true).catch((e) => console.error(`posting ${videoId} ${ep}: recheck failed: ${(e as Error).message}`)));
    return (await entries(videoId, ep)).filter((e) => e.error !== DELETED); // The page never shows a deleted post
  }

  return {
    start,
    view,
    entries,
    notReady,
    isPosting: (videoId: string, ep: string) => posting.has(`${videoId}/${ep}`),
    cancel: (videoId: string, ep: string): boolean => {
      const s = stops.get(`${videoId}/${ep}`);
      s?.abort();
      return !!s;
    },
    uploaded: (videoId: string, ep: string): number | null => {
      const u = uploads.get(`${videoId}/${ep}`);
      return u ? (u.total ? u.sent / u.total : 1) : null;
    },
    idle: () => Promise.all([...running]).then(() => undefined),
  };
}

export type Posting = ReturnType<typeof makePosting>;
