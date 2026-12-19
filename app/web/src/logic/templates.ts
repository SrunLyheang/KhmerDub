// The Look picker, as pure rules (no DOM, no fetch). The data stays two plain options (`style` and an optional
// `template`); the page shows them as one list of seven looks.
import type { Options, TemplateId } from '../api/types.js';

export type LookValue = 'classic' | 'darkBox' | TemplateId;

export interface LookTile { value: LookValue; label: string; hint: string; says: string }

export const LOOK_TILES: LookTile[] = [
  { value: 'classic', label: 'Classic', hint: 'White, dark edge', says: 'with a dark outline' },
  { value: 'darkBox', label: 'Dark box', hint: 'Hides text under it', says: 'on a dark box' },
  { value: 'pop', label: 'Bold Pop', hint: 'Yellow, TikTok style', says: 'in Bold Pop (yellow, thick dark edge)' },
  { value: 'dramaBox', label: 'Drama Box', hint: 'One soft dark box', says: 'in Drama Box (white on one soft dark box)' },
  { value: 'gold', label: 'Gold Luxe', hint: 'Gold on dark brown', says: 'in Gold Luxe (gold with a dark brown edge)' },
  { value: 'neon', label: 'Neon Glow', hint: 'Glowing blue edge', says: 'in Neon Glow (white with a glowing blue edge)' },
  { value: 'rose', label: 'Rose Romance', hint: 'Pink, white edge', says: 'in Rose Romance (pink with a white edge)' },
];

export function lookOf(sub: Pick<Options['subtitles'], 'style' | 'template'>): LookValue {
  return sub.style === 'box' ? 'darkBox' : sub.template ?? 'classic';
}

// The options after picking a look. A template needs the Outline style and the Dark box has no template (the server
// refuses both at once), so each pick sets both fields.
export function withLook(o: Options, v: LookValue): Options {
  const next = structuredClone(o);
  if (v === 'darkBox') {
    next.subtitles.style = 'box';
    delete next.subtitles.template;
  } else {
    next.subtitles.style = 'outline';
    if (v === 'classic') delete next.subtitles.template;
    else next.subtitles.template = v;
  }
  return next;
}
