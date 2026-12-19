import { randomUUID } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

// Write next to the target under a name of its own, then rename: readers see the old file or the new one, never half
// of one, and two writers at once cannot trip over each other's temporary file. The data is flushed to disk before
// the rename, so a crash or power cut cannot leave the new name on a file whose contents never arrived. on Windows a
// rename over a file fails with EPERM / EBUSY / EACCES while antivirus or the search indexer has it open for a
// moment. Up to 5 more tries, 100 ms apart. Elsewhere those errors are real and fail at once, as before.
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
export async function renameRetrying(from: string, to: string, platform: NodeJS.Platform = process.platform, rename = fs.rename, waitMs = 100): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      return await rename(from, to);
    } catch (e) {
      if (platform !== 'win32' || tries >= 5 || !BUSY.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

// The same, for code that renames synchronously (most finished-file renames: ffmpeg wrote x.part.mp4, now it becomes
// x.mp4). The wait blocks the thread, but only on Windows and only while a file is busy: at most 5 × 100 ms.
export function renameRetryingSync(from: string, to: string, platform: NodeJS.Platform = process.platform, rename = fsSync.renameSync, waitMs = 100): void {
  for (let tries = 0; ; tries++) {
    try {
      return rename(from, to);
    } catch (e) {
      if (platform !== 'win32' || tries >= 5 || !BUSY.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    }
  }
}

// A finished video or sound file put in place (`<name>.part.mp4` → `<name>.mp4`, or the edited copy over the old
// one). The same retry as renameRetrying, but for longer (about 10 s): Windows Defender scans a fresh multi-GB video
// before it lets go of it, and the page's player may be reading the old file. If Windows still refuses, the error
// says so in plain words. Elsewhere it is one plain rename, as before.
export const SWAP_WAITS_MS = [100, 200, 400, 800, 1500, 2000, 2500, 2500];
export async function swapFile(from: string, to: string, platform: NodeJS.Platform = process.platform, rename = fs.rename, waits: readonly number[] = SWAP_WAITS_MS): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      return await rename(from, to);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? '';
      if (platform !== 'win32' || !BUSY.has(code)) throw e;
      if (tries >= waits.length) throw Object.assign(new Error(`Windows would not replace ${path.basename(to)}: another program has it open (the video player on the page, or antivirus scanning it). Close it and try again.`), { code });
      await new Promise((r) => setTimeout(r, waits[tries]));
    }
  }
}

export async function writeFileAtomic(file: string, text: string | Uint8Array): Promise<void> {
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    const fh = await fs.open(tmp, 'w');
    try {
      await fh.writeFile(text);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await renameRetrying(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

export async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await writeFileAtomic(file, JSON.stringify(data, null, 2) + '\n');
}

export async function writeTextAtomic(file: string, text: string): Promise<void> {
  await writeFileAtomic(file, text);
}

export async function readJson(file: string): Promise<unknown> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file}: not valid JSON`);
  }
}
