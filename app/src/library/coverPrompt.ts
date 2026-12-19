import fs from 'node:fs';
import path from 'node:path';
import { JOBS_DIR } from '../core/config.js';
import { readJson, writeJsonAtomic } from '../core/atomic.js';
import { jobDir, readProgress } from '../core/progress.js';
import { API_URL, MODEL, NO_KEY, NO_THINKING } from '../posting/advisor.js';
import { originalLine, readOriginalTitle, storyLines } from '../posting/captions.js';
import { THAI } from '../translate/review.js';

export const GEMINI_URL = 'https://gemini.google.com/app';
const TIMEOUT_MS = 60_000;
const MAX_PROMPT = 1500;

export interface GeminiPrompt {
  prompt: string;
  story?: string; // DeepSeek's English story, kept so the next prompt reuses it instead of asking again (absent in prompts saved before this)
  headline: string;
  hook?: string;
  aspect: '9:16' | '16:9' | '1:1'; // Always 16:9 now; older saved prompts may say otherwise
  style?: CoverStyle;
  kind?: 'story' | 'default';
  at: string;
}

const fail = (message: string, status: number): never => {
  throw Object.assign(new Error(message), { status });
};

// A TikTok video's saved title is only hashtags; those never reach the cover prompt. A tag is # plus letters/digits,
// not inside a word (C# stays), and ends at punctuation; chained tags (#a#b) go together.
export const noHashtags = (title: string) => title.replace(/(?<![\p{L}\p{N}_])(?:[#＃][\p{L}\p{N}_]+)+/gu, ' ').replace(/\s+/g, ' ').trim();

// The Gemini prompt is short: the story, "make it interesting", and "មួយរឿងពេញ" at the top left. DeepSeek no longer
// writes a title for the picture, only an optional short Khmer line (image AIs misspell Khmer, so Gemini copies it).
// We add a big part number top-right afterwards (covers.ts), so that corner stays empty. TikTok and Facebook show
// only the middle 3:4 of a vertical cover, so the top and bottom 12.5 % of a 9:16 picture are cut.
export const FULL_MOVIE = 'មួយរឿងពេញ';
export type CoverStyle = 'anime' | 'real';
export const isCoverStyle = (v: unknown): v is CoverStyle => v === 'anime' || v === 'real';
export const STYLE_TEXT: Record<CoverStyle, string> = {
  anime: 'Style: modern 2D Japanese anime digital art, clean line art, vibrant cel-shaded colour, expressive dramatic faces.',
  real: 'Style: photorealistic live-action cinematic still, real-looking actors, natural skin, dramatic film lighting.',
};
export const LANDSCAPE = 'Horizontal 16:9 landscape only; keep faces and the action in the lower-middle, leave room on top for the title.';
export const THUMBNAIL_PROMPT = `Task: Redesign and localize this YouTube thumbnail into Khmer for my drama/story recap channel.

Instructions:

Translate & Adapt Text: Translate the main Chinese/foreign title into natural, punchy, and viral clickbait Khmer. Keep the wording short, dramatic, and emotionally gripping.

Clean Up Clutter: Completely remove all watermarks, "Multi Sub", "Sub", "អក្សររត់", "4K", "Ultra HD", or channel badges. Keep only the main story title (and a short secondary hook/subtitle only if it enhances the design).

Typography & Styling: Render the Khmer text in a large, bold, high-contrast Khmer display font (such as Khmer OS Muol Light / Bokor / stylized heavy brush font) with strong outlines, drop shadows, or dramatic glowing/gradient accents (red, gold, or white) that match the mood and color palette of the original artwork.

Visual Preservation: Keep the characters, facial expressions, lighting, and overall composition intact while seamlessly inpainting the background behind removed badges/text and slightly enhancing sharpness and contrast for maximum YouTube click-through rate (CTR).`;
const defaultPrompt = (at: string): GeminiPrompt => ({ prompt: THUMBNAIL_PROMPT, headline: '', aspect: '16:9', kind: 'default', at });
const KHMER_LETTER = /[\u1780-\u17FF]/;
export const geminiText = (story: string, hook = '', style: CoverStyle = 'anime') =>
  `${story}\n\nMake an eye-catching YouTube thumbnail for this story, a split screen with a diagonal divider: the tragedy on one side, the twist on the other. ${STYLE_TEXT[style]} Write "${FULL_MOVIE}" in big bold letters at the top left.${hook ? ` If it helps, add the short line "${hook}".` : ''} Copy the Khmer text exactly. Keep the top right empty, add no other text. ${LANDSCAPE}`;

export const COVER_SYSTEM = [
  'Tell the story of this Chinese short drama in English, 60 to 150 words, one paragraph, from the lines below.',
  // The hook reads naturally (no forced "!"), formal is fine, and never names anyone by gender.
  'Also write "hook": one short line in Khmer script only, 3 to 7 words, taken from this story\'s own twist or stakes, so people want to click. Write it the way a Khmer speaker would really say or write it, never like a translation; formal words are fine when they sound natural. Use ! only if it fits.',
  'In the hook, never name a character by gender (the lines come from speech recognition, which often swaps man and woman): no នាង, ប្រុស, ស្រី, ប្តី, ប្រពន្ធ, ម្តាយ, ឪពុក. Name them by their place in the story instead (អ្នកបើកឡាន, ចៅហ្វាយ, អ្នកដែលគេមើលងាយ, គ្រួសារអ្នកមាន), or leave the subject out.',
  'Answer only with JSON: {"story":"…","hook":"…"}.',
  'Never name real people or celebrities. Never invent plot points the lines below do not support. Never use < or >. Never use Thai or Chinese letters.',
].join('\n');
const MAX_COVER_TEXT = 60;
export function checkHook(raw: unknown): string {
  const v = typeof raw === 'object' && raw !== null ? (raw as { hook?: unknown }).hook : undefined;
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return t.length <= MAX_COVER_TEXT && KHMER_LETTER.test(t) && !THAI.test(t) && !/[<>"]/.test(t) && !/(?!\p{Script=Khmer})\p{L}/u.test(t) ? t : '';
}

export const STORY_SYSTEM = [
  'Tell the story of this Chinese short drama in English, 60 to 150 words, one paragraph, from the lines below.',
  'Answer only with JSON: {"story":"…"}.',
  'Never name real people or celebrities. Never invent plot points the lines below do not support. Never use < or >.',
].join('\n');

const storyFile = (videoId: string, jobsDir?: string) => path.join(jobDir(videoId, jobsDir), 'story.json');
export async function readStory(videoId: string, jobsDir?: string): Promise<string | null> {
  const raw = (await readJson(storyFile(videoId, jobsDir)).catch(() => undefined)) as { story?: unknown } | undefined;
  return typeof raw?.story === 'string' && raw.story ? raw.story : null;
}
export const saveStory = (videoId: string, story: string, at: Date, jobsDir?: string) => writeJsonAtomic(storyFile(videoId, jobsDir), { story, at: at.toISOString() });

export function promptRequest(movieTitle: string, titles: { en: string; km: string } | null, lines: string[], original = '') {
  const system = COVER_SYSTEM;
  const saved = noHashtags(movieTitle);
  const user = [
    originalLine(original),
    saved ? `Saved title: ${saved}` : '',
    titles ? `English title: ${titles.en}\nKhmer title: ${titles.km}` : '',
    '',
    'First lines of Part 1 (Khmer translation):',
    lines.length ? lines.join('\n') : '(none yet)',
  ].filter((l, i) => l !== '' || i === 3).join('\n');
  return { system, user };
}

export function checkStory(raw: unknown): string {
  const o = typeof raw === 'object' && raw !== null ? (raw as { story?: unknown }) : {};
  const text = typeof o.story === 'string' ? o.story.replace(/\s+/g, ' ').trim() : '';
  if (text.length < 40 || text.length > MAX_PROMPT || /[<>]/.test(text)) fail('DeepSeek gave a prompt that could not be used. Try again.', 502);
  return text;
}

export function makeCoverPrompt(deps: { jobsDir?: string; key: () => string | undefined; fetch?: typeof fetch; now?: () => Date }) {
  const jobsDir = deps.jobsDir ?? JOBS_DIR;
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? (() => new Date());
  const file = (videoId: string) => path.join(jobDir(videoId, jobsDir), 'cover', 'gemini-prompt.json');

  return {
    async last(videoId: string): Promise<GeminiPrompt | null> {
      const raw = (await readJson(file(videoId)).catch(() => undefined)) as Partial<GeminiPrompt> | undefined;
      return raw && typeof raw.prompt === 'string' && typeof raw.at === 'string' ? ({ headline: '', ...raw } as GeminiPrompt) : null;
    },
    async current(videoId: string): Promise<GeminiPrompt> {
      const last = await this.last(videoId);
      return last?.kind === 'story' ? last : defaultPrompt(last?.at ?? '');
    },
    async useDefault(videoId: string): Promise<GeminiPrompt> {
      if (!(await readProgress(videoId, jobsDir))) return fail('No such movie.', 404);
      const out = defaultPrompt(now().toISOString());
      await writeJsonAtomic(file(videoId), out);
      return out;
    },
    async write(videoId: string, retell = false, style: CoverStyle = 'anime', keep = true): Promise<GeminiPrompt> {
      const p = await readProgress(videoId, jobsDir);
      if (!p) return fail('No such movie.', 404);
      const job = jobDir(videoId, jobsDir);
      const titles = (await readJson(path.join(job, 'titles.json')).catch(() => undefined)) as { en?: string; km?: string } | undefined;
      const t = titles?.en && titles.km ? { en: titles.en, km: titles.km } : null;
      const last = await this.last(videoId);
      const saved = retell ? undefined : (await readStory(videoId, jobsDir)) ?? last?.story;
      const key = deps.key();
      // A saved story is reused; DeepSeek is asked again only for a hook it never wrote (prompts before when there is
      // a key.
      if (saved && (last?.hook || !key)) {
        const hook = last?.hook ?? '';
        const again: GeminiPrompt = { prompt: geminiText(saved, hook, style), story: saved, headline: FULL_MOVIE, hook, aspect: '16:9', style, kind: 'story', at: now().toISOString() };
        if (keep) await writeJsonAtomic(file(videoId), again);
        return again;
      }
      if (!key) return fail(NO_KEY.replace('to get suggested times', 'to write the Gemini prompt'), 503);
      const first = p.episodes.find((e) => e.status === 'done');
      const srt = first ? path.join(job, 'out', first.id, 'km.srt') : '';
      const lines = srt && fs.existsSync(srt) ? storyLines(fs.readFileSync(srt, 'utf8')) : [];
      const { system, user } = promptRequest(p.title, t, lines, readOriginalTitle(videoId, jobsDir));
      let r: Response;
      try {
        r = await doFetch(API_URL, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: MODEL, thinking: NO_THINKING, temperature: 0.8, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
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
        fail('DeepSeek gave a prompt that could not be used. Try again.', 502);
      }
      const story = saved ?? checkStory(content);
      if (!saved) await saveStory(videoId, story, now(), jobsDir);
      const hook = checkHook(content);
      const out: GeminiPrompt = { prompt: geminiText(story, hook, style), story, headline: FULL_MOVIE, hook, aspect: '16:9', style, kind: 'story', at: now().toISOString() };
      if (keep) await writeJsonAtomic(file(videoId), out);
      return out;
    },
  };
}
