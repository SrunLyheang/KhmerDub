// Ready-made Khmer subtitle looks. Pure: no files, no ffmpeg. Colours are ASS &HAABBGGRR. A template changes colours,
// weight, edge/box and shadow only. It never touches spacing, per-letter tags or the font's shaping: Khmer clusters
// fall apart under Spacing or karaoke tags (audit 1, Part B), so there is one style per cue and the override tags sit
// in one block at the start of a line (checked by templates.test.ts).

export const TEMPLATE_IDS = ['pop', 'dramaBox', 'gold', 'neon', 'rose'] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

interface Spec {
  name: string;
  primary: string;
  outlineColour: string;
  back: string;
  bold: 0 | -1;
  borderStyle: 1 | 4;
  outline: number;
  shadow: number;
  scaleShadow: boolean;
}

const CLASSIC: Spec = { name: 'Classic', primary: '&H00FFFFFF', outlineColour: '&H00000000', back: '&H80000000', bold: 0, borderStyle: 1, outline: 0.1, shadow: 1, scaleShadow: false };

export const TEMPLATES: Record<TemplateId, Spec> = {
  pop: { name: 'Bold Pop', primary: '&H0000DDFF', outlineColour: '&H00000000', back: '&H80000000', bold: -1, borderStyle: 1, outline: 0.16, shadow: 3, scaleShadow: true },
  // BorderStyle 4 (libass 0.17+) boxes the whole cue once, filled with BackColour; OutlineColour must be fully
  // transparent or each letter gets an outline too. BorderStyle 3 would draw one box per line and the two overlap in
  // a dark seam.
  dramaBox: { name: 'Drama Box', primary: '&H00FFFFFF', outlineColour: '&HFF000000', back: '&H60000000', bold: 0, borderStyle: 4, outline: 0.28, shadow: 0, scaleShadow: true },
  gold: { name: 'Gold Luxe', primary: '&H0040C8FF', outlineColour: '&H00081830', back: '&H80000000', bold: -1, borderStyle: 1, outline: 0.12, shadow: 3, scaleShadow: true },
  neon: { name: 'Neon Glow', primary: '&H00FFFFFF', outlineColour: '&H00602000', back: '&H80000000', bold: -1, borderStyle: 1, outline: 0.06, shadow: 0, scaleShadow: true },
  rose: { name: 'Rose Romance', primary: '&H009669FF', outlineColour: '&H00FFFFFF', back: '&H80000000', bold: -1, borderStyle: 1, outline: 0.1, shadow: 0, scaleShadow: true },
};

export interface TemplateStyle { primary: string; outlineColour: string; back: string; bold: 0 | -1; borderStyle: 1 | 4; outline: number; shadow: number }

export function templateStyle(id: TemplateId | undefined, size: number): TemplateStyle {
  const t = id === undefined ? CLASSIC : TEMPLATES[id];
  return {
    primary: t.primary,
    outlineColour: t.outlineColour,
    back: t.back,
    bold: t.bold,
    borderStyle: t.borderStyle,
    outline: Math.max(2, Math.round(size * t.outline)),
    shadow: t.scaleShadow ? Math.max(t.shadow === 0 ? 0 : 1, Math.round((t.shadow * size) / 69)) : t.shadow,
  };
}

export function underLayer(id: TemplateId | undefined, size: number, outline: number): string {
  if (id === 'neon') return `\\bord${Math.round(size * 0.3)}\\3c&HFFE000&\\3a&H40&\\1a&HFF&\\blur${Math.round(size * 0.3)}`;
  if (id === 'rose') return `\\bord${outline + Math.round(size * 0.04)}\\3c&H401028&\\1a&HFF&\\shad0`;
  return '';
}
