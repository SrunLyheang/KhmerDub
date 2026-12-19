import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';
import { renameRetryingSync } from './atomic.js';

// The AI service keys the user pastes on the page. Kept only in app/keys.json (mode 0600, git-ignored), handed to the
// Python runner in an environment variable, and never sent back to the page, printed or logged.
export const KEYS_FILE = path.join(ROOT, 'app', 'keys.json');
export const KEY_NAMES = ['deepseek', 'chatgpt', 'gemini', 'openrouter', 'siliconflow', 'zhipuai', 'openai-asr', 'bailian', 'elevenlabs', 'zernio', 'zernio2'] as const;
export type KeyName = (typeof KEY_NAMES)[number];
// The environment variable each key reaches the runner in (run_episode.py KEY_PARAMS reads and removes it).
export const KEY_ENV: Record<KeyName, string> = Object.fromEntries(
  KEY_NAMES.map((n) => [n, `MT_${n.toUpperCase().replace(/-/g, '_')}_KEY`]),
) as Record<KeyName, string>;

// How Test checks each key. A request that lists models or the account: no text is sent, nothing is paid. null = the
// service has no such free request (Test says so).
const bearer = (k: string) => ({ Authorization: `Bearer ${k}` });
const SERVICES: Record<KeyName, { label: string; test: null | { url: string; headers: (k: string) => Record<string, string> } }> = {
  deepseek: { label: 'DeepSeek', test: { url: 'https://api.deepseek.com/v1/models', headers: bearer } },
  chatgpt: { label: 'OpenAI', test: { url: 'https://api.openai.com/v1/models', headers: bearer } },
  'openai-asr': { label: 'OpenAI', test: { url: 'https://api.openai.com/v1/models', headers: bearer } },
  gemini: { label: 'Gemini', test: { url: 'https://generativelanguage.googleapis.com/v1beta/models', headers: (k) => ({ 'x-goog-api-key': k }) } },
  openrouter: { label: 'OpenRouter', test: { url: 'https://openrouter.ai/api/v1/key', headers: bearer } },
  siliconflow: { label: 'SiliconFlow', test: { url: 'https://api.siliconflow.cn/v1/models', headers: bearer } },
  bailian: { label: 'Alibaba Bailian', test: { url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/models', headers: bearer } },
  elevenlabs: { label: 'ElevenLabs', test: { url: 'https://api.elevenlabs.io/v1/user', headers: (k) => ({ 'xi-api-key': k }) } },
  zhipuai: { label: 'Zhipu', test: null },
  zernio: { label: 'Zernio', test: { url: 'https://zernio.com/api/v1/accounts', headers: bearer } },
  zernio2: { label: 'Zernio', test: { url: 'https://zernio.com/api/v1/accounts', headers: bearer } },
};

type Stored = Partial<Record<KeyName, { key: string; savedAt: string }>>;

export class KeyError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function keyName(v: unknown): KeyName {
  if (!KEY_NAMES.includes(v as KeyName)) throw new KeyError(`name: must be one of ${KEY_NAMES.join(', ')}`);
  return v as KeyName;
}

// A missing or unreadable file means no keys (the runner then leaves pyVideoTrans's own key alone).
export function loadKeys(file = KEYS_FILE): Stored {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    const out: Stored = {};
    for (const n of KEY_NAMES) {
      const e = (raw as Record<string, { key?: unknown; savedAt?: unknown }>)[n];
      if (e && typeof e.key === 'string' && typeof e.savedAt === 'string') out[n] = { key: e.key, savedAt: e.savedAt };
    }
    return out;
  } catch {
    return {};
  }
}

// Written to a temp file that is 0600 from the start, then renamed: the key is never readable by others, even
// briefly.
function write(data: Stored, file: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    renameRetryingSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true }); // Never leave a stray copy of the key behind
    throw e;
  }
}

// The error message never contains the key.
export function saveKey(name: unknown, key: unknown, file = KEYS_FILE, now = new Date()): void {
  const n = keyName(name);
  const k = typeof key === 'string' ? key.trim() : '';
  if (k.length < 20 || k.length > 200 || /\s/.test(k)) throw new KeyError('That does not look like an API key (20 to 200 characters, no spaces)');
  write({ ...loadKeys(file), [n]: { key: k, savedAt: now.toISOString() } }, file);
}

export function removeKey(name: unknown, file = KEYS_FILE): void {
  const n = keyName(name);
  const all = loadKeys(file);
  if (!all[n]) throw new KeyError('no key saved for that service', 404);
  delete all[n];
  write(all, file);
}

type PublicKey = { saved: boolean; savedAt?: string; fromEnv?: boolean };

// Environment keys can be used but cannot be tested or removed as saved keys.
export function publicKeys(file = KEYS_FILE, env = process.env): Record<KeyName, PublicKey> {
  const all = loadKeys(file);
  const view = {} as Record<KeyName, PublicKey>;
  for (const name of KEY_NAMES) {
    const stored = all[name];
    view[name] = stored ? { saved: true, savedAt: stored.savedAt } : { saved: false };
    if (!stored && name === 'deepseek' && env[FALLBACK_ENV.deepseek]) view[name].fromEnv = true;
  }
  return view;
}

// Keys the runner never gets (it only needs the AI services pyVideoTrans calls).
const SERVER_ONLY: readonly KeyName[] = ['zernio', 'zernio2'];

// Python reads MT_DEEPSEEK_KEY. Use the same fallback as doctor when no key was saved.
export function keyEnv(file = KEYS_FILE, env = process.env): Record<string, string> {
  const all = loadKeys(file);
  const keys: Record<string, string> = {};
  for (const name of KEY_NAMES) {
    if (SERVER_ONLY.includes(name)) continue;
    const key = all[name]?.key || (name === 'deepseek' && env[FALLBACK_ENV.deepseek]);
    if (key) keys[KEY_ENV[name]] = key;
  }
  return keys;
}

// A key saved on the page wins; the environment variable is the fallback.
const FALLBACK_ENV = { zernio: 'ZERNIO_API_KEY', zernio2: 'ZERNIO_API_KEY_2', deepseek: 'DEEPSEEK_API_KEY' } as const;
export function savedKey(name: keyof typeof FALLBACK_ENV, file = KEYS_FILE): string | undefined {
  return loadKeys(file)[name]?.key || process.env[FALLBACK_ENV[name]] || undefined;
}

// Asks the service for its model list (or account): no text is sent and nothing is paid. Plain answers, never the
// key.
export async function testKey(name: unknown, file = KEYS_FILE, doFetch: typeof fetch = fetch): Promise<string> {
  const n = keyName(name);
  const k = loadKeys(file)[n];
  if (!k) throw new KeyError('no key saved for that service', 404);
  const { label, test } = SERVICES[n];
  if (!test) return `${label} has no free way to test a key: start a short movie to try it`;
  try {
    const r = await doFetch(test.url, { headers: test.headers(k.key), signal: AbortSignal.timeout(10_000) });
    if (r.ok) return 'Working ✓';
    if (r.status === 400 || r.status === 401 || r.status === 403) return `${label} refused this key (${r.status}): check it or make a new one`;
    return `${label} answered ${r.status}: try again later`;
  } catch {
    return `No internet connection, or ${label} did not answer in 10 s`;
  }
}
