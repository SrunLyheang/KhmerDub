import fs from 'node:fs';
import path from 'node:path';
import { PYVT_DIR, TRASH_DIR } from './config.js';
import { moveToTrash } from '../library/library.js';

// PyVideoTrans's scratch under pyvideotrans/tmp. A finished run cleans its own <pid>/<id> folder; a stopped or
// crashed one never does, and nothing reuses it (every run gets a new pid and id). Called with the job lock held.
const DAY_MS = 24 * 3600 * 1000;
export const DUBBING_CACHE_MAX_BYTES = 3 * 1024 ** 3;

export function sweepScratch(tmpRoot = path.join(PYVT_DIR, 'tmp'), trashDir = TRASH_DIR, now = Date.now()): string[] {
  if (!fs.existsSync(tmpRoot)) return [];
  const old = fs
    .readdirSync(tmpRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d+$/.test(d.name) && now - fs.statSync(path.join(tmpRoot, d.name)).mtimeMs > DAY_MS)
    .map((d) => path.join(tmpRoot, d.name));
  return moveToTrash(old, trashDir);
}

// The clips are named by a hash, so only the file time says how old one is: oldest go first until the folder fits.
// ponytail: mtime is when the clip was made, not last used; a clip reused often but made long ago can go (it is
// simply made again). Touch the file on a hit if that ever hurts.
export function capDubbingCache(dir = path.join(PYVT_DIR, 'tmp', 'dubbing_cache'), maxBytes = DUBBING_CACHE_MAX_BYTES): number {
  if (!fs.existsSync(dir)) return 0;
  const files = fs.readdirSync(dir).map((f) => ({ f: path.join(dir, f), st: fs.statSync(path.join(dir, f)) })).filter((x) => x.st.isFile());
  let total = files.reduce((n, x) => n + x.st.size, 0);
  let removed = 0;
  for (const x of files.sort((a, b) => a.st.mtimeMs - b.st.mtimeMs)) {
    if (total <= maxBytes) break;
    fs.rmSync(x.f, { force: true });
    total -= x.st.size;
    removed++;
  }
  return removed;
}

export function cleanScratch(): void {
  try {
    sweepScratch();
    capDubbingCache();
  } catch (e) {
    console.error(`cache cleanup skipped: ${(e as Error).message}`); // A sweep that fails must never stop a render
  }
}
