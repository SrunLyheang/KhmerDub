import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../core/atomic.js';
import { PYVT_DIR } from '../core/config.js';
import { askJson, type AskDeps, type Message } from '../translate/deepseek.js';
import { checkStory, readStory, saveStory, STORY_SYSTEM } from '../library/coverPrompt.js';
import { keyEnv } from '../core/keys.js';
import { proxyEnv } from '../server/notify.js';
import { targetOf } from '../render/options.js';
import { mmss, PlanError, type PlanOpts } from './plan.js';
import { jobDir, readProgress } from '../core/progress.js';
import { parseRunnerLine, pythonEnv, statusLine } from '../render/runner.js';
import { run } from '../core/proc.js';
import { parseSrt } from '../render/subtitles.js';

// Story cuts. The whole film is transcribed once, DeepSeek picks where each part ends (a line, so never mid-sentence)
// and which earlier line the next part replays from, and the next part starts there: a short replay of the old scene,
// then the story.

export interface Line {
  n: number;
  start: number;
  end: number;
  text: string;
}

export interface StoryPick {
  cut: number;
  replayFrom: number;
  reason: string;
}

export interface StoryCut {
  start: number;
  end: number;
  replaySec: number;
  reason?: string;
}

export const REPLAY_MIN = 10;
export const REPLAY_MAX = 40;
const ROOM = 0.3; // Picture kept after the cut line ends (never past the next line's start)
const CONTEXT_LINES = 80;

export const linesFrom = (srt: string): Line[] => parseSrt(srt).map((c, i) => ({ n: i + 1, start: c.startMs / 1000, end: c.endMs / 1000, text: c.text }));

const cutTime = (lines: Line[], l: Line, durationSec: number) => Math.min(durationSec, l.end + ROOM, lines[l.n]?.start ?? Infinity);

export type Picker = (shown: Line[], candidates: Line[], cutAfter: number) => Promise<StoryPick>;

// Pure apart from `pick`: seconds in, parts out. Windows run from the story position (where new story began), not
// from the replay.
export async function planStory(durationSec: number, lines: Line[], opts: PlanOpts, pick: Picker): Promise<StoryCut[]> {
  const min = opts.minMin * 60;
  const max = opts.maxMin * 60;
  const minRest = opts.minRestMin * 60;
  const out: StoryCut[] = [];
  let story = 0;
  let fileStart = 0;
  while (durationSec - story > max) {
    const inWindow = lines.filter((l) => l.end - story >= min && l.end - story <= max && cutTime(lines, l, durationSec) < durationSec);
    let candidates = inWindow.filter((l) => durationSec - l.end >= minRest);
    if (!candidates.length) candidates = inWindow;
    if (!candidates.length) throw new PlanError(`no subtitle line between ${mmss(story + min)} and ${mmss(story + max)}`);
    const last = candidates[candidates.length - 1]!;
    const shown = lines.filter((l) => l.n <= last.n).slice(-CONTEXT_LINES);
    const visible = candidates.filter((c) => shown.some((r) => r.n === c.n) && shown.some((r) => c.end - r.start >= REPLAY_MIN));
    if (!visible.length) throw new PlanError(`no subtitle line with enough story before it between ${mmss(story + min)} and ${mmss(story + max)}`);
    const p = await pick(shown, visible, story);
    const cue = visible.find((l) => l.n === p.cut)!;
    const replay = lines.find((l) => l.n === p.replayFrom)!;
    const end = cutTime(lines, cue, durationSec);
    out.push({ start: fileStart, end, replaySec: story - fileStart, ...(p.reason ? { reason: p.reason } : {}) });
    story = end;
    fileStart = Math.max(0, Math.min(replay.start - 0.2, end - REPLAY_MIN));
  }
  const prev = out.at(-1);
  if (prev && durationSec - story < minRest) {
    if (durationSec - prev.start > opts.maxMergedMin * 60) {
      throw new PlanError(`last ${mmss(durationSec - story)} is too short for its own part, and merging it would make a part of ${mmss(durationSec - prev.start)} (limit ${mmss(opts.maxMergedMin * 60)})`);
    }
    prev.end = durationSec;
  } else out.push({ start: fileStart, end: durationSec, replaySec: story - fileStart });
  return out;
}

export function promptFor(shown: Line[], candidates: Line[], story: number, summary?: string | null): Message[] {
  const ok = candidates.map((c) => c.n);
  const lines = shown.map((l) => `${l.n}. [${l.start.toFixed(1)}s-${l.end.toFixed(1)}s] ${l.text}`).join('\n');
  return [
    {
      role: 'system',
      content:
        'You cut a Chinese short drama into episodes. Choose (1) "cut": the line the episode ends on, so viewers badly want the next one: a reveal, a threat, a shocking line, a decision about to be made; never a line that resolves the scene; ' +
        'it must be one of the candidate line numbers given after the lines. ' +
        `(2) "replayFrom": an earlier line where the NEXT episode starts, replaying the last part of this scene so viewers remember it before the story goes on. It must start a natural sentence or exchange and be ${REPLAY_MIN} to ${REPLAY_MAX} seconds before the end of the cut line; pick the beginning of the moment that makes the cut line land. ` +
        'Answer with one JSON object: {"cut": <line number>, "replayFrom": <line number>, "reason": "<one short English sentence>"}.',
    },
    { role: 'user', content: `${summary ? `The whole film, in short: ${summary}\n\n` : ''}Lines (number. [start-end] text):\n${lines}\n\nNew story of this episode began at ${story.toFixed(1)}s. "cut" must be one of these line numbers: ${ok[0]}..${ok.at(-1)} (candidates: ${ok.join(', ')}).` },
  ];
}

const TRANSCRIPT_MAX = 12_000;

// The film's story, told once from the transcript and kept in jobs/<id>/story.json (shared with the cover prompt).
// `redo` (the film was transcribed again) tells it again. Never fatal: the cuts work without it.
export async function ensureStory(videoId: string, lines: Line[], deps: AskDeps, redo = false, jobsDir?: string): Promise<string | null> {
  const saved = redo ? null : await readStory(videoId, jobsDir);
  if (saved) return saved;
  try {
    const out = await askJson<{ story: string }>(
      deps,
      [{ role: 'system', content: STORY_SYSTEM }, { role: 'user', content: `Lines:\n${lines.map((l) => l.text).join('\n').slice(0, TRANSCRIPT_MAX)}` }],
      (d) => {
        try {
          checkStory(d);
          return [];
        } catch (e) {
          return [(e as Error).message];
        }
      },
      { temperature: 0.8, repairs: 1 },
    );
    if (!out) return null;
    const story = checkStory(out);
    await saveStory(videoId, story, new Date(), jobsDir);
    return story;
  } catch (e) {
    console.error(`could not tell the story (the cuts go on without it): ${(e as Error).message}`);
    return null;
  }
}

export function deepseekPicker(deps: AskDeps, summary?: string | null): Picker {
  return async (shown, candidates, story) => {
    const ok = new Map(candidates.map((c) => [c.n, c]));
    const byN = new Map(shown.map((l) => [l.n, l]));
    const check = (d: unknown): string[] => {
      const { cut, replayFrom } = (d ?? {}) as { cut?: number; replayFrom?: number };
      const c = typeof cut === 'number' ? ok.get(cut) : undefined;
      if (!c) return [`"cut" must be one of these line numbers: ${[...ok.keys()].join(', ')}.`];
      const r = typeof replayFrom === 'number' ? byN.get(replayFrom) : undefined;
      if (!r) return [`"replayFrom" must be a line number from the list above.`];
      const len = c.end - r.start;
      return len >= REPLAY_MIN && len <= REPLAY_MAX ? [] : [`"replayFrom" line ${r.n} starts ${len.toFixed(1)} s before the cut line ends; it must be ${REPLAY_MIN} to ${REPLAY_MAX} s.`];
    };
    const out = await askJson<{ cut: number; replayFrom: number; reason?: unknown }>(deps, promptFor(shown, candidates, story, summary), check, { temperature: 0.4, repairs: 2 });
    if (!out) throw new PlanError('DeepSeek could not pick a cut. Try again.');
    return { cut: out.cut, replayFrom: out.replayFrom, reason: typeof out.reason === 'string' ? out.reason.replace(/\s+/g, ' ').trim().slice(0, 200) : '' };
  };
}

export async function transcribe(videoId: string, redo = false, jobsDir?: string): Promise<Line[]> {
  const p = await readProgress(videoId, jobsDir);
  if (!p) throw new Error(`no such job: ${videoId}`);
  const dir = jobDir(videoId, jobsDir);
  const outDir = path.join(dir, 'work', 'story');
  const keep = path.join(outDir, 'lines.json');
  if (!redo && fs.existsSync(keep)) return JSON.parse(fs.readFileSync(keep, 'utf8')) as Line[];
  const configFile = path.join(outDir, 'config.json');
  await writeJsonAtomic(configFile, { video: path.join(dir, 'source.mp4'), outDir, target: targetOf(p.options), options: p.options, stopAfter: 'recogn' });
  let final: ReturnType<typeof parseRunnerLine> | undefined;
  const { code, stderrTail } = await run('uv', ['run', '--no-sync', 'python', '../app/py/run_episode.py', configFile], {
    cwd: PYVT_DIR,
    env: { ...keyEnv(), ...proxyEnv(), ...pythonEnv() },
    onStdoutLine: (l) => {
      const r = parseRunnerLine(l);
      if (r.kind === 'stage') console.log(`transcribing the whole film: ${r.stage} ${r.status}`);
      else final = r;
    },
    onStderrLine: (l) => {
      const s = statusLine(l);
      if (s) console.log(`  ${s}`);
    },
  });
  if (final?.kind === 'fail') throw new Error(`transcription: ${final.error}`);
  if (code !== 0 || final?.kind !== 'review') throw new Error(`transcription: runner exited with code ${code}. ${stderrTail.slice(-5).join(' | ')}`);
  const lines = linesFrom(fs.readFileSync(final.sourceSrt, 'utf8'));
  await writeJsonAtomic(keep, lines);
  return lines;
}
