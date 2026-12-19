import fs from 'node:fs';
import path from 'node:path';
import { JOBS_DIR, TRASH_DIR } from '../core/config.js';
import { moveToTrash } from '../library/library.js';
import type { Options } from '../render/options.js';
import { firstPart, jobDir, updateEpisode, type Progress } from '../core/progress.js';
import { renameRetryingSync } from '../core/atomic.js';

// ChangedSections / afterDubOnly live in optionRules.ts (pure, shared with the page).
export { afterDubOnly, changedSections } from '../render/optionRules.js';

const stamp = (d: Date) => d.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');

export function redoFirstPart(p: Progress, burnOnly: boolean, jobsDir = JOBS_DIR, now = new Date(), trashDir = TRASH_DIR): Progress {
  const ep = firstPart(p);
  if (!ep) throw new Error('no part to redo: every part is cancelled');
  return redoPart(p, ep.id, burnOnly, jobsDir, now, trashDir);
}

// Makes one part render again. Burn only: out/<ep> goes, work/<ep> stays (pyVideoTrans finds every stage done there,
// so only our burn runs). Full: work/<ep> is kept as work/<ep>.before-<stamp>, and an edited translation (reviewed)
// is dropped with it. The cut episodes/<ep>.mp4 is never touched. Returns the patched progress (not written).
// out/<ep> goes to the Trash as "<videoId> <ep>" (invariant 9), with the Shorts, teasers and trims in it.
export function redoPart(p: Progress, epId: string, burnOnly: boolean, jobsDir = JOBS_DIR, now = new Date(), trashDir = TRASH_DIR): Progress {
  if (!p.episodes.some((e) => e.id === epId)) throw new Error(`no such part: ${epId}`);
  const dir = jobDir(p.videoId, jobsDir);
  const out = path.join(dir, 'out', epId);
  const named = path.join(dir, 'out', `${p.videoId} ${epId}`);
  if (fs.existsSync(named)) moveToTrash([named], trashDir, now);
  if (fs.existsSync(out)) {
    fs.renameSync(out, named);
    moveToTrash([named], trashDir, now);
  }
  if (!burnOnly) {
    const work = path.join(dir, 'work', epId);
    if (fs.existsSync(work)) renameRetryingSync(work, `${work}.before-${stamp(now)}`);
  }
  return updateEpisode(p, epId, {
    status: 'pending', stage: undefined, error: undefined, output: undefined, dubbed: undefined, dubbedSound: undefined,
    ...(burnOnly ? {} : { reviewed: undefined }),
  });
}
