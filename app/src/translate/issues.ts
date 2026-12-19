import { THAI } from './review.js';

const KHMER = /[\u1780-\u17FF]/;
// User's rule: a word in English letters used more than 5 times in the part is a name and is fine. Keep in step with
// web/src/logic/flagged.ts latinNames.
const LATIN_WORDS = /[A-Za-z]{2,}/g;
function latinNames(kms: string[]): Set<string> {
  const n = new Map<string, number>();
  for (const km of kms) for (const w of km.match(LATIN_WORDS) ?? []) n.set(w.toLowerCase(), (n.get(w.toLowerCase()) ?? 0) + 1);
  return new Set([...n].filter(([, c]) => c > 5).map(([w]) => w));
}
import type { Episode } from '../core/progress.js';

const SEVERE = 1;
export const ONE_GENDER = { share: 0.9, minLines: 10 }; // Ponytail: a fixed share; a film of one gender trips it, tick it off

export interface VoicesRaw {
  lines: number;
  male: number;
  female: number;
}

export interface Issue {
  key: string; // "<ep>:<kind>:<where>:<flag>", the same place and problem keeps the same key from run to run
  ep: string;
  kind: 'sync' | 'clips' | 'cliffhanger' | 'translation' | 'voices';
  flag: string;
  severe: boolean;
  line?: number;
  start?: number;
  end?: number;
  at?: { start: number; end: number };
  value?: number;
  note?: string;
  zh?: string;
  km?: string;
}
export interface Entry {
  issue: Issue;
  seen: string;
  fixedAt?: string;
  by?: 'auto' | 'you';
}
export type Store = Record<string, Entry>;

interface SyncRaw {
  flagged: { line: number; start: number; end: number; flags: string[]; detail: Record<string, number> }[];
  missingSpeech: { start: number; end: number }[];
}
export interface CueText {
  n: number;
  start?: number;
  end?: number;
  zh: string;
  km: string;
}

// What is wrong with one part now. `known` lists the key prefixes this look could really judge: an old issue under
// one of them that is no longer found is fixed; one under a prefix we could not read (no report, part running) stays
// as it was. khmer: the movie is made in Khmer (not 's English), so a line with no Khmer letters is a leftover.
export function collect(ep: Pick<Episode, 'id' | 'status' | 'missingClips' | 'audit'>, sync: SyncRaw | undefined, cues: CueText[] | undefined, voices?: VoicesRaw, khmer = true): { issues: Issue[]; known: string[] } {
  const issues: Issue[] = [];
  const known: string[] = [];
  const text = (n: number) => {
    const c = cues?.find((x) => x.n === n);
    return c ? { zh: c.zh, km: c.km, ...(c.start !== undefined && c.end !== undefined ? { at: { start: c.start / 1000, end: c.end / 1000 } } : {}) } : {};
  };
  if (sync) {
    known.push(`${ep.id}:sync:`);
    for (const r of sync.flagged) {
      for (const flag of r.flags) {
        const value = r.detail[flag];
        issues.push({ key: `${ep.id}:sync:l${r.line}:${flag}`, ep: ep.id, kind: 'sync', flag, severe: Math.abs(value ?? 0) >= SEVERE, line: r.line, start: r.start, end: r.end, ...(value !== undefined ? { value } : {}), ...text(r.line) });
      }
    }
    for (const g of sync.missingSpeech) {
      issues.push({ key: `${ep.id}:sync:g${g.start}:missingSpeech`, ep: ep.id, kind: 'sync', flag: 'missingSpeech', severe: g.end - g.start >= SEVERE, start: g.start, end: g.end, value: g.end - g.start });
    }
  }
  if (ep.status === 'done') {
    known.push(`${ep.id}:clips:`, `${ep.id}:cliffhanger:`);
    if (ep.missingClips) issues.push({ key: `${ep.id}:clips:all:missingClips`, ep: ep.id, kind: 'clips', flag: 'missingClips', severe: true, value: ep.missingClips });
    const m = /Cliffhanger skipped: ([^·]*)/.exec(ep.audit ?? '');
    if (m) issues.push({ key: `${ep.id}:cliffhanger:all:cliffhangerSkipped`, ep: ep.id, kind: 'cliffhanger', flag: 'cliffhangerSkipped', severe: false, note: m[1]!.trim() });
  }
  if (voices) {
    known.push(`${ep.id}:voices:`);
    const [g, n] = voices.female >= voices.male ? ['woman', voices.female] : ['man', voices.male];
    if (voices.lines >= ONE_GENDER.minLines && n / voices.lines >= ONE_GENDER.share) {
      issues.push({ key: `${ep.id}:voices:all:oneGender`, ep: ep.id, kind: 'voices', flag: 'oneGender', severe: false, value: n, note: `${n} of ${voices.lines} lines have the ${g}'s voice` });
    }
  }
  if (cues) {
    known.push(`${ep.id}:translation:`);
    const names = latinNames(cues.map((c) => c.km));
    for (const c of cues) {
      // NoKhmer: words but not one Khmer letter (an English leftover; a word used more than 5 times is a name and
      // fine). Edge may refuse it, so warn, not block.
      const flag = THAI.test(c.km) ? 'thai' : !c.km.trim() && c.zh.trim() ? 'emptyLine' : khmer && !KHMER.test(c.km) && (c.km.match(LATIN_WORDS) ?? []).some((w) => !names.has(w.toLowerCase())) ? 'noKhmer' : '';
      if (flag) issues.push({ key: `${ep.id}:translation:l${c.n}:${flag}`, ep: ep.id, kind: 'translation', flag, severe: flag !== 'noKhmer', line: c.n, ...text(c.n) });
    }
  }
  return { issues, known };
}

export function reconcile(store: Store, issues: Issue[], known: string[], now: string): Store {
  const out: Store = { ...store };
  const live = new Set<string>();
  for (const issue of issues) {
    live.add(issue.key);
    const old = out[issue.key];
    out[issue.key] = !old || old.by === 'auto' ? { issue, seen: now } : { ...old, issue };
  }
  for (const [key, e] of Object.entries(out)) {
    if (!live.has(key) && !e.fixedAt && known.some((p) => key.startsWith(p))) out[key] = { issue: e.issue, seen: e.seen, fixedAt: now, by: 'auto' };
  }
  return out;
}

export function setFixed(store: Store, key: string, fixed: boolean, now: string): Store {
  const e = store[key];
  if (!e) throw new Error(`no such issue: ${key}`);
  return { ...store, [key]: fixed ? { issue: e.issue, seen: e.seen, fixedAt: now, by: 'you' } : { issue: e.issue, seen: e.seen } };
}
