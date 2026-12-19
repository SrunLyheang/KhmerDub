// Pure (no Node imports): the page imports it.
export const PLATFORMS = ['facebook', 'tiktok', 'youtube'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_NAMES: Record<Platform, string> = { facebook: 'Facebook', tiktok: 'TikTok', youtube: 'YouTube' };

// The full video goes to YouTube and nowhere else; a part never goes to YouTube. unless `youtubeOk` (a one-part
// movie, whose part IS the full video, or a part short enough for a Short).
export const mayGoTo = (platform: Platform, ep: string, youtubeOk: boolean): boolean =>
  ep === 'full' ? platform === 'youtube' : platform !== 'youtube' || youtubeOk;

// YouTube refuses < and > in a title or description.
export const refusesAngles = (platform: Platform, text: string): boolean => platform === 'youtube' && /[<>]/.test(text);
export const stripAngles = (text: string): string => text.replace(/[<>]/g, '');

export const CAPTION_MAX: Record<Platform, number> = { tiktok: 2200, facebook: 5000, youtube: 5000 };

export const LIMITS: Record<Platform, { maxMinutes: number | null; maxGb: number | null }> = {
  tiktok: { maxMinutes: 60, maxGb: 5 },
  facebook: { maxMinutes: null, maxGb: 5 },
  youtube: { maxMinutes: null, maxGb: null },
};
