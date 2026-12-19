import type { Clip, ClipLength, Progress, TargetLanguage } from '../api/types.js';
import { clock } from './format.js';

export const CLIP_LENGTH_CHOICES: { value: ClipLength | 'hand'; label: string }[] = [
  { value: 'auto', label: 'AI picks (1–5 min)' },
  { value: '180', label: 'Up to 3 min (fits YouTube Shorts)' },
  { value: 'hand', label: 'Handmade (I pick, no AI)' },
];

export const CLIP_COUNTS = [1, 2, 3, 4, 5] as const;

export const DEFAULT_CTA: Record<TargetLanguage, string> = { km: 'មើលរឿងពេញនៅលើ YouTube', en: 'Watch the full movie on YouTube' };

export function clipLabel(c: Clip, p: Pick<Progress, 'episodes'>): string {
  const part = p.episodes.find((e) => e.id === c.ep)?.title ?? c.ep;
  return `Clip ${c.n} · ${part} · ${clock(c.end - c.start)}`;
}
