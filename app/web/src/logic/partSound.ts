import type { Options, PartSound } from '../api/types.js';
import { clock } from './format.js';
import { trackName } from './musicGroups.js';

// The check's Sound tab. Mirrors app/src/render/options.ts partAudio / checkPartSound (the server checks again).
type Audio = Options['audio'];
export type PartMusic = { file: string; volume: number } | { auto: true; volume: number } | null;

export interface Effective {
  background: number;
  music: PartMusic;
  loop: boolean;
}

export function effective(movie: Audio, part: PartSound | null): Effective {
  const m = part?.music;
  const made: PartMusic = movie.music ? ('auto' in movie.music ? { auto: true, volume: movie.music.volume } : { file: movie.music.file, volume: movie.music.volume }) : null;
  const music: PartMusic = !m ? made : 'auto' in m ? { auto: true, volume: m.volume } : m.file === null ? null : { file: m.file, volume: m.volume };
  return { background: part?.backgroundVolume ?? movie.backgroundVolume, music, loop: part?.loop !== false };
}

export function trimSound(movie: Audio, part: PartSound | null): PartSound | null {
  if (!part) return null;
  const s: PartSound = { ...part };
  if (s.backgroundVolume === movie.backgroundVolume) delete s.backgroundVolume;
  const made = movie.music;
  const m = s.music;
  if (m) {
    const same = 'auto' in m ? !!made && 'auto' in made && made.volume === m.volume
      : m.file === null ? !made
      : !!made && !('auto' in made) && made.file === m.file && made.volume === m.volume;
    if (same) delete s.music;
  }
  const eff = effective(movie, s).music;
  if (!eff || 'auto' in eff) delete s.loop;
  return Object.keys(s).length ? s : null;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
export const bgLabel = (v: number) => `${v.toFixed(1)}×`;

export function fromLine(movie: Audio, part: PartSound | null, partTitle: string): string {
  if (trimSound(movie, part)) return `Changed for ${partTitle} only. Other parts keep the movie settings.`;
  const bits = [movie.separateVocals ? `background ${bgLabel(movie.backgroundVolume)}` : 'no separated background'];
  const m = movie.music;
  bits.push(!m ? 'no added music' : 'auto' in m ? `AI music per scene at ${pct(m.volume)}` : `${trackName(m.file)} at ${pct(m.volume)}`);
  return `From this movie's Look & sound settings: ${bits.join(', ')}.`;
}

export function loopHint(trackSec: number, partSec: number, loop: boolean): string {
  if (!(trackSec > 0) || !(partSec > 0)) return '';
  const head = `This track is ${clock(trackSec)} long and the part is ${clock(partSec)}`;
  if (trackSec >= partSec) return `${head}: it plays once and fades out at the end.`;
  if (loop) {
    const n = Math.ceil(partSec / trackSec);
    return `${head}: it plays ${n === 2 ? 'twice' : `${n} times`}.`;
  }
  return `${head}: the last ${clock(partSec - trackSec)} has no music.`;
}

export function loopMarks(trackSec: number, partSec: number, loop: boolean): { at: number; kind: 'again' | 'end' }[] {
  if (!(trackSec > 0) || !(partSec > 0) || trackSec >= partSec) return [];
  if (!loop) return [{ at: Math.round(trackSec * 1000), kind: 'end' }];
  const out: { at: number; kind: 'again' }[] = [];
  for (let t = trackSec; t < partSec - 0.05; t += trackSec) out.push({ at: Math.round(t * 1000), kind: 'again' });
  return out;
}
