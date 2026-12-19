import type { MusicList } from '../api/client.js';
import type { Mood } from '../api/types.js';

export const isFreeTrack = (name: string, m: MusicList) => m.free.includes(name) || /no copyright/i.test(name);

export const trackLabel = (name: string, m: MusicList) => {
  const tags = m.moods?.[name]?.moods ?? [];
  return `${m.popular.includes(name) ? '★ ' : ''}${trackName(name)}${tags.length ? ` · ${tags.join(', ')}` : ''}`;
};
export const trackName = (name: string) => name.replace(/\.[^.]+$/, '').replace(/\s*[(\[]no copyright music[)\]]/i, '').trim();

export function musicGroups(m: MusicList): { free: string[]; copyrighted: string[] } {
  const rank = (n: string) => (m.popular.includes(n) ? m.popular.indexOf(n) : m.popular.length);
  const sorted = [...m.files].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return { free: sorted.filter((n) => isFreeTrack(n, m)), copyrighted: sorted.filter((n) => !isFreeTrack(n, m)) };
}

export const MOODS: Mood[] = ['tense', 'action', 'sad', 'romantic', 'happy', 'calm', 'mysterious'];
export function moodCounts(m: MusicList): Record<Mood, number> {
  const out = Object.fromEntries(MOODS.map((k) => [k, 0])) as Record<Mood, number>;
  for (const f of m.files) if (isFreeTrack(f, m)) for (const k of m.moods?.[f]?.moods ?? []) out[k]++;
  return out;
}
export const moodSummary = (c: Record<Mood, number>) => MOODS.map((k) => `${k} ${c[k]}`).join(' · ');
