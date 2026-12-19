import { askJson, DeepSeekError, type Message } from './deepseek.js';
import { THAI, type Cue } from './review.js';

// A second translation of ONE line in the translation check, from DeepSeek or Google. The result is only sent back to
// the page (it fills the textarea); nothing is written until the user presses Save. Same rules as the runner: the
// glossary applies, and Thai or Chinese letters never get through.

export type TranslateEngine = 'deepseek' | 'google';
export const ENGINES: TranslateEngine[] = ['deepseek', 'google'];

const NEAR = 2;

export const parseGlossary = (text: string): [string, string][] =>
  text.split(/\r?\n/).map((l) => l.split('=')).filter((p) => p.length === 2 && p[0]!.trim() && p[1]!.trim()).map((p) => [p[0]!.trim(), p[1]!.trim()]);

// Why a new line is unusable ([] means fine). Used on both engines' answers.
export const lineProblems = (km: string): string[] => (!km.trim() ? ['The Khmer text is empty.'] : THAI.test(km) ? ['It has Thai or Chinese letters. Write only Khmer script.'] : []);

// `maxLength` (Khmer letters, spaces not counted) is set when the page asks for a shorter line. It is a hint to the
// model, which cannot count exactly, so the page shows the result for the user to read before saving.
export function promptFor(cues: Cue[], at: number, glossary: [string, string][], style: string, maxLength?: number, why?: string, current?: string): Message[] {
  const table = glossary.map(([zh, km]) => `${zh} = ${km}`).join('\n');
  const near = cues.slice(Math.max(0, at - NEAR), at + NEAR + 1);
  const lines = near.map((c) => `${c.n === cues[at]!.n ? '>>' : '  '} ${c.n}. ${c.zh} => ${c.n === cues[at]!.n ? '?' : c.km}`).join('\n');
  const shorter = maxLength
    ? `\n\nThis line is too long for its time slot, so the dub would have to be sped up a lot. Make it clearly shorter: about ${maxLength} Khmer letters or fewer, spaces not counted. Keep the meaning and cut filler words first.`
    : '';
  // The check's own reason, sent only when the line is flagged: the current Khmer was rejected for this, so fix it.
  // `current` is the page's edited draft (what `why` was computed from); the saved file's text is the fallback.
  const flagged = why ? `\n\nThe current Khmer for this line was flagged in the translation check: ${why}\nCurrent Khmer: ${current ?? cues[at]!.km}\nFix that problem in the new line.`
    : current !== undefined ? `\n\nCurrent Khmer (the owner's draft): ${current}` : '';
  return [
    {
      role: 'system',
      content: `You translate one subtitle line of a drama into Khmer for dubbing.\n\n${style}\n\nGLOSSARY (always use these exact Khmer terms when the source term appears):\n${table || '(none)'}\n\nAnswer with one JSON object: {"km": "<the Khmer for the line marked >>>"}.`,
    },
    { role: 'user', content: `Neighbouring lines are context only (their Khmer is already done). Translate only the line marked >>:\n${lines}${shorter}${flagged}` },
  ];
}

// Google cannot be told a glossary, so each glossary term in the Chinese is swapped for a token and back afterwards.
// ponytail: Google may still alter a token; the user reads the result before saving. Upgrade: translate around the
// terms.
export function protectTerms(zh: string, glossary: [string, string][]) {
  const terms: string[] = [];
  let text = zh;
  for (const [t, km] of [...glossary].sort((a, b) => b[0].length - a[0].length)) {
    if (!text.includes(t)) continue;
    text = text.split(t).join(` ZQ${terms.length}Z `);
    terms.push(km);
  }
  return { text, restore: (km: string) => km.replace(/ZQ\s*(\d+)\s*Z/gi, (m, i: string) => terms[Number(i)] ?? m).replace(/\s+/g, ' ').trim() };
}

export async function viaGoogle(zh: string, sourceLanguage: string, glossary: [string, string][], doFetch: typeof fetch = fetch, target = 'km'): Promise<string> {
  const { text, restore } = protectTerms(zh, glossary);
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sourceLanguage || 'auto')}&tl=${target}&dt=t&q=${encodeURIComponent(text)}`;
  let r: Response;
  try {
    r = await doFetch(url, { signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new DeepSeekError('No internet connection, or Google did not answer in 20 s.', 502);
  }
  if (!r.ok) throw new DeepSeekError(`Google answered ${r.status}. Try again later.`, 502);
  const body = (await r.json().catch(() => null)) as unknown;
  const parts = Array.isArray(body) && Array.isArray(body[0]) ? (body[0] as unknown[]) : [];
  return restore(parts.map((p) => (Array.isArray(p) && typeof p[0] === 'string' ? p[0] : '')).join(''));
}

export interface RetranslateDeps {
  key: string | undefined;
  fetch?: typeof fetch;
  glossary: string;
  style: string;
  sourceLanguage: string;
}

// `at` is the 0-based position of the line. Throws an Error the page can show; never returns an unusable line.
// `maxLength` asks DeepSeek for a shorter line; Google cannot be told and ignores it.
export async function retranslateLine(deps: RetranslateDeps, engine: TranslateEngine, cues: Cue[], at: number, maxLength?: number, why?: string, current?: string): Promise<string> {
  const cue = cues[at];
  if (!cue) throw new Error('n: no such line');
  if (!cue.zh.trim()) throw new Error('This line has no original text to translate.');
  const glossary = parseGlossary(deps.glossary);
  if (engine === 'google') {
    const km = (await viaGoogle(cue.zh, deps.sourceLanguage, glossary, deps.fetch)).replace(/\s+/g, ' ').trim();
    const bad = lineProblems(km);
    if (bad.length) throw new Error(`Google gave an unusable line: ${bad[0]}`);
    return km;
  }
  const out = await askJson<{ km?: unknown }>(
    { key: deps.key, ...(deps.fetch ? { fetch: deps.fetch } : {}) },
    promptFor(cues, at, glossary, deps.style, maxLength, why, current),
    (d) => lineProblems(typeof (d as { km?: unknown })?.km === 'string' ? (d as { km: string }).km : ''),
    { temperature: 0.7, repairs: 1 },
  );
  const km = typeof out?.km === 'string' ? out.km.replace(/\s+/g, ' ').trim() : '';
  if (!km) throw new Error('DeepSeek could not give a usable line. The old text is kept.');
  return km;
}
