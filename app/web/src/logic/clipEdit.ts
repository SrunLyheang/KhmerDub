// Where a teaser's start and end may land. A start sits 0.2 s before a line starts and an end 0.3 s after a line ends
// (the server's spanOf rule), so a teaser never starts or stops mid-sentence. Pure: no DOM.

export const LEAD_SEC = 0.2;
export const ROOM_SEC = 0.3;
export const MIN_SEC = 10;
export const SHORT_MAX_SEC = 178;

export interface Line {
  n: number;
  start: number;
  end: number;
  text: string;
}

const uniq = (xs: number[]) => [...new Set(xs.map((x) => Math.round(x * 1000) / 1000))].sort((a, b) => a - b);

export function edges(lines: Line[], dur: number): { starts: number[]; ends: number[] } {
  return {
    starts: uniq(lines.map((l) => Math.max(0, l.start - LEAD_SEC))),
    ends: uniq(lines.map((l) => Math.min(dur, l.end + ROOM_SEC))),
  };
}

export const nearest = (t: number, points: number[]): number => points.reduce((best, p) => (Math.abs(p - t) < Math.abs(best - t) ? p : best), points[0] ?? t);

export function step(t: number, points: number[], dir: 1 | -1): number {
  const next = dir === 1 ? points.find((p) => p > t + 0.001) : [...points].reverse().find((p) => p < t - 0.001);
  return next ?? t;
}

export const clampStart = (t: number, end: number) => Math.max(0, Math.min(t, end - MIN_SEC));
export const clampEnd = (t: number, start: number, dur: number) => Math.min(dur, Math.max(t, start + MIN_SEC));

export const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

export function slide(t: number, len: number, starts: number[], dur: number, free = false): number {
  const fits = starts.filter((s) => s + len <= dur + 0.001);
  return Math.max(0, Math.min(free || !fits.length ? t : nearest(t, fits), dur - len));
}
