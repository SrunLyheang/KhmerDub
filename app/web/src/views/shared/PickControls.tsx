import type { QueueRow } from '../../api/types.js';
import * as api from '../../api/client.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Pill } from '../../ui/Pill.js';
import { Switch } from '../../ui/Switch.js';
import { useAction } from '../../state/useAction.js';
import { refreshLibrary } from '../../state/data.js';

export function PickControls({ row, running, primary, only, size }: { row: QueueRow; running: boolean; primary?: boolean; only?: 'when' | 'on'; size?: 'sm' }) {
  const runNext = useAction(async () => {
    await api.queue('run-next', { id: row.id });
    void refreshLibrary();
  });
  const hold = useAction(async (held: boolean) => {
    await api.queue('hold', { id: row.id, held });
  });
  return (
    <>
      {only !== 'on' && (row.next && running ? (
        <Pill tone="accent">Next: after the current part</Pill>
      ) : (
        <Button
          kind={primary ? 'primary' : 'secondary'}
          size={size}
          icon="play"
          busy={runNext.busy}
          busyLabel={running ? 'Picking…' : 'Starting…'}
          ariaLabel={running ? `Run ${row.title} next: the running movie finishes its current part first` : `Run ${row.title} now`}
          onClick={() => void runNext.run()}
        >
          {running ? 'Run next' : 'Run now'}
        </Button>
      ))}
      {only !== 'when' && <Switch checked={!row.held} ariaLabel={`Run ${row.title} when its turn comes`} onChange={(on) => void hold.run(!on)} />}
      <ErrorBox message={runNext.error || hold.error} />
    </>
  );
}
