// The picture box's edges, moved by dragging or the arrow keys. Pure, so the rounding is testable.
export type Edge = 'left' | 'right' | 'top' | 'bottom';
interface Box { x: number; y: number; w: number; h: number }

const MIN = 0.3;
const round = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function placeEdge(edge: Edge, v: number, c: Box): Box {
  if (edge === 'left') {
    const x = round(clamp(v, 0, c.x + c.w - MIN));
    return { ...c, x, w: round(c.x + c.w - x) };
  }
  if (edge === 'right') return { ...c, w: Math.min(round(clamp(v, c.x + MIN, 1) - c.x), 1 - c.x) };
  if (edge === 'top') {
    const y = round(clamp(v, 0, c.y + c.h - MIN));
    return { ...c, y, h: round(c.y + c.h - y) };
  }
  return { ...c, h: Math.min(round(clamp(v, c.y + MIN, 1) - c.y), 1 - c.y) };
}
