// The user uploads their voice clip on the page for "My voice (cloned)". The file (voice memo, mp3, wav or a video)
// is converted to the plain WAV OmniVoice wants, its silent ends trimmed, its length checked, and its words guessed
// by the local Whisper model. It waits as a *pending* clip until the user fixes the words, ticks "This is my own
// voice" and saves: only then does it replace app/voice/<lang>.wav + <lang>.txt, which the runner reads
// (app/py/my_voice.py). The clip never leaves this Mac and is git-ignored.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { renameRetrying, writeTextAtomic } from '../core/atomic.js';
import { PYVT_DIR, ROOT } from '../core/config.js';
import { probeDuration } from '../media/ffprobe.js';
import { run } from '../core/proc.js';

// OmniVoice generated sample/km.wav without a reference speaker. Its prompt in sample/km.txt
// may differ from the audio, so use it only to try “My voice (cloned)”. If neither saved file
// exists, copy both files from app/voice/sample/ into app/voice/ before selecting that voice.
// For a better clone, record 5–10 seconds of clear Khmer speech in a quiet room and correct
// the transcript to match exactly. convertArgs prepares the mono 24 kHz, 16-bit WAV.
export const VOICE_DIR = path.join(ROOT, 'app', 'voice');
export const VOICE_LANGS = ['km'] as const;
export type VoiceLang = (typeof VOICE_LANGS)[number];
export const MIN_S = 3; // Keep in step with app/py/my_voice.py MIN_S / MAX_S
export const MAX_S = 15;
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
export const MAX_WORDS_CHARS = 1000;
const SILENCE = 'silenceremove=start_periods=1:start_duration=0.05:start_threshold=-45dB';
export const TRIM_FILTER = `${SILENCE},areverse,${SILENCE},areverse`;

export class VoiceError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface SavedClip { seconds: number; words: string; savedAt: string }
export interface PendingClip { seconds: number; guess: string; note?: string }
export interface VoiceState { saved: SavedClip | null; pending: PendingClip | null }
export interface Cut { from?: number; to?: number }
export type Guess = (wav: string, lang: VoiceLang) => Promise<{ text?: string; error?: string }>;

export const voiceLang = (v: unknown): VoiceLang => {
  if (!VOICE_LANGS.includes(v as VoiceLang)) throw new VoiceError('lang: your own voice is only set up for Khmer ("km")');
  return v as VoiceLang;
};
export const savedFiles = (lang: VoiceLang, dir = VOICE_DIR) => ({ wav: path.join(dir, `${lang}.wav`), txt: path.join(dir, `${lang}.txt`) });
export const pendingFiles = (lang: VoiceLang, dir = VOICE_DIR) => ({ wav: path.join(dir, `.pending-${lang}.wav`), json: path.join(dir, `.pending-${lang}.json`) });
export const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

export function parseCut(fromRaw: string | null, toRaw: string | null): Cut {
  const num = (raw: string | null, name: string) => {
    if (raw === null || raw.trim() === '') return undefined;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) throw new VoiceError(`${name}: must be a number of seconds, 0 or more`);
    return n;
  };
  const from = num(fromRaw, 'from');
  const to = num(toRaw, 'to');
  if (from !== undefined && to !== undefined && to <= from) throw new VoiceError('to: must be after from');
  return { ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) };
}

export function convertArgs(input: string, output: string, cut: Cut): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', input,
    ...(cut.from !== undefined ? ['-ss', String(cut.from)] : []),
    ...(cut.to !== undefined ? ['-t', String(cut.to - (cut.from ?? 0))] : []),
    '-vn', '-ac', '1', '-ar', '24000', '-sample_fmt', 's16', '-af', TRIM_FILTER, output,
  ];
}

export function lengthProblem(seconds: number): string | null {
  if (seconds < MIN_S) return `After trimming the silence the clip is ${seconds.toFixed(1)} s: it needs at least ${MIN_S} s of speech. Is there sound in it? (A longer recording? Pick the piece with From/To.)`;
  if (seconds > MAX_S) return `The clip is ${seconds.toFixed(1)} s long: OmniVoice needs ${MIN_S}-${MAX_S} s (5-10 s is best). Use From/To to pick one or two clean sentences.`;
  return null;
}

export const guessWords: Guess = async (wav, lang) => {
  let last = '';
  const { code, stderrTail } = await run('uv', ['run', '--no-sync', 'python', '../app/py/voice_words.py', wav, lang], {
    cwd: PYVT_DIR,
    env: process.platform === 'win32' ? { PYTHONUTF8: '1' } : {},
    onStdoutLine: (l) => void (l.trim() && (last = l)),
  });
  try {
    return JSON.parse(last) as { text?: string; error?: string };
  } catch {
    return { error: `the word guess stopped (code ${code}): ${stderrTail.slice(-2).join(' | ')}` };
  }
};

async function readJsonOr<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.promises.readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export async function voiceState(lang: VoiceLang, dir = VOICE_DIR, probe = probeDuration): Promise<VoiceState> {
  const s = savedFiles(lang, dir);
  let saved: SavedClip | null = null;
  if (fs.existsSync(s.wav) && fs.existsSync(s.txt)) {
    const words = oneLine(await fs.promises.readFile(s.txt, 'utf8'));
    const seconds = await probe(s.wav).catch(() => 0);
    saved = { seconds: Math.round(seconds * 10) / 10, words, savedAt: (await fs.promises.stat(s.wav)).mtime.toISOString() };
  }
  const p = pendingFiles(lang, dir);
  const pending = fs.existsSync(p.wav) ? await readJsonOr<PendingClip>(p.json) : null;
  return { saved, pending };
}

export function hasSavedClip(lang: VoiceLang, dir = VOICE_DIR): boolean {
  const s = savedFiles(lang, dir);
  try {
    return fs.statSync(s.wav).size > 0 && oneLine(fs.readFileSync(s.txt, 'utf8')) !== '';
  } catch {
    return false;
  }
}

export interface PrepareDeps { dir?: string; guess?: Guess; probe?: typeof probeDuration; ffmpeg?: (args: string[]) => Promise<{ code: number; stderrTail: string[] }>; maxBytes?: number }

// Upload -> pending clip. The saved clip is never touched here. Throws VoiceError for the user's mistakes.
export async function prepareClip(input: Readable, lang: VoiceLang, cut: Cut, deps: PrepareDeps = {}): Promise<PendingClip> {
  const dir = deps.dir ?? VOICE_DIR;
  const maxBytes = deps.maxBytes ?? MAX_UPLOAD_BYTES;
  await fs.promises.mkdir(dir, { recursive: true });
  const id = randomUUID();
  const part = path.join(dir, `.upload-${id}.part`);
  const tmp = path.join(dir, `.convert-${id}.wav`);
  const upload = fs.createWriteStream(part);
  // An oversized first chunk can reject the pipeline while the file is still opening.
  // Wait for close even on error so the open cannot recreate the file after cleanup.
  const closed = new Promise<void>((resolve) => upload.once('close', resolve));
  try {
    let size = 0;
    await pipeline(
      input,
      async function* (src: AsyncIterable<Buffer>) {
        for await (const chunk of src) {
          size += chunk.length;
          if (size > maxBytes) throw new VoiceError(`The file is over ${Math.round(maxBytes / 1024 / 1024)} MB: cut the piece with your voice first.`, 413);
          yield chunk;
        }
      },
      upload,
    );
    if (size === 0) throw new VoiceError('The file is empty.');
    const ffmpeg = deps.ffmpeg ?? ((args: string[]) => run('ffmpeg', args));
    const { code } = await ffmpeg(convertArgs(part, tmp, cut));
    if (code !== 0 || !fs.existsSync(tmp) || fs.statSync(tmp).size <= 44) {
      throw new VoiceError('No sound could be read from this file: pick a voice memo (.m4a), .mp3, .wav or a video with sound. (With From/To set, is From inside the recording?)');
    }
    const seconds = await (deps.probe ?? probeDuration)(tmp).catch(() => 0);
    const problem = lengthProblem(seconds);
    if (problem) throw new VoiceError(problem);
    const g = await (deps.guess ?? guessWords)(tmp, lang).catch((e: Error) => ({ error: e.message }) as { text?: string; error?: string });
    const guess = oneLine(g.text ?? '').slice(0, MAX_WORDS_CHARS);
    const pending: PendingClip = {
      seconds: Math.round(seconds * 10) / 10,
      guess,
      ...(g.error ? { note: `The words could not be guessed (${g.error.slice(0, 200)}): type them yourself.` } : guess ? {} : { note: 'No words were heard: type them yourself.' }),
    };
    const p = pendingFiles(lang, dir);
    await renameRetrying(tmp, p.wav);
    await writeTextAtomic(p.json, JSON.stringify(pending));
    return pending;
  } finally {
    await closed;
    await fs.promises.rm(part, { force: true });
    await fs.promises.rm(tmp, { force: true });
  }
}

export async function saveClip(lang: VoiceLang, wordsRaw: unknown, mine: unknown, dir = VOICE_DIR): Promise<{ words: string }> {
  if (mine !== true) throw new VoiceError('Tick "This is my own voice": only your own voice may be cloned.');
  if (typeof wordsRaw !== 'string' || !oneLine(wordsRaw)) throw new VoiceError('Write exactly what is said in the clip: the clone needs the words.');
  const words = oneLine(wordsRaw);
  if (words.length > MAX_WORDS_CHARS) throw new VoiceError(`The words are over ${MAX_WORDS_CHARS} characters: a 3-15 s clip says far less. Check the box.`);
  const p = pendingFiles(lang, dir);
  if (!fs.existsSync(p.wav)) throw new VoiceError('There is no new clip to save: upload one first.', 409);
  const s = savedFiles(lang, dir);
  const txtTmp = `${s.txt}.${randomUUID()}.tmp`;
  await fs.promises.writeFile(txtTmp, `${words}\n`, 'utf8');
  await renameRetrying(p.wav, s.wav);
  await renameRetrying(txtTmp, s.txt);
  await fs.promises.rm(p.json, { force: true });
  return { words };
}
