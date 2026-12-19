// The caption text of a post, from the user's template, the titles and the hashtags. Pure (no Node imports): the
// Settings preview (web/src/logic/captions.ts) imports this file, so the preview is exactly what gets posted.
// captions.ts (Node) keeps the files, DeepSeek and the checks.
import { stripAngles, type Platform } from './platforms.js';

const OWNER_TAGS = '#khmer #សម្រាយរឿង #រឿងai #រឿងចិននិយាយខ្មែរ #movie';
export const YOUTUBE_HASHTAGS = '#រឿងពេញ #រឿងចិននិយាយខ្មែរ #សម្រាយរឿង #khmer #movie';
const YOUTUBE_INTRO = '📌សូមស្វាគមន៍អ្នកទាំងអស់គ្នាដែលចូលមកកាន់វីដេអូរបស់ឆាណែលយើង។ សូមទស្សនាវីដេអូនេះដើម្បីដឹងច្បាស់អំពីសាច់រឿងដែលបកប្រែជាភាសាខ្មែរ។ 👍 ចុច Like · 💬 Comment · 🔔 Subscribe ដើម្បីមើលរឿងថ្មីៗរាល់ថ្ងៃ។';
const YOUTUBE_CREDIT = '✔️Disclaimer: I do not own the original videos and images used in this video. Full credit goes to the original creators.';
export const YOUTUBE_DESCRIPTION = [YOUTUBE_INTRO, '-'.repeat(60), YOUTUBE_CREDIT].join('\n\n');
export const DEFAULT_CAPTIONS: CaptionSettings = {
  template: 'ភាគ{part} {titleKm}',
  hashtags: {
    facebook: '#រឿងAI #រឿងចិននិយាយខ្មែរ #រឿងល្អមើល',
    tiktok: OWNER_TAGS,
    youtube: YOUTUBE_HASHTAGS,
  },
  youtubeBody: YOUTUBE_DESCRIPTION,
};

export const TIKTOK_TAGS_MAX = 5;

export const FACEBOOK_TAGS_MAX = 3;

const FACEBOOK_MAX = 100;

const KHMER_DIGITS = '០១២៣៤៥៦៧៨៩';

export interface CaptionSettings {
  template: string;
  hashtags: Record<Platform, string>;
  youtubeBody: string;
}

export const khmerDigits = (n: number): string => String(n).replace(/\d/g, (d) => KHMER_DIGITS[Number(d)]!);

const noTags = (t: string): string => t.replace(/#[^\s#<>]*/gu, '').replace(/\s{2,}/g, ' ').trim();

export function render(s: CaptionSettings, part: number | null, titles: { en: string; km: string; yt?: string }, full = false, platform: Platform = 'tiktok'): string {
  if (platform === 'tiktok') return s.hashtags.tiktok.split(/\s+/).filter(Boolean).slice(0, TIKTOK_TAGS_MAX).join(' ');
  // A #hashtag in the title (the uploader's, when the movie's saved title stands in) never reaches a caption: only [
  // រឿងខ្លី ] and the user's own hashtags.
  titles = { ...titles, en: noTags(titles.en), km: noTags(titles.km), yt: titles.yt && noTags(titles.yt) };
  const pick = (platform === 'youtube' && titles.yt) || titles.km || titles.en;
  const line = head(s, part, { en: s.template.includes('{titleKm}') ? '' : pick, km: pick }, full && platform !== 'facebook'); // Facebook reads [ រឿងខ្លី ] instead of [FULL]
  const have = s.hashtags[platform].split(/\s+/).filter(Boolean);
  if (platform === 'facebook') {
    let tags = have.slice(0, FACEBOOK_TAGS_MAX);
    const words = line.split(' ').filter(Boolean);
    const text = () => [[FACEBOOK_TAG, ...words].join(' '), tags.join(' ')].filter(Boolean).join('\n');
    while (text().length > FACEBOOK_MAX && tags.length) tags = tags.slice(0, -1);
    while (text().length > FACEBOOK_MAX && words.length) {
      const last = words.at(-1)!;
      const keep = [...last].slice(0, [...last].length - (text().length - FACEBOOK_MAX)).join('').replace(/\u17D2+$/u, '');
      if (KHMER.test(last) && (words.length > 1 || part === null) && keep && keep.length < last.length) words[words.length - 1] = keep;
      else words.pop();
    }
    return text();
  }
  const tags = have.join(' ');
  if (platform === 'youtube') return `${line}\n${youtubeLayout(titles.km || titles.en, '', tags, full || part === null, s)}`;
  return tags ? `${line}\n${tags}` : line;
}

export function head(s: CaptionSettings, part: number | null, titles: { en: string; km: string }, full = false): string {
  // The word holding {part} goes, with a label word just before it ("Part {part}:"), never a placeholder.
  const t = full || part === null ? s.template.replace(/(?:[^\s{}]+[ \t]+)?\S*\{part\}\S*/g, '') : s.template;
  return (full ? `[FULL] ${t}` : t)
    .replaceAll('{part}', khmerDigits(part ?? 1))
    .replaceAll('{titleEn}', titles.en)
    .replaceAll('{titleKm}', titles.km)
    .replace(/\s*\|\s*(?=🎬|\(|$)/u, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

// The first line of a caption, as a video title (Facebook, YouTube): no hashtags, no < > (YouTube refuses them).
export const titleLine = (caption: string): string => stripAngles(caption.split('\n')[0] ?? '').trim();

export const FACEBOOK_TAG = '[ រឿងខ្លី ]';
export function youtubeLayout(km: string, body: string, tags: string, whole: boolean, s: Pick<CaptionSettings, 'youtubeBody'> = DEFAULT_CAPTIONS): string {
  const top = [tags.trim(), `ចំណងជើងរឿង : ${km}${whole ? ' មួយរឿងពេញ' : ''} រឿងចិននិយាយខ្មែរ`.replace(/ {2,}/g, ' ')].filter(Boolean).join('\n');
  return [top, body.trim() || s.youtubeBody].filter(Boolean).join('\n\n');
}
export function youtubeFullText(t: { en: string; km: string; yt?: string }, s: CaptionSettings = DEFAULT_CAPTIONS): { title: string; caption: string } {
  const both = t.km && t.en ? `${t.km} | ${t.en}` : t.km || t.en;
  const title = t.yt || (both.length <= 100 ? both : t.km || t.en);
  return { title, caption: youtubeLayout(t.km || t.en, '', s.hashtags.youtube, true, s) };
}

export const KHMER = /[ក-៿]/;
