import fs from 'node:fs';
import path from 'node:path';
import { writeTextAtomic } from '../core/atomic.js';
import { probeDuration } from '../media/ffprobe.js';
import { askJson, type AskDeps, type Message } from '../translate/deepseek.js';
import { encodeVideo } from '../media/encoder.js';
import { settings } from '../core/config.js';
import { run } from '../core/proc.js';
import { readCues, type Cue } from '../translate/review.js';

// A copy of a finished part that ends on its most suspenseful line. Only the last WINDOW_MS are searched, and the cut
// lands on the end of a subtitle line, so it never stops mid-sentence. The original part is never touched.

export const WINDOW_MS = 120_000;
export const MIN_LINES = 3;
const ROOM_SEC = 0.3;
const FADE_SEC = 0.4;

export const windowCues = (cues: Cue[], durationMs: number): Cue[] =>
  cues.filter((c) => c.end >= durationMs - WINDOW_MS && (c.zh.trim() || c.km.trim()) && endOf(c, durationMs / 1000) < durationMs / 1000);

export function promptFor(window: Cue[]): Message[] {
  const lines = window.map((c) => `${c.n}. [${(c.end / 1000).toFixed(1)}s] ${c.zh || '(no original)'} | ${c.km}`).join('\n');
  return [
    {
      role: 'system',
      content:
        'You edit the ending of one episode of a Chinese short drama. From the last lines below, pick the ONE line after which to end the episode so viewers badly want the next one: a reveal, a threat, a shocking line, a decision about to be made. Never pick a line that resolves the scene. ' +
        'Answer with one JSON object: {"n": <the line number>, "reason": "<one short English sentence>"}.',
    },
    { role: 'user', content: `Lines of the last two minutes (number. [end time] original | Khmer):\n${lines}` },
  ];
}

export interface Pick {
  n: number;
  reason: string;
}

export async function pickCliffhanger(deps: AskDeps, window: Cue[]): Promise<Pick> {
  const ok = new Set(window.map((c) => c.n));
  const out = await askJson<{ n?: unknown; reason?: unknown }>(
    deps,
    promptFor(window),
    (d) => (ok.has((d as { n?: number })?.n as number) ? [] : [`"n" must be one of these line numbers: ${[...ok].join(', ')}.`]),
    { temperature: 0.4, repairs: 1 },
  );
  if (!out || typeof out.n !== 'number') throw new Error('DeepSeek could not pick an ending. Try again.');
  const reason = typeof out.reason === 'string' ? out.reason.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  return { n: out.n, reason };
}

// Km.srt cut after line `n`: lines are never renumbered, so the first `n` blocks are the lines that stay.
const blocksOf = (srt: string) => srt.replace(/^﻿/, '').split(/\r?\n[ \t]*\r?\n/).map((b) => b.trim()).filter((b) => b.includes('-->'));

export function trimSrt(srt: string, n: number): string {
  return `${blocksOf(srt).slice(0, n).join('\n\n')}\n`;
}

export function mergeTrimmed(full: string, trimmed: string): string {
  const head = blocksOf(trimmed);
  return `${[...head, ...blocksOf(full).slice(head.length)].join('\n\n')}\n`;
}

export const endOf = (cue: Cue, durationSec: number): number => Math.min(durationSec, cue.end / 1000 + ROOM_SEC);

export async function trimVideo(src: string, out: string, endSec: number): Promise<void> {
  const fadeAt = Math.max(0, endSec - FADE_SEC);
  await encodeVideo(out, ['-i', src, '-t', endSec.toFixed(3), '-af', `afade=t=out:st=${fadeAt.toFixed(3)}:d=${FADE_SEC}`],
    { what: 'ending cut', quality: settings.burnQuality, audio: '160k' });
}

const read = (f: string) => (fs.existsSync(f) ? fs.promises.readFile(f, 'utf8') : Promise.resolve(''));

export async function cliffhangerCopy(deps: AskDeps, o: { video: string; km: string; source: string; epId: string; lane?: (fn: () => Promise<void>) => Promise<unknown> }) {
  const out = path.dirname(o.video);
  const kmText = await read(o.km);
  const cues = readCues(kmText, await read(o.source));
  const durationSec = await probeDuration(o.video);
  const window = windowCues(cues, durationSec * 1000);
  if (window.length < MIN_LINES) {
    throw Object.assign(new Error(`Fewer than ${MIN_LINES} usable lines in the last 2 minutes (lines at the very end leave nothing to trim): no usable cut point`), { status: 409 });
  }
  const pick = await pickCliffhanger(deps, window);
  const cue = window.find((c) => c.n === pick.n)!;
  const cutAt = endOf(cue, durationSec);
  const file = `${o.epId}_cliffhanger.mp4`;
  await (o.lane ?? ((fn) => fn()))(async () => {
    await trimVideo(o.video, path.join(out, file), cutAt);
    await writeTextAtomic(path.join(out, `${path.basename(o.km, '.srt')}_cliffhanger.srt`), trimSrt(kmText, pick.n));
  });
  return { cutAt, n: pick.n, km: cue.km, zh: cue.zh, reason: pick.reason, file };
}
