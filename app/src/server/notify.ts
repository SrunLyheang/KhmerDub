import { UI_SETTINGS_FILE } from '../core/config.js';
import { readFileSync } from 'node:fs';
import { readJson, writeJsonAtomic } from '../core/atomic.js';
import { run } from '../core/proc.js';

export type NotifyEvent =
  | { kind: 'done'; title: string; parts: number }
  | { kind: 'failed'; title: string; part?: string; reason?: string }
  | { kind: 'review'; title: string }
  | { kind: 'test-part'; title: string }
  | { kind: 'queue-empty' }
  | { kind: 'rerun'; title: string; original: string }
  | { kind: 'test' };

const clean = (s: string, max = 200) => {
  const t = s.replace(/["\\]/g, '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export function message(ev: NotifyEvent): string {
  switch (ev.kind) {
    case 'done':
      return clean(`Done: ${ev.title} (${ev.parts} ${ev.parts === 1 ? 'part' : 'parts'})`);
    case 'failed':
      return clean(`Failed: ${ev.title}${ev.part ? `, ${ev.part}` : ''}${ev.reason ? `: ${ev.reason}` : ''}`);
    case 'review':
      return clean(`Check translation: ${ev.title}`);
    case 'test-part':
      return clean(`Part 1 ready to check: ${ev.title}`);
    case 'queue-empty':
      return 'Queue finished';
    case 'rerun':
      return clean(`Render again finished: ${ev.title}. The original ${ev.original} is kept.`);
    case 'test':
      return 'Notifications work.';
  }
}

export const appleScript = (body: string) => `display notification "${clean(body)}" with title "KhmerDub" sound name "Glass"`;

export interface UiSettings {
  notify: boolean;
  proxy: string;
}

function parseUi(raw: { notify?: unknown; proxy?: unknown } | undefined): UiSettings {
  return { notify: typeof raw?.notify === 'boolean' ? raw.notify : true, proxy: typeof raw?.proxy === 'string' ? raw.proxy : '' };
}

export async function loadUiSettings(file = UI_SETTINGS_FILE): Promise<UiSettings> {
  try {
    return parseUi((await readJson(file)) as { notify?: unknown } | undefined);
  } catch {
    return parseUi(undefined);
  }
}

export const saveUiSettings = (s: UiSettings, file = UI_SETTINGS_FILE) => writeJsonAtomic(file, { notify: s.notify, proxy: s.proxy });

export function validateProxy(v: unknown): string {
  if (typeof v !== 'string') throw new Error('proxy: must be text');
  const p = v.trim();
  if (p && !/^(https?|socks5h?):\/\/([^\s:@/]+(:[^\s@/]*)?@)?[A-Za-z0-9.-]+:\d{1,5}\/?$/.test(p)) {
    throw new Error('proxy: must look like http://127.0.0.1:7890 (http, https or socks5), or be empty');
  }
  return p;
}

export function proxyEnv(file = UI_SETTINGS_FILE): Record<string, string> {
  let proxy = '';
  try {
    proxy = parseUi(JSON.parse(readFileSync(file, 'utf8'))).proxy;
  } catch {
  }
  return proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy } : {};
}

export interface Notifier {
  (ev: NotifyEvent): Promise<void>;
  blocked: () => boolean;
  supported: boolean; // False on Windows, where there is no osascript; the page says "Mac-only"
}

// The same text within 10 s is sent once. A test notification is sent even when switched off. on Windows nothing is
// sent at all (a Windows popup can come later).
export function makeNotifier(deps: {
  enabled: () => Promise<boolean>;
  send?: (script: string) => Promise<number>;
  now?: () => number;
  platform?: NodeJS.Platform;
}): Notifier {
  if ((deps.platform ?? process.platform) === 'win32') return Object.assign(async () => {}, { blocked: () => false, supported: false });
  const send = deps.send ?? (async (script: string) => (await run('osascript', ['-e', script])).code);
  const now = deps.now ?? Date.now;
  const last = new Map<string, number>();
  let blocked = false;
  const notify = async (ev: NotifyEvent) => {
    if (ev.kind !== 'test' && !(await deps.enabled())) return;
    const body = message(ev);
    const t = now();
    if (ev.kind !== 'test' && t - (last.get(body) ?? -Infinity) < 10_000) return;
    last.set(body, t);
    const code = await send(appleScript(body)).catch(() => 1);
    if (code !== 0 && !blocked) console.error('Mac notifications are blocked or osascript failed');
    blocked = code !== 0;
  };
  return Object.assign(notify, { blocked: () => blocked, supported: true });
}
