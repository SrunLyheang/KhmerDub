// Rules about Options that the server and the page both use. Pure: no Node imports, so web/src/logic/options.ts
// imports this file itself (as links.ts imports sources.ts) and the two can never disagree. Typed by shape, not by
// Options, because the page has its own Options type (web/src/api/types.ts).

type Band = { top: number; height: number };
type Rect = { x: number; y: number; w: number; h: number };

// Deep equality for JSON-shaped values: same keys, same values, arrays only equal arrays.
export function sameOptions(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => k in b && sameOptions((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export function changedSections<T extends object>(old: T, next: T): (keyof T & string)[] {
  const keys = new Set([...Object.keys(old), ...Object.keys(next)]) as Set<keyof T & string>;
  return [...keys].filter((k) => !sameOptions(old[k], next[k]));
}

export function afterDubOnly<T extends { audio: object }>(old: T, next: T): boolean {
  const plain = (o: T): T => {
    const { loudness: _loudness, music: _music, ...audio } = o.audio as Record<string, unknown>;
    return { ...o, audio };
  };
  return changedSections(plain(old), plain(next)).every((k) => k === 'subtitles');
}

export function zoomFactor(band: Band): number | null {
  const keep = band.top + band.height / 2 > 0.5 ? band.top - 0.01 : 1 - band.top - band.height - 0.01;
  return keep >= 0.8 - 1e-9 ? 1 / keep : null;
}

export function bandToCrop(band: Band, crop: Rect): Band | null {
  const top = (band.top - crop.y) / crop.h;
  const bottom = top + band.height / crop.h;
  if (Math.min(1, bottom) - Math.max(0, top) < (bottom - top) / 2) return null;
  const height = Math.min(0.5, Math.max(0.03, Math.min(1, bottom) - Math.max(0, top)));
  return { top: Math.min(Math.max(0, top), 1 - height), height };
}
export function bandFromCrop(band: Band, crop: Rect): Band {
  const height = Math.max(0.03, band.height * crop.h);
  return { top: Math.min(crop.y + band.top * crop.h, 1 - height), height };
}
