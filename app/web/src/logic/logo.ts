import type { LogoPos } from '../api/types.js';

export const logoWidth = (pos: LogoPos): number => (typeof pos === 'string' && pos.endsWith('center') ? 0.6 : 0.35);

export function presetCentre(pos: LogoPos, aspect: number, ratio: number): { x: number; y: number } {
  if (typeof pos !== 'string') return pos;
  const w = logoWidth(pos);
  const h = w * aspect * ratio;
  const margin = 0.05 * Math.min(aspect, 1);
  const inset = aspect < 1 ? Math.max(0, (1 - (aspect * 4) / 3) / 2) : 0;
  const mx = margin / aspect;
  const x = pos.endsWith('left') ? mx + w / 2 : pos.endsWith('right') ? 1 - mx - w / 2 : 0.5;
  const y = pos.startsWith('top') ? margin + inset + h / 2 : 1 - margin - inset - h / 2;
  return { x, y };
}

export const keepInside = (c: { x: number; y: number }, w: number, h: number): { x: number; y: number } => ({
  x: Math.min(1 - w / 2, Math.max(w / 2, c.x)),
  y: Math.min(1 - h / 2, Math.max(h / 2, c.y)),
});
