// The sites a link may come from, in one place, so the link box's placeholder, its hint and the "Which links work?"
// list never disagree. The rules themselves are the server's (src/source/sources.ts); this is what the page says about them.
import type { Tone } from './status.js';

export interface Site {
  name: string;
  shapes: string[];
  note: string;
  tone: Tone;
}

export const SITES: readonly Site[] = [
  { name: 'YouTube', shapes: ['youtube.com/watch?v=…', 'youtu.be/…', 'youtube.com/shorts/…'], note: 'Works', tone: 'success' },
  { name: 'Bilibili', shapes: ['bilibili.com/video/BV… (add ?p=2 for part 2 of a multi-part video)', 'bilibili.tv/en/video/… or bilibili.tv/en/play/…/… (one episode)'], note: '1080p: log in to Opera', tone: 'accent' },
  { name: 'Douyin', shapes: ['douyin.com/video/…', 'any douyin.com page with ?modal_id=… in the address'], note: 'Fails? open douyin.com in Opera once', tone: 'warn' },
  { name: 'TikTok', shapes: ['tiktok.com/@name/video/…'], note: 'Works', tone: 'success' },
  { name: 'Xigua', shapes: ['ixigua.com/…'], note: 'Works', tone: 'success' },
  { name: 'Youku', shapes: ['v.youku.com/v_show/id_….html'], note: 'Often paid or China-only', tone: 'muted' },
  { name: 'iQiyi', shapes: ['iqiyi.com/v_….html'], note: 'Often paid or China-only', tone: 'muted' },
  { name: 'Weibo', shapes: ['weibo.com/tv/show/…', 'weibo.com/<user>/<post>'], note: 'Works', tone: 'success' },
];

// Hongguo (红果) is a drama app, not a site: it cannot be downloaded at all.
export const NOT_A_SITE = { name: 'Hongguo (红果)', why: 'cannot be downloaded: look for the same drama on one of the sites above.' };

export const SITE_RULES: readonly string[] = [
  'Open the video in your browser and copy the address from the address bar.',
  "Short links from a phone app's Share button (b23.tv, v.douyin.com, vm.tiktok.com) do not work: open them in the browser first.",
  'One video per line. Playlists and whole channels are not read.',
  'Downloads use the cookies in Opera. Log in to Bilibili there for 1080p. If Douyin fails, open douyin.com in Opera once and try again.',
];

export const siteNames = (): string => {
  const n = SITES.map((s) => s.name);
  return `${n.slice(0, -1).join(', ')} or ${n[n.length - 1]}`;
};
