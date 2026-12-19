import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Disk, HistoryJob, Progress } from '../../api/types.js';
import { plural, size } from '../../logic/format.js';
import { Button } from '../../ui/Button.js';
import { Confirm } from '../../ui/Confirm.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Menu, type MenuItem } from '../../ui/Menu.js';
import { refreshLibrary } from '../../state/data.js';
import { enterRerun } from '../../state/draft.js';
import { navigate } from '../../router.js';
import { useAction } from '../../state/useAction.js';
import { toast } from '../../state/toast.js';

type Ask = 'speed' | 'work' | 'delete' | null;

export const speedAskText = (bytes: number) => `Move this movie's speed copies (${size(bytes)}) to the Trash? They are made again on the next download at that speed. Empty the Trash to get the space back.`;
export const workAskText = (bytes: number) => `Move this movie's work files (up to ${size(bytes)}) to the Trash? Finished parts stay. You will not be able to fix a line, check a translation, or render again for this movie. Empty the Trash to get the space back.`;

export function freeText(r: { moved: number; skipped: string[] }): string {
  return `Moved ${plural(r.moved, 'item')} to the Trash.${r.skipped.length ? ` Skipped while running or queued: ${r.skipped.join(', ')}.` : ''}`;
}

export function MovieToolbar({ progress, job, disk, busyWhy, runningThis, queued }: { progress: Progress; job: HistoryJob | undefined; disk: Disk | null; busyWhy: boolean; runningThis: boolean; queued: boolean }) {
  const [ask, setAsk] = useState<Ask>(null);
  const id = progress.videoId;
  const d = disk?.perMovie[id];
  const allDone = progress.episodes.length > 0 && progress.episodes.every((e) => e.status === 'done');
  const free = useAction(async (what: 'speed' | 'work') => {
    const r = await api.freeSpace({ what, videoId: id });
    setAsk(null);
    await refreshLibrary();
    return freeText(r);
  });
  const del = useAction(async () => {
    await api.deleteMovie(id);
    await refreshLibrary();
    toast("Moved to the Trash: drag it back from Finder's Trash.");
    navigate({ name: 'library' });
  });
  const reveal = useAction(async () => void (await api.reveal(id)));
  const files = (job?.episodes ?? []).filter((e) => e.status === 'done').reduce((n, e) => n + 2 + e.speeds.length, 0);
  const why = 'Remove it from the queue first.';

  const items: MenuItem[] = [];
  if (d && d.speedBytes > 0) items.push({ label: `Remove speed copies (${size(d.speedBytes)})`, icon: 'trash', onSelect: () => setAsk('speed'), disabled: busyWhy, disabledReason: why });
  if (d && allDone && d.workBytes > 0) items.push({ label: `Remove work files (${size(d.workBytes)})`, icon: 'trash', onSelect: () => setAsk('work'), disabled: busyWhy, disabledReason: why });
  items.push({ label: 'Delete movie', icon: 'trash', danger: true, onSelect: () => setAsk('delete') });

  return (
    <section class="card" aria-label="Movie actions">
      <div class="btn-row">
        <Button icon="redo" title="A new movie with the settings you choose; this one stays in the Library." onClick={() => enterRerun(progress)}>Render again with new settings</Button>
        <Button icon="alert" href={`#movie/${id}/report`} title="Every known problem of every part, and which are fixed.">Problems</Button>
        {/^https?:\/\//.test(progress.url) && <Button icon="link" href={progress.url} target="_blank" title={progress.url}>Open original video</Button>}
        {job?.libraryFolder && <Button icon="folder" busy={reveal.busy} busyLabel="Opening…" onClick={() => void reveal.run()}>Show in Finder</Button>}
        <Menu label="More actions for this movie" items={items} />
      </div>
      {ask === 'speed' && d && <Confirm text={speedAskText(d.speedBytes)} yesLabel="Yes, remove" busyLabel="Removing…" busy={free.busy} onYes={() => void free.run('speed')} onNo={() => setAsk(null)} error={free.error} />}
      {ask === 'work' && d && <Confirm text={workAskText(d.workBytes)} yesLabel="Yes, remove" busyLabel="Removing…" busy={free.busy} onYes={() => void free.run('work')} onNo={() => setAsk(null)} error={free.error} />}
      {ask === 'delete' && (
        <Confirm
          text={`Delete “${progress.title}” and its ${files} files? They go to the Trash.${runningThis ? ' Its render is stopped first.' : queued ? ' It leaves the queue.' : ''}`}
          yesLabel="Yes, delete"
          busyLabel="Deleting…"
          busy={del.busy}
          onYes={() => void del.run()}
          onNo={() => setAsk(null)}
          error={del.error}
        />
      )}
      <ErrorBox message={reveal.error} />
    </section>
  );
}
