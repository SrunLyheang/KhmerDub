import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { JOBS_DIR } from '../core/config.js';
import { askJson, DeepSeekError } from '../translate/deepseek.js';
import { formatTable, type Group } from './insights.js';
import { renameRetryingSync } from '../core/atomic.js';

// Py + api/agent_notes.py: the assistant's notes on what works, jobs/agent/learnings.md. DeepSeek reads the results
// table (insights.ts) and writes claims, each naming the groups of the table it rests on. Every claim is checked
// here: the groups exist, none is "too few to tell" (a group that small is never a pattern), every number in it is
// one the table shows, written as digits, and it does not talk about a small group it did not name. The file is
// rendered from the claims that passed, so each carries its n. The notes are rewritten only while the user chats, and
// only when the table changed since they were written (a fingerprint of the table is the file's first line), so an
// unchanged table costs no call. A table no valid notes could be written for is not tried again until it changes. If
// DeepSeek can't be reached, the notes already there stay.

export const MAX_CLAIMS = 6;
export const CLAIM_MAX = 240;
const MAX_GROUPS = 3;
const NUMBER = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'twenty', 'thirty', 'hundred', 'thousand', 'million', 'dozen', 'twice', 'double', 'triple', 'half'];
const WORD = new RegExp(`\\b(${WORDS.join('|')})\\b`, 'gi');
const HEADER = /^<!-- results ([0-9a-f]{16}) -->$/;
export const HOW_WRITTEN = 'Written by the assistant from the results table and checked by the app: every claim rests only on groups the table does not call too few to tell, and shows its n.';

const PROMPT = [
  'You write the notes on what seems to work for one creator who posts Khmer-dubbed Chinese short-drama episodes to Facebook, TikTok and YouTube.',
  'You are given a results table: the posts of each platform grouped by when they went out (weekday, slot of the day, hour), each group with how many posts it holds (n) and their median views.',
  'Reply with one JSON object and nothing else:',
  '{"claims":[{"groups":[{"platform":"tiktok","factor":"slot","value":"evening"},{"platform":"tiktok","factor":"slot","value":"morning"}],"says":"On tiktok, evening posts have a higher median than morning posts: 12,400 views against 900."}]}',
  'Rules:',
  '1. A claim rests on 1 to 3 groups, copied exactly from the table: platform, factor and value.',
  '2. A group marked "too few to tell" is never a pattern: never make a claim about it, and never mention its name in a claim.',
  '3. Every number in "says" must be a number the table shows, written the way the table writes it, as digits. Do not add, divide, round or compare numbers into new ones (no "3x", no "about 10k", no percentages). Never write a number as a word.',
  '4. Say what the numbers show and no more: no advice, no guess about why, no word like "always".',
  '5. Medians are of views per post. Never mix platforms in one number.',
  '6. If nothing stands out, reply {"claims":[]}.',
  `At most ${MAX_CLAIMS} claims, each at most ${CLAIM_MAX} characters.`,
].join('\n');

type Key = string;
interface Claim {
  groups: { platform: string; factor: string; value: string }[];
  says: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const keyOf = (g: { platform: string; factor: string; value: string }): Key => `${g.platform}|${g.factor}|${g.value}`;

export const numbersIn = (text: string): Set<number> => new Set([...text.matchAll(NUMBER)].map((m) => Number(m[0].replace(/,/g, ''))));

export function numberErrors(text: string, known: Set<number>, where: string, source: string): string[] {
  return [
    ...[...text.matchAll(NUMBER)].filter((m) => !known.has(Number(m[0].replace(/,/g, '')))).map((m) => `${where} mentions ${m[0]}, which is not a number in ${source}`),
    ...[...text.matchAll(WORD)].map((m) => `${where} uses the word "${m[0]}"; write numbers as digits`),
  ];
}

export function checkNotes(data: unknown, groups: Group[], table: string): string[] {
  if (!isObj(data) || !Array.isArray(data.claims)) return ['Answer with {"claims": [...]}.'];
  const claims = data.claims;
  const errors: string[] = [];
  if (claims.length > MAX_CLAIMS) errors.push(`${claims.length} claims; at most ${MAX_CLAIMS}`);
  const byKey = new Map(groups.map((g) => [keyOf(g), g]));
  const known = numbersIn(table);
  claims.forEach((c, i) => {
    const where = `claim ${i + 1}`;
    if (!isObj(c) || typeof c.says !== 'string' || !Array.isArray(c.groups)) {
      errors.push(`${where}: must be {"groups": [...], "says": "..."}`);
      return;
    }
    const says = c.says.trim();
    if (!says || says.length > CLAIM_MAX) errors.push(`${where}: "says" must be 1 to ${CLAIM_MAX} characters`);
    if (c.groups.length < 1 || c.groups.length > MAX_GROUPS) errors.push(`${where}: name 1 to ${MAX_GROUPS} groups it rests on`);
    const named = new Set<Key>();
    c.groups.forEach((g, j) => {
      if (!isObj(g) || typeof g.platform !== 'string' || typeof g.factor !== 'string' || typeof g.value !== 'string') {
        errors.push(`${where}: group ${j + 1} must be {"platform", "factor", "value"}`);
        return;
      }
      const k = keyOf(g as Claim['groups'][number]);
      named.add(k);
      const found = byKey.get(k);
      if (!found) errors.push(`${where}: group ${j + 1} "${g.platform} · ${g.factor} · ${g.value}" is not a group in the table; copy platform, factor and value exactly`);
      else if (!found.enough) errors.push(`${where}: group ${j + 1} "${g.platform} · ${g.factor} · ${g.value}" has n=${found.n}, which is too few to tell: do not make a claim about it`);
    });
    errors.push(...numberErrors(says, known, where, 'the results table'));
    const platforms = new Set([...named].map((k) => k.split('|')[0]));
    for (const g of groups) {
      if (g.enough || named.has(keyOf(g)) || !platforms.has(g.platform) || /^\d+$/.test(g.value)) continue;
      if (new RegExp(`\\b${g.value.toLowerCase()}\\b`).test(says.toLowerCase())) errors.push(`${where} talks about "${g.value}", a group on ${g.platform} with n=${g.n}: too few to tell, leave it out`);
    }
  });
  return errors;
}

export function renderNotes(claims: Claim[], groups: Group[]): string {
  const byKey = new Map(groups.map((g) => [keyOf(g), g]));
  const lines = ['# What seems to work', '', HOW_WRITTEN, ''];
  if (!claims.length) lines.push('Nothing stands out yet.');
  for (const c of claims) {
    const basis = c.groups.map((g) => `n=${byKey.get(keyOf(g))!.n} for ${g.platform} · ${g.factor} · ${g.value}`).join('; ');
    lines.push(`- ${c.says.split(/\s+/).join(' ')} (${basis})`);
  }
  return lines.join('\n') + '\n';
}

export function makeAgentNotes(deps: { jobsDir?: string; key: () => string | undefined; fetch?: typeof fetch }) {
  const file = path.join(deps.jobsDir ?? JOBS_DIR, 'agent', 'learnings.md');
  let failedFor: string | null = null;

  function read(): [string | null, string] {
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      return [null, ''];
    }
    const nl = text.indexOf('\n');
    const m = HEADER.exec((nl < 0 ? text : text.slice(0, nl)).trim());
    return m ? [m[1]!, text.slice(nl + 1).trim()] : [null, text.trim()];
  }

  return {
    // The notes for the chat, rewritten first if the table changed. "" when there are none yet. Never throws for
    // DeepSeek: the notes already there are used instead.
    async current(groups: Group[]): Promise<string> {
      const table = formatTable(groups);
      const key = createHash('sha256').update(table).digest('hex').slice(0, 16);
      const [written, notes] = read();
      if (written === key || failedFor === key || !groups.length) return notes;
      let data: { claims: Claim[] } | null;
      try {
        data = await askJson<{ claims: Claim[] }>({ key: deps.key(), ...(deps.fetch ? { fetch: deps.fetch } : {}) }, [{ role: 'system', content: PROMPT }, { role: 'user', content: `Results table:\n${table}` }], (d) => checkNotes(d, groups, table), { temperature: 0.2 });
      } catch (e) {
        if (!(e instanceof DeepSeekError)) throw e;
        return notes;
      }
      if (!data) {
        failedFor = key;
        return notes;
      }
      const text = renderNotes(data.claims, groups);
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, `<!-- results ${key} -->\n${text}`);
        renameRetryingSync(`${file}.tmp`, file);
      } catch (e) {
        failedFor = key; // The notes are a help, never a reason a chat fails
        console.error(`assistant notes not saved: ${(e as Error).message}`);
      }
      return text.trim();
    },
  };
}

export type AgentNotes = ReturnType<typeof makeAgentNotes>;
