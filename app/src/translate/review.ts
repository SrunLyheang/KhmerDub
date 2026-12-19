// The translation check. Pure text work on km.srt, the source srt and app/glossary.txt; the server does the files.

// Thai or Chinese letters. The AI translator sometimes slips a Thai word into a Khmer line (they share words and look
// alike); the user's rule is that Thai never reaches a subtitle or the voice, so every way a Khmer line is written
// refuses it. Chinese, Japanese and Korean letters too: Google sometimes hands a line back untranslated ("那就红薯三百斤")
// or leaves one word in ("越"), and that passed every check until Edge failed on it after the whole dub. Punctuation
// is not counted. Keep in step with run_episode.py THAI.
export const THAI = /[\u0900-\u109F぀-ヿ㐀-鿿豈-﫿가-힯]/;
export const thaiLines = (cues: { n: number; km: string }[]): number[] => cues.filter((c) => THAI.test(c.km)).map((c) => c.n);

export interface Cue {
  n: number; // 1-based line number, the key of speaker.json (auto voices), so lines are never added, removed or moved
  start: number;
  end: number;
  zh: string;
  km: string;
}

interface Block {
  time: string;
  start: number;
  end: number;
  text: string;
}

const ms = (t: string) => {
  const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(t);
  if (!m) throw new Error(`bad SRT time: ${t.trim()}`);
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4]!.padEnd(3, '0').slice(0, 3));
};

// Unlike subtitles.ts parseSrt, a cue with no text is kept: an empty Khmer line is exactly what the editor must show.
function blocks(text: string): Block[] {
  const out: Block[] = [];
  for (const block of text.replace(/^﻿/, '').split(/\r?\n[ \t]*\r?\n/)) {
    const lines = block.split(/\r?\n/);
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at]!.split('-->');
    out.push({ time: lines[at]!.trim(), start: ms(a!), end: ms(b!), text: lines.slice(at + 1).join(' ').replace(/\s+/g, ' ').trim() });
  }
  return out;
}

export function readCues(kmText: string, sourceText: string): Cue[] {
  const zh = blocks(sourceText);
  return blocks(kmText).map((b, i) => ({ n: i + 1, start: b.start, end: b.end, zh: zh[i]?.text ?? '', km: b.text }));
}

export function applyEdits(kmText: string, edited: unknown, allowEmpty = false): string {
  const old = blocks(kmText);
  if (!Array.isArray(edited)) throw new Error('cues: must be a list');
  if (edited.length !== old.length) throw new Error(`cues: ${edited.length} lines sent, the file has ${old.length}; lines cannot be added or removed`);
  const texts = edited.map((c: unknown, i) => {
    const o = (c ?? {}) as Record<string, unknown>;
    const b = old[i]!;
    if (o.n !== i + 1) throw new Error(`line ${i + 1}: lines cannot be moved`);
    if (o.start !== b.start || o.end !== b.end) throw new Error(`line ${i + 1}: times cannot change`);
    const km = typeof o.km === 'string' ? o.km.replace(/\s+/g, ' ').trim() : '';
    if (!km && !allowEmpty) throw new Error(`line ${i + 1}: the Khmer text is empty (turn on Allow empty lines to keep it empty)`);
    if (THAI.test(km)) throw new Error(`line ${i + 1}: has Thai or Chinese letters; write it in Khmer`);
    return km;
  });
  return old.map((b, i) => `${i + 1}\n${b.time}\n${texts[i]}\n`).join('\n');
}

export type Gender = 'male' | 'female';
export function checkGenders(raw: unknown, lineCount: number): Record<string, Gender> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('genders: must be { "<line>": "male" | "female" }');
  const out: Record<string, Gender> = {};
  for (const [n, g] of Object.entries(raw)) {
    const i = Number(n);
    if (!Number.isInteger(i) || i < 1 || i > lineCount) throw new Error(`genders: no line ${n}`);
    if (g !== 'male' && g !== 'female') throw new Error(`genders: line ${n} must be "male" or "female"`);
    out[String(i)] = g;
  }
  return out;
}

export function addTerm(glossary: string, zhIn: unknown, kmIn: unknown): { text: string; added: boolean; line: string } {
  const clean = (v: unknown, what: string) => {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s || s.length > 100) throw new Error(`${what}: 1 to 100 characters`);
    if (/[=\r\n]/.test(s)) throw new Error(`${what}: no "=" or line break inside a term`);
    return s;
  };
  const zh = clean(zhIn, 'zh');
  const km = clean(kmIn, 'km');
  if (THAI.test(km)) throw new Error('km: has Thai or Chinese letters; write it in Khmer');
  const existing = glossary.split(/\r?\n/).find((l) => l.split('=')[0]!.trim() === zh);
  if (existing !== undefined) return { text: glossary, added: false, line: existing.trim() };
  const line = `${zh}=${km}`;
  const sep = glossary === '' || glossary.endsWith('\n') ? '' : '\n';
  return { text: `${glossary}${sep}${line}\n`, added: true, line };
}

export function checkGlossary(text: unknown): string {
  if (typeof text !== 'string') throw new Error('text: must be a string');
  const lines: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (line === '') return;
    const parts = line.split('=');
    if (parts.length !== 2) throw new Error(`line ${i + 1}: needs exactly one "=" (中文=ខ្មែរ)`);
    const [zh, km] = parts.map((s) => s.trim()) as [string, string];
    if (!zh || zh.length > 100 || !km || km.length > 100) throw new Error(`line ${i + 1}: each side needs 1 to 100 characters`);
    if (THAI.test(km)) throw new Error(`line ${i + 1}: the Khmer side has Thai or Chinese letters`);
    lines.push(`${zh}=${km}`);
  });
  return lines.length ? `${lines.join('\n')}\n` : '';
}
