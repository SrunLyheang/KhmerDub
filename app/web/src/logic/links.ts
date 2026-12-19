// The page uses the server's own site table (src/source/sources.ts is pure, no Node), so the two never disagree.
import { parseVideoUrl } from '../../../src/source/sources.js';

export { urlFor } from '../../../src/source/sources.js';

export type LinkLine =
  | { line: number; text: string; status: 'ok'; id: string; site: string }
  | { line: number; text: string; status: 'bad'; why: string }
  | { line: number; text: string; status: 'dup'; id: string; of: number };

export function parseLinks(text: string): LinkLine[] {
  const seen = new Map<string, number>();
  const out: LinkLine[] = [];
  text.split('\n').forEach((raw, i) => {
    const t = raw.trim();
    if (!t) return;
    let src;
    try {
      src = parseVideoUrl(t);
    } catch (e) {
      return void out.push({ line: i + 1, text: t, status: 'bad', why: e instanceof Error ? e.message : String(e) });
    }
    const first = seen.get(src.id);
    if (first !== undefined) return void out.push({ line: i + 1, text: t, status: 'dup', id: src.id, of: first });
    seen.set(src.id, i + 1);
    out.push({ line: i + 1, text: t, status: 'ok', id: src.id, site: src.site });
  });
  return out;
}
