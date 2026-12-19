import fs from 'node:fs';
import path from 'node:path';
import { mayGoTo, refusesAngles } from './platforms.js';
import { randomBytes } from 'node:crypto';
import { JOBS_DIR } from '../core/config.js';
import { readJson, writeJsonAtomic } from '../core/atomic.js';
import { readProgress } from '../core/progress.js';
import { listJobs, readMarked, readPosted, parseSpeed } from '../library/library.js';
import { THAI } from '../translate/review.js';
import { NotConfigured, NotPostable, HAS_THAI, ALREADY, ALL_POSTED, SHORT_FAILED, CAPTION_MAX, FULL, SCHEDULE_DAYS, partVideo, type Posting } from './posting.js';
import { isFull, platformsOf, takesYoutube, titleLine, type Captions } from './captions.js';
import { coverPaths } from '../library/covers.js';
import { probeSize } from '../media/ffprobe.js';
import { zoned } from './insights.js';
import { PLATFORMS, PLATFORM_NAMES, PublishError, type Account, type Platform, type PostText, type Zernio } from './zernio.js';

// Py. The posting schedule: finished parts planned on days of the week, each post with a time, the platforms it goes
// to and its caption. The plan is jobs/schedule.json; sending goes through posting.ts, so a part's publish.json stays
// the one record of where it went, and it is never posted twice to an account. A post is a "draft" until the user
// presses Schedule and confirms. Then it is "queued": the sender hands it to posting.start once it is within Zernio's
// 7 days (until then the page shows it "on hold"), and it becomes "sent". A sent post's state is read from
// publish.json. Nothing is posted on its own: only a queued post is ever sent.

export const DAYS_AHEAD = SCHEDULE_DAYS;
export const PLAN_DAYS = 60;
export const SEND_EVERY_MS = 60_000;
const SEND_SOON_MS = 60_000;
const DAY_MS = 86_400_000;

export const NOT_READY = 'Only a finished part can be planned. Wait until it is made.';
export const NEVER_FINISHED = 'The part will never finish ({status}), so this can\'t be sent. Pick a different part.';
export const NO_POST = "That post isn't on the schedule any more. Reload the page.";
export const PAST = 'Pick a time at least a minute from now.';
export const TOO_SOON = "{part}'s time is less than a minute away or has passed, so nothing was queued. Pick a later time first.";
export const STALE = "{movie}'s time passed before Schedule was pressed, so it wasn't queued. Pick a new time.";
export const TOO_FAR = `Pick a day within the next ${PLAN_DAYS} days.`;
export const NO_ZONE = 'Send the time with its time zone.';
export const BAD_PLATFORM = 'Pick Facebook, TikTok or YouTube.';
export const TIKTOK_MODES = ['draft', 'post'] as const;
export type TiktokMode = (typeof TIKTOK_MODES)[number];
export const BAD_TIKTOK = 'Pick "draft" or "post" for TikTok.';
export const BAD_AI = 'Pick On or Off for the AI-generated content label.';
export const LOCKED_SENT = "It's already with Zernio. Change or cancel it on zernio.com.";
export const LOCKED_POSTED = "It's already posted.";
export const MISSED = 'Its time passed before it could be sent (was the app closed?). Pick a new time.';
export const DRAFTS_CHANGED = 'A draft in that list changed or is gone, so nothing was queued.';
export const TIKTOK_UNCHOSEN = 'Choose Post or Save as draft for TikTok first, so nothing was queued.';
export const NONE_CONNECTED = 'No {name} account is connected in Zernio. Connect one at zernio.com.';
export const BAD_CAPTION = 'Write a caption of 1 to {max} characters.';
export const YT_TITLE_MAX = 100;
export const LONG_YT_TITLE = `The YouTube title (first line) is at most ${YT_TITLE_MAX} characters.`;
export const NO_ANGLES = "YouTube doesn't allow < or > in the description.";
export const SENDING = "It's being sent to Zernio right now. Try again in a minute.";
export const ALREADY_PLANNED = '{part} is already planned or sent to {platforms}, or marked posted there. Remove that post or the mark first, or wait until it is done.';

export const FULL_TITLE = 'Full video';
export type StoredState = 'draft' | 'queued' | 'sent' | 'failed';
export interface StoredPost {
  id: string;
  videoId: string;
  ep: string;
  at: string;
  platforms: Platform[];
  tiktok: TiktokMode | null;
  ai?: boolean;
  ytNoMusic?: boolean;
  ytShort?: boolean;
  ytLong?: boolean;
  fbDraft?: boolean; // Facebook keeps the post as a draft in Publishing Tools instead of publishing it
  ytDraft?: boolean;
  ytFirst?: boolean;
  caption: string;
  captions?: Partial<Record<Platform, string>>;
  speed: string;
  immediate?: true;
  state: StoredState;
  accounts: string[];
  error: string | null;
  createdAt: string;
}

export type ShownState = 'draft' | 'hold' | 'sending' | 'scheduled' | 'posted' | 'failed';
export interface PostResultView {
  platform: Platform;
  username: string;
  status: string;
  url: string | null;
  error: string | null;
  draft: boolean;
}
export interface ShownPost {
  id: string;
  videoId: string;
  ep: string;
  title: string;
  partTitle: string;
  sourceUrl: string | null;
  at: string;
  platforms: Platform[];
  tiktok: TiktokMode | null;
  ai: boolean;
  ytShort: boolean;
  ytLong: boolean;
  ytNoMusic: boolean;
  fbDraft: boolean;
  ytDraft: boolean;
  shortFailed: boolean; // YouTube failed because its Short could not be cut: the page offers the first 3 minutes
  caption: string;
  captions: Partial<Record<Platform, string>>;
  speed: string;
  state: ShownState;
  holdUntil: string | null;
  error: string | null;
  results: PostResultView[];
  removedWithVideo: boolean;
  uploaded: number | null;
  onePart: boolean;
  whole?: boolean;
  immediate: boolean;
}

export interface PartView {
  videoId: string;
  ep: string;
  title: string;
  partTitle: string;
  durationSec: number;
  wide?: true;
  ready: boolean;
  whole: boolean;
  posted?: string;
  sent: Platform[];
  marked: Platform[];
  coverAt?: string; // Its numbered cover, when the movie has one (the page shows it instead of the movie's picture)
}

const wideCache = new Map<string, boolean>();
async function isWide(file: string): Promise<boolean> {
  const key = `${file}|${fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs}`;
  if (!wideCache.has(key)) wideCache.set(key, await probeSize(file).then((s) => s.width > s.height, () => false));
  return wideCache.get(key)!;
}

// The full video's YouTube text from Post now's box: "<title>\n<description>". Plain Errors (400), with the words the
// page has always shown; Thai is refused by posting.start itself. (The schedule's own checks are checkedCaption
// below.)
export function checkedYoutubeText(v: unknown): PostText {
  const c = typeof v === 'string' ? v.trim() : '';
  const title = titleLine(c);
  const description = c.slice(c.indexOf('\n') + 1).trim();
  if (!title || !c.includes('\n') || !description) throw new Error('The YouTube text needs the title on its first line and the description under it.');
  if (refusesAngles('youtube', c)) throw new Error("YouTube doesn't allow < or > in the title or description.");
  if (title.length > YT_TITLE_MAX || description.length > CAPTION_MAX.youtube) throw new Error(`The YouTube title is at most 100 characters and the description at most ${CAPTION_MAX.youtube.toLocaleString('en')}.`);
  return { title, caption: description };
}

export class NotPlannable extends Error {
  readonly status = 409;
}
export class BadPlan extends Error {
  readonly status = 422;
}

// What a part is now: ready to send, still being made (wait), or never going to finish (`bad` names why). full: the
// part is the whole movie. youtube: YouTube may take it (the whole movie, a one-part movie, or a Short).
type Readiness = { ready: true; bad?: undefined; title: string; partTitle: string; sourceUrl: string | null; full: boolean; youtube: boolean } | { ready: false; bad?: string; title: string; partTitle: string; sourceUrl: string | null; full: boolean; youtube: boolean };
const plainTitle = (r: Readiness) => (r.full ? `[FULL] ${r.title}` : `${r.title} · ${r.partTitle}`);

export const textFor = (p: Pick<StoredPost, 'caption' | 'captions'>, platform: Platform): string => p.captions?.[platform] ?? p.caption;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const ISO_ZONED = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export interface ScheduleDeps {
  jobsDir?: string;
  zernio: Zernio;
  posting: Posting;
  captions?: Captions;
  now?: () => Date;
}

export function makeSchedule(deps: ScheduleDeps) {
  const jobsDir = deps.jobsDir ?? JOBS_DIR;
  const { zernio, posting } = deps;
  const now = deps.now ?? (() => new Date());
  const file = path.join(jobsDir, 'schedule.json');
  let lock: Promise<unknown> = Promise.resolve();
  let sending = false;
  const inFlight = new Set<string>();

  function locked<T>(fn: () => Promise<T>): Promise<T> {
    const next = lock.catch(() => undefined).then(fn);
    lock = next;
    return next;
  }

  async function load(): Promise<StoredPost[]> {
    const raw = await readJson(file); // A torn file is refused, never read as an empty plan that the next save would write over
    return Array.isArray(raw) ? (raw.filter((p) => typeof p === 'object' && p !== null && typeof p.id === 'string') as StoredPost[]) : [];
  }
  const save = (posts: StoredPost[]) => writeJsonAtomic(file, posts);

  async function readiness(videoId: string, ep: string): Promise<Readiness> {
    const p = await readProgress(videoId, jobsDir).catch(() => null);
    if (ep === FULL) {
      const parts = (p?.episodes ?? []).filter((x) => x.status !== 'cancelled');
      const names = { title: p?.title ?? 'Deleted movie', partTitle: FULL_TITLE, sourceUrl: p?.url ?? null, full: true, youtube: true };
      if (!p) return { ready: false, bad: 'deleted', ...names };
      return parts.length > 0 && parts.every((x) => x.status === 'done') ? { ready: true, ...names } : { ready: false, ...names };
    }
    const e = p?.episodes.find((x) => x.id === ep);
    const names = { title: p?.title ?? 'Deleted movie', partTitle: e?.title ?? `Part ${Number(ep.slice(2))}`, sourceUrl: p?.url ?? null, full: isFull(p), youtube: takesYoutube(p, ep) };
    if (!p || !e) return { ready: false, bad: 'deleted', ...names };
    if (e.status === 'cancelled') return { ready: false, bad: 'cancelled', ...names };
    if (e.status === 'done' && fs.existsSync(partVideo(videoId, ep, jobsDir))) return { ready: true, ...names };
    return { ready: false, ...names };
  }

  function checkedTime(at: unknown): string {
    const m = typeof at === 'string' ? ISO_ZONED.exec(at) : null;
    if (!m) throw new BadPlan(NO_ZONE);
    const iso = m[1]! + (m[2] === 'Z' ? '+00:00' : m[2]!);
    const t = Date.parse(iso);
    if (Number.isNaN(t)) throw new BadPlan(NO_ZONE);
    if (t - now().getTime() < SEND_SOON_MS) throw new BadPlan(PAST);
    if (t > now().getTime() + PLAN_DAYS * DAY_MS) throw new BadPlan(TOO_FAR);
    return iso;
  }
  // A part never goes to YouTube; the full video goes to YouTube and nowhere else. except a movie in one part, whose
  // part IS the full video: it may go to YouTube as well.
  function checkedPlatforms(v: unknown, ep: string, onePart = false): Platform[] {
    if (!Array.isArray(v) || v.some((p) => !PLATFORMS.includes(p as Platform))) throw new BadPlan(BAD_PLATFORM);
    return PLATFORMS.filter((p) => mayGoTo(p, ep, onePart) && v.includes(p));
  }
  function checkedTiktok(v: unknown): TiktokMode {
    if (!TIKTOK_MODES.includes(v as TiktokMode)) throw new BadPlan(BAD_TIKTOK);
    return v as TiktokMode;
  }
  function checkedAi(v: unknown): boolean {
    if (typeof v !== 'boolean') throw new BadPlan(BAD_AI);
    return v;
  }
  function checkedCaption(v: unknown, platform: Platform): string {
    const max = CAPTION_MAX[platform];
    const c = typeof v === 'string' ? v.trim() : '';
    if (!c || c.length > max) throw new BadPlan(`${PLATFORM_NAMES[platform]}: ${BAD_CAPTION.replace('{max}', max.toLocaleString('en'))}`);
    if (refusesAngles(platform, c)) throw new BadPlan(NO_ANGLES);
    if (THAI.test(c)) throw new BadPlan(`${PLATFORM_NAMES[platform]}: ${HAS_THAI}`); // The user's rule: never Thai in a post
    return c;
  }
  // Each platform's text. `given` (one text per platform, from the page) is merged over `base`; `one` (a single text,
  // as before is the text of every ticked platform. Every ticked platform needs a good text, and any other text kept
  // must be good too, so ticking it later can't let a bad one through. `caption` is the first ticked platform's text
  // (a draft with none ticked yet: the single text, or the first one kept).
  function checkedTexts(given: unknown, one: unknown, base: Partial<Record<Platform, string>>, platforms: Platform[]): Pick<StoredPost, 'caption' | 'captions'> {
    let captions: Partial<Record<Platform, string>> = { ...base };
    if (given !== undefined) {
      if (!isObj(given)) throw new BadPlan(BAD_CAPTION.replace('{max}', CAPTION_MAX.tiktok.toLocaleString('en')));
      for (const pl of PLATFORMS) if (given[pl] !== undefined) captions[pl] = typeof given[pl] === 'string' ? given[pl].trim() : '';
    } else if (one !== undefined) {
      captions = Object.fromEntries(platforms.map((pl) => [pl, one]));
      if (!platforms.length) return { caption: checkedCaption(one, 'tiktok'), captions };
    }
    for (const pl of PLATFORMS) if (platforms.includes(pl) || captions[pl] !== undefined) captions[pl] = checkedCaption(captions[pl], pl);
    if (platforms.includes('youtube') && titleLine(captions.youtube!).length > YT_TITLE_MAX) throw new BadPlan(`${PLATFORM_NAMES.youtube}: ${LONG_YT_TITLE}`);
    const first = platforms[0] ?? PLATFORMS.find((pl) => captions[pl] !== undefined);
    if (!first) throw new BadPlan(BAD_CAPTION.replace('{max}', CAPTION_MAX.tiktok.toLocaleString('en')));
    return { caption: captions[first]!, captions };
  }
  function checkedSpeed(v: unknown): string {
    const speed = v === '1' ? '1' : typeof v === 'string' ? parseSpeed(v) : null;
    if (!speed) throw new BadPlan('Pick a posting speed from 0.50× to 2.00×.');
    return speed;
  }

  const at = (p: StoredPost) => Date.parse(p.at);
  const far = (t: number, n: number) => t - n > DAYS_AHEAD * DAY_MS;
  const unsent = (p: StoredPost, n: number) => p.state === 'draft' || (p.state === 'queued' && far(at(p), n));

  async function sentState(p: StoredPost): Promise<[ShownState, string | null, PostResultView[], string | null]> {
    const entries = new Map((await posting.view(p.videoId, p.ep)).map((e) => [e.accountId, e]));
    // Zernio's time, when every account's post agrees on one other than ours: it was moved on zernio.com. ponytail:
    // posts moved to different times per account keep our time; show each one's if that happens.
    const times = new Set(p.accounts.map((a) => entries.get(a)?.scheduledFor).filter((s): s is string => !!s));
    const moved = times.size === 1 && Date.parse([...times][0]!) !== at(p) ? zoned(new Date([...times][0]!)) : null;
    const results = p.accounts.flatMap((a) => {
      const e = entries.get(a);
      return e ? [{ platform: e.platform, username: e.username, status: e.status, url: e.url, error: e.error, draft: e.draft }] : [];
    });
    const failed = results.find((r) => r.status === 'failed');
    if (failed) return ['failed', failed.error, results, moved];
    if (results.length && results.every((r) => r.status === 'posted')) return ['posted', null, results, moved];
    return ['scheduled', null, results, moved];
  }

  async function accountsOf(p: StoredPost): Promise<{ live: { id: string; platform: Platform }[]; free: { id: string; platform: Platform | null }[] }> {
    const entries = new Map((await posting.view(p.videoId, p.ep)).map((e) => [e.accountId, e]));
    const live: { id: string; platform: Platform }[] = [];
    const free: { id: string; platform: Platform | null }[] = [];
    for (const a of p.accounts) {
      const e = entries.get(a);
      if (e && e.status !== 'failed') live.push({ id: a, platform: e.platform });
      else free.push({ id: a, platform: e?.platform ?? null });
    }
    return { live, free };
  }
  async function doneOn(videoId: string, ep: string): Promise<Set<Platform>> {
    const entries = await posting.entries(videoId, ep);
    const failed = new Set(entries.filter((e) => e.status === 'failed').map((e) => e.platform));
    const done = new Set(entries.filter((e) => e.status !== 'failed' && !failed.has(e.platform)).map((e) => e.platform));
    if (ep !== FULL && (await onePart(videoId)) && (await doneOn(videoId, FULL)).has('youtube')) done.add('youtube');
    return done;
  }
  const onePart = async (videoId: string) => isFull(await readProgress(videoId, jobsDir).catch(() => null));
  const markedOn = async (videoId: string, ep: string): Promise<Platform[]> =>
    [...new Set([...readMarked(videoId, ep, jobsDir), ...(ep !== FULL && (await onePart(videoId)) ? readMarked(videoId, FULL, jobsDir) : [])])];
  async function heldFor(videoId: string, ep: string, others: StoredPost[]): Promise<Set<Platform>> {
    const held = await doneOn(videoId, ep);
    for (const pl of await markedOn(videoId, ep)) held.add(pl); // Posted outside the app: never a second time
    for (const x of others) if (x.videoId === videoId && x.ep === ep && x.state === 'queued') for (const pl of x.platforms) held.add(pl);
    return held;
  }
  // One part to one platform is one post. Refuses d if it takes a platform the part is done on, one a queued post of
  // it has, or one in `also` (drafts accepted earlier in this Schedule press). Then each sent post of the part that
  // shares a platform with d and failed on some accounts is replaced by d: split first (splitLive), so the accounts
  // Zernio has stay on the board, then dropped from `posts`. add and confirm both call it inside the locked write
  // that saves `posts`, so a draft whose platforms were ticked later replaces the same way.
  async function claim(posts: StoredPost[], d: { videoId: string; ep: string; platforms: Platform[] }, also: Platform[] = []): Promise<void> {
    const held = await heldFor(d.videoId, d.ep, posts);
    for (const pl of also) held.add(pl);
    const c = d.platforms.filter((pl) => held.has(pl));
    if (c.length) throw new NotPlannable(alreadyPlanned(await readiness(d.videoId, d.ep), c));
    for (const x of [...posts]) {
      if (x.videoId !== d.videoId || x.ep !== d.ep || x.state !== 'sent' || !x.platforms.some((pl) => d.platforms.includes(pl))) continue;
      const { live, free } = await accountsOf(x);
      if (!free.length) continue;
      if (live.length) splitLive(posts, x, live, free);
      posts.splice(posts.indexOf(x), 1);
    }
  }
  const alreadyPlanned = (r: Readiness, platforms: Platform[]) =>
    ALREADY_PLANNED.replace('{part}', plainTitle(r)).replace('{platforms}', platforms.map((pl) => PLATFORM_NAMES[pl]).join(', '));

  async function shown(p: StoredPost, n: number): Promise<ShownPost> {
    let state: ShownState = p.state === 'queued' ? (far(at(p), n) ? 'hold' : 'sending') : p.state === 'sent' ? 'scheduled' : p.state;
    let error = p.error;
    let results: PostResultView[] = [];
    let moved: string | null = null;
    if (p.state === 'sent') [state, error, results, moved] = await sentState(p);
    const r = await readiness(p.videoId, p.ep);
    return {
      id: p.id, videoId: p.videoId, ep: p.ep, title: r.title, partTitle: r.partTitle, sourceUrl: r.sourceUrl, at: moved ?? p.at, platforms: p.platforms, tiktok: p.tiktok, ai: p.ai !== false, ytShort: p.ytShort === true, ytLong: p.ytLong === true, ytNoMusic: p.ytNoMusic === true, fbDraft: p.fbDraft === true, ytDraft: p.ytDraft === true, shortFailed: !p.ytFirst && [error, ...results.map((x) => x.error)].some((e) => e?.startsWith(SHORT_FAILED)), caption: p.caption,
      captions: Object.fromEntries([...new Set([...platformsOf(p.ep, r.youtube), ...p.platforms])].map((pl) => [pl, textFor(p, pl)])), speed: p.speed ?? '1',
      state, holdUntil: state === 'hold' ? new Date(at(p) - DAYS_AHEAD * DAY_MS).toISOString() : null, error, results, removedWithVideo: unsent(p, n), uploaded: posting.uploaded(p.videoId, p.ep), onePart: r.youtube && p.ep !== FULL, whole: r.full && p.ep !== FULL, immediate: p.immediate === true,
    };
  }

  function splitLive(posts: StoredPost[], p: StoredPost, live: { id: string; platform: Platform }[], free: { id: string; platform: Platform | null }[]): Platform[] {
    const held = [...new Set(live.map((a) => a.platform))];
    posts.push({ ...p, id: randomBytes(4).toString('hex'), accounts: live.map((a) => a.id), platforms: held });
    p.accounts = free.map((f) => f.id);
    p.platforms = p.platforms.filter((pl) => !held.includes(pl) || free.some((f) => f.platform === pl));
    return held.filter((pl) => !p.platforms.includes(pl));
  }

  // A post that went to Zernio stays as it is: the app can't change a Zernio post. One that failed there is live
  // nowhere, so it can be moved and sent again. One that failed on some accounts only is split (splitLive), so only
  // the failed accounts are moved or removed. Called inside the locked write that saves `posts`. Returns the
  // platforms the split left wholly with the live piece (none when there was no split).
  async function unlocked(posts: StoredPost[], p: StoredPost): Promise<Platform[]> {
    if (inFlight.has(p.id)) throw new NotPlannable(SENDING);
    if (p.state !== 'sent') return [];
    const { live, free } = await accountsOf(p);
    if (!live.length) return [];
    if (!free.length) {
      const [state] = await sentState(p);
      throw new NotPlannable(state === 'posted' ? LOCKED_POSTED : LOCKED_SENT);
    }
    return splitLive(posts, p, live, free);
  }

  const find = (posts: StoredPost[], id: unknown) => {
    const p = posts.find((x) => x.id === id);
    if (!p) throw new NotPlannable(NO_POST);
    return p;
  };

  // What a queued post becomes after one try: sent, failed, or still queued (with why). A part still being made isn't
  // a failure, just not ready yet: wait for the next pass, the same as one Zernio is still busy with.
  async function sendOne(p: StoredPost, accounts: Account[]): Promise<Partial<StoredPost>> {
    const r = await readiness(p.videoId, p.ep);
    if (!r.ready && r.bad) return { state: 'failed', error: NEVER_FINISHED.replace('{status}', r.bad) };
    if (!r.ready) return { state: 'queued', error: null };
    if (!p.immediate && at(p) - now().getTime() < SEND_SOON_MS) return { state: 'failed', error: MISSED };
    const platforms: Platform[] = p.platforms.filter((x) => mayGoTo(x, p.ep, r.youtube));
    const live = new Set((await posting.entries(p.videoId, p.ep)).filter((e) => e.status !== 'failed').map((e) => e.accountId));
    const on = accounts.filter((a) => platforms.includes(a.platform));
    const ids = on.filter((a) => !live.has(a.id)).map((a) => a.id); // Never the accounts that already have the part: they stay on their own post
    const missing = platforms.filter((pl) => !accounts.some((a) => a.platform === pl));
    // Never sent without one of its platforms, since the user would think it went there: nothing is sent.
    if (missing.length || !on.length) return { state: 'failed', error: NONE_CONNECTED.replace('{name}', PLATFORM_NAMES[missing[0] ?? (p.ep === FULL ? 'youtube' : 'facebook')]) };
    if (!ids.length) return { state: 'failed', error: ALL_POSTED };
    try {
      // Unchosen (only one queued before Schedule asked) goes as a draft: never public unasked Each platform gets its
      // own text. The video title (Facebook, YouTube) is that text's first line: "ភាគ៤ <English> | <Khmer> 🎬 …". A
      // YouTube text is "<title>\n<description>": its first line is the YouTube title (and the full video thumbnail's
      // text), the rest the description.
      const texts: Partial<Record<Platform, PostText>> = {};
      for (const pl of platforms) {
        const c = textFor(p, pl);
        texts[pl] = { title: titleLine(c) || plainTitle(r), caption: p.ep === FULL || pl === 'youtube' ? c.slice(c.indexOf('\n') + 1).trim() || c : c };
      }
      await posting.start(p.videoId, p.ep, {
        accounts: ids, at: p.immediate ? null : new Date(at(p)), tiktokDraft: p.tiktok !== 'post', text: texts, speed: p.speed ?? '1', everywhere: r.youtube,
        tiktokAi: p.ai !== false, ytShort: p.ytShort === true, ytNoMusic: p.ytNoMusic === true,
        hold: [...(p.fbDraft ? ['facebook' as const] : []), ...(p.ytDraft ? ['youtube' as const] : [])], ytFirst: p.ytFirst === true, ytLong: p.ytLong === true,
      });
    } catch (e) {
      if (e instanceof NotPostable && e.message === ALREADY) return { state: 'queued', error: null };
      if (e instanceof NotPostable) return { state: 'failed', error: e.message };
      if (e instanceof NotConfigured || e instanceof PublishError) return { state: 'queued', error: e.message };
      throw e;
    }
    return { state: 'sent', accounts: ids, error: null };
  }

  const update = (id: string, fields: Partial<StoredPost>) =>
    locked(async () => {
      const posts = await load();
      const p = posts.find((x) => x.id === id);
      if (p && p.state === 'queued') {
        Object.assign(p, fields);
        await save(posts);
      }
    });

  const api = {
    async view(): Promise<{ posts: ShownPost[]; daysAhead: number; planDays: number }> {
      const n = now().getTime();
      const stored = await load();
      let posts = await Promise.all(stored.map((p) => shown(p, n)));
      // A post the user deleted on zernio.com (posting.view leaves its entries out) leaves the schedule. A sent post
      // with no entries left, of a movie that still exists, can only mean that. Judged on the same read as its
      // results: a post sent while shown waited on Zernio had no results only because it was still queued (it was
      // being dropped while Zernio had it,
      const gone = new Set<string>();
      for (const [i, p] of stored.entries()) {
        if (p.state === 'sent' && posts[i]!.results.length === 0 && (await readiness(p.videoId, p.ep)).bad !== 'deleted') gone.add(p.id);
      }
      if (gone.size) {
        const removed = await locked(async () => {
          const cur = await load();
          const drop = new Set(cur.filter((x) => gone.has(x.id) && x.state === 'sent').map((x) => x.id));
          if (drop.size) await save(cur.filter((x) => !drop.has(x.id)));
          return drop;
        });
        posts = posts.filter((x) => !removed.has(x.id));
      }
      return { posts: posts.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), daysAhead: DAYS_AHEAD, planDays: PLAN_DAYS };
    },

    async parts(): Promise<PartView[]> {
      const jobs = (await listJobs(jobsDir)).filter((p) => !p.loaded).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const out: PartView[] = [];
      for (const p of jobs) {
        const posted = readPosted(p.videoId, jobsDir);
        const cover = coverPaths(p.videoId, jobsDir);
        const coverAt = (ep: string) => {
          const f = cover.image(ep);
          return cover.source && fs.existsSync(f) && fs.statSync(f).mtimeMs >= fs.statSync(cover.source).mtimeMs ? new Date(fs.statSync(f).mtimeMs).toISOString() : undefined;
        };
        const active = p.episodes.filter((e) => e.status !== 'cancelled');
        for (const e of active) {
          if (!(e.status === 'done' && fs.existsSync(partVideo(p.videoId, e.id, jobsDir)))) continue;
          out.push({
            videoId: p.videoId, ep: e.id, title: p.title, partTitle: e.title, durationSec: Math.max(0, e.end - e.start),
            ...((await isWide(partVideo(p.videoId, e.id, jobsDir))) ? { wide: true as const } : {}),
            ready: e.status === 'done' && fs.existsSync(partVideo(p.videoId, e.id, jobsDir)),
            whole: active.length === 1,
            ...(posted[e.id] ? { posted: posted[e.id] } : {}),
            sent: [...(await doneOn(p.videoId, e.id))], marked: await markedOn(p.videoId, e.id),
            ...(coverAt(e.id) ? { coverAt: coverAt(e.id)! } : {}),
          });
        }
        if (active.length >= 2 && active.every((e) => e.status === 'done')) {
          const onYoutube = (await posting.entries(p.videoId, FULL)).find((x) => x.platform === 'youtube' && x.status === 'posted');
          out.push({
            videoId: p.videoId, ep: FULL, title: p.title, partTitle: FULL_TITLE, durationSec: active.reduce((t, e) => t + Math.max(0, e.end - e.start), 0),
            ready: active.every((e) => e.status === 'done'),
            whole: false,
            ...(onYoutube ? { posted: onYoutube.at } : {}),
            sent: [...(await doneOn(p.videoId, FULL))], marked: readMarked(p.videoId, FULL, jobsDir),
            ...(coverAt(active[0]!.id) ? { coverAt: coverAt(active[0]!.id)! } : {}),
          });
        }
      }
      return out;
    },

    async add(b: Record<string, unknown>): Promise<ShownPost> {
      if (typeof b.videoId !== 'string' || typeof b.ep !== 'string' || !(b.ep === FULL || /^ep\d{2}$/.test(b.ep))) throw new BadPlan('need videoId and ep');
      const r = await readiness(b.videoId, b.ep).catch(() => ({ ready: false as const, bad: 'deleted', title: '', partTitle: '', full: false, youtube: false }));
      if (!r.ready) throw new NotPlannable(NOT_READY); // A part not made yet never goes on the schedule
      const platforms = checkedPlatforms(b.platforms ?? [], b.ep, r.youtube);
      let written: Partial<Record<Platform, string>> | undefined;
      if (b.caption === undefined && b.captions === undefined && deps.captions) {
        if (b.immediate !== true) checkedTime(b.at); // A bad time is refused before DeepSeek is asked anything
        const c = await deps.captions.platformCaptions(b.videoId, b.ep, r.title);
        written = c.captions;
      }
      const plain = b.caption === undefined && b.captions === undefined && !written ? plainTitle(r) : undefined;
      const { videoId, ep } = b;
      const post = await locked(async () => {
        const posts = await load();
        // One part to one platform is one post (claim): refused on a held platform; failed posts it replaces are
        // split and dropped. Checked, split and saved in one write.
        await claim(posts, { videoId, ep, platforms });
        const p: StoredPost = {
          id: randomBytes(4).toString('hex'), videoId, ep, at: b.immediate === true ? zoned(now()) : checkedTime(b.at), platforms,
          ...(b.immediate === true ? { immediate: true as const } : {}),
          tiktok: b.tiktok === undefined || b.tiktok === null ? null : checkedTiktok(b.tiktok),
          ai: b.ai === undefined ? true : checkedAi(b.ai),
          ytShort: b.ytShort === true,
          ytLong: b.ytLong === true,
          ytNoMusic: b.ytNoMusic === true,
          fbDraft: b.fbDraft === true,
          ytDraft: b.ytDraft === true,
          ...checkedTexts(b.captions ?? written, b.caption ?? plain, {}, platforms),
          speed: checkedSpeed(b.speed ?? '1'),
          state: 'draft', accounts: [], error: null, createdAt: now().toISOString(),
        };
        await save([...posts, p]);
        return p;
      });
      return shown(post, now().getTime());
    },

    // Move a post, change its platforms, TikTok mode or caption. A queued or failed post goes back to draft, so
    // nothing is sent until Schedule is pressed again; one Zernio has can't be changed here.
    async change(b: Record<string, unknown>): Promise<ShownPost> {
      const post = await locked(async () => {
        const posts = await load();
        const p = find(posts, b.id);
        const left = await unlocked(posts, p);
        if (b.at !== undefined) {
          p.at = checkedTime(b.at);
          delete p.immediate;
        }
        if (b.platforms !== undefined) {
          const asked = checkedPlatforms(b.platforms, p.ep, (await readiness(p.videoId, p.ep)).youtube);
          p.platforms = asked.filter((pl) => !left.includes(pl));
          if (asked.length && !p.platforms.length) throw new NotPlannable(alreadyPlanned(await readiness(p.videoId, p.ep), left));
        }
        if (b.tiktok !== undefined) p.tiktok = b.tiktok === null ? null : checkedTiktok(b.tiktok);
        if (b.ai !== undefined) p.ai = checkedAi(b.ai);
        if (b.ytShort !== undefined) p.ytShort = b.ytShort === true;
        if (b.ytLong !== undefined) p.ytLong = b.ytLong === true;
        if (b.ytNoMusic !== undefined) p.ytNoMusic = b.ytNoMusic === true;
        if (b.fbDraft !== undefined) p.fbDraft = b.fbDraft === true;
        if (b.ytDraft !== undefined) p.ytDraft = b.ytDraft === true;
        if (b.ytFirst !== undefined) p.ytFirst = b.ytFirst === true;
        if (p.ytFirst && at(p) - now().getTime() < SEND_SOON_MS) p.immediate = true;
        if (b.speed !== undefined) p.speed = checkedSpeed(b.speed);
        Object.assign(p, checkedTexts(b.captions, b.caption, { ...Object.fromEntries(p.platforms.map((pl) => [pl, p.caption])), ...p.captions }, p.platforms));
        Object.assign(p, { state: 'draft', error: null, accounts: [] });
        await save(posts);
        return p;
      });
      return shown(post, now().getTime());
    },

    async remove(b: Record<string, unknown>): Promise<void> {
      await locked(async () => {
        const posts = await load();
        await unlocked(posts, find(posts, b.id));
        await save(posts.filter((p) => p.id !== b.id));
      });
    },

    // Schedule pressed and confirmed: the drafts with a platform are queued, and those within Zernio's 7 days are
    // sent now. With `only` (post ids), exactly those are queued; if one of them is no longer a draft with a
    // platform, nothing at all is queued. Without `only`, a draft whose time has passed fails on its own (STALE) and
    // the rest are queued. A TikTok post nobody chose Post or Save as draft for takes `tiktok` (the question the
    // Schedule bar asks); without it nothing is queued, so TikTok never gets a post or a draft it wasn't asked for.
    // Returns how many were queued.
    async confirm(b: Record<string, unknown>): Promise<number> {
      const only = Array.isArray(b.only) ? new Set(b.only.filter((x): x is string => typeof x === 'string')) : null;
      const mode = b.tiktok === undefined || b.tiktok === null ? null : checkedTiktok(b.tiktok);
      const count = await locked(async () => {
        const posts = await load();
        let ready = posts.filter((p) => p.state === 'draft' && p.platforms.length);
        if (only) {
          ready = ready.filter((p) => only.has(p.id));
          if (ready.length !== only.size) throw new NotPlannable(DRAFTS_CHANGED);
        } else {
          // A draft whose time passed before Schedule was pressed (planned yesterday, never scheduled) can't go out,
          // but it never stops the others: it fails on its own, naming its movie, and goes back to draft when its
          // time is changed.
          const n0 = now().getTime();
          for (const d of ready) if (!d.immediate && at(d) - n0 < SEND_SOON_MS) Object.assign(d, { state: 'failed', error: STALE.replace('{movie}', plainTitle(await readiness(d.videoId, d.ep))) });
          ready = ready.filter((p) => p.state === 'draft');
        }
        // One part to one platform is one post: every post goes through here, so here is where a second one is
        // refused. Nothing is queued if any draft takes a platform the part is done on, one a queued post of it has,
        // or one an earlier draft in this list takes; a partly failed post a draft shares a platform with is replaced
        // by it, as in add (claim). A refusal throws before the save, so the in-memory split is never written.
        const accepted: StoredPost[] = [];
        for (const d of [...ready].sort((x, y) => at(x) - at(y))) {
          if (!d.immediate && at(d) - now().getTime() < SEND_SOON_MS) throw new NotPlannable(TOO_SOON.replace('{part}', plainTitle(await readiness(d.videoId, d.ep))));
          await claim(posts, d, accepted.filter((o) => o.videoId === d.videoId && o.ep === d.ep).flatMap((o) => o.platforms));
          accepted.push(d);
        }
        const unchosen = ready.filter((p) => p.platforms.includes('tiktok') && !p.tiktok);
        if (unchosen.length && !mode) throw new NotPlannable(TIKTOK_UNCHOSEN);
        for (const p of unchosen) p.tiktok = mode;
        for (const p of ready) Object.assign(p, { state: 'queued', error: null });
        await save(posts);
        return ready.length;
      });
      await api.sendDue();
      return count;
    },

    // The movie was deleted: take its planned posts Zernio doesn't have off the schedule, since without the video
    // they could only fail. Posts Zernio has stay: deleting a movie never cancels them, that is done on zernio.com.
    // Every movie id the schedule still names, so Render again never gives a new render one of them.
    async videoIds(): Promise<string[]> {
      return [...new Set((await load()).map((p) => p.videoId))];
    },

    async dropUnsent(videoId: string): Promise<number> {
      const n = now().getTime();
      return locked(async () => {
        const posts = await load();
        const kept = posts.filter((p) => !(p.videoId === videoId && unsent(p, n)));
        if (kept.length !== posts.length) await save(kept);
        return posts.length - kept.length;
      });
    },

    // Hand each queued post Zernio can take (within 7 days) to posting.start. Called on Schedule and every
    // SEND_EVERY_MS by the sender. A part still being posted waits for the next pass; a Zernio that can't be reached
    // is asked again next pass.
    async sendDue(): Promise<void> {
      if (sending) return;
      sending = true;
      try {
        const n = now().getTime();
        const due = (await load()).filter((p) => p.state === 'queued' && at(p) - n <= DAYS_AHEAD * DAY_MS);
        if (!due.length) return;
        let accounts: Account[];
        try {
          accounts = await zernio.accounts();
        } catch (e) {
          for (const p of due) await update(p.id, { error: (e as Error).message });
          return;
        }
        // Each post is claimed under the lock, as it is now, so a post moved or removed meanwhile isn't sent as it
        // was, and while it is handed over, change and remove refuse it (unlocked).
        for (const { id } of due) {
          const cur = await locked(async () => {
            const x = (await load()).find((y) => y.id === id);
            if (!x || x.state !== 'queued') return null;
            inFlight.add(id);
            return x;
          });
          if (!cur) continue;
          try {
            let fields: Partial<StoredPost>;
            try {
              fields = await sendOne(cur, accounts);
            } catch (e) {
              fields = { error: (e as Error).message };
            }
            await update(id, fields);
          } finally {
            inFlight.delete(id);
          }
        }
      } finally {
        sending = false;
      }
    },

    startSender(): () => void {
      const t = setInterval(() => void api.sendDue().catch((e: Error) => console.error(`schedule: a send pass failed: ${e.message}`)), SEND_EVERY_MS);
      t.unref();
      return () => clearInterval(t);
    },
  };
  return api;
}

export type Schedule = ReturnType<typeof makeSchedule>;
