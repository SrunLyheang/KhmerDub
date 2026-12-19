// 's rule for the translation check; it orders the list and says why a line needs a look. `cue.zh` is the source
// line, Chinese or English. Length is a character-count guess: a Khmer line runs about 1 to 6 characters per Chinese
// one, and about 0.4 to 2.5 per English one (English words are long in letters). Foreign letters are always flagged:
// the user's rule is never Thai in a translation (the server refuses it too). Same range as src/translate/review.ts THAI minus
// Chinese (its own flag): Thai, Lao, Myanmar, Indic scripts (Telugu slipped past a Thai-only check), Japanese kana,
// Korean. adds four flags (Chinese left in, Glossary term missed, Rushed, Question lost); the first rule that matches
// wins.
const FOREIGN = /[\u0900-\u109F\u3040-\u30FF\uAC00-\uD7AF]/;
// User's rule a word in English letters used more than 5 times in the part is a name (Biao-ge, Qingyan) and is fine;
// one used 5 times or fewer is an English leftover. Keep in step with src/translate/issues.ts latinNames.
const LATIN_WORDS = /[A-Za-z]{2,}/g;
export const NAME_MIN = 6;
export function latinNames(kms: string[]): Set<string> {
  const n = new Map<string, number>();
  for (const km of kms) for (const w of km.match(LATIN_WORDS) ?? []) n.set(w.toLowerCase(), (n.get(w.toLowerCase()) ?? 0) + 1);
  return new Set([...n].filter(([, c]) => c >= NAME_MIN).map(([w]) => w));
}
const latinLeftover = (km: string, names: Set<string>) => (km.match(LATIN_WORDS) ?? []).some((w) => !names.has(w.toLowerCase()));
const CJK = /[㐀-鿿]/;
const QUESTION = /[?？]/;
// Three mechanical glitches found by scanning 25k real lines. They do not need the source line.
const TIMING = /\d\d:\d\d[:,]\d\d|-->/;
const LOOP = /(.{3,}?)\1{3,}/gu;
const stuckRepeat = (km: string) => [...(km.replace(/\p{P}/gu, '') + ' ').replace(/\s+/g, ' ').matchAll(LOOP)].find((m) => new Set(m[1]!.trim()).size >= 3);
const BROKEN_KHMER = /(^|[\s\p{P}])[\u17B6-\u17D3]|\u17D2(?![\u1780-\u17A2])|([\u17B6-\u17C5])\2/u;

export type FlagReason =
  | 'Empty'
  | 'Foreign letters'
  | 'Chinese left in'
  | 'Timing pasted in'
  | 'Stuck repeat'
  | 'Broken spelling'
  | 'Repeated line'
  | 'English left in'
  | 'Glossary term missed'
  | 'Too short'
  | 'Too long'
  | 'Rushed'
  | 'Question lost';

export interface FlagInfo {
  reason: FlagReason;
  detail: string;
}

export interface FlagContext {
  glossary: [string, string][];
  typical: number | null;
  starts: number[];
  names: Set<string>;
  repeats: Set<number>;
}

type Timed = { zh: string; start?: number; end?: number };

export const RUSHED_RATIO = 2.0; // Only lines above 2x; keep in step with app/py/auto_fix.py
const MIN_WINDOW_S = 0.8;
const MIN_CLUSTERS = 6;
const MIN_LINES = 8;
const TARGET_RATIO = 1.25;

const segmenter = new Intl.Segmenter('km', { granularity: 'grapheme' });
export function clusters(text: string): number {
  let n = 0;
  for (const s of segmenter.segment(text)) if (s.segment.trim()) n++;
  return n;
}

const windowSeconds = (c: Timed): number => ((c.end ?? 0) - (c.start ?? 0)) / 1000;

function density(cue: Timed, km: string): number | null {
  const secs = windowSeconds(cue);
  const n = clusters(km);
  return secs >= MIN_WINDOW_S && n >= MIN_CLUSTERS ? n / secs : null;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

const parseGlossary = (text: string): [string, string][] =>
  text.split(/\r?\n/).map((l) => l.split('=')).filter((p) => p.length === 2 && p[0]!.trim() && p[1]!.trim()).map((p) => [p[0]!.trim(), p[1]!.trim()]);

// The transcript sometimes has the same line twice in a row, so the voice says it twice. Spaces and punctuation do
// not count. Next to each other = at most REPEAT_GAP_MS of silence between them. ponytail: a 1-letter line ("嗯", "好")
// said twice is often real, so it needs 2+ letters; tune the gap on real parts.
const REPEAT_GAP_MS = 2000;
const sayKey = (zh: string) => zh.replace(/[\s\p{P}]/gu, '');
function repeatedStarts(cues: Timed[]): Set<number> {
  const byTime = cues.filter((c) => c.start !== undefined && c.end !== undefined).sort((a, b) => a.start! - b.start!);
  const out = new Set<number>();
  byTime.forEach((c, i) => {
    const prev = byTime[i - 1];
    const k = sayKey(c.zh);
    if (prev && [...k].length >= 2 && k === sayKey(prev.zh) && c.start! - prev.end! <= REPEAT_GAP_MS) out.add(c.start!);
  });
  return out;
}

export function flagContext(cues: Timed[], kms: string[], glossaryText: string): FlagContext {
  const ds = cues.map((c, i) => density(c, kms[i] ?? '')).filter((d): d is number => d !== null);
  const starts = cues.map((c) => c.start ?? 0).sort((a, b) => a - b);
  return { glossary: parseGlossary(glossaryText), typical: ds.length >= MIN_LINES ? median(ds) : null, starts, names: latinNames(kms), repeats: repeatedStarts(cues) };
}

const flat = (s: string) => s.replace(/\s+/g, '');

export function flagInfo(cue: Timed, km: string, english = false, ctx?: FlagContext): FlagInfo | null {
  const say = (reason: FlagReason, detail = ''): FlagInfo => ({ reason, detail });
  if (!km.trim()) return say('Empty');
  if (FOREIGN.test(km)) return say('Foreign letters', 'The line has Thai or other non-Khmer letters in it.');
  if (CJK.test(km)) return say('Chinese left in', 'The line still has Chinese characters in it.');
  if (TIMING.test(km)) return say('Timing pasted in', 'Subtitle timing is inside the text: two lines got merged. Regenerate it.');
  const loop = stuckRepeat(km);
  if (loop) return say('Stuck repeat', `"${loop[1]!.trim()}" repeats ${loop[0].length / loop[1]!.length} times in a row.`);
  if (BROKEN_KHMER.test(km)) return say('Broken spelling', 'A Khmer vowel or mark is doubled or has no letter to sit on; the voice will stumble.');
  if (!cue.zh) return null;
  if (ctx?.repeats.has(cue.start ?? 0)) return say('Repeated line', 'Same words as the line before: the transcript may have doubled it, and the voice would say it twice. Empty one of them if so.');
  if (!english && latinLeftover(km, ctx?.names ?? new Set())) return say('English left in');
  if (!english && ctx) {
    const hits = ctx.glossary.filter(([zh]) => cue.zh.includes(zh));
    const missed = hits.find(([zh, k]) => !flat(km).includes(flat(k)) && !hits.some(([other]) => other !== zh && other.includes(zh)));
    if (missed) return say('Glossary term missed', `${missed[0]} should be ${missed[1]} (from the glossary).`);
  }
  const n = cue.zh.length;
  const [min, max] = CJK.test(cue.zh) ? [n, n * 6] : [n * 0.4, n * 2.5];
  if (km.length < min) return say('Too short');
  if (km.length > max) return say('Too long');
  const d = ctx?.typical ? density(cue, km) : null;
  const next = ctx?.starts.find((s) => s > (cue.start ?? 0));
  const spills = !!ctx?.typical && next !== undefined && clusters(km) / ctx.typical > (next - (cue.start ?? 0)) / 1000;
  if (ctx?.typical && d !== null && d > RUSHED_RATIO * ctx.typical && spills) {
    return say('Rushed', `${(d / ctx.typical).toFixed(1)}× more text per second than the usual line in this part, so the voice has to be sped up a lot. Shorten it.`);
  }
  if (QUESTION.test(cue.zh) && !QUESTION.test(km)) return say('Question lost', 'The original asks a question; this line has no ?.');
  return null;
}

// Red when the voice cannot come out right (nothing to say, letters the Khmer voice cannot read, or so much text it
// is sped past 2x); every other flag is worth a look but amber.
export const RED_REASONS: ReadonlySet<FlagReason> = new Set<FlagReason>(['Empty', 'Foreign letters', 'Chinese left in', 'Rushed']);
export const flagSeverity = (info: FlagInfo): 'red' | 'amber' => (RED_REASONS.has(info.reason) ? 'red' : 'amber');

export const flagged = (cue: Timed, km: string, english = false, ctx?: FlagContext): boolean => flagInfo(cue, km, english, ctx) !== null;

// How many clusters would bring this line to TARGET_RATIO times the part's median text per second; null when that
// cannot be worked out (no median, a window too short) or the line is already that short. "Regenerate shorter" sends
// it.
export function shorterTarget(cue: Timed, km: string, ctx?: FlagContext): number | null {
  const secs = windowSeconds(cue);
  if (!ctx?.typical || secs < MIN_WINDOW_S) return null;
  const have = clusters(km);
  const target = Math.max(4, Math.floor(ctx.typical * secs * TARGET_RATIO));
  if (target >= have) return null;
  const letters = [...km.replace(/\s+/g, '')].length;
  return Math.max(4, Math.floor((target * letters) / have));
}
