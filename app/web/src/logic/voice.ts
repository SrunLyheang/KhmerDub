import type { PendingVoice, SavedVoice } from '../api/types.js';

export const MAX_WORDS_CHARS = 1000;

export function savedLine(s: SavedVoice, now = new Date()): string {
  const d = new Date(s.savedAt);
  const day = d.toDateString() === now.toDateString() ? 'today' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${s.seconds.toFixed(1)} s · saved ${day}`;
}

// From/To as typed: empty = the whole file. Mirrors parseCut on the server; null when fine.
export function cutError(from: string, to: string): string | null {
  const num = (t: string) => (t.trim() === '' ? undefined : Number(t));
  const f = num(from);
  const t = num(to);
  if ((f !== undefined && (!Number.isFinite(f) || f < 0)) || (t !== undefined && (!Number.isFinite(t) || t < 0))) return 'From and To are seconds: 0 or more.';
  if (f !== undefined && t !== undefined && t <= f) return 'To must be after From.';
  return null;
}

// Why Save is not possible yet (shown next to the button); null = it can save.
export function saveBlocker(pending: PendingVoice | null, words: string, mine: boolean): string | null {
  if (!pending) return 'Upload a clip first.';
  if (!words.trim()) return 'Write exactly what is said in the clip.';
  if (words.trim().length > MAX_WORDS_CHARS) return `At most ${MAX_WORDS_CHARS} characters: a short clip says far less.`;
  if (!mine) return 'Tick "This is my own voice".';
  return null;
}
