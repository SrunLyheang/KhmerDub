import fs from 'node:fs';
import path from 'node:path';
import { askJson, type AskDeps, type Message } from '../translate/deepseek.js';
import { endOf } from './cliffhanger.js';
import { probeDuration } from '../media/ffprobe.js';
import { readCues, type Cue } from '../translate/review.js';
import { cutVideo } from './trim.js';

// A part posted to YouTube must be 3:00 or less to be a Short (YouTube's own rule). A longer part is cut to the best
// stretch DeepSeek finds, ending on a cliffhanger line. The cut is a copy, epNN_short.mp4; the part is never touched.

export const SHORT_TRIGGER_SEC = 179;
export const SHORT_TARGET_SEC = 178;
export const SHORT_MIN_SEC = 30;
const LEAD_SEC = 0.2;

export function spanOf(from: Cue, to: Cue, durationSec: number): { start: number; end: number } {
  return { start: Math.max(0, from.start / 1000 - LEAD_SEC), end: endOf(to, durationSec) };
}

export function promptFor(cues: Cue[], durationSec: number, maxSec: number): Message[] {
  const lines = cues.map((c) => `${c.n}. [${(c.start / 1000).toFixed(1)}-${(c.end / 1000).toFixed(1)}s] ${c.zh || '(no original)'} | ${c.km}`).join('\n');
  return [
    {
      role: 'system',
      content:
        `You cut one episode of a Chinese short drama into a YouTube Short no longer than the limit given with the lines. Pick ONE continuous stretch of lines that a new viewer can follow from its first line (the start of a scene or an exchange), holds the most gripping part of the episode, and ends right after a cliffhanger line: a reveal, a threat, a shocking line, a decision about to be made. Never end on a line that resolves the scene. ` +
        'If the episode is only a little longer than the limit, keep its beginning and end on the best cliffhanger that fits. ' +
        'The stretch runs from the start of line "from" to the end of line "to"; check its length with the times. ' +
        'Answer with one JSON object: {"from": <first line number>, "to": <last line number>, "reason": "<one short English sentence>"}.',
    },
    { role: 'user', content: `The Short may be at most ${Math.floor(maxSec)} seconds. The episode is ${durationSec.toFixed(1)} seconds. Lines (number. [start-end] original | Khmer):\n${lines}` },
  ];
}

export interface ShortPick {
  from: number;
  to: number;
  reason: string;
}

export function problems(d: unknown, cues: Cue[], durationSec: number, maxSec: number): string[] {
  const { from, to } = (d ?? {}) as { from?: unknown; to?: unknown };
  const a = cues.find((c) => c.n === from);
  const b = cues.find((c) => c.n === to);
  if (!a || !b) return [`"from" and "to" must be line numbers from the list.`];
  if (a.n > b.n) return [`"from" (${a.n}) must not come after "to" (${b.n}).`];
  const { start, end } = spanOf(a, b, durationSec);
  const len = end - start;
  if (len > maxSec) return [`Lines ${a.n} to ${b.n} last ${len.toFixed(1)} seconds; the limit is ${Math.floor(maxSec)}. Pick a shorter stretch.`];
  if (len < SHORT_MIN_SEC) return [`Lines ${a.n} to ${b.n} last only ${len.toFixed(1)} seconds; pick at least ${SHORT_MIN_SEC}.`];
  return [];
}

export async function pickShort(deps: AskDeps, cues: Cue[], durationSec: number, maxSec: number): Promise<ShortPick> {
  const out = await askJson<{ from: number; to: number; reason?: unknown }>(deps, promptFor(cues, durationSec, maxSec), (d) => problems(d, cues, durationSec, maxSec), { temperature: 0.4, repairs: 2 });
  if (!out || problems(out, cues, durationSec, maxSec).length) throw new Error('DeepSeek could not pick a stretch for the Short. Try again.');
  const reason = typeof out.reason === 'string' ? out.reason.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  return { from: out.from, to: out.to, reason };
}

// When DeepSeek could not pick and the user pressed "Post with the first 3 minutes": the part from its start to the
// end of the last line that fits, so it never stops mid-sentence (no line fits: the first maxSec).
export function firstStretch(cues: Cue[], durationSec: number, maxSec: number): { start: number; end: number } {
  const fits = cues.filter((c) => endOf(c, durationSec) <= maxSec).at(-1);
  return { start: 0, end: fits ? endOf(fits, durationSec) : Math.min(maxSec, durationSec) };
}

const read = (f: string) => (fs.existsSync(f) ? fs.promises.readFile(f, 'utf8') : Promise.resolve(''));

export async function shortCopy(deps: AskDeps, o: { video: string; km: string; source: string; epId: string; maxSec: number; first?: boolean; lane?: (fn: () => Promise<void>) => Promise<unknown> }) {
  const cues = readCues(await read(o.km), await read(o.source)).filter((c) => c.zh.trim() || c.km.trim());
  if (!cues.length) throw new Error('This part has no subtitle lines to pick a Short from');
  const durationSec = await probeDuration(o.video);
  const pick = o.first ? { from: cues[0]!.n, to: cues[0]!.n, reason: 'the first minutes (DeepSeek not asked)' } : await pickShort(deps, cues, durationSec, o.maxSec);
  const { start, end } = o.first ? firstStretch(cues, durationSec, o.maxSec) : spanOf(cues.find((c) => c.n === pick.from)!, cues.find((c) => c.n === pick.to)!, durationSec);
  const file = path.join(path.dirname(o.video), `${o.epId}_short.mp4`);
  await (o.lane ?? ((fn) => fn()))(() => cutVideo(o.video, file, start, end));
  return { file, start, end, ...pick };
}
