import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JOBS_DIR } from './config.js';

const LOCK_FILE = path.join(JOBS_DIR, '.lock');

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

const bootMs = () => Math.round(Date.now() - os.uptime() * 1000);

export function holderPid(text: string, boot = bootMs()): number | null {
  const [first, second] = text.split('\n');
  const pid = Number.parseInt(first ?? '', 10);
  if (!Number.isInteger(pid) || !alive(pid)) return null;
  const was = Number(second);
  if (second !== undefined && second !== '' && Number.isFinite(was) && Math.abs(was - boot) > 120_000) return null;
  return pid;
}

// Who holds the lock right now? null when nobody does (or the holder is dead). The server uses this to refuse a
// Start.
export function lockHolder(lockFile = LOCK_FILE): number | null {
  try {
    return holderPid(fs.readFileSync(lockFile, 'utf8'));
  } catch {
    return null;
  }
}

// Invariant 2: one pipeline at a time. "wx" makes creation fail if the file exists, so two starters cannot both win.
// Returns the release function. A lock left by a crashed process (pid no longer alive) is taken over. ponytail: a
// hard kill (SIGKILL, or Ctrl-C during the burn step) skips the exit handler; the next acquire notices the dead pid
// (or the earlier boot) and takes over.
export function acquireLock(lockFile = LOCK_FILE): () => void {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  const mine = `${process.pid}\n${bootMs()}`;
  for (let attempt = 0; ; attempt++) {
    try {
      fs.writeFileSync(lockFile, mine, { flag: 'wx' });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const pid = holderPid(fs.readFileSync(lockFile, 'utf8'));
      if (pid !== null) throw new Error(`another job is running (pid ${pid})`);
      if (attempt > 0) throw new Error(`cannot take over stale lock ${lockFile}`);
      fs.rmSync(lockFile, { force: true });
    }
  }
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    process.removeListener('exit', release);
    // Only remove our own lock, never one a later process created.
    if (fs.existsSync(lockFile) && fs.readFileSync(lockFile, 'utf8') === mine) fs.rmSync(lockFile, { force: true });
  };
  process.on('exit', release);
  return release;
}
