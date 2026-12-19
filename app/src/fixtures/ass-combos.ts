// Unit 62: every look buildAss is asked to produce today, so a later change can be checked against the strings the
// code made BEFORE it (ass-before-62.json). Keep the reference file frozen when changing buildAss.
import type { Cue, Look } from '../render/subtitles.js';

export const CUES: Record<'km' | 'en', Cue[]> = {
  km: [
    { startMs: 0, endMs: 2500, text: 'ខ្ញុំមិនដែលភ្លេចអ្នកទេ\nកុំយំអី' },
    { startMs: 2500, endMs: 4000, text: 'ខ្ញុំនៅទីនេះ {x} \\n ជានិច្ច។' }, // braces and a literal \n: both are cleaned
  ],
  en: [
    { startMs: 0, endMs: 2500, text: 'I never forgot you.\nDo not cry.' },
    { startMs: 2500, endMs: 4000, text: 'I am here, always.' },
  ],
};

const FRAMES = [
  { W: 1080, H: 1920, sizeH: 1920 },
  { W: 1280, H: 720, sizeH: 720 },
  { W: 1080, H: 608, sizeH: 608 }, // a 1080x1920 source cropped to its picture
] as const;
const HIDES: Array<Pick<Look, 'hide' | 'band' | 'cover' | 'glow'>> = [
  { hide: 'none' },
  { hide: 'blur', band: { top: 0.78, height: 0.12 }, glow: true },
  { hide: 'blur', band: { top: 0.78, height: 0.12 } },
  { hide: 'cover', band: { top: 0.78, height: 0.12 }, cover: 'frostedSoft' },
  { hide: 'zoom', band: { top: 0.85, height: 0.1 } },
];

export interface Combo { name: string; lang: 'km' | 'en'; W: number; H: number; sizeH: number; look: Look }

export const COMBOS: Combo[] = [];
for (const lang of ['km', 'en'] as const)
  for (const f of FRAMES)
    for (const style of ['outline', 'box'] as const)
      for (const position of ['bottom', 'top'] as const)
        for (const raised of [false, true])
          for (const h of HIDES) {
            const look: Look = { style, position, ...h, ...(raised ? { raised: true as const } : {}), ...(lang === 'en' ? { language: 'en' as const } : {}) };
            COMBOS.push({ name: `${lang} ${f.W}x${f.H} ${style} ${position} ${raised ? 'raised' : 'plain'} ${h.hide}${h.glow ? '+glow' : ''}`, lang, ...f, look });
          }
