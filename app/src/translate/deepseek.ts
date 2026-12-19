import { API_URL, MODEL, NO_THINKING } from '../posting/advisor.js';

// One JSON-mode call to DeepSeek whose answer is checked, and sent back with what is wrong at most `repairs` times
// (AI-fundamentals llm/repair.py). `check` returns plain lines the model can act on; [] means the answer is good. The
// key goes only in the Authorization header: never in a message, a log or an error.

const TIMEOUT_MS = 60_000;

export type Message = { role: 'system' | 'user' | 'assistant'; content: string };

export class DeepSeekError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface AskDeps {
  key: string | undefined;
  fetch?: typeof fetch;
  noKey?: string; // What to say without a key
}

// The answer as parsed JSON once `check` passes it, or null when every try failed the check. A failed call (no key,
// no answer, refused key) throws a DeepSeekError the caller can show.
export async function askJson<T>(deps: AskDeps, messages: Message[], check: (data: unknown) => string[], opts: { temperature?: number; repairs?: number } = {}): Promise<T | null> {
  if (!deps.key) throw new DeepSeekError(deps.noKey ?? 'Add a DeepSeek key in Settings → AI keys.', 503);
  const doFetch = deps.fetch ?? fetch;
  const convo = [...messages];
  for (let attempt = 0; attempt <= (opts.repairs ?? 2); attempt++) {
    let r: Response;
    try {
      r = await doFetch(API_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${deps.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: MODEL, thinking: NO_THINKING, temperature: opts.temperature ?? 0.5, response_format: { type: 'json_object' }, messages: convo }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new DeepSeekError('No internet connection, or DeepSeek did not answer in 60 s.', 502);
    }
    if (r.status === 401 || r.status === 403) throw new DeepSeekError('DeepSeek refused the key. Check it in Settings → AI keys.', 502);
    if (r.status === 402) throw new DeepSeekError('The DeepSeek account has no balance left.', 502);
    if (!r.ok) throw new DeepSeekError(`DeepSeek answered ${r.status}. Try again later.`, 502);
    let text = '';
    let data: unknown;
    let errors: string[];
    try {
      const body = (await r.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_cache_hit_tokens?: number; prompt_cache_miss_tokens?: number } };
      const u = body.usage;
      if (u?.prompt_cache_hit_tokens !== undefined) console.log(`deepseek cache: ${u.prompt_cache_hit_tokens} tokens reused, ${u.prompt_cache_miss_tokens ?? 0} new`);
      text = body.choices?.[0]?.message?.content ?? '';
      data = JSON.parse(text);
      errors = check(data);
    } catch {
      errors = ['Answer with one JSON object and nothing else.'];
    }
    if (!errors.length) return data as T;
    convo.push({ role: 'assistant', content: text || '(empty)' }, { role: 'user', content: `That answer has problems. Fix them and answer again with the whole JSON object:\n- ${errors.join('\n- ')}` });
  }
  return null;
}
