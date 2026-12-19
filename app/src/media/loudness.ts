import fs from 'node:fs';
import path from 'node:path';
import { run } from '../core/proc.js';
import { swapFile } from '../core/atomic.js';

// Optional "even out the loudness" (options.audio.loudness): every part plays at the same level, the one the
// platforms play at, so no part is much quieter or louder than the next and the voice is not lost on a phone speaker.
// EBU R128 in two passes: measure, then one linear gain (loudnorm linear=true), so the mix between voice and music is
// kept as pyVideoTrans made it. If the gain would push the peaks over TP, loudnorm turns the loudest moments down
// instead (its dynamic mode). The picture is copied, never re-encoded.
export const LOUDNESS = { I: -14, TP: -1.5, LRA: 11 };

export interface Measured {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
}

export function parseLoudnorm(stderr: string): Measured | null {
  const m = /\{[^{}]*"input_i"[^{}]*\}/.exec(stderr);
  if (!m) return null;
  const j = JSON.parse(m[0]) as Record<string, unknown>;
  const keys = ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'] as const;
  if (!keys.every((k) => typeof j[k] === 'string' && Number.isFinite(Number(j[k])))) return null;
  return Object.fromEntries(keys.map((k) => [k, j[k]])) as unknown as Measured;
}

const target = `I=${LOUDNESS.I}:TP=${LOUDNESS.TP}:LRA=${LOUDNESS.LRA}`;

export function secondPass(m: Measured, sampleRate: number): string {
  return `loudnorm=${target}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,aresample=${sampleRate}`;
}

async function sampleRate(file: string): Promise<number> {
  const out: string[] = [];
  const { code } = await run('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate', '-of', 'csv=p=0', file], { onStdoutLine: (l) => out.push(l.trim()) });
  const rate = Number(out[0]);
  if (code !== 0 || !Number.isInteger(rate) || rate <= 0) throw new Error(`loudness: no audio sample rate in ${file}`);
  return rate;
}

export async function evenLoudness(input: string, kind: 'video' | 'sound' = 'video'): Promise<string> {
  const sound = kind === 'sound';
  const out = input.replace(/\.(mp4|m4a)$/i, '') + (sound ? '.even.m4a' : '.even.mp4');
  if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(input).mtimeMs) return out;
  const err: string[] = [];
  const measure = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', input, '-vn', '-af', `loudnorm=${target}:print_format=json`, '-f', 'null', '-'], { onStderrLine: (l) => err.push(l) });
  if (measure.code !== 0) throw new Error(`loudness: measuring failed (exit ${measure.code}): ${measure.stderrTail.slice(-3).join(' | ')}`);
  const m = parseLoudnorm(err.join('\n'));
  const part = `${out}.part${sound ? '.m4a' : '.mp4'}`;
  const audio = m ? ['-af', secondPass(m, await sampleRate(input)), '-c:a', 'aac', '-b:a', '192k'] : ['-c:a', 'copy'];
  const picture = sound ? [] : ['-map', '0:v:0', '-c:v', 'copy'];
  const { code, stderrTail } = await run('ffmpeg', ['-y', '-nostats', '-hide_banner', '-i', input, ...picture, '-map', '0:a:0', ...audio, '-movflags', '+faststart', part]);
  if (code !== 0) {
    fs.rmSync(part, { force: true });
    throw new Error(`loudness: ffmpeg failed (exit ${code}): ${stderrTail.slice(-5).join(' | ')}`);
  }
  await swapFile(part, out);
  return path.resolve(out);
}
