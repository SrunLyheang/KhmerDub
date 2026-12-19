import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

export interface RunOptions {
  cwd?: string;
  onSpawn?: (child: ChildProcess) => void;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
  signal?: AbortSignal;
  env?: Record<string, string>; // Added to this child's environment only the AI key for the runner)
}

const TAIL_LINES = 40;
export const STOPPED_EXIT = 130;

// Children stopped through stopTree on Windows: they die without a signal (exit 1), so run reports them as stopped.
const stoppedTrees = new WeakSet<ChildProcess>();

// Stop a child and everything it started. On the Mac and Linux this is the signal, as it always was: the job CLI
// forwards SIGINT to the runner, which stops at a resumable point. Windows has no SIGINT for another process, and
// killing only `uv` leaves its Python running and holding the GPU, so the whole tree goes at once with taskkill /T.
export function stopTree(child: ChildProcess, sig: NodeJS.Signals = 'SIGINT', platform: NodeJS.Platform = process.platform, killer: typeof spawn = spawn): void {
  if (platform !== 'win32') {
    child.kill(sig);
    return;
  }
  if (child.pid === undefined || child.exitCode !== null) return;
  stoppedTrees.add(child);
  killer('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', (e) => console.error(`taskkill failed: ${e.message}`));
}

// Windows refuses a command line longer than 32,767 characters, and a part with many sped-up pauses has a filter of
// 30,000 to 70,000 's trims). So on Windows, an ffmpeg command over MAX_WIN_COMMAND has its longest filter values
// moved into files, passed as -/vf <file> (ffmpeg 7.0+ reads an option's value from a file this way). The Mac and
// Linux run every command as given. An older ffmpeg rejects "-/vf" as an unknown option: update it to 7.0+.
export const MAX_WIN_COMMAND = 30_000;
const FILE_OPTIONS = new Set(['-vf', '-af', '-filter_complex', '-filter:v', '-filter:a']);
export const commandLength = (cmd: string, args: readonly string[]) => args.reduce((n, a) => n + a.length + 3, cmd.length + 2);

// Pure: the arguments with the longest filter values swapped for files (`save` writes one and returns its path),
// longest first, until the command fits. Unchanged when it already fits or the program is not ffmpeg.
export function filtersToFiles(cmd: string, args: readonly string[], save: (text: string) => string, max = MAX_WIN_COMMAND): string[] {
  const out = [...args];
  if (!/^ffmpeg(\.exe)?$/i.test(path.win32.basename(cmd))) return out; // Win32: splits on / and \
  const at = out.flatMap((a, i) => (FILE_OPTIONS.has(a) && i + 1 < out.length ? [i] : [])).sort((a, b) => out[b + 1]!.length - out[a + 1]!.length);
  for (const i of at) {
    if (commandLength(cmd, out) <= max) break;
    out[i + 1] = save(out[i + 1]!);
    out[i] = `-/${out[i]!.slice(1)}`;
  }
  if (commandLength(cmd, out) > max) throw new Error(`ffmpeg command is still ${commandLength(cmd, out)} characters after moving its filters to files (limit ${max}); Windows would refuse it`);
  return out;
}

const abortError = (signal: AbortSignal) => Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' });

export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<{ code: number; stderrTail: string[] }> {
  if (process.platform !== 'win32' || commandLength(cmd, args) <= MAX_WIN_COMMAND) return spawnRun(cmd, args, opts);
  // Windows: a too-long ffmpeg command reads its filters from files in a folder of its own, removed afterwards.
  let dir: string | undefined;
  const save = (text: string) => {
    dir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'mt-filter-'));
    const file = path.join(dir, `f${fs.readdirSync(dir).length}.txt`);
    fs.writeFileSync(file, text);
    return file;
  };
  const done = () => {
    try {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      console.error(`could not remove ${dir}: ${(e as Error).message}`); // A leftover temp folder never changes the run's result
    }
  };
  let fileArgs: string[];
  try {
    fileArgs = filtersToFiles(cmd, args, save);
  } catch (e) {
    done();
    return Promise.reject(e);
  }
  return spawnRun(cmd, fileArgs, opts).finally(done);
}

function spawnRun(cmd: string, args: string[], opts: RunOptions): Promise<{ code: number; stderrTail: string[] }> {
  return new Promise((resolve, reject) => {
    // On Windows an abort stops the whole tree (yt-dlp starts ffmpeg), then rejects as Node's own abort does.
    const ownAbort = process.platform === 'win32' && opts.signal !== undefined;
    if (ownAbort && opts.signal!.aborted) return reject(abortError(opts.signal!));
    const child = spawn(cmd, args, { cwd: opts.cwd, signal: ownAbort ? undefined : opts.signal, env: opts.env ? { ...process.env, ...opts.env } : undefined, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    if (ownAbort) {
      const onAbort = () => {
        stopTree(child);
        reject(abortError(opts.signal!));
      };
      opts.signal!.addEventListener('abort', onAbort, { once: true });
      child.on('close', () => opts.signal!.removeEventListener('abort', onAbort));
    }
    const tail: string[] = [];
    opts.onSpawn?.(child);
    readline.createInterface({ input: child.stdout }).on('line', (l) => opts.onStdoutLine?.(l));
    readline.createInterface({ input: child.stderr }).on('line', (l) => {
      tail.push(l);
      if (tail.length > TAIL_LINES) tail.shift();
      opts.onStderrLine?.(l);
    });
    child.on('error', reject);
    // 'close' (not 'exit') fires after the streams are drained, so no output lines are lost. Killed by a signal: the
    // shell's 128 + signal number, so SIGINT (Stop) is 130. A tree stopped on Windows too.
    child.on('close', (code, sig) =>
      resolve({ code: stoppedTrees.has(child) ? STOPPED_EXIT : code ?? (sig ? 128 + (os.constants.signals[sig] ?? 0) : 1), stderrTail: tail }),
    );
  });
}

export function oneAtATime(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>) => {
    const p = tail.then(task);
    tail = p.catch(() => {});
    return p;
  };
}
