import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import { refreshLibrary } from '../../state/data.js';
import { resumeText } from '../../state/movie.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { Confirm } from '../../ui/Confirm.js';

export function RedoPart({ videoId, ep, partTitle, disabled, onDone, onClose, ask = false, kind = 'secondary' }: { videoId: string; ep: string; partTitle: string; disabled?: string; onDone?: () => void; onClose?: () => void; ask?: boolean; kind?: 'primary' | 'secondary' }) {
  const [asking, setAsking] = useState(ask);
  const close = () => (setAsking(false), onClose?.());
  const redo = useAction(async () => {
    const r = await api.redoPart(videoId, ep);
    void refreshLibrary();
    close();
    onDone?.();
    return `${partTitle} will be made again. ${resumeText(r)}`;
  });
  if (asking) {
    return (
      <Confirm
        text={`Make ${partTitle} again? It is recognised, translated, voiced and burned again with this movie's settings. Lines you edited in it are not kept (the old files are put aside, not deleted).`}
        yesLabel="Yes, make it again" busyLabel="Starting…" busy={redo.busy} error={redo.error}
        onYes={() => void redo.run()} onNo={close} />
    );
  }
  return (
    <Button kind={kind} icon="redo" disabled={!!disabled} title={disabled} onClick={() => setAsking(true)}>
      Make this part again
    </Button>
  );
}
