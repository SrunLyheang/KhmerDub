import fs from 'node:fs';
import path from 'node:path';
import { mayGoTo, refusesAngles } from './platforms.js';
import { THAI } from '../translate/review.js';
import { JOBS_DIR, ROOT } from '../core/config.js';
import { readJson, writeJsonAtomic, writeTextAtomic } from '../core/atomic.js';
import { jobDir, readProgress } from '../core/progress.js';
import { API_URL, MODEL, NO_KEY, NO_THINKING } from './advisor.js';
import { askJson, DeepSeekError } from '../translate/deepseek.js';
import { PLATFORMS, PLATFORM_NAMES, type Platform } from './zernio.js';
import { type CaptionSettings, DEFAULT_CAPTIONS, FACEBOOK_TAGS_MAX, KHMER, render, TIKTOK_TAGS_MAX, YOUTUBE_DESCRIPTION, youtubeLayout } from './captionText.js';

// The pure caption text (template, titles, hashtags) lives in captionText.ts, shared with the page.
export { type CaptionSettings, DEFAULT_CAPTIONS, FACEBOOK_TAG, head, khmerDigits, render, titleLine, YOUTUBE_DESCRIPTION, YOUTUBE_HASHTAGS, youtubeFullText, youtubeLayout } from './captionText.js';

export const CAPTIONS_FILE = path.join(ROOT, 'app', 'captions.json');
export const BODY_MAX: Record<Platform, number> = { tiktok: 150, facebook: 600, youtube: 1200 };
const TEMPLATE_MAX = 500;
const HASHTAGS_MAX = 500;
const YOUTUBE_BODY_MAX = 4000;
const TITLE_MAX = 90;
const CONTEXT_LINES = 40;
const TIMEOUT_MS = 60_000;

export type TitleKind = 'facebook' | 'youtube';
export interface Titles {
  en: string;
  km: string;
  yt?: string;
  by: 'deepseek' | 'owner';
  at: string;
  history?: Omit<Titles, 'history' | 'options'>[];
  options?: { facebook?: { en: string; km: string }[]; youtube?: string[] };
}
const HISTORY_MAX = 10;

export function withHistory(old: Titles | null, t: Titles): Titles {
  if (!old) return t;
  const { history = [], options: _options, ...prev } = old;
  const same = prev.en === t.en && prev.km === t.km && (prev.yt ?? '') === (t.yt ?? '');
  return { ...t, history: same ? history : [prev, ...history].slice(0, HISTORY_MAX) };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fail = (message: string, status: number): never => {
  throw Object.assign(new Error(message), { status });
};

export const isFull = (p: { episodes: { status: string }[] } | null | undefined): boolean => p?.episodes.filter((e) => e.status !== 'cancelled').length === 1;

export const FULL_MIN_SEC = 12 * 60;
export function lengthSec(p: { episodes: { id: string; status: string; start: number; end: number }[] } | null | undefined, ep: string): number {
  const parts = (p?.episodes ?? []).filter((e) => e.status !== 'cancelled' && (ep === 'full' || e.id === ep));
  return parts.reduce((n, e) => n + e.end - e.start, 0);
}
export const takesYoutube = (p: { episodes: { id: string; status: string; start: number; end: number }[] } | null | undefined, ep: string): boolean => {
  return isFull(p) || !!p?.episodes.some((x) => x.id === ep);
};

export function checkSettings(b: Record<string, unknown>): CaptionSettings {
  const template = typeof b.template === 'string' ? b.template.trim() : '';
  if (!template || template.length > TEMPLATE_MAX) fail(`The caption line must be 1 to ${TEMPLATE_MAX} characters.`, 400);
  if (template.includes('\n')) fail('The caption line is one line; hashtags go in their own box.', 400);
  if (!template.includes('{part}')) fail('The caption line needs {part}, where the part number goes.', 400);
  const given = b.hashtags;
  const line = (v: unknown, name: string): string => {
    const tags = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
    if (tags.length > HASHTAGS_MAX) fail(`${name}Hashtags must be at most ${HASHTAGS_MAX} characters.`, 400);
    if (tags && tags.split(' ').some((t) => !/^#\S+$/u.test(t))) fail(`${name}Each hashtag starts with # and has no spaces, e.g. #khmer #fyp`, 400);
    if (name.startsWith('TikTok') && tags && tags.split(' ').length > TIKTOK_TAGS_MAX) fail(`${name}At most ${TIKTOK_TAGS_MAX} hashtags.`, 400);
    if (name.startsWith('Facebook') && tags && tags.split(' ').length > FACEBOOK_TAGS_MAX) fail(`${name}At most ${FACEBOOK_TAGS_MAX} hashtags.`, 400);
    return tags;
  };
  const hashtags = Object.fromEntries(
    PLATFORMS.map((p) => [p, isObj(given) ? line(given[p], `${PLATFORM_NAMES[p]}: `) : line(given, '')]),
  ) as Record<Platform, string>;
  const youtubeBody = typeof b.youtubeBody === 'string' ? b.youtubeBody.trim() : YOUTUBE_DESCRIPTION;
  if (youtubeBody.length > YOUTUBE_BODY_MAX) fail(`The YouTube description must be at most ${YOUTUBE_BODY_MAX} characters.`, 400);
  if (refusesAngles('youtube', youtubeBody)) fail("YouTube doesn't allow < or > in the description.", 400);
  return { template, hashtags, youtubeBody };
}

export function checkTitles(b: Record<string, unknown>, by: Titles['by'], now: Date): Titles {
  const en = typeof b.en === 'string' ? b.en.replace(/\s+/g, ' ').trim() : '';
  const km = typeof b.km === 'string' ? b.km.replace(/\s+/g, ' ').trim() : '';
  if ((!en && by !== 'owner') || en.length > TITLE_MAX || !km || km.length > TITLE_MAX) fail(by === 'owner' ? `The Khmer title must be 1 to ${TITLE_MAX} characters (English at most ${TITLE_MAX}).` : `Both titles must be 1 to ${TITLE_MAX} characters.`, by === 'owner' ? 400 : 502);
  const yt = typeof b.yt === 'string' ? b.yt.replace(/\s+/g, ' ').trim() : '';
  if (yt.length > TITLE_MAX) fail(`The YouTube title must be 1 to ${TITLE_MAX} characters.`, by === 'owner' ? 400 : 502);
  if (/[<>#]/.test(en + km + yt)) fail('Titles may not contain <, > or #.', by === 'owner' ? 400 : 502);
  if (THAI.test(en + km + yt)) fail('Titles may not contain Thai or Chinese letters: write them in Khmer.', by === 'owner' ? 400 : 502);
  return { en, km, ...(yt && { yt }), by, at: now.toISOString() };
}

export function storyLines(srt: string, max = CONTEXT_LINES): string[] {
  return srt
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^\d+$/.test(l) && !/-->/.test(l))
    .slice(0, max);
}

export const sourceTags = (text: string): string[] => [...new Set(text.match(/#[^\s#<>]+/gu) ?? [])].filter((t) => !/^#\d+$/.test(t));
export const isHashtagTitle = (title: string): boolean => sourceTags(title).length >= 2 || /^TikTok video #\d+$/.test(title.trim());

const originalFile = (videoId: string, jobsDir = JOBS_DIR) => path.join(jobDir(videoId, jobsDir), 'original-title.txt');
export const readOriginalTitle = (videoId: string, jobsDir?: string): string => {
  try {
    return fs.readFileSync(originalFile(videoId, jobsDir), 'utf8').trim();
  } catch {
    return '';
  }
};
export async function saveOriginalTitle(videoId: string, title: unknown, jobsDir?: string): Promise<string> {
  if (typeof title !== 'string') throw new Error('need title');
  const t = title.replace(/\s+/g, ' ').trim();
  if (t.length > 200) throw new Error('The original title is at most 200 characters.');
  await writeTextAtomic(originalFile(videoId, jobsDir), t);
  return t;
}
export const originalLine = (original: string) => (original ? `Original title of the film (found by the owner; trust it for the story and names, never copy it): ${original}` : '');

// Titles came out with the man and woman swapped. The lines come from speech recognition (他 and 她 sound the same) and
// Khmer pronouns hide gender. so never name anyone by gender at all.
const GENDER_NOTE =
  'Never name a character by gender: the lines come from speech recognition and translation, which often swap man and woman, so any gender word may be wrong. No he/she/his/her, man/woman, boy/girl, husband/wife, son/daughter, mother/father, and in Khmer no នាង, ប្រុស, ស្រី, ប្តី, ប្រពន្ធ, ម្តាយ, ឪពុក, កូនប្រសា. Name them by their place in the story instead (the poor driver, the boss, the one everyone looked down on, the rich family, the in-laws: អ្នកបើកឡាន, ចៅហ្វាយ, អ្នកដែលគេមើលងាយ, គ្រួសារអ្នកមាន, គ្រួសារក្មេក), or leave the subject out.';

const PLAIN_KHMER =
  'Natural Khmer: write it from the Khmer lines, not from the English title, the way a Khmer speaker would really write it, never like a translation. Formal words are fine when they sound natural. Name who it is about and one thing that happens to them; one event, two at most, never three chained together. No vague filler like "a secret changes everything". Examples of the sound: "អ្នកបើកឡានក្រីក្រ តាមពិតជាកូនសេដ្ឋី 😱" and "៤ថ្ងៃមុនអ្នកដែលគេមើលងាយ ក្លាយជាសេដ្ឋី 🔥".';

export function titlePrompt(movieTitle: string, lines: string[], original = ''): { system: string; user: string } {
  const tags = isHashtagTitle(movieTitle) ? sourceTags(movieTitle) : [];
  return {
    system: [
      'You name Chinese short dramas (AI-made films) dubbed into Khmer, for Facebook, TikTok and YouTube in Cambodia.',
      'Write three different title options for the whole movie, each with its own hook (who, and what they hide or lose or win). Answer only with one JSON object: {"options":[{"en":"…","km":"…"},{"en":"…","km":"…"},{"en":"…","km":"…"}]}. Everything below applies to each option.',
      'en: a short, casual English drama title that sounds like something a person would actually say, in simple everyday words, in the style of "The \\"Poor\\" Driver Was Secretly Rich" or "4 Days Before the \\"Worthless\\" One Became a Billionaire". One hook only (who, and the twist); do not cram the whole plot in. Title Case, 30 to 60 characters counting the emoji, no hashtags, no part number. End with 1 or 2 fitting emoji (e.g. 😱 💔 🔥 👑), never more.',
      'km: the same story hook written fresh in natural spoken Khmer, the way a Cambodian Facebook drama page would write it, never a word-for-word translation of the English. Replace foreign ideas Khmer viewers would not say (black card, house husband, CEO) with the plain meaning (rich, stays home, boss). Read it back: if a Khmer speaker would not say it that way, rewrite it. Keep it simple, and if the English title puts a word in quotes (like \'Crazy\'), put the same word in the same quote marks in Khmer, 20 to 45 characters counting the emoji (short and natural, like a friend telling you about it: the whole Facebook post must stay under 100), no hashtags, no part number. Use the same 1 or 2 emoji at the end.',
      'Never invent plot points that the lines below do not support. Never use < or >.',
      PLAIN_KHMER,
      GENDER_NOTE,
      'The title must come from the story in the lines, never from the uploader\'s hashtags or platform words (tiktok, fyp, review, short drama). Pick the strongest hook in the lines: who, and what they hide or lose or win.',
    ].join('\n'),
    user: [...(original ? [originalLine(original)] : []), tags.length ? `Saved title: none. The uploader left only hashtags (${tags.join(' ')}); use them at most as a hint to the genre, never copy them.` : `Saved title: ${movieTitle}`, '', 'First lines of Part 1 (Khmer translation):', lines.length ? lines.join('\n') : '(none yet)'].join('\n'),
  };
}

// YouTube gets its own title, written by its own prompt and button (the Facebook one is titlePrompt): telling a piece
// of the story so viewers wonder what happens next, never a question. all titles and captions shorter and more
// natural (shorter lengths, one hook, no packed details).
export function youtubeTitlePrompt(movieTitle: string, lines: string[], km: string, original = ''): { system: string; user: string } {
  const { user } = titlePrompt(movieTitle, lines, original);
  return {
    system: [
      'You name Chinese short dramas (AI-made films) dubbed into Khmer, for YouTube in Cambodia.',
      'Write three different YouTube title options for the whole movie, each telling another piece of the story. Answer only with one JSON object: {"options":["…","…","…"]}. Everything below applies to each option.',
      'yt: natural spoken Khmer, the way Cambodia\'s drama-recap channels write it, never a word-for-word translation. Tell one piece of the story with one concrete detail from the lines (who they are, what was done to them, or the twist coming), so viewers wonder what happens next. Keep it natural and easy to say out loud, not packed with details.',
      'A statement that tells the story, never a question and no question mark. Replace foreign ideas Khmer viewers would not say (black card, house husband, CEO) with the plain meaning (rich, stays home, boss). 35 to 65 characters counting the emoji, no hashtags, no part number. End with 1 or 2 fitting emoji (e.g. 😱 💔 🔥 👑).',
      'Never invent plot points that the lines below do not support. Never use < or >. Never use Thai or Chinese letters.',
      PLAIN_KHMER,
      GENDER_NOTE,
    ].join('\n'),
    user: km ? `The short Khmer title (for Facebook, do not copy it): ${km}\n${user}` : user,
  };
}

export const platformsOf = (ep: string, onePart: boolean): Platform[] => PLATFORMS.filter((p) => mayGoTo(p, ep, onePart));

const PLATFORM_STYLE: Record<Platform, string> = {
  tiktok: `tiktok: ONE short, natural hook line (a few words, the way people talk) that makes people stop scrolling (curiosity, a twist, a feeling), at most ${BODY_MAX.tiktok} characters, at most 2 emoji.`,
  facebook: `facebook: 1 or 2 short, natural sentences that set up this part without giving away how it ends, then one short question that makes people comment, then a few words asking them to follow for the next part. Short is better: write it the way a person posts, not an essay. At most ${BODY_MAX.facebook} characters, a few emoji at most.`,
  youtube: `youtube: a video description the way Cambodia's most viral drama-recap channels write it: open with one gripping hook line (a twist, a secret, a shock) that makes Khmer viewers click, then 1 or 2 short, natural sentences about the story so far without spoiling the end. Keep it short; no long summary. No Like/Subscribe line (the channel welcome already has it). A few fitting emoji. At most ${BODY_MAX.youtube} characters, never < or >.`,
};

export function bodiesPrompt(platforms: Platform[], titles: { en: string; km: string }, part: number | null, lines: string[]): { system: string; user: string } {
  return {
    system: [
      'You are a top viral content creator in Cambodia who posts Chinese short dramas (AI-made films) dubbed into Khmer. Use what you know works for Khmer audiences on each platform today: the words, hooks and tone that get clicks, comments and shares.',
      'Write the text that goes UNDER the post\'s first line (the first line already has the part number and the titles), one text per platform, each written for what that platform shows and rewards:',
      ...platforms.map((p) => `- ${PLATFORM_STYLE[p]}`),
      `Answer only with one JSON object: {${platforms.map((p) => `"${p}":"…"`).join(',')}}.`,
      'Write in natural Khmer (formal words are fine when they sound natural). Never Thai or Chinese letters. No English words except the English title. Never hashtags or #: they are added after. Never the part number. Never invent plot points that the lines below do not support.',
      GENDER_NOTE,
    ].join('\n'),
    user: [
      `Movie titles: ${titles.km || '(no Khmer title)'} | ${titles.en}`,
      part === null ? 'This post is the whole movie in one video.' : `This post is Part ${part}.`,
      '',
      'The first lines of this part (Khmer translation):',
      lines.length ? lines.join('\n') : '(none yet)',
    ].join('\n'),
  };
}

export const usableKhmer = (s: string): boolean => KHMER.test(s) && !THAI.test(s);

export function checkBodies(data: unknown, platforms: Platform[]): string[] {
  if (!isObj(data)) return ['Answer with one JSON object.'];
  return platforms.flatMap((p) => {
    const v = data[p];
    if (typeof v !== 'string' || !v.trim()) return [`"${p}" is missing: write its text`];
    const t = v.trim();
    const errors: string[] = [];
    if (t.length > BODY_MAX[p]) errors.push(`"${p}" is ${t.length} characters; at most ${BODY_MAX[p]}`);
    if (t.includes('#')) errors.push(`"${p}" has a # or hashtag: leave hashtags out`);
    if (THAI.test(t)) errors.push(`"${p}" has Thai or Chinese letters: write Khmer only`);
    if (!KHMER.test(t)) errors.push(`"${p}" is not in Khmer: write it in Khmer`);
    if (refusesAngles(p, t)) errors.push('"youtube" has < or >: YouTube refuses them');
    return errors;
  });
}

export function makeCaptions(deps: { jobsDir?: string; file?: string; key: () => string | undefined; fetch?: typeof fetch; now?: () => Date }) {
  const jobsDir = deps.jobsDir ?? JOBS_DIR;
  const file = deps.file ?? CAPTIONS_FILE;
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? (() => new Date());
  const titlesFile = (videoId: string) => path.join(jobDir(videoId, jobsDir), 'titles.json');
  const postTextsFile = (videoId: string) => path.join(jobDir(videoId, jobsDir), 'post-texts.json');
  type SavedTexts = Record<string, { titlesAt: string | null; captions: Partial<Record<Platform, string>> }>;
  const savedTexts = async (videoId: string): Promise<SavedTexts> => {
    const raw = await readJson(postTextsFile(videoId)).catch(() => undefined);
    return isObj(raw) ? (raw as SavedTexts) : {};
  };
  const writing = new Map<string, Promise<unknown>>();
  function queued<T>(videoId: string, f: () => Promise<T>): Promise<T> {
    const next = (writing.get(videoId) ?? Promise.resolve()).then(f);
    const mine: Promise<unknown> = next.catch(() => {}).finally(() => writing.get(videoId) === mine && writing.delete(videoId)); // Never rejects: the caller has the error
    writing.set(videoId, mine);
    return next;
  }

  async function settings(): Promise<CaptionSettings> {
    const raw = await readJson(file).catch(() => undefined);
    const cut = (v: unknown) => (typeof v === 'string' ? v.trim().split(/\s+/).slice(0, FACEBOOK_TAGS_MAX).join(' ') : v);
    const h = isObj(raw) ? raw.hashtags : undefined;
    const fixed = isObj(h) ? { ...h, facebook: cut(h.facebook) } : typeof h === 'string' ? Object.fromEntries(PLATFORMS.map((p) => [p, p === 'facebook' ? cut(h) : h])) : h;
    try {
      return isObj(raw) ? checkSettings({ ...raw, hashtags: fixed }) : DEFAULT_CAPTIONS;
    } catch {
      return DEFAULT_CAPTIONS; // A broken file means the defaults, never a broken caption
    }
  }

  async function titles(videoId: string): Promise<Titles | null> {
    const raw = await readJson(titlesFile(videoId)).catch(() => undefined);
    return isObj(raw) && typeof raw.en === 'string' && typeof raw.km === 'string' ? (raw as unknown as Titles) : null;
  }

  async function write(videoId: string, kind: TitleKind): Promise<Titles> {
    const key = deps.key();
    if (!key) fail(NO_KEY.replace('to get suggested times', 'to write the titles'), 503);
    const p = await readProgress(videoId, jobsDir);
    if (!p) fail(`no such movie: ${videoId}`, 404);
    const first = p!.episodes.find((e) => e.status === 'done');
    const srt = first ? path.join(jobDir(videoId, jobsDir), 'out', first.id, 'km.srt') : '';
    const lines = srt && fs.existsSync(srt) ? storyLines(fs.readFileSync(srt, 'utf8')) : [];
    if (!lines.length) fail('Translate a part first: the titles are written from its Khmer lines.', 409);
    const old = await titles(videoId);
    if (kind === 'youtube' && !old) fail('Write the Facebook title first: the YouTube title is written next to it.', 409);
    const { system, user } = kind === 'youtube' ? youtubeTitlePrompt(p!.title, lines, old!.km, readOriginalTitle(videoId, jobsDir)) : titlePrompt(p!.title, lines, readOriginalTitle(videoId, jobsDir));
    let r: Response;
    try {
      r = await doFetch(API_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: MODEL, thinking: NO_THINKING, temperature: 0.7, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return fail('No internet connection, or DeepSeek did not answer in 60 s.', 502);
    }
    if (r.status === 401 || r.status === 403) fail('DeepSeek refused the key. Check it in Settings → AI keys.', 502);
    if (!r.ok) fail(`DeepSeek answered ${r.status}. Try again later.`, 502);
    let content: unknown;
    try {
      const body = (await r.json()) as { choices?: { message?: { content?: string } }[] };
      content = JSON.parse(body.choices?.[0]?.message?.content ?? '');
    } catch {
      fail('DeepSeek gave titles that could not be used. Try again.', 502);
    }
    const got = isObj(content) ? content : {};
    const list = Array.isArray(got.options) ? got.options : [got];
    const usable = list.flatMap((o) => {
      try {
        if (kind === 'youtube') {
          const yt = isObj(o) ? o.yt : o;
          return typeof yt === 'string' && usableKhmer(yt) ? [checkTitles({ ...old, yt }, 'deepseek', now())] : [];
        }
        const c = isObj(o) ? checkTitles({ ...o, yt: old?.yt }, 'deepseek', now()) : null;
        return c && usableKhmer(c.km) ? [c] : [];
      } catch {
        return [];
      }
    });
    if (!usable.length) fail(kind === 'youtube' ? 'DeepSeek gave a YouTube title that could not be used. Try again.' : 'DeepSeek gave titles that could not be used. Try again.', 502);
    const t = withHistory(old, usable[0]!);
    const rest = usable.slice(1);
    const options = { ...old?.options, [kind]: kind === 'youtube' ? rest.map((x) => x.yt!) : rest.map((x) => ({ en: x.en, km: x.km })) };
    t.options = options;
    await writeJsonAtomic(titlesFile(videoId), t);
    return t;
  }

  const api = {
    settings,
    titles,
    async saveSettings(b: Record<string, unknown>): Promise<CaptionSettings> {
      const s = checkSettings(b);
      await writeJsonAtomic(file, s);
      return s;
    },
    async saveTitles(videoId: string, b: Record<string, unknown>): Promise<Titles> {
      return queued(videoId, async () => {
        const old = await titles(videoId); // Read in the queue, so an edit never overwrites one saved just before it
        const t = withHistory(old, checkTitles({ ...old, ...b }, 'owner', now()));
        if (old?.options) t.options = old.options;
        await writeJsonAtomic(titlesFile(videoId), t);
        return t;
      });
    },
    writeTitles(videoId: string, kind: TitleKind = 'facebook'): Promise<Titles> {
      return queued(videoId, () => write(videoId, kind));
    },
    // The text of every platform a part (or the full video) may go to, with no DeepSeek call the caption line from
    // the saved titles (else the movie's saved title) and that platform's hashtags (TikTok: the hashtags only).
    // "Write description" (youtubeDescription) is what asks DeepSeek for a YouTube description. A movie in one part
    // and the full video have no part number; they read [FULL] when 12 minutes or longer, unless `full` says
    // otherwise (the user's switch). `fullChoice` tells the page whether the switch applies.
    async platformCaptions(videoId: string, ep: string, movieTitle: string, full?: boolean): Promise<{ captions: Partial<Record<Platform, string>>; full: boolean; fullChoice: boolean }> {
      const s = await settings();
      const p = await readProgress(videoId, jobsDir);
      const one = ep === 'full' || isFull(p);
      const isFullPost = one && (full ?? lengthSec(p, ep) >= FULL_MIN_SEC);
      const names = (await titles(videoId)) ?? { en: movieTitle, km: '' };
      const captions: Partial<Record<Platform, string>> = {};
      for (const pl of platformsOf(ep, takesYoutube(p, ep))) captions[pl] = render(s, one ? null : Number(ep.slice(2)), names, isFullPost, pl);
      const saved = (await savedTexts(videoId))[ep];
      if (saved && saved.titlesAt === ((await titles(videoId))?.at ?? null)) {
        for (const pl of Object.keys(captions) as Platform[]) if (typeof saved.captions[pl] === 'string' && saved.captions[pl]) captions[pl] = saved.captions[pl];
      }
      return { captions, full: isFullPost, fullChoice: one };
    },
    async savePartTexts(videoId: string, ep: string, given: unknown): Promise<void> {
      if (!isObj(given)) fail('need captions', 400);
      const keep: Partial<Record<Platform, string>> = {};
      for (const pl of PLATFORMS) {
        const v = (given as Record<string, unknown>)[pl];
        if (v === undefined) continue;
        const t = typeof v === 'string' ? v.trim() : '';
        if (t.length > 5000) fail(`${PLATFORM_NAMES[pl]}: the text is too long.`, 400);
        if (THAI.test(t)) fail(`${PLATFORM_NAMES[pl]}: no Thai letters in a post.`, 400);
        if (t && refusesAngles(pl, t)) fail(`${PLATFORM_NAMES[pl]} doesn't allow < or > in the text.`, 400);
        if (t) keep[pl] = t;
      }
      await queued(videoId, async () => {
        const all = await savedTexts(videoId);
        if (Object.keys(keep).length) all[ep] = { titlesAt: (await titles(videoId))?.at ?? null, captions: keep };
        else delete all[ep];
        await writeJsonAtomic(postTextsFile(videoId), all);
      });
    },
    async youtubeDescription(videoId: string, ep: string): Promise<string> {
      const s = await settings();
      const p = await readProgress(videoId, jobsDir);
      if (!p) fail(`no such movie: ${videoId}`, 404);
      const names = (await titles(videoId)) ?? { en: p!.title, km: '' };
      const { system, user } = bodiesPrompt(['youtube'], names, ep === 'full' ? null : Number(ep.slice(2)), partLines(videoId, ep, p));
      try {
        const got = await askJson<Record<Platform, string>>(
          { key: deps.key(), fetch: doFetch, noKey: NO_KEY.replace('to get suggested times', 'to write the description') },
          [{ role: 'system', content: system }, { role: 'user', content: user }],
          (d) => checkBodies(d, ['youtube']),
          { temperature: 0.8 },
        );
        if (!got) return fail('DeepSeek could not write the description. Try again.', 502);
        return youtubeLayout(names.km || names.en, got.youtube, s.hashtags.youtube, ep === 'full' || isFull(p), s);
      } catch (e) {
        if (e instanceof DeepSeekError) fail(e.message, 502);
        throw e;
      }
    },
  };

  function partLines(videoId: string, ep: string, p: Awaited<ReturnType<typeof readProgress>>): string[] {
    const srt = (id: string) => path.join(jobDir(videoId, jobsDir), 'out', id, 'km.srt');
    const first = p?.episodes.find((e) => e.status === 'done' && fs.existsSync(srt(e.id)));
    const f = ep !== 'full' && fs.existsSync(srt(ep)) ? srt(ep) : first ? srt(first.id) : '';
    return f ? storyLines(fs.readFileSync(f, 'utf8')) : [];
  }
  return api;
}

export type Captions = ReturnType<typeof makeCaptions>;
