import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Episode, Progress } from '../../api/types.js';
import { partNo } from '../../logic/format.js';
import { activeParts } from '../../logic/status.js';
import { Button } from '../../ui/Button.js';
import { Confirm } from '../../ui/Confirm.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Menu } from '../../ui/Menu.js';
import { refreshLibrary } from '../../state/data.js';
import { playPart } from '../../state/player.js';
import { useAction } from '../../state/useAction.js';

const restLabel = (rest: Episode[]) => (rest.length === 0 ? 'Continue' : rest.length === 1 ? `Continue ${rest[0]!.title}` : `Continue Parts ${partNo(rest[0]!)}–${partNo(rest[rest.length - 1]!)}`);

export function PartOneCheck({ progress, first }: { progress: Progress; first: Episode }) {
  const [asking, setAsking] = useState(false);
  const rest = activeParts(progress.episodes).slice(1);
  const id = progress.videoId;
  const cont = useAction(async () => {
    const r = await api.testPartContinue(id);
    void refreshLibrary();
    return r.redo ? 'Part 1 is made again first, then the rest.' : r.started ? 'Continuing with the rest.' : 'Added to the queue: the rest runs after the current movie.';
  });
  const cancel = useAction(async () => {
    await api.testPartCancel(id);
    setAsking(false);
    void refreshLibrary();
    return 'The other parts are cancelled. Restore one from the parts list to make it after all.';
  });
  return (
    <section class="card banner banner-warn" aria-labelledby="p1-h">
      <h2 id="p1-h">Part 1 is ready to check</h2>
      <p>Watch it: voice, translation, subtitle look, blur or cover. If it looks right, continue. If not, change the settings first; the parts stay cut.</p>
      {asking ? (
        <Confirm
          text={`Cancel ${rest.length === 1 ? rest[0]!.title : `Parts ${partNo(rest[0]!)}–${partNo(rest[rest.length - 1]!)}`}? You can restore any of them later from the parts list.`}
          yesLabel="Yes, cancel them"
          busyLabel="Cancelling…"
          busy={cancel.busy}
          onYes={() => void cancel.run()}
          onNo={() => setAsking(false)}
          error={cancel.error}
        />
      ) : (
        <div class="btn-row">
          <Button icon="play" focusKey="watch-part1" onClick={() => playPart(id, first.id, { title: progress.title, partTitle: first.title }, { opener: 'watch-part1', size: 'large' })}>Watch {first.title}</Button>
          <Button kind="primary" icon="arrow" busy={cont.busy} busyLabel="Continuing…" onClick={() => void cont.run()}>{restLabel(rest)}</Button>
          <Button icon="sliders" href={`#movie/${id}/settings`}>Change settings</Button>
          <Button icon="sub" href={`#movie/${id}/lines/${first.id}`}>Fix a line in {first.title}</Button>
          {rest.length > 0 && <Menu label="More actions for the Part 1 check" items={[{ label: 'Cancel the rest', icon: 'ban', danger: true, onSelect: () => setAsking(true) }]} />}
        </div>
      )}
      <ErrorBox message={cont.error} />
    </section>
  );
}
