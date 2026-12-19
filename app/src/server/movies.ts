// The Movie lifecycle: the render queue, the one job running from this page, the Quick queue's download line, and
// what may happen to a movie while something runs. server.ts only turns requests into these calls. Invariants kept
// here, in one place: - At most one job runs (invariant 2): decisions about what to start are synchronous, so two
// quick adds never both start. - progress.json has one writer at a time: while a movie runs, its own process writes
// it, so nobody else may (writerBusy). - A job started from the command line holds the lock without saying which
// movie it is, so then no movie may be touched.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { add, addDownload, clearFinished, finish, hold, loadQueue, move, next, pickNext, remove, saveQueue, setStatus, type Queue, type QueueItem } from './queue.js';
import { firstPart, jobDir, patchEpisode, readProgress, resetStale, REVIEW_EXIT, TEST_PART_EXIT, writeProgress, YIELD_EXIT, type Progress } from '../core/progress.js';
import { moveToTrash, scratchFolders } from '../library/library.js';
import { removeStoppedRuns } from '../render/runner.js';
import { afterDubOnly, changedSections, sameOptions } from '../render/optionRules.js';
import { redoFirstPart, redoPart } from '../testing/testpart.js';
import type { LoadProgress } from '../source/ytdlp.js';
import type { Notifier } from './notify.js';
import type { Options } from '../render/options.js';
import type { Schedule } from '../posting/schedule.js';

export interface JobHandle {
  done: Promise<{ code: number; tail: string[] }>;
  kill(sig: NodeJS.Signals): void;
  load?: LoadProgress;
}

export interface MoviesDeps {
  jobsDir: string;
  trashDir: string;
  libraryDir: string;
  spawnJob: (args: string[]) => JobHandle;
  holder: () => unknown;
  download: (url: string, options: Options | undefined, onProgress: (p: LoadProgress) => void, signal: AbortSignal) => Promise<unknown>;
  notify: (n: Parameters<Notifier>[0]) => Promise<unknown>;
  plan: Pick<Schedule, 'dropUnsent'>;
  previewLoad: () => { videoId: string; done: Promise<unknown> | null } | null;
  resumeQueue?: boolean;
  // Why a part's checked lines may not be approved yet (an empty line, Thai letters), or null. Reads the part's
  // files.
  reviewProblem: (p: Progress, epId: string) => Promise<string | null>;
}

const refuse = (message: string, status = 409) => Object.assign(new Error(message), { status });
const conflict = (message: string) => refuse(message);

export type Current = { videoId: string; itemId: string; job: JobHandle; running: boolean; startedAt: number; message?: string };
type Fetch = { itemId: string; videoId: string; abort: AbortController; done: Promise<unknown>; progress: LoadProgress | null };
const OPEN = (i: QueueItem) => i.status === 'waiting' || i.status === 'running' || i.status === 'interrupted';

export function makeMovies(deps: MoviesDeps) {
  const { jobsDir } = deps;
  let current: Current | null = null;
  let stoppingPart1: string | null = null;
  let focus: string | null = null;
  let fetching: Fetch | null = null;
  const isRunning = () => current?.running === true || deps.holder() !== null;

  let queue: Queue = loadQueue(jobsDir);
  let writing: Promise<unknown> = Promise.resolve();
  const saveQ = () => {
    const snap = queue;
    writing = writing.then(() => saveQueue(snap, jobsDir)).catch((e: Error) => console.error(`queue.json not saved: ${e.message}`));
  };
  if (deps.resumeQueue && queue.paused) {
    queue = { ...queue, paused: false };
    saveQ();
    console.log('queue: going on after a restart (--resume-queue)');
  }

  function pump(): void {
    fetchNext();
    if (isRunning()) return;
    const it = next(queue);
    if (!it) return;
    queue = setStatus(queue, it.id, 'running');
    saveQ();
    let args = ['run-job', it.videoId];
    let tmp: string | undefined;
    if (it.kind === 'url' && it.url) {
      if (fs.existsSync(path.join(jobsDir, it.videoId, 'progress.json'))) args = ['run', it.url];
      else {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-options-'));
        const file = path.join(tmp, 'options.json');
        fs.writeFileSync(file, JSON.stringify(it.options));
        args = ['run', it.url, '--options', file, '--queued', ...(it.testPart ? ['--test-part'] : [])];
      }
    }
    begin(it.videoId, it.id, args, tmp);
  }
  // Download the oldest Quick queue link, as a loaded job, then wait for the strip & crop check. A preview load of
  // the same video is waited for, never run twice. A failed download is a failed row: it never renders.
  function fetchNext(): void {
    if (fetching) return;
    const it = queue.items.find((i) => i.status === 'download' && i.url);
    if (!it) return;
    const abort = new AbortController();
    const f: Fetch = { itemId: it.id, videoId: it.videoId, abort, progress: null, done: Promise.resolve() };
    fetching = f;
    f.done = (async () => {
      const load = deps.previewLoad();
      if (load?.videoId === it.videoId) await load.done?.catch(() => undefined);
      const before = await readProgress(it.videoId, jobsDir);
      await deps.download(it.url!, before ? undefined : it.options, (p) => void (f.progress = p), abort.signal);
      const p = (await readProgress(it.videoId, jobsDir))!;
      if (!before) await writeProgress({ ...p, loaded: true }, jobsDir);
    })().then(
      () => {
        if (queue.items.some((i) => i.id === it.id && i.status === 'download')) queue = setStatus(queue, it.id, 'look');
      },
      (e: Error) => {
        if (!abort.signal.aborted && queue.items.some((i) => i.id === it.id)) queue = setStatus(queue, it.id, 'failed', e.message);
      },
    ).finally(() => {
      fetching = null;
      saveQ();
      fetchNext();
    });
  }

  const pumpTimer = setInterval(pump, 2000);
  pumpTimer.unref();

  function begin(videoId: string, itemId: string, args: string[], tmp?: string): void {
    const job = deps.spawnJob(args);
    const mine: Current = { videoId, itemId, job, running: true, startedAt: Date.now(), message: undefined };
    current = mine;
    focus = videoId;
    const exited = (code: number, message?: string, original?: string | null) => {
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
      mine.running = false;
      mine.message = message;
      queue = code === 130 && stoppingPart1 === itemId ? setStatus(queue, itemId, 'test-part') : finish(queue, itemId, code, message);
      if (stoppingPart1 === itemId) stoppingPart1 = null;
      saveQ();
      pump();
      void tell(videoId, code, message, original).catch((e: Error) => console.error(`notify: ${e.message}`));
    };
    void job.done.then(
      async ({ code, tail }) => {
        // On Windows: a Stop killed the CLI too, so its runner scratch is removed here, before the next item starts.
        if (code === 130) await readProgress(videoId, jobsDir).then((p) => p && removeStoppedRuns(p, jobsDir)).catch((e: Error) => console.error(`stopped scratch: ${e.message}`));
        const original = code === 0 ? await finishRerun(videoId).catch((e: Error) => (console.error(`render again: ${e.message}`), null)) : null;
        exited(code, code === 0 || code === REVIEW_EXIT || code === TEST_PART_EXIT || code === YIELD_EXIT ? undefined : tail.slice(-8).join('\n'), original);
      },
      (e: Error) => exited(1, e.message),
    );
  }

  // A Render again that finished every part (exit 0) no longer stands in for its original: `replaces` goes. the
  // original is never moved to the Trash for it (it was until then); the user is told instead. Returns the original's
  // title, or null when this was no Render again.
  async function finishRerun(videoId: string): Promise<string | null> {
    const p = await readProgress(videoId, jobsDir);
    if (!p?.replaces) return null;
    const { replaces, ...rest } = p;
    const orig = fs.existsSync(jobDir(replaces, jobsDir)) ? await readProgress(replaces, jobsDir).catch(() => null) : null;
    await writeProgress(rest, jobsDir);
    return orig?.title ?? replaces;
  }

  async function tell(videoId: string, code: number, message?: string, original?: string | null) {
    if (code === 130 || code === YIELD_EXIT) return;
    const p = await readProgress(videoId, jobsDir).catch(() => null);
    const title = p?.title ?? videoId;
    if (code === 0 && original) await deps.notify({ kind: 'rerun', title, original });
    else if (code === 0) await deps.notify({ kind: 'done', title, parts: p ? p.episodes.filter((e) => e.status === 'done').length : 0 });
    else if (code === REVIEW_EXIT) await deps.notify({ kind: 'review', title });
    else if (code === TEST_PART_EXIT) await deps.notify({ kind: 'test-part', title });
    else {
      const f = p?.episodes.find((e) => e.status === 'failed');
      const reason = (f?.error ?? message ?? '').split('\n').filter(Boolean).pop();
      await deps.notify({ kind: 'failed', title, ...(f ? { part: f.title } : {}), ...(reason ? { reason } : {}) });
    }
    const open = queue.items.some(OPEN);
    if (!open && !current?.running) await deps.notify({ kind: 'queue-empty' });
  }

  const writerBusy = (videoId: string): boolean => isRunning() && (!current?.running || current.videoId === videoId);

  const inLine = (videoId: string): boolean => queue.items.some((i) => i.videoId === videoId && OPEN(i));

  function enqueue(item: Pick<QueueItem, 'kind' | 'url' | 'videoId' | 'options' | 'testPart'>): { started: boolean; added: boolean } {
    const r = add(queue, item);
    queue = r.queue;
    if (r.added) saveQ();
    pump();
    return { started: current?.running === true && current.itemId === r.item.id, added: r.added };
  }

  // Resume of a movie the user stopped also starts the queue again (it runs first); otherwise it would sit
  // "interrupted" in a paused queue and the button would seem to do nothing.
  function resume(p: Progress): { started: boolean; added: boolean } {
    if (queue.paused && queue.items.some((i) => i.videoId === p.videoId && i.status === 'interrupted')) {
      queue = { ...queue, paused: false };
      saveQ();
    }
    return enqueue({ kind: 'job', videoId: p.videoId, options: p.options });
  }
  const resumeNow = async (videoId: string) => ({ videoId, ...resume((await readProgress(videoId, jobsDir))!) });

  function dropRows(videoId: string, statuses: readonly QueueItem['status'][]): void {
    queue = { ...queue, items: queue.items.filter((i) => !(i.videoId === videoId && statuses.includes(i.status))) };
    saveQ();
  }

  return {
    queue: (): Queue => queue,
    current: (): Readonly<Current> | null => current,
    fetching: (): Readonly<Omit<Fetch, 'abort'>> | null => fetching,
    focus: () => focus,
    setFocus(videoId: string) {
      focus = videoId;
    },
    isRunning,
    inLine,
    writerBusy,
    // Why a movie's files may not be moved now (Delete, free space), or null.
    busy(p: Progress): string | null {
      if (isRunning() && (!current?.running || current.videoId === p.videoId)) return `${p.title} is running (or a job runs from the command line): stop it first`;
      if (inLine(p.videoId)) return `${p.title} is in the queue: remove it from the queue first`;
      return null;
    },
    enqueue,
    dropRows,
    addDownload(link: { url: string; videoId: string; options: Options }): boolean {
      const r = addDownload(queue, link);
      queue = r.queue;
      saveQ();
      pump();
      return r.added;
    },
    resume,
    // Part 1 was checked. Options may change here only (invariant 13), never the episode length. `redoPart1` answers
    // "make Part 1 again with the new settings?", asked only when there is a finished Part 1 to keep.
    async continuePart1(p: Progress, options: Options, redoPart1: unknown) {
      if (p.testPart !== 'waiting') throw conflict(`${p.title} is not waiting for a Part 1 check`);
      if (writerBusy(p.videoId)) throw conflict(`${p.title} is still running: continue when it stops`);
      if (!sameOptions(options.episodes, p.options.episodes)) throw refuse('options.episodes: the parts are already cut, so the length cannot change (use Render again in the Library)', 400);
      const changed = changedSections(p.options, options);
      const status = firstPart(p)?.status;
      const unfinished = status === 'pending' || status === 'running' || status === 'failed';
      if (changed.length > 0 && !unfinished && typeof redoPart1 !== 'boolean') throw refuse('redoPart1: say whether Part 1 is made again with the new settings (true or false)', 400);
      const redo = changed.length > 0 && (unfinished || redoPart1 === true);
      let next: Progress = { ...p, options, testPart: unfinished ? 'waiting' : 'approved' };
      if (redo) next = redoFirstPart(next, afterDubOnly(p.options, options), jobsDir, new Date(), deps.trashDir);
      await writeProgress(next, jobsDir);
      return { ...(await resumeNow(p.videoId)), changed, redo };
    },
    async cancelRest(p: Progress): Promise<void> {
      if (p.testPart !== 'waiting') throw conflict(`${p.title} is not waiting for a Part 1 check`);
      if (writerBusy(p.videoId)) throw conflict(`${p.title} is still running: cancel when it stops`);
      const { testPart: _t, ...rest } = p;
      const episodes = p.episodes.map((e) => (e.status === 'done' || e.status === 'cancelled' ? e : { ...e, status: 'cancelled' as const, stage: undefined, error: undefined }));
      await writeProgress({ ...rest, episodes }, jobsDir);
      dropRows(p.videoId, ['test-part']);
    },
    async approve(p: Progress, which: { all: true } | { ep: string }) {
      if (writerBusy(p.videoId)) throw conflict(`${p.title} is still translating the next parts: approve when it stops`);
      const eps = p.episodes.filter((e) => ('all' in which ? e.status === 'review' : e.id === which.ep));
      if (eps.length === 0 || eps.some((e) => e.status !== 'review')) throw refuse('no part here is waiting for a translation check', 400);
      for (const e of eps) {
        const why = await deps.reviewProblem(p, e.id);
        if (why) throw conflict(`${e.title}: ${why}`);
      }
      for (const e of eps) await patchEpisode(p.videoId, e.id, { status: 'pending', reviewed: true }, jobsDir);
      return resumeNow(p.videoId);
    },
    async redoPart(p: Progress, epId: string) {
      const ep = p.episodes.find((e) => e.id === epId);
      if (!ep) throw refuse(`no such part: ${epId}`, 404);
      if (writerBusy(p.videoId)) throw conflict(`${p.title} is running: make ${ep.title} again when it stops`);
      if (p.testPart === 'waiting') throw conflict('Part 1 is waiting for its check: use Change settings there');
      if (ep.status !== 'done' && ep.status !== 'failed') throw conflict(`${ep.title} is not finished`);
      await writeProgress(redoPart(p, ep.id, false, jobsDir, new Date(), deps.trashDir), jobsDir);
      return resumeNow(p.videoId);
    },
    async stopPart1(p: Progress): Promise<boolean> {
      const mine = current?.running && current.videoId === p.videoId ? current : null;
      if (p.testPart !== 'waiting' || !mine) return false;
      stoppingPart1 = mine.itemId;
      mine.job.kill('SIGINT');
      await mine.job.done.catch(() => {});
      const now = await readProgress(p.videoId, jobsDir);
      if (now) await writeProgress(resetStale(now), jobsDir);
      return true;
    },
    // POST /api/queue/<action>. Remove and move apply to waiting items only (queue.ts throws otherwise). Null for an
    // unknown action; a retry says what it queued.
    async queueAction(action: string, body: Record<string, unknown>): Promise<{ videoId?: string; started?: boolean; added?: boolean } | null> {
      const id = () => {
        if (typeof body.id !== 'string') throw new Error('id: must be a string');
        return body.id;
      };
      if (action === 'pause') {
        queue = { ...queue, paused: true };
        if (current?.running) current.job.kill('SIGINT');
      } else if (action === 'resume') queue = { ...queue, paused: false };
      else if (action === 'remove') {
        queue = remove(queue, id());
        if (fetching?.itemId === body.id) fetching?.abort.abort();
      }
      else if (action === 'hold') {
        if (typeof body.held !== 'boolean') throw new Error('held: must be true or false');
        queue = hold(queue, id(), body.held);
      } else if (action === 'run-next') {
        queue = pickNext(queue, id());
        const it = queue.items.find((i) => i.id === body.id)!;
        if (current?.running && current.videoId !== it.videoId) fs.writeFileSync(path.join(jobsDir, current.videoId, 'yield'), '');
      }
      else if (action === 'retry') {
        const it = queue.items.find((i) => i.id === id());
        if (!it || it.status !== 'failed') throw new Error('only a failed queue row can be tried again');
        if (it.fetch) {
          queue = setStatus(queue, it.id, 'download');
          saveQ();
          pump();
          return { videoId: it.videoId, started: false, added: true };
        }
        const { kind, url, videoId, options, testPart } = it;
        return { videoId, ...enqueue({ kind, videoId, options, ...(url ? { url } : {}), ...(testPart ? { testPart } : {}) }) };
      }
      else if (action === 'move') {
        if (typeof body.to !== 'number' || !Number.isInteger(body.to)) throw new Error('to: must be a whole number');
        queue = move(queue, id(), body.to);
      } else if (action === 'clear-finished') {
        const complete = new Set<string>();
        for (const it of queue.items.filter((i) => i.status === 'failed')) {
          const p = await readProgress(it.videoId, jobsDir).catch(() => null);
          if (p && p.episodes.length > 0 && p.episodes.every((e) => e.status === 'done')) complete.add(it.videoId);
        }
        queue = clearFinished(queue, complete);
      }
      else return null;
      saveQ();
      pump();
      return {};
    },
    deleteMovie,
    stop() {
      current?.job.kill('SIGINT');
    },
  };

  // Moves jobs/<id>/ and the library folder to the Trash, at any time: a movie waiting in the queue leaves it, one
  // running from this page is stopped first (the Stop pause is undone, so the next movie starts). A job run from the
  // command line cannot be stopped from here, so then nothing may go. Returns what was moved.
  async function deleteMovie(p: Progress): Promise<string[]> {
    const id = p.videoId;
    if (isRunning() && !current?.running) throw conflict('a job runs from the command line: stop it first');
    const wasPaused = queue.paused;
    queue = { ...queue, items: queue.items.filter((i) => i.videoId !== id || i.status === 'running') };
    saveQ();
    const mine = current?.running && current.videoId === id ? current : null;
    if (mine) {
      mine.job.kill('SIGINT');
      await mine.job.done.catch(() => {});
    }
    const scratch = scratchFolders(id, jobsDir);
    const moved = moveToTrash([path.join(jobsDir, id), ...(p.libraryFolder ? [path.join(deps.libraryDir, p.libraryFolder)] : []), ...scratch], deps.trashDir);
    queue = { ...queue, paused: wasPaused, items: queue.items.filter((i) => i.videoId !== id) };
    saveQ();
    if (focus === id) focus = null;
    pump();
    await deps.plan.dropUnsent(id).catch((e: Error) => console.error(`schedule: ${e.message}`)); // Its drafts could only fail
    return moved;
  }
}

export type Movies = ReturnType<typeof makeMovies>;
