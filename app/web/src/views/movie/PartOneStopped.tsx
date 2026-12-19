import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Episode, Progress } from '../../api/types.js';
import { partNo } from '../../logic/format.js';
import { activeParts } from '../../logic/status.js';
import { Button } from '../../ui/Button.js';
import { Confirm } from '../../ui/Confirm.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { refreshLibrary } from '../../state/data.js';
import { resumeMovie } from '../../state/movie.js';
import { useAction } from '../../state/useAction.js';

export function PartOneStopped({ progress, first }: { progress: Progress; first: Episode }) {
  const [asking, setAsking] = useState(false);
  const id = progress.videoId;
  const all = activeParts(progress.episodes);
  const failed = first.status === 'failed';
  const cont = useAction(async () => resumeMovie(id, (r) => (r.started ? `Making ${first.title}.` : r.added ? `Added to the queue: ${first.title} is made after the current movie.` : 'Already in the queue.')));
  const cancel = useAction(async () => {
    await api.testPartCancel(id);
    setAsking(false);
    void refreshLibrary();
    return 'Every part is cancelled. Restore one from the parts list to make it after all.';
  });
  return (
    <section class={`card banner ${failed ? 'banner-error' : 'banner-warn'}`} aria-labelledby="p1s-h">
      <h2 id="p1s-h">{failed ? `${first.title} failed` : `${first.title} stopped`}</h2>
      {failed && <p class="errorbox" role="alert">{first.error || 'No reason was saved.'}</p>}
      <p>The parts are cut and kept. Change the settings and make {first.title} again, or continue as it was.</p>
      {asking ? (
        <Confirm
          text={`Cancel ${all.length === 1 ? all[0]!.title : `Parts ${partNo(all[0]!)}–${partNo(all[all.length - 1]!)}`}? You can restore any of them later from the parts list.`}
          yesLabel="Yes, cancel them"
          busyLabel="Cancelling…"
          busy={cancel.busy}
          onYes={() => void cancel.run()}
          onNo={() => setAsking(false)}
          error={cancel.error}
        />
      ) : (
        <div class="btn-row">
          <Button kind="primary" icon="sliders" href={`#movie/${id}/settings`}>Change settings</Button>
          <Button icon="play" busy={cont.busy} busyLabel="Continuing…" onClick={() => void cont.run()}>Continue {first.title}</Button>
          <Button icon="ban" onClick={() => setAsking(true)}>Don't make the rest</Button>
        </div>
      )}
      <ErrorBox message={cont.error} />
    </section>
  );
}
