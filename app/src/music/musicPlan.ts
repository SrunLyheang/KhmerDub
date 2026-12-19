import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../core/atomic.js';
import { askJson, type AskDeps, type Message } from '../translate/deepseek.js';
import { MUSIC_DIR } from '../core/config.js';
import { freeTracks } from './music.js';
import { isMood, MOODS, refreshMoods, type Mood } from './moods.js';
import type { Cue } from '../translate/review.js';

// Background music per scene. DeepSeek reads a part's lines and marks where the story's mood changes; each section
// then gets a safe-to-post track with that mood 's tags), and music.ts mixes them with crossfades that sit in the
// gaps between lines, so the music never changes in the middle of a sentence.

export const MIN_SECTION_SEC = 30;
export const MAX_SECTIONS = 24;
export const MOOD_RING: Mood[] = ['tense', 'mysterious', 'sad', 'calm', 'romantic', 'happy', 'action'];

export interface SectionStart {
  from: number;
  mood: Mood;
}
export interface Section {
  start: number;
  end: number;
  mood: Mood;
}
export interface PlannedSection extends Section {
  file: string;
  wanted?: Mood;
}
export interface MusicPlan {
  lines: string;
  tracks: string;
  sections: PlannedSection[];
}
export type FreeTrack = { file: string; moods: Mood[] };

// At most one section per minute on average, never more than MAX_SECTIONS.
export const maxSections = (durationSec: number) => Math.min(MAX_SECTIONS, Math.max(1, Math.ceil(durationSec / 60)));

export function promptFor(cues: Cue[], durationSec: number): Message[] {
  const lines = cues.map((c) => `${c.n}. [${(c.start / 1000).toFixed(1)}-${(c.end / 1000).toFixed(1)}s] ${c.zh || '(no original)'} | ${c.km}`).join('\n');
  return [
    {
      role: 'system',
      content:
        'You choose the background music of one episode of a Chinese short drama. Split the episode into sections by the mood of the story, ' +
        `using only these moods: ${MOODS.join(', ')}. ` +
        'Start a new section only where the mood of the story really changes (a fight starts, a secret comes out, a sad farewell, a romantic moment); the music follows the scene, not single lines. ' +
        `Every section lasts at least ${MIN_SECTION_SEC} seconds (the last one may be shorter); no more sections than the limit given with the lines. ` +
        'The first section starts at the first line given. A section starts at the beginning of its line "from" and lasts until the next section starts. ' +
        'Answer with one JSON object: {"sections": [{"from": <line number>, "mood": "<mood>"}]}, in order.',
    },
    { role: 'user', content: `The episode is ${durationSec.toFixed(1)} seconds: at most ${maxSections(durationSec)} sections, the first starting at line ${cues[0]?.n ?? 1}. Lines (number. [start-end] original | translation):\n${lines}` },
  ];
}

export const merged = (starts: SectionStart[]): SectionStart[] => starts.filter((s, i) => i === 0 || s.mood !== starts[i - 1]!.mood);

export function sectionTimes(cues: Cue[], starts: SectionStart[], durationSec: number): Section[] {
  const at = starts.map((s, i) => {
    if (i === 0) return 0;
    const k = cues.findIndex((c) => c.n === s.from);
    const prev = cues[k - 1];
    const cur = cues[k]!;
    return prev ? (prev.end + cur.start) / 2000 : cur.start / 1000;
  });
  return starts.map((s, i) => ({ start: at[i]!, end: i + 1 < at.length ? at[i + 1]! : durationSec, mood: s.mood }));
}

export function problems(d: unknown, cues: Cue[], durationSec: number): string[] {
  const list = (d as { sections?: unknown } | null)?.sections;
  if (!Array.isArray(list) || !list.length) return ['Answer with {"sections": [...]} and at least one section.'];
  const errors: string[] = [];
  const nums = new Set(cues.map((c) => c.n));
  list.forEach((s: unknown, i) => {
    const { from, mood } = (s ?? {}) as { from?: unknown; mood?: unknown };
    if (!nums.has(from as number)) errors.push(`Section ${i + 1}: "from" must be a line number from the list.`);
    if (!isMood(mood)) errors.push(`Section ${i + 1}: "mood" must be one of ${MOODS.join(', ')}.`);
  });
  if (errors.length) return errors;
  const starts = list as SectionStart[];
  if (starts[0]!.from !== cues[0]!.n) errors.push(`The first section must start at line ${cues[0]!.n}.`);
  for (let i = 1; i < starts.length; i++) if (starts[i]!.from <= starts[i - 1]!.from) errors.push(`Section ${i + 1} must start after line ${starts[i - 1]!.from}.`);
  if (errors.length) return errors;
  const m = merged(starts);
  if (m.length > maxSections(durationSec)) errors.push(`${m.length} sections is too many for ${durationSec.toFixed(0)} seconds; use at most ${maxSections(durationSec)}.`);
  sectionTimes(cues, m, durationSec).forEach((s, i, all) => {
    if (i < all.length - 1 && s.end - s.start < MIN_SECTION_SEC) errors.push(`The ${s.mood} section from ${s.start.toFixed(1)} s lasts only ${(s.end - s.start).toFixed(1)} seconds; every section but the last lasts at least ${MIN_SECTION_SEC}. Join it with a neighbour.`);
  });
  return errors;
}

export async function pickSections(deps: AskDeps, cues: Cue[], durationSec: number): Promise<Section[]> {
  const check = (d: unknown) => problems(d, cues, durationSec);
  const out = await askJson<{ sections: SectionStart[] }>(deps, promptFor(cues, durationSec), check, { temperature: 0.3, repairs: 2 });
  if (!out || check(out).length) throw new Error('music: DeepSeek could not split this part into mood sections. Try again.');
  return sectionTimes(cues, merged(out.sections), durationSec);
}

export function nearestMood(mood: Mood, has: (m: Mood) => boolean): Mood | null {
  if (has(mood)) return mood;
  const i = MOOD_RING.indexOf(mood);
  for (let d = 1; d < MOOD_RING.length; d++) {
    for (const j of [i + d, i - d]) {
      const m = MOOD_RING[((j % MOOD_RING.length) + MOOD_RING.length) % MOOD_RING.length]!;
      if (has(m)) return m;
    }
  }
  return null;
}

// A track per section (pure). Among the tracks with the mood: not the previous section's (when there is another),
// then the one used least in this movie so far, then by name. A mood without music takes the nearest mood that has
// some.
export function chooseTracks(sections: Section[], free: FreeTrack[], used: Map<string, number> = new Map()): PlannedSection[] {
  const withMood = (m: Mood) => free.filter((t) => t.moods.includes(m));
  const out: PlannedSection[] = [];
  for (const s of sections) {
    const mood = nearestMood(s.mood, (m) => withMood(m).length > 0);
    if (!mood) throw new Error('music: no free music with moods. Add tracks to app/music/ and mark them free (tracks.json), or turn off "AI picks".');
    const prev = out[out.length - 1]?.file;
    const pool = withMood(mood);
    const fresh = pool.filter((t) => t.file !== prev);
    const pick = (fresh.length ? fresh : pool).sort((a, b) => (used.get(a.file) ?? 0) - (used.get(b.file) ?? 0) || a.file.localeCompare(b.file))[0]!;
    used.set(pick.file, (used.get(pick.file) ?? 0) + 1);
    out.push({ ...s, mood, file: pick.file, ...(mood !== s.mood ? { wanted: s.mood } : {}) });
  }
  return out;
}

const hash = (v: unknown) => crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 16);
export const planFile = (jobDir: string, epId: string) => path.join(jobDir, 'music-plans', `${epId}.json`);

export function readPlan(jobDir: string, epId: string): MusicPlan | null {
  try {
    const p = JSON.parse(fs.readFileSync(planFile(jobDir, epId), 'utf8')) as MusicPlan;
    const ok = typeof p.lines === 'string' && typeof p.tracks === 'string' && Array.isArray(p.sections) && p.sections.every((s) => typeof s.file === 'string' && isMood(s.mood) && typeof s.start === 'number' && typeof s.end === 'number');
    return ok ? p : null;
  } catch {
    return null;
  }
}

// How often each track is used by the other parts' plans of this movie, so the parts do not all sound the same.
function usedByOtherParts(jobDir: string, epId: string): Map<string, number> {
  const used = new Map<string, number>();
  let names: string[] = [];
  try {
    names = fs.readdirSync(path.join(jobDir, 'music-plans')).filter((n) => n.endsWith('.json') && n !== `${epId}.json`);
  } catch {
    return used;
  }
  for (const n of names) for (const s of readPlan(jobDir, n.replace(/\.json$/, ''))?.sections ?? []) used.set(s.file, (used.get(s.file) ?? 0) + 1);
  return used;
}

export async function planMusic(
  deps: AskDeps,
  o: { jobDir: string; epId: string; cues: Cue[]; linesText: string; durationSec: number; musicDir?: string; fill?: (missing: Mood[]) => Promise<void>; log?: (s: string) => void },
): Promise<MusicPlan> {
  const musicDir = o.musicDir ?? MUSIC_DIR;
  const cues = o.cues.filter((c) => c.zh.trim() || c.km.trim());
  if (!cues.length) throw new Error('music: this part has no subtitle lines to choose music from');
  const freeNow = async () => {
    const { moods } = await refreshMoods(musicDir);
    return freeTracks(musicDir).map((file) => ({ file, moods: moods[file]?.moods ?? [] })).filter((t) => t.moods.length);
  };
  let free = await freeNow();
  const lines = hash(o.linesText);
  const old = readPlan(o.jobDir, o.epId);
  if (old && old.lines === lines && old.tracks === hash(free)) return old;

  const sections = await pickSections(deps, cues, o.durationSec);
  const missing = [...new Set(sections.map((s) => s.mood))].filter((m) => !free.some((t) => t.moods.includes(m)));
  if (missing.length && o.fill) {
    // A failed download is a warning, never a failed part: the nearest mood is used instead.
    await o.fill(missing).catch((e: unknown) => o.log?.(`WARNING music: could not download music for ${missing.join(', ')}: ${(e as Error).message}`));
    free = await freeNow();
  }
  const planned = chooseTracks(sections, free, usedByOtherParts(o.jobDir, o.epId));
  for (const s of planned) if (s.wanted) o.log?.(`WARNING music: no free ${s.wanted} track, using ${s.mood} (${s.file}) at ${s.start.toFixed(1)} s`);
  const plan: MusicPlan = { lines, tracks: hash(free), sections: planned };
  fs.mkdirSync(path.dirname(planFile(o.jobDir, o.epId)), { recursive: true });
  await writeJsonAtomic(planFile(o.jobDir, o.epId), plan);
  return plan;
}
