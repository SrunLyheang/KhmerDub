import { explain, type Explained } from './syncReport.js';

export interface ReportIssue {
  key: string;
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
export interface ReportEntry {
  issue: ReportIssue;
  seen: string;
  fixedAt?: string;
  by?: 'auto' | 'you';
}
export interface ReportData {
  parts: { id: string; title: string; status: string }[];
  entries: ReportEntry[];
}
export type Show = 'open' | 'fixed' | 'all';

export const words = ({ issue: i }: ReportEntry): Explained => explain(i.flag, i.value, i.start !== undefined && i.end !== undefined ? { start: i.start, end: i.end } : undefined);

export const counts = (entries: ReportEntry[]): { open: number; fixed: number } => {
  const fixed = entries.filter((e) => e.fixedAt).length;
  return { open: entries.length - fixed, fixed };
};

export function openPlaces(entries: ReportEntry[]): string[][] {
  const at = new Map<string, string[]>();
  for (const { issue: i, fixedAt } of entries) {
    if (fixedAt) continue;
    const k = `${i.ep}:${i.line !== undefined ? `l${i.line}` : i.start !== undefined ? `t${i.start}` : i.kind}`;
    at.set(k, [...(at.get(k) ?? []), i.flag]);
  }
  return [...at.values()];
}

const order = (a: ReportEntry, b: ReportEntry): number =>
  Number(!!a.fixedAt) - Number(!!b.fixedAt) || Number(b.issue.severe) - Number(a.issue.severe) || (a.issue.start ?? a.issue.line ?? 0) - (b.issue.start ?? b.issue.line ?? 0);

export function byPart(data: ReportData, show: Show): { part: ReportData['parts'][number]; entries: ReportEntry[] }[] {
  const keep = (e: ReportEntry) => show === 'all' || (show === 'fixed') === !!e.fixedAt;
  return data.parts
    .map((part) => ({ part, entries: data.entries.filter((e) => e.issue.ep === part.id && keep(e)).sort(order) }))
    .filter((g) => g.entries.length > 0);
}
