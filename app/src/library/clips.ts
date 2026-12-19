import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../core/atomic.js';
import { askJson, type AskDeps, type Message } from '../translate/deepseek.js';
import { probeDuration, probeSize } from '../media/ffprobe.js';
import type { TargetLanguage } from '../render/options.js';
import { run } from '../core/proc.js';
import { readCues, THAI, type Cue } from '../translate/review.js';
import { spanOf } from './shortCut.js';
import { assCanShape, assFilter, EM_PER_CLUSTER, fontSizeFor, NO_SHAPING_MESSAGE, wrapKhmer } from '../render/subtitles.js';
import { badRange, cutVideo } from './trim.js';

// 1-5 teaser clips of a finished film for TikTok and Facebook, to send viewers to YouTube. DeepSeek reads every
// finished part's lines once and picks the stretches; each clip is a copy of a piece of one part with an end line
// ("watch the full movie on YouTube") burned on top, and a hook line at the start when the user asks for one. The
// parts are never touched. a clip is a teaser that tells a small story, so it is long (1-5 min, the AI picks) and one
// continuous scene that gives its own context (who the characters are, what is at stake) before it ends on a
// cliffhanger.

export const MAX_CLIPS = 5;
export const CLIP_LENGTHS = { auto: [60, 300], '180': [60, 178] } as const;
export type ClipLength = keyof typeof CLIP_LENGTHS;
export const HOOK_MAX = 40;
export const CTA_MAX = 60;
export const HOOK_SEC = 3;
export const CTA_SEC = 3;
export const DEFAULT_CTA: Record<TargetLanguage, string> = { km: 'មើលរឿងពេញនៅលើ YouTube', en: 'Watch the full movie on YouTube' };

export interface ClipPart {
  ep: string;
  durationSec: number;
  cues: Cue[];
}

export interface ClipPick {
  part: string;
  from: number;
  to: number;
  hook: string;
  reason: string;
}

export interface Clip {
  n: number;
  ep: string;
  file: string;
  start: number;
  end: number;
  from: number;
  to: number;
  hook: string;
  reason: string;
  edited?: string;
}

export interface ClipSet {
  made: string;
  count: number;
  length: ClipLength | 'hand';
  cta: string;
  hook?: boolean;
  clips: Clip[];
}

const graphemes = new Intl.Segmenter('km', { granularity: 'grapheme' });
const clusters = (s: string) => [...graphemes.segment(s)].length;
const KHMER = /[ក-៿]/;
const clean = (s: string) => s.replace(/[{}\\]/g, '').replace(/\s+/g, ' ').trim();

export function parseClipRequest(b: Record<string, unknown>): { count: number; length: ClipLength; cta: string; hook: boolean } | string {
  const { count, length, cta, hook } = b;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > MAX_CLIPS) return `count: a whole number from 1 to ${MAX_CLIPS}`;
  if (typeof length !== 'string' || !Object.hasOwn(CLIP_LENGTHS, length)) return `length: one of ${Object.keys(CLIP_LENGTHS).join(', ')}`;
  if (typeof cta !== 'string') return 'cta: the end line, as text (may be empty)';
  if (typeof hook !== 'boolean') return 'hook: true or false';
  const line = clean(cta);
  if (clusters(line) > CTA_MAX) return `cta: at most ${CTA_MAX} letters`;
  return { count, length: length as ClipLength, cta: line, hook };
}

const LANGUAGE_NAME: Record<TargetLanguage, string> = { km: 'Khmer', en: 'English' };

export function promptFor(parts: ClipPart[], count: number, length: ClipLength, lang: TargetLanguage, hook: boolean): Message[] {
  const [min, max] = CLIP_LENGTHS[length];
  const listing = parts
    .map((p) => `Part ${p.ep} (${p.durationSec.toFixed(1)} s):\n${p.cues.map((c) => `${c.n}. [${(c.start / 1000).toFixed(1)}-${(c.end / 1000).toFixed(1)}s] ${c.zh || '(no original)'} | ${c.km}`).join('\n')}`)
    .join('\n\n');
  const language = LANGUAGE_NAME[lang];
  return [
    {
      role: 'system',
      content:
        `You cut teasers for TikTok and Facebook from a Chinese short drama dubbed in ${language}. A teaser tells a small story that makes a viewer who has never seen the film curious enough to watch the full movie on YouTube. ` +
        'Pick the number of teasers given with the lines, each ONE continuous stretch of lines inside one part, inside the length range given there: take the length the story needs. ' +
        'Rules: ' +
        '(1) Context first: start at the beginning of a scene, never in the middle of a conversation, where a new viewer learns who the main characters are and what is at stake (their relationship, what they want, what is wrong). ' +
        '(2) Then the conflict builds: tension, a confrontation, a secret, an injustice the viewer cares about. The opening should still draw the viewer in. ' +
        '(3) End right after a cliffhanger line: a reveal, a threat, a shocking line, a decision about to be made. Never end on a line that resolves the scene. ' +
        '(4) Never give away how the movie ends: nothing from the final scene of the last part. ' +
        '(5) With several teasers: different stories from different parts of the film; they never overlap. ' +
        'A teaser runs from the start of line "from" to the end of line "to" of its part; check its length with the times. ' +
        (hook ? `(6) "hook": one short line in ${language} (at most ${HOOK_MAX} letters, no emoji, no hashtags, no spoiler) shown over the teaser's first seconds, that makes the viewer want to see what happens. ` : '') +
        `Answer with one JSON object: {"clips": [{"part": "<part id, e.g. ep01>", "from": <first line number>, "to": <last line number>, ${hook ? '"hook": "<the hook line>", ' : ''}"reason": "<one short English sentence: the story it tells>"}]}.`,
    },
    { role: 'user', content: `Pick exactly ${count} teaser${count === 1 ? '' : 's'}, each ${min} to ${max} seconds long.\n\nLines of every finished part (number. [start-end] original | ${language}):\n\n${listing}` },
  ];
}

export function hookProblem(hook: unknown, lang: TargetLanguage): string | null {
  if (typeof hook !== 'string' || !hook.trim()) return '"hook" must be a short line of text.';
  if (/[{}\\]/.test(hook)) return '"hook" must not contain braces or backslashes.';
  const n = clusters(hook.trim());
  if (n > HOOK_MAX) return `"hook" has ${n} letters; keep it to ${HOOK_MAX} or fewer.`;
  if (lang === 'km' && THAI.test(hook)) return '"hook" must not contain Thai or Chinese letters.';
  if (lang === 'km' && !KHMER.test(hook)) return 'Write "hook" in Khmer.';
  if (lang === 'en' && KHMER.test(hook)) return 'Write "hook" in English.';
  return null;
}

export function problems(d: unknown, parts: ClipPart[], count: number, length: ClipLength, lang: TargetLanguage, hook = true): string[] {
  const list = (d as { clips?: unknown } | null)?.clips;
  if (!Array.isArray(list)) return ['Answer with {"clips": [...]}.'];
  const errors: string[] = [];
  if (list.length !== count) errors.push(`Give exactly ${count} clip${count === 1 ? '' : 's'}; you gave ${list.length}.`);
  const [min, max] = CLIP_LENGTHS[length];
  const spans: { k: number; ep: string; start: number; end: number }[] = [];
  list.forEach((c: unknown, i) => {
    const k = i + 1;
    const { part, from, to, hook: line } = (c ?? {}) as Record<string, unknown>;
    const p = parts.find((x) => x.ep === part);
    if (!p) {
      errors.push(`Clip ${k}: "part" must be one of ${parts.map((x) => x.ep).join(', ')}.`);
    } else {
      const a = p.cues.find((x) => x.n === from);
      const b = p.cues.find((x) => x.n === to);
      if (!a || !b) errors.push(`Clip ${k}: "from" and "to" must be line numbers of part ${p.ep}.`);
      else if (a.n > b.n) errors.push(`Clip ${k}: "from" (${a.n}) must not come after "to" (${b.n}).`);
      else {
        const { start, end } = spanOf(a, b, p.durationSec);
        const len = end - start;
        if (len < min || len > max) errors.push(`Clip ${k}: lines ${a.n} to ${b.n} of ${p.ep} last ${len.toFixed(1)} seconds; a teaser must last ${min} to ${max}.`);
        else spans.push({ k, ep: p.ep, start, end });
      }
    }
    const h = hook ? hookProblem(line, lang) : null;
    if (h) errors.push(`Clip ${k}: ${h}`);
  });
  for (const a of spans) {
    for (const b of spans) {
      if (a.k < b.k && a.ep === b.ep && a.start < b.end && b.start < a.end) errors.push(`Clips ${a.k} and ${b.k} overlap in ${a.ep}; pick different scenes.`);
    }
  }
  return errors;
}

export async function pickClips(deps: AskDeps, parts: ClipPart[], count: number, length: ClipLength, lang: TargetLanguage, hook = true): Promise<ClipPick[]> {
  const check = (d: unknown) => problems(d, parts, count, length, lang, hook);
  const out = await askJson<{ clips: Record<string, unknown>[] }>(deps, promptFor(parts, count, length, lang, hook), check, { temperature: 0.5, repairs: 2 });
  if (!out || check(out).length) throw new Error('DeepSeek could not pick the teasers. Try again, or ask for fewer.');
  return out.clips.map((c) => ({
    part: c.part as string,
    from: c.from as number,
    to: c.to as number,
    hook: hook ? clean(c.hook as string) : '',
    reason: typeof c.reason === 'string' ? c.reason.replace(/\s+/g, ' ').trim().slice(0, 300) : '',
  }));
}

export function inFilmOrder(picks: ClipPick[], parts: ClipPart[]): Omit<Clip, 'file'>[] {
  const at = (ep: string) => parts.findIndex((p) => p.ep === ep);
  return [...picks]
    .sort((a, b) => at(a.part) - at(b.part) || a.from - b.from)
    .map((c, i) => {
      const p = parts[at(c.part)]!;
      const { start, end } = spanOf(p.cues.find((x) => x.n === c.from)!, p.cues.find((x) => x.n === c.to)!, p.durationSec);
      return { n: i + 1, ep: c.part, start, end, from: c.from, to: c.to, hook: c.hook, reason: c.reason };
    });
}

const assTime = (sec: number) => {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

// The two lines on a clip as an ASS file (pure): the hook over the first HOOK_SEC, the end line over the last
// CTA_SEC. Both away from the subtitles: at the top, below TikTok's tabs, or at the bottom above TikTok's caption
// when the movie's subtitles are at the top. White bold text on a half-dark box, 1.5x the subtitle size, broken only
// between words.
export function clipAss(o: { W: number; H: number; durationSec: number; hook: string; cta: string; lang: TargetLanguage; subtitlesOnTop?: boolean }): string {
  const size = Math.round(fontSizeFor(o.H) * 1.5);
  const margin = Math.round(o.W * 0.06);
  const pad = Math.round(size * 0.3);
  const maxClusters = Math.max(1, Math.floor((o.W - 2 * margin - 2 * pad) / (size * EM_PER_CLUSTER[o.lang])));
  const [align, mv] = o.subtitlesOnTop ? [2, Math.round(o.H * 0.22)] : [8, Math.round(o.H * 0.14)];
  const text = (s: string) => wrapKhmer(clean(s), maxClusters, true, o.lang).join('\\N');
  const events = clean(o.hook) ? [`Dialogue: 0,${assTime(0)},${assTime(Math.min(HOOK_SEC, o.durationSec))},Clip,{\\fad(150,250)}${text(o.hook)}`] : [];
  if (clean(o.cta)) events.push(`Dialogue: 0,${assTime(Math.max(HOOK_SEC, o.durationSec - CTA_SEC))},${assTime(o.durationSec)},Clip,{\\fad(250,0)}${text(o.cta)}`);
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${o.W}
PlayResY: ${o.H}
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
Style: Clip,Kantumruy Pro,${size},&H00FFFFFF,&H50000000,&H50000000,-1,3,${pad},0,${align},${margin},${margin},${mv}

[Events]
Format: Layer, Start, End, Style, Text
${events.join('\n')}
`;
}

export async function renderClip(src: string, out: string, start: number, end: number, ass: string): Promise<void> {
  if (!(await assCanShape())) throw new Error(NO_SHAPING_MESSAGE);
  const dir = path.dirname(out);
  const assName = path.basename(out).replace(/\.mp4$/i, '.ass');
  fs.writeFileSync(path.join(dir, assName), ass);
  await cutVideo(src, out, start, end, assFilter(assName), dir);
}

const read = (f: string) => (fs.existsSync(f) ? fs.promises.readFile(f, 'utf8') : Promise.resolve(''));
export const clipsFile = (jobDir: string) => path.join(jobDir, 'clips.json');

export async function makeClips(
  deps: AskDeps,
  o: { jobDir: string; parts: { ep: string; video: string; km: string; source: string }[]; count: number; length: ClipLength; cta: string; hook?: boolean; lang: TargetLanguage; subtitlesOnTop?: boolean; lane?: (fn: () => Promise<void>) => Promise<unknown> },
): Promise<ClipSet> {
  const all = await Promise.all(
    o.parts.map(async (p) => ({ ...p, durationSec: await probeDuration(p.video), cues: readCues(await read(p.km), await read(p.source)).filter((c) => c.zh.trim() || c.km.trim()) })),
  );
  const parts = all.filter((p) => p.cues.length);
  if (!parts.length) throw Object.assign(new Error('No finished part has subtitle lines to pick clips from'), { status: 409 });
  const picks = await pickClips(deps, parts, o.count, o.length, o.lang, o.hook ?? true);
  const clips: Clip[] = [];
  for (const c of inFilmOrder(picks, parts)) {
    const p = parts.find((x) => x.ep === c.ep)!;
    const file = `${c.ep}_clip${c.n}.mp4`;
    const { width: W, height: H } = await probeSize(p.video);
    const ass = clipAss({ W, H, durationSec: c.end - c.start, hook: c.hook, cta: o.cta, lang: o.lang, subtitlesOnTop: o.subtitlesOnTop });
    await (o.lane ?? ((fn) => fn()))(() => renderClip(p.video, path.join(path.dirname(p.video), file), c.start, c.end, ass));
    clips.push({ ...c, file });
  }
  const set: ClipSet = { made: new Date().toISOString(), count: o.count, length: o.length, cta: o.cta, hook: o.hook ?? true, clips };
  await writeJsonAtomic(clipsFile(o.jobDir), set);
  return set;
}

export async function readClipSet(jobDir: string): Promise<ClipSet | null> {
  try {
    const d = JSON.parse(await fs.promises.readFile(clipsFile(jobDir), 'utf8')) as Partial<ClipSet>;
    const ok = typeof d.made === 'string' && Array.isArray(d.clips) && d.clips.every((c) => typeof c?.ep === 'string' && /^ep\d{2}$/.test(c.ep) && typeof c.file === 'string' && /^ep\d{2}_clip[1-5]\.mp4$/.test(c.file));
    return ok ? (d as ClipSet) : null;
  } catch {
    return null;
  }
}

export const MIN_EDIT_SEC = 10;

export function linesIn(cues: Cue[], start: number, end: number): { from: number; to: number } | null {
  const inside = cues.filter((c) => c.start / 1000 >= start - 0.25 && c.end / 1000 <= end);
  return inside.length ? { from: inside[0]!.n, to: inside[inside.length - 1]!.n } : null;
}

export async function editClip(o: { jobDir: string; n: unknown; start: unknown; end: unknown; video: string; cues: Cue[]; lang: TargetLanguage; subtitlesOnTop?: boolean; lane?: (fn: () => Promise<void>) => Promise<unknown> }): Promise<ClipSet> {
  const set = await readClipSet(o.jobDir);
  const clip = set?.clips.find((c) => c.n === o.n);
  if (!set || !clip) throw Object.assign(new Error(`no teaser ${String(o.n)} in the last set`), { status: 404 });
  const durationSec = await probeDuration(o.video);
  const bad = badRange(o.start, o.end, durationSec);
  if (bad) throw Object.assign(new Error(bad), { status: 400 });
  const [start, end] = [o.start as number, o.end as number];
  if (end - start < MIN_EDIT_SEC) throw Object.assign(new Error(`keep at least ${MIN_EDIT_SEC} seconds`), { status: 400 });
  const { width: W, height: H } = await probeSize(o.video);
  const ass = clipAss({ W, H, durationSec: end - start, hook: clip.hook, cta: set.cta, lang: o.lang, subtitlesOnTop: o.subtitlesOnTop });
  await (o.lane ?? ((fn) => fn()))(() => renderClip(o.video, path.join(path.dirname(o.video), clip.file), start, end, ass));
  const lines = linesIn(o.cues, start, end);
  const next: ClipSet = { ...set, clips: set.clips.map((c) => (c.n === clip.n ? { ...c, start, end, ...(lines ?? {}), edited: new Date().toISOString() } : c)) };
  await writeJsonAtomic(clipsFile(o.jobDir), next);
  return next;
}

export async function handClip(o: { jobDir: string; ep: string; seconds: unknown; cta: string; video: string; cues: Cue[]; lang: TargetLanguage; subtitlesOnTop?: boolean; lane?: (fn: () => Promise<void>) => Promise<unknown> }): Promise<ClipSet> {
  const durationSec = await probeDuration(o.video);
  const { seconds } = o;
  if (typeof seconds !== 'number' || !(seconds >= MIN_EDIT_SEC && seconds <= durationSec)) throw Object.assign(new Error(`seconds: ${MIN_EDIT_SEC} to ${Math.floor(durationSec)}`), { status: 400 });
  const start = Math.floor(Math.min(Math.max(0, (o.cues[0]?.start ?? 0) / 1000 - 0.2), durationSec - seconds) * 1000) / 1000;
  const clip: Clip = { n: 1, ep: o.ep, file: `${o.ep}_clip1.mp4`, start, end: start + seconds, from: 0, to: 0, hook: '', reason: '' };
  await writeJsonAtomic(clipsFile(o.jobDir), { made: new Date().toISOString(), count: 1, length: 'hand', cta: o.cta, hook: false, clips: [clip] } satisfies ClipSet);
  return editClip({ ...o, n: 1, start: clip.start, end: clip.end });
}
