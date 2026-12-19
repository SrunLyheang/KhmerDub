// The part editor's rules. Pure: no DOM. Times are ms, as the server's lines and edit list are.
import type { Cue, Cut, LineEdit, LineStyle, Options, Speed, TextOverlay } from '../api/types.js';
import { zoomFactor } from './options.js';

export const MIN_LINE_MS = 300;
export const SPANS = [10, 30, 60, 0] as const;
export type Span = (typeof SPANS)[number];

export interface EditLine extends Cue, LineStyle {
  hidden?: true;
}

export const withEdits = (cues: Cue[], edits: Record<string, LineEdit> | null): EditLine[] =>
  cues.map((c) => {
    const e = edits?.[String(c.n)];
    return e ? { ...c, ...e } : { ...c };
  });

export function limits(lines: EditLine[], orig: Cue[], i: number, durMs: number): { min: number; max: number } {
  const o = orig[i]!;
  const prev = lines[i - 1];
  const next = lines[i + 1];
  const min = prev ? prev.end - Math.max(0, orig[i - 1]!.end - o.start) : 0;
  const max = next ? next.start + Math.max(0, o.end - orig[i + 1]!.start) : durMs;
  return { min: Math.max(0, min), max: Math.min(durMs, max) };
}

export type Grip = 'start' | 'end' | 'both';

export function moveLine(lines: EditLine[], orig: Cue[], i: number, grip: Grip, to: number, durMs: number): { start: number; end: number } {
  const l = lines[i]!;
  const { min, max } = limits(lines, orig, i, durMs);
  const t = Math.round(to);
  if (grip === 'start') return { start: Math.min(Math.max(t, min), l.end - MIN_LINE_MS), end: l.end };
  if (grip === 'end') return { start: l.start, end: Math.max(Math.min(t, max), l.start + MIN_LINE_MS) };
  const len = l.end - l.start;
  const start = Math.min(Math.max(t, min), max - len);
  return { start, end: start + len };
}

export const lineAt = (lines: EditLine[], t: number): number => lines.findIndex((l) => l.km.trim() !== '' && !l.hidden && l.start <= t && t < l.end);

const STYLE_KEYS = ['position', 'size', 'colour'] as const;

export function editsOf(lines: EditLine[], orig: Cue[]): Record<string, LineEdit> {
  const out: Record<string, LineEdit> = {};
  lines.forEach((l, i) => {
    const o = orig[i]!;
    const e: LineEdit = {};
    if (l.start !== o.start) e.start = l.start;
    if (l.end !== o.end) e.end = l.end;
    for (const k of STYLE_KEYS) if (l[k] !== undefined) Object.assign(e, { [k]: l[k] });
    if (l.hidden) e.hidden = true;
    if (Object.keys(e).length) out[String(l.n)] = e;
  });
  return out;
}

// What PUT /api/srt takes when a text changed: the file's lines with their own times (review.ts refuses time
// changes).
export const textCues = (lines: EditLine[], orig: Cue[]): Cue[] => orig.map((o, i) => ({ ...o, km: lines[i]!.km }));
export const textChanged = (lines: EditLine[], base: EditLine[]): boolean => lines.some((l, i) => l.km !== base[i]!.km);

export const isEdited = (l: EditLine, o: Cue): boolean => l.start !== o.start || l.end !== o.end || l.km !== o.km || !!l.hidden || STYLE_KEYS.some((k) => l[k] !== undefined);

export function sameLook(lines: EditLine[], from: EditLine, a: number, b: number): EditLine[] {
  const [lo, hi] = [Math.max(1, Math.min(a, b)), Math.min(lines.length, Math.max(a, b))];
  return lines.map((l) => {
    if (l.n < lo || l.n > hi) return l;
    const next: EditLine = { ...l };
    for (const k of STYLE_KEYS) {
      if (from[k] === undefined) delete next[k];
      else Object.assign(next, { [k]: from[k] });
    }
    return next;
  });
}

export const fmtMs = (ms: number) => {
  const s = Math.max(0, ms) / 1000;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
};

export const MIN_CUT_MS = 100;
export const MIN_LEFT_MS = 1000;

export interface Piece {
  start: number;
  end: number;
  deleted: boolean;
  speed: number;
}

export const speedAt = (t: number, speeds: Speed[]): number => speeds.find((x) => x.start <= t && t < x.end)?.speed ?? 1;

export function pieces(splits: number[], cuts: Cut[], len: number, speeds: Speed[] = []): Piece[] {
  const marks = [...new Set([0, len, ...splits, ...cuts.flatMap((c) => [c.start, c.end]), ...speeds.flatMap((x) => [x.start, x.end])])].filter((t) => t >= 0 && t <= len).sort((a, b) => a - b);
  return marks.slice(1).map((end, i) => {
    const start = marks[i]!;
    return { start, end, deleted: cuts.some((c) => c.start <= start && end <= c.end), speed: speedAt((start + end) / 2, speeds) };
  });
}

export function splitAt(splits: number[], cuts: Cut[], t: number, len: number, speeds: Speed[] = []): number[] | null {
  const at = Math.round(t);
  const marks = [0, len, ...splits, ...cuts.flatMap((c) => [c.start, c.end]), ...speeds.flatMap((x) => [x.start, x.end])];
  if (marks.some((m) => Math.abs(m - at) < MIN_CUT_MS)) return null;
  return [...splits, at].sort((a, b) => a - b);
}

const joined = (cuts: Cut[]): Cut[] =>
  [...cuts].sort((a, b) => a.start - b.start).reduce<Cut[]>((out, c) => {
    const last = out[out.length - 1];
    if (last && c.start <= last.end) last.end = Math.max(last.end, c.end);
    else out.push({ ...c });
    return out;
  }, []);

export const lengthAfter = (len: number, cuts: Cut[]) => len - cuts.reduce((sum, c) => sum + c.end - c.start, 0);

export const MIN_SPEED = 0.5;
export const MAX_SPEED = 4;
const keptIn = (a: number, b: number, cuts: Cut[]) => Math.max(0, b - a) - cuts.reduce((sum, c) => sum + Math.max(0, Math.min(b, c.end) - Math.max(a, c.start)), 0);
export function afterEdits(t: number, cuts: Cut[], speeds: Speed[]): number {
  let out = t - cuts.reduce((sum, c) => sum + Math.max(0, Math.min(t, c.end) - c.start), 0);
  for (const x of speeds) if (t > x.start) out -= keptIn(x.start, Math.min(x.end, t), cuts) * (1 - 1 / x.speed);
  return Math.round(out);
}
export const lengthAfterEdits = (len: number, cuts: Cut[], speeds: Speed[]) => afterEdits(len, cuts, speeds);
export const pieceLength = (p: { start: number; end: number; speed: number }) => Math.round((p.end - p.start) / p.speed);

export function setSpeed(speeds: Speed[], p: { start: number; end: number }, speed: number): Speed[] | null {
  if (!(speed >= MIN_SPEED && speed <= MAX_SPEED) || Math.abs(Math.round(speed * 100) - speed * 100) > 1e-6) return null;
  const rest = speeds.flatMap((x) => {
    if (x.end <= p.start || x.start >= p.end) return [x];
    return [{ ...x, end: p.start }, { ...x, start: p.end }].filter((y) => y.end - y.start >= MIN_CUT_MS);
  });
  const next = speed === 1 ? rest : [...rest, { start: p.start, end: p.end, speed: Math.round(speed * 100) / 100 }];
  return next.sort((a, b) => a.start - b.start);
}

export function deletePiece(cuts: Cut[], p: { start: number; end: number }, len: number): Cut[] | null {
  const next = joined([...cuts, { start: p.start, end: p.end }]);
  return lengthAfter(len, next) < MIN_LEFT_MS ? null : next;
}

// CapCut's trim. The piece's edge dragged to `to`: inward cuts that stretch out (a deleted piece, as Delete makes),
// outward over the deleted pieces next to it keeps that stretch again. The edge never passes a kept neighbour and the
// piece keeps at least MIN_CUT_MS; a cut shorter than that is not made. Returns the cuts and where the piece starts
// now, or null when less than MIN_LEFT_MS of the part would stay. Always from the cuts as the drag began.
export function trimPiece(cuts: Cut[], all: Piece[], p: Piece, edge: 'start' | 'end', to: number, len: number): { cuts: Cut[]; start: number } | null {
  const k = all.findIndex((x) => x.start === p.start);
  let outer = edge === 'end' ? p.end : p.start;
  for (let j = edge === 'end' ? k + 1 : k - 1; all[j]?.deleted; j += edge === 'end' ? 1 : -1) outer = edge === 'end' ? all[j]!.end : all[j]!.start;
  const near = (a: number, b: number) => Math.abs(a - b) < MIN_CUT_MS;
  let t = Math.round(edge === 'end' ? Math.min(Math.max(to, p.start + MIN_CUT_MS), outer) : Math.max(Math.min(to, p.end - MIN_CUT_MS), outer));
  const at = edge === 'end' ? p.end : p.start;
  if (near(t, at)) t = at;
  else if (near(t, outer)) t = outer;
  const inward = edge === 'end' ? t < at : t > at;
  const next = t === at ? cuts : inward ? joined([...cuts, edge === 'end' ? { start: t, end: at } : { start: at, end: t }]) : restorePiece(cuts, edge === 'end' ? { start: at, end: t } : { start: t, end: at });
  if (lengthAfter(len, next) < MIN_LEFT_MS) return null;
  return { cuts: next, start: edge === 'start' ? t : p.start };
}

export function restorePiece(cuts: Cut[], p: { start: number; end: number }): Cut[] {
  return cuts.flatMap((c) => {
    if (c.end <= p.start || c.start >= p.end) return [c];
    return [{ start: c.start, end: p.start }, { start: p.end, end: c.end }].filter((x) => x.end - x.start >= MIN_CUT_MS);
  });
}

export const skipCut = (t: number, cuts: Cut[]): number | null => cuts.find((c) => c.start <= t && t < c.end)?.end ?? null;

export interface History<T> {
  past: T[];
  now: T;
  future: T[];
}
export const HISTORY_MAX = 100;
export const startHistory = <T>(now: T): History<T> => ({ past: [], now, future: [] });
export const change = <T>(h: History<T>, next: T, record: boolean): History<T> =>
  record ? { past: [...h.past, h.now].slice(-HISTORY_MAX), now: next, future: [] } : { ...h, now: next };
export const undo = <T>(h: History<T>): History<T> => (h.past.length ? { past: h.past.slice(0, -1), now: h.past[h.past.length - 1]!, future: [h.now, ...h.future] } : h);
export const redo = <T>(h: History<T>): History<T> => (h.future.length ? { past: [...h.past, h.now], now: h.future[0]!, future: h.future.slice(1) } : h);

export const TEXT_SCALE = { small: 0.8, normal: 1, big: 1.25, huge: 1.5 } as const;
export const NEW_TEXT_MS = 3000;

export function newText(texts: TextOverlay[], t: number, len: number): TextOverlay | null {
  if (texts.length >= 50) return null;
  const id = Math.max(0, ...texts.map((x) => x.id)) + 1;
  if (id > 999) return null;
  const start = Math.max(0, Math.min(Math.round(t), len - NEW_TEXT_MS));
  return { id, start, end: Math.min(len, start + NEW_TEXT_MS), text: 'Text', x: 0.5, y: 0.5, size: 'normal', colour: 'white', box: false };
}

export function moveText(x: TextOverlay, grip: Grip, to: number, len: number): { start: number; end: number } {
  const t = Math.round(to);
  if (grip === 'start') return { start: Math.min(Math.max(0, t), x.end - MIN_LINE_MS), end: x.end };
  if (grip === 'end') return { start: x.start, end: Math.max(Math.min(len, t), x.start + MIN_LINE_MS) };
  const span = x.end - x.start;
  const start = Math.min(Math.max(0, t), len - span);
  return { start, end: start + span };
}

export const place = (v: number) => Math.round(Math.min(0.95, Math.max(0.05, v)) * 1000) / 1000;
export const textsAt = (texts: TextOverlay[], t: number) => texts.filter((x) => x.start <= t && t < x.end);

export interface View {
  from: number;
  to: number;
}
export const MIN_VIEW_MS = 5000;

export const fitView = (len: number): View => ({ from: 0, to: Math.max(len, 1) });

export function clampView(v: View, len: number): View {
  const w = Math.min(len, Math.max(MIN_VIEW_MS, v.to - v.from));
  const from = Math.min(Math.max(0, v.from), len - w);
  return { from, to: from + w };
}

export function filmTiles(p: { start: number; end: number }, v: View, laneW: number, tileW: number, stepMs: number, count: number): { left: number; frame: number }[] {
  const dur = p.end - p.start;
  if (dur <= 0 || laneW <= 0 || tileW <= 0 || count <= 0) return [];
  const pxPerMs = laneW / (v.to - v.from);
  const clipW = dur * pxPerMs;
  const clipLeft = (p.start - v.from) * pxPerMs;
  const first = Math.floor(Math.max(0, -clipLeft) / tileW);
  const last = Math.ceil(Math.min(clipW, laneW - clipLeft) / tileW);
  const out: { left: number; frame: number }[] = [];
  for (let k = first; k < last; k++) out.push({ left: k * tileW, frame: Math.min(count - 1, Math.max(0, Math.floor((p.start + (k * tileW) / pxPerMs) / stepMs))) });
  return out;
}

export function zoomView(v: View, factor: number, at: number, len: number): View {
  const w = v.to - v.from;
  const nw = Math.min(len, Math.max(MIN_VIEW_MS, w * factor));
  const ratio = w > 0 ? (at - v.from) / w : 0;
  return clampView({ from: at - ratio * nw, to: at - ratio * nw + nw }, len);
}

export const panView = (v: View, delta: number, len: number): View => clampView({ from: v.from + delta, to: v.to + delta }, len);

export function followView(v: View, t: number, len: number): View {
  if (t >= v.from && t <= v.to - (v.to - v.from) * 0.02) return v;
  const w = v.to - v.from;
  return clampView({ from: t - w * 0.02, to: t - w * 0.02 + w }, len);
}

export function snapTo(t: number, points: readonly number[], tol: number): number {
  let best = t;
  let gap = tol;
  for (const p of points) {
    const d = Math.abs(p - t);
    if (d <= gap) [best, gap] = [p, d];
  }
  return best;
}

export const editPoints = (ps: Piece[], lines: EditLine[], texts: TextOverlay[]): number[] =>
  [...new Set([...ps.flatMap((p) => [p.start, p.end]), ...lines.filter((l) => l.km.trim()).map((l) => l.start), ...texts.map((x) => x.start)])].sort((a, b) => a - b);
export const prevPoint = (t: number, pts: number[]): number => [...pts].reverse().find((p) => p < t - 1) ?? 0;
export const nextPoint = (t: number, pts: number[], len: number): number => pts.find((p) => p > t + 1) ?? len;

export function deleteSide(splits: number[], cuts: Cut[], t: number, len: number, side: 'left' | 'right'): { splits: number[]; cuts: Cut[] } | null {
  const at = Math.round(t);
  const p = pieces(splits, cuts, len).find((x) => x.start <= at && at < x.end);
  if (!p || p.deleted) return null;
  const range = side === 'left' ? { start: p.start, end: at } : { start: at, end: p.end };
  if (range.end - range.start < MIN_CUT_MS) return null;
  const nextCuts = deletePiece(cuts, range, len);
  if (!nextCuts) return null;
  return { splits: splits.includes(at) || at === p.start ? splits : [...splits, at].sort((a, b) => a - b), cuts: nextCuts };
}

export function shownRect(subs: Options['subtitles'] | undefined): { x: number; y: number; w: number; h: number } {
  const c = subs?.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const band = subs?.band;
  let r = { x: 0, y: 0, w: 1, h: 1 };
  if (band && (subs?.hide === 'crop' || subs?.hide === 'zoom')) {
    const bottom = band.top + band.height / 2 > 0.5;
    if (subs.hide === 'crop') r = bottom ? { x: 0, y: 0, w: 1, h: band.top } : { x: 0, y: band.top + band.height, w: 1, h: 1 - band.top - band.height };
    else {
      const z = zoomFactor(band);
      if (z) r = { x: (1 - 1 / z) / 2, y: bottom ? 0 : 1 - 1 / z, w: 1 / z, h: 1 / z };
    }
  }
  return { x: c.x + r.x * c.w, y: c.y + r.y * c.h, w: r.w * c.w, h: r.h * c.h };
}
