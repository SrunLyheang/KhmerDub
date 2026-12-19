// The part editor's edit list (out/epNN/edit.json). Pure: no files, no ffmpeg; the server reads and writes it. It
// lays times and looks over the lines of km.srt (en.srt) without rewriting that file: the numbering is review.ts's
// Cue.n, the key of speaker.json, so lines are never added, removed or moved here.
import { createHash } from 'node:crypto';
import { readCues, THAI } from '../translate/review.js';
import type { Cue } from './subtitles.js';

export const LINE_POSITIONS = ['top', 'bottom'] as const;
export const LINE_SCALE = { small: 0.8, big: 1.25, huge: 1.5 } as const;
export const LINE_COLOURS = { yellow: '&H4DE1FF&', red: '&H4D4DFF&', cyan: '&HFFE14D&', green: '&H6BE36B&' } as const;
export const MIN_LINE_MS = 300;

export interface LineStyle {
  position?: (typeof LINE_POSITIONS)[number];
  size?: keyof typeof LINE_SCALE;
  colour?: keyof typeof LINE_COLOURS;
}
export interface LineEdit extends LineStyle {
  start?: number;
  end?: number;
  hidden?: true;
}
export interface Cut {
  start: number;
  end: number;
}
export const TEXT_SCALE = { small: 0.8, normal: 1, big: 1.25, huge: 1.5 } as const;
export const TEXT_COLOURS = { white: '&HFFFFFF&', ...LINE_COLOURS } as const;
export interface TextOverlay {
  id: number;
  start: number;
  end: number;
  text: string;
  x: number;
  y: number;
  size: keyof typeof TEXT_SCALE;
  colour: keyof typeof TEXT_COLOURS;
  box: boolean;
}
export interface PartEdit {
  lineCount: number;
  length?: number;
  lines: Record<string, LineEdit>;
  splits?: number[];
  cuts?: Cut[];
  texts?: TextOverlay[];
  speeds?: Speed[];
  captions?: false;
  music?: EditMusic;
  partSpeed?: number;
  saved: string;
}

const FIELDS = new Set(['start', 'end', 'position', 'size', 'colour', 'hidden']);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], what: string): T | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) throw new Error(`${what}: one of ${allowed.join(', ')}`);
  return v as T;
};

const timesOf = (c: { start: number; end: number }, e: LineEdit | undefined) => ({ start: e?.start ?? c.start, end: e?.end ?? c.end });

export function checkLineEdits(raw: unknown, cues: readonly { n: number; start: number; end: number }[], durationMs: number): Record<string, LineEdit> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('lines: must be { "<line>": { … } }');
  const out: Record<string, LineEdit> = {};
  for (const [key, value] of Object.entries(raw)) {
    const n = Number(key);
    if (!Number.isInteger(n) || n < 1 || n > cues.length || String(n) !== key) throw new Error(`lines: no line ${key}`);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`line ${n}: must be an object`);
    const v = value as Record<string, unknown>;
    const bad = Object.keys(v).find((k) => !FIELDS.has(k));
    if (bad) throw new Error(`line ${n}: unknown field ${bad}`);
    const e: LineEdit = {};
    for (const k of ['start', 'end'] as const) {
      if (v[k] === undefined) continue;
      if (typeof v[k] !== 'number' || !Number.isFinite(v[k])) throw new Error(`line ${n}: ${k} must be a number of ms`);
      e[k] = Math.round(v[k]);
    }
    const position = oneOf(v.position, LINE_POSITIONS, `line ${n}: position`);
    const size = oneOf(v.size, Object.keys(LINE_SCALE) as (keyof typeof LINE_SCALE)[], `line ${n}: size`);
    const colour = oneOf(v.colour, Object.keys(LINE_COLOURS) as (keyof typeof LINE_COLOURS)[], `line ${n}: colour`);
    Object.assign(e, position && { position }, size && { size }, colour && { colour });
    if (v.hidden !== undefined && v.hidden !== true) throw new Error(`line ${n}: hidden must be true or left out`);
    if (v.hidden) e.hidden = true;
    if (Object.keys(e).length) out[key] = e;
  }
  for (const [key, e] of Object.entries(out)) {
    if (e.start === undefined && e.end === undefined) continue;
    const i = Number(key) - 1;
    const c = cues[i]!;
    const t = timesOf(c, e);
    if (t.start < 0) throw new Error(`line ${key}: starts before the part`);
    if (t.end > durationMs) throw new Error(`line ${key}: ends after the part`);
    if (t.end - t.start < MIN_LINE_MS) throw new Error(`line ${key}: shorter than ${MIN_LINE_MS / 1000} s`);
    const prev = cues[i - 1];
    if (prev) {
      const p = timesOf(prev, out[String(i)]);
      if (p.end - t.start > Math.max(0, prev.end - c.start)) throw new Error(`line ${key}: overlaps line ${i}`);
    }
    const next = cues[i + 1];
    if (next) {
      const x = timesOf(next, out[String(i + 2)]);
      if (t.end - x.start > Math.max(0, c.end - next.start)) throw new Error(`line ${key}: overlaps line ${i + 2}`);
    }
  }
  return out;
}

export function readEdit(text: string): PartEdit | null {
  try {
    const j = JSON.parse(text) as Partial<PartEdit>;
    if (typeof j.lineCount !== 'number' || typeof j.lines !== 'object' || j.lines === null || Array.isArray(j.lines)) return null;
    const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
    return {
      lineCount: j.lineCount,
      ...(typeof j.length === 'number' && { length: j.length }),
      lines: j.lines,
      splits: list<number>(j.splits),
      cuts: list<Cut>(j.cuts),
      texts: list<TextOverlay>(j.texts),
      speeds: list<Speed>(j.speeds),
      ...(j.captions === false && { captions: false as const }),
      ...(typeof j.music === 'object' && j.music !== null && { music: j.music }),
      ...(typeof j.partSpeed === 'number' && j.partSpeed !== 1 && { partSpeed: j.partSpeed }),
      saved: typeof j.saved === 'string' ? j.saved : '',
    };
  } catch {
    return null;
  }
}

export interface EditMusic {
  file: string | null;
  volume: number;
  voice?: number;
}
export function checkMusic(raw: unknown, isTrack: (file: string) => boolean): EditMusic | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('music: must be { file, volume }');
  const { file, volume, voice } = raw as Record<string, unknown>;
  if (file !== null && (typeof file !== 'string' || !isTrack(file))) throw new Error(`music: ${String(file)} is not in app/music/`);
  if (typeof volume !== 'number' || !(volume >= 0.05 && volume <= 1)) throw new Error('music.volume: must be between 0.05 and 1');
  if (voice !== undefined && (typeof voice !== 'number' || !(voice >= 0.5 && voice <= 2))) throw new Error('music.voice: must be between 0.5 and 2');
  const v = voice === undefined ? 1 : Math.round(voice * 100) / 100;
  return { file, volume: Math.round(volume * 100) / 100, ...(v !== 1 && { voice: v }) };
}

export const isStale = (edit: PartEdit, lineCount: number) => edit.lineCount !== lineCount;

export function mergePauses(old: PartEdit | null, fresh: PartEdit): PartEdit {
  if (!old || isStale(old, fresh.lineCount)) return fresh;
  const { speeds: _old, ...rest } = old;
  return { ...rest, length: fresh.length, cuts: fresh.cuts, ...(fresh.speeds ? { speeds: fresh.speeds } : {}), saved: fresh.saved };
}

export function editedCues(srtText: string, edit: PartEdit): Cue[] {
  const lines = readCues(srtText, '');
  const stale = isStale(edit, lines.length);
  if (edit.captions === false && !stale) return [];
  const use = stale ? {} : edit.lines;
  return lines.flatMap((c) => {
    const e = use[String(c.n)];
    if (!c.km || e?.hidden) return [];
    const style = e && { ...(e.position && { position: e.position }), ...(e.size && { size: e.size }), ...(e.colour && { colour: e.colour }) };
    return [{ startMs: e?.start ?? c.start, endMs: e?.end ?? c.end, text: c.km, ...(style && Object.keys(style).length > 0 ? { style } : {}) }];
  });
}

export const MIN_CUT_MS = 100;
export const MIN_LEFT_MS = 1000;
const ms = (v: unknown, what: string) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${what} must be a number of ms`);
  return Math.round(v);
};

export function checkSplits(raw: unknown, lengthMs: number): number[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 500) throw new Error('splits: a list of at most 500 times');
  const out = [...new Set(raw.map((v, i) => ms(v, `splits[${i}]`)))].sort((a, b) => a - b);
  if (out.some((t) => t <= 0 || t >= lengthMs)) throw new Error('splits: every split must be inside the part');
  return out;
}

export function checkCuts(raw: unknown, lengthMs: number): Cut[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 200) throw new Error('cuts: a list of at most 200 pieces');
  const cuts = raw.map((c: unknown, i) => {
    const o = (c ?? {}) as Record<string, unknown>;
    if (typeof c !== 'object' || c === null || Object.keys(o).some((k) => k !== 'start' && k !== 'end')) throw new Error(`cuts[${i}]: { start, end }`);
    return { start: ms(o.start, `cuts[${i}].start`), end: ms(o.end, `cuts[${i}].end`) };
  }).sort((a, b) => a.start - b.start);
  cuts.forEach((c, i) => {
    if (c.start < 0 || c.end > lengthMs) throw new Error(`cut ${i + 1}: outside the part`);
    if (c.end - c.start < MIN_CUT_MS) throw new Error(`cut ${i + 1}: shorter than ${MIN_CUT_MS / 1000} s`);
    if (i > 0 && c.start < cuts[i - 1]!.end) throw new Error(`cut ${i + 1}: overlaps the cut before it`);
  });
  if (lengthMs - removedMs(cuts) < MIN_LEFT_MS) throw new Error(`cuts: at least ${MIN_LEFT_MS / 1000} s of the part must stay`);
  return cuts;
}

export const removedMs = (cuts: readonly Cut[]) => cuts.reduce((sum, c) => sum + (c.end - c.start), 0);

export function afterCuts(t: number, cuts: readonly Cut[]): number {
  let out = t;
  for (const c of cuts) {
    if (t >= c.end) out -= c.end - c.start;
    else if (t > c.start) out -= t - c.start;
  }
  return out;
}

export function editSrt(srtText: string, cuts: readonly Cut[], speeds: readonly Speed[] = []): string {
  const t = (v: number) => {
    const h = Math.floor(v / 3.6e6);
    const m = Math.floor(v / 6e4) % 60;
    const sec = Math.floor(v / 1e3) % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(v % 1000).padStart(3, '0')}`;
  };
  return readCues(srtText, '')
    .map((c) => {
      const [a, b] = [afterEdits(c.start, cuts, speeds), afterEdits(c.end, cuts, speeds)];
      return `${c.n}\n${t(a)} --> ${t(b)}\n${b > a ? c.km : ''}\n`;
    })
    .join('\n');
}

const TEXT_FIELDS = new Set(['id', 'start', 'end', 'text', 'x', 'y', 'size', 'colour', 'box']);
export function checkTexts(raw: unknown, lengthMs: number, lang: 'km' | 'en' = 'km'): TextOverlay[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 50) throw new Error('texts: a list of at most 50 texts');
  const ids = new Set<number>();
  return raw.map((r: unknown, i) => {
    const what = `text ${i + 1}`;
    if (typeof r !== 'object' || r === null || Array.isArray(r)) throw new Error(`${what}: must be an object`);
    const o = r as Record<string, unknown>;
    const bad = Object.keys(o).find((k) => !TEXT_FIELDS.has(k));
    if (bad) throw new Error(`${what}: unknown field ${bad}`);
    if (!Number.isInteger(o.id) || (o.id as number) < 1 || (o.id as number) > 999) throw new Error(`${what}: id 1 to 999`);
    if (ids.has(o.id as number)) throw new Error(`${what}: id ${String(o.id)} is used twice`);
    ids.add(o.id as number);
    const start = ms(o.start, `${what}: start`);
    const end = ms(o.end, `${what}: end`);
    if (start < 0 || end > lengthMs) throw new Error(`${what}: outside the part`);
    if (end - start < MIN_LINE_MS) throw new Error(`${what}: shorter than ${MIN_LINE_MS / 1000} s`);
    const text = typeof o.text === 'string' ? o.text.replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n') : '';
    if (!text || text.length > 200) throw new Error(`${what}: 1 to 200 characters`);
    if (text.split('\n').length > 4) throw new Error(`${what}: at most 4 lines`);
    if (lang === 'km' && THAI.test(text)) throw new Error(`${what}: has Thai or Chinese letters; write it in Khmer`);
    const at = (v: unknown, axis: string) => {
      if (typeof v !== 'number' || !(v >= 0.05 && v <= 0.95)) throw new Error(`${what}: ${axis} must be 0.05 to 0.95`);
      return Math.round(v * 1000) / 1000;
    };
    const size = oneOf(o.size, Object.keys(TEXT_SCALE) as (keyof typeof TEXT_SCALE)[], `${what}: size`) ?? 'normal';
    const colour = oneOf(o.colour, Object.keys(TEXT_COLOURS) as (keyof typeof TEXT_COLOURS)[], `${what}: colour`) ?? 'white';
    if (o.box !== undefined && typeof o.box !== 'boolean') throw new Error(`${what}: box must be true or false`);
    return { id: o.id as number, start, end, text, x: at(o.x, 'x'), y: at(o.y, 'y'), size, colour, box: o.box === true };
  });
}

export const MIN_SPEED = 0.5;
export const MAX_SPEED = 4;
export interface Speed {
  start: number;
  end: number;
  speed: number;
}
export function checkSpeeds(raw: unknown, lengthMs: number): Speed[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 500) throw new Error('speeds: a list of at most 500 stretches');
  const out = raw.map((r: unknown, i) => {
    const o = (r ?? {}) as Record<string, unknown>;
    if (typeof r !== 'object' || r === null || Object.keys(o).some((k) => k !== 'start' && k !== 'end' && k !== 'speed')) throw new Error(`speeds[${i}]: { start, end, speed }`);
    const v = o.speed;
    if (typeof v !== 'number' || !(v >= MIN_SPEED && v <= MAX_SPEED) || Math.abs(Math.round(v * 100) - v * 100) > 1e-6) throw new Error(`speeds[${i}]: speed from ${MIN_SPEED} to ${MAX_SPEED}, at most 2 decimals`);
    if (v === 1) throw new Error(`speeds[${i}]: 1× is the normal speed, leave it out`);
    return { start: ms(o.start, `speeds[${i}].start`), end: ms(o.end, `speeds[${i}].end`), speed: Math.round(v * 100) / 100 };
  }).sort((a, b) => a.start - b.start);
  out.forEach((x, i) => {
    if (x.start < 0 || x.end > lengthMs) throw new Error(`speed ${i + 1}: outside the part`);
    if (x.end - x.start < MIN_CUT_MS) throw new Error(`speed ${i + 1}: shorter than ${MIN_CUT_MS / 1000} s`);
    if (i > 0 && x.start < out[i - 1]!.end) throw new Error(`speed ${i + 1}: overlaps the one before it`);
  });
  return out;
}

const keptIn = (a: number, b: number, cuts: readonly Cut[]) => Math.max(0, b - a) - cuts.reduce((sum, c) => sum + Math.max(0, Math.min(b, c.end) - Math.max(a, c.start)), 0);

export function afterEdits(t: number, cuts: readonly Cut[], speeds: readonly Speed[] = []): number {
  let out = afterCuts(t, cuts);
  for (const s of speeds) if (t > s.start) out -= keptIn(s.start, Math.min(s.end, t), cuts) * (1 - 1 / s.speed);
  return Math.round(out);
}
export const lengthAfterEdits = (lengthMs: number, cuts: readonly Cut[], speeds: readonly Speed[] = []) => afterEdits(lengthMs, cuts, speeds);

export function keptSegments(cuts: readonly Cut[], speeds: readonly Speed[], lengthMs: number): Speed[] {
  const marks = [...new Set([0, lengthMs, ...cuts.flatMap((c) => [c.start, c.end]), ...speeds.flatMap((x) => [x.start, x.end])])].filter((t) => t >= 0 && t <= lengthMs).sort((a, b) => a - b);
  return marks.slice(1).flatMap((end, i) => {
    const start = marks[i]!;
    const mid = (start + end) / 2;
    if (cuts.some((c) => c.start <= mid && mid < c.end)) return [];
    return [{ start, end, speed: speeds.find((x) => x.start <= mid && mid < x.end)?.speed ?? 1 }];
  });
}

export function stripPlan(lengthSec: number): { step: number; count: number; waveWidth: number } {
  const len = Math.max(1, lengthSec);
  const step = Math.max(2, Math.ceil(len / 300));
  return { step, count: Math.ceil(len / step), waveWidth: Math.min(16_000, Math.max(2000, Math.round(len * 20))) };
}

// -- the whole part's speed --- 0.5 to 4, at most 2 decimals; 1 = none. Every piece's speed times it must stay 0.5 to
// 4; was 2).
export function checkPartSpeed(raw: unknown, speeds: readonly Speed[]): number {
  if (raw === undefined || raw === 1) return 1;
  if (typeof raw !== 'number' || !(raw >= MIN_SPEED && raw <= MAX_SPEED) || Math.abs(Math.round(raw * 100) - raw * 100) > 1e-6) throw new Error(`partSpeed: from ${MIN_SPEED} to ${MAX_SPEED}, at most 2 decimals`);
  const bad = speeds.findIndex((s) => s.speed * raw < MIN_SPEED || s.speed * raw > MAX_SPEED);
  if (bad >= 0) throw new Error(`speed ${bad + 1}: ${speeds[bad]!.speed}× with the part at ${raw}× is outside ${MIN_SPEED}× to ${MAX_SPEED}×`);
  return Math.round(raw * 100) / 100;
}

export function foldSpeeds(cuts: readonly Cut[], speeds: readonly Speed[], partSpeed: number | undefined, lengthMs: number): Speed[] {
  if (!partSpeed || partSpeed === 1) return [...speeds];
  return keptSegments(cuts, speeds, lengthMs)
    .map((x) => ({ ...x, speed: Math.round(x.speed * partSpeed * 100) / 100 }))
    .filter((x) => x.speed !== 1);
}

// What a burned picture was made from: the edit list without its music (that goes on after the burn), the subtitle
// text and the look. The same key = only the sound needs making again.
export function burnedKey(edit: PartEdit | null, srtText: string, look: unknown): string {
  const { music: _music, saved: _saved, ...picture } = edit ?? ({} as Partial<PartEdit>);
  return createHash('md5').update(JSON.stringify([picture, srtText, look])).digest('hex');
}
