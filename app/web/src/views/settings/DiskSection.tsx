import type { Disk } from '../../api/types.js';
import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { HistoryJob } from '../../api/types.js';
import { size } from '../../logic/format.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { Confirm } from '../../ui/Confirm.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { dataStore, refreshLibrary } from '../../state/data.js';
import { forgetLoaded, draftStore } from '../../state/draft.js';
import { liveStore } from '../../state/live.js';
import { useStore } from '../../state/store.js';
import { toast } from '../../state/toast.js';
import { useAction } from '../../state/useAction.js';
import { DiskLine } from '../../ui/DiskLine.js';
import { freeText, speedAskText, workAskText } from '../movie/MovieToolbar.js';

function MovieDiskRow({ job }: { job: HistoryJob }) {
  const d = useStore(dataStore, (s) => s.disk?.perMovie[job.videoId]);
  const busy = useStore(liveStore, (s) => !!s.snap && ((s.snap.running && s.snap.videoId === job.videoId) || s.snap.queue.items.some((i) => i.videoId === job.videoId && (i.status === 'waiting' || i.status === 'running' || i.status === 'interrupted'))));
  const [ask, setAsk] = useState<'speed' | 'work' | null>(null);
  const free = useAction(async (what: 'speed' | 'work') => {
    const r = await api.freeSpace({ what, videoId: job.videoId });
    setAsk(null);
    await refreshLibrary();
    return freeText(r);
  });
  if (!d) return null;
  const allDone = job.episodes.length > 0 && job.episodes.every((e) => e.status === 'done');
  const why = 'Remove it from the queue first.';
  return (
    <tr>
      <th scope="row" data-label="Movie"><a href={`#movie/${job.videoId}`}>{job.title}</a></th>
      <td data-label="Total" class="num">{size(d.bytes)}</td>
      <td data-label="Speed copies" class="num">{size(d.speedBytes)}</td>
      <td data-label="Work files" class="num">{size(d.workBytes)}</td>
      <td data-label="Actions">
        {ask ? (
          <Confirm text={ask === 'speed' ? speedAskText(d.speedBytes) : workAskText(d.workBytes)} yesLabel="Yes, remove" busyLabel="Removing…" busy={free.busy} onYes={() => void free.run(ask)} onNo={() => setAsk(null)} error={free.error} />
        ) : (
          <div class="rowactions">
            {d.speedBytes > 0 && <Button icon="trash" disabled={busy} title={busy ? why : undefined} onClick={() => setAsk('speed')}>Remove speed copies</Button>}
            {allDone && d.workBytes > 0 && <Button icon="trash" disabled={busy} title={busy ? why : undefined} onClick={() => setAsk('work')}>Remove work files</Button>}
            {busy && <span class="hint">{why}</span>}
          </div>
        )}
      </td>
    </tr>
  );
}

function LoadedRow({ job }: { job: HistoryJob }) {
  const used = useStore(dataStore, (s) => s.disk?.perMovie[job.videoId]);
  const del = useAction(async () => {
    await api.deleteMovie(job.videoId);
    if (draftStore.get().loaded?.videoId === job.videoId) forgetLoaded();
    await refreshLibrary();
    toast("Moved to the Trash: drag it back from Finder's Trash.");
  });
  return (
    <li class="rowitem">
      <span class="grow num">{job.title} · loaded, not started{used ? ` · ${size(used.bytes)}` : ''}</span>
      <Button icon="trash" busy={del.busy} busyLabel="Removing…" ariaLabel={`Remove ${job.title}`} onClick={() => void del.run()}>Remove</Button>
      {del.error && <ErrorBox message={del.error} />}
    </li>
  );
}

export function DiskSection() {
  const disk = useStore(dataStore, (s) => s.disk);
  const history = useStore(dataStore, (s) => s.history);
  const loaded = useStore(dataStore, (s) => s.loadedJobs);
  const [askAll, setAskAll] = useState(false);
  const all = useAction(async () => {
    const r = await api.freeSpace({ what: 'all-speed' });
    setAskAll(false);
    await refreshLibrary();
    return freeText(r);
  });
  return (
    <Card id="settings-disk" title="Disk space" tabbableHeading>
      {!disk ? (
        <p class="muted" role="status">Loading…</p>
      ) : (
        <>
          <DiskLine />
          <DiskBar disk={disk} />
          {disk.speedCopyBytes > 0 &&
            (askAll ? (
              <Confirm text={`Move every speed copy (${size(disk.speedCopyBytes)}) to the Trash? They are made again when you download at that speed. Empty the Trash to get the space back.`} yesLabel="Yes, remove" busyLabel="Removing…" busy={all.busy} onYes={() => void all.run()} onNo={() => setAskAll(false)} error={all.error} />
            ) : (
              <div class="cluster">
                <span class="num">Speed copies use {size(disk.speedCopyBytes)}</span>
                <Button icon="trash" onClick={() => setAskAll(true)}>Remove all speed copies</Button>
              </div>
            ))}
          {history.length > 0 && (
            <div class="tablewrap">
              <table class="parts disk">
                <thead>
                  <tr>
                    <th scope="col">Movie</th>
                    <th scope="col">Total</th>
                    <th scope="col">Speed copies</th>
                    <th scope="col">Work files</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((j) => (
                    <MovieDiskRow key={j.videoId} job={j} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {loaded.length > 0 && (
            <div class="stack">
              <h3>Loaded, not started</h3>
              <ul class="rowlist">
                {loaded.map((j) => (
                  <LoadedRow key={j.videoId} job={j} />
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function DiskBar({ disk }: { disk: Disk }) {
  const all = Object.values(disk.perMovie);
  const speed = all.reduce((n, m) => n + m.speedBytes, 0);
  const work = all.reduce((n, m) => n + m.workBytes, 0);
  const movies = Math.max(0, all.reduce((n, m) => n + m.bytes, 0) - speed - work);
  const parts: [string, number, string][] = [['Movies', movies, 'is-movies'], ['Speed copies', speed, 'is-speed'], ['Work files', work, 'is-work'], ['Free', disk.freeBytes, 'is-free']];
  const pct = (b: number) => (disk.totalBytes > 0 ? (100 * b) / disk.totalBytes : 0);
  return (
    <div class="diskbar">
      <div class="diskbar-track" role="img" aria-label={parts.map(([k, b]) => `${k} ${size(b)}`).join(', ')}>
        {parts.map(([k, b, cls]) => <i key={k} class={cls} style={{ width: `${pct(b)}%` }} />)}
      </div>
      <ul class="diskbar-legend hint">
        {parts.map(([k, b, cls]) => <li key={k}><i class={cls} aria-hidden="true" />{k} <span class="mono">{size(b)}</span></li>)}
      </ul>
    </div>
  );
}
