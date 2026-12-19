import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { QueueRow } from '../../api/types.js';
import { lastLine } from '../../logic/format.js';
import { queueBits, queueWord } from '../../logic/status.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { TitleEn } from '../../ui/TitleEn.js';
import { Pill, StatusPill } from '../../ui/Pill.js';
import { refreshLibrary } from '../../state/data.js';
import { useAction } from '../../state/useAction.js';
import { PickControls } from '../shared/PickControls.js';

function Row({ row, n, running, canUp, canDown, onMove }: { row: QueueRow; n: number; running: boolean; canUp: boolean; canDown: boolean; onMove: (dir: -1 | 1) => void }) {
  const remove = useAction(async () => {
    await api.queue('remove', { id: row.id });
    void refreshLibrary();
    return 'Removed from the queue.';
  });
  const bits = queueBits(row).filter((b) => b !== 'one part' && b !== 'cut into parts');
  return (
    <tr class={row.held ? 'is-off' : undefined}>
      <td class="mono up-n">{String(n).padStart(2, '0')}</td>
      <td class="up-movie">
        <a class="title clamp" href={`#movie/${row.videoId}`} title={row.title}>{row.title}</a>
        <TitleEn text={row.title} />
        {bits.length > 0 && <p class="sub">{bits.join(' · ')}</p>}
        {remove.error && <ErrorBox message={remove.error} />}
      </td>
      <td>
        {row.mode && <p>{row.mode === 'single' ? 'One part' : 'Cut into parts'}</p>}
        {!row.held && <StatusPill status={queueWord(row)} />}{/* held: the On switch already says Off */}
      </td>
      <td>{row.status !== 'download' && <div class="cluster"><PickControls row={row} running={running} only="when" size="sm" /></div>}</td>
      <td>{row.status !== 'download' && <PickControls row={row} running={running} only="on" />}</td>
      <td>
        {row.status === 'download' && <Button kind="ghost" size="sm" icon="x" ariaLabel={`Remove ${row.title} from the queue`} busy={remove.busy} onClick={() => void remove.run()} />}
        {row.status === 'waiting' && (
          <div class="up-order">
            {canUp && <Button kind="ghost" size="sm" icon="up" ariaLabel={`Move ${row.title} up`} onClick={() => onMove(-1)} />}
            {canDown && <Button kind="ghost" size="sm" icon="down" ariaLabel={`Move ${row.title} down`} onClick={() => onMove(1)} />}
            <Button kind="ghost" size="sm" icon="x" ariaLabel={`Remove ${row.title} from the queue`} busy={remove.busy} onClick={() => void remove.run()} />
          </div>
        )}
      </td>
    </tr>
  );
}

export function UpNext({ items, paused, running, nowHasStart }: { items: QueueRow[]; paused: boolean; running: boolean; nowHasStart: boolean }) {
  const [showOld, setShowOld] = useState(false);
  const next = items.map((it, idx) => ({ it, idx })).filter(({ it }) => it.status === 'waiting' || it.status === 'interrupted' || it.status === 'download');
  const old = items.filter((it) => it.status === 'done' || it.status === 'failed');
  const move = useAction(async (id: string, to: number) => {
    await api.queue('move', { id, to });
  });
  const startQueue = useAction(async () => {
    await api.queue('resume');
    return 'Queue started.';
  });
  const clear = useAction(async () => {
    await api.queue('clear-finished');
    void refreshLibrary();
    return 'Cleared finished items.';
  });
  if (next.length === 0 && old.length === 0) return null;
  const waitIdx = next.filter((x) => x.it.status === 'waiting').map((x) => x.idx);
  const renders = next.some((x) => x.it.status !== 'download'); // Downloads alone never need Start queue
  return (
    <section class="card up" aria-labelledby="up-h">
      <header class="card-head">
        <h2 id="up-h" class="section-title">Up next <Pill>{String(next.length)}</Pill></h2>
        {paused && renders && !nowHasStart ? (
          <div class="card-actions">
            <span class="hint">Queue paused.</span>
            <Button kind="primary" size="sm" icon="play" busy={startQueue.busy} busyLabel="Starting…" onClick={() => void startQueue.run()}>Start queue</Button>
          </div>
        ) : !paused && renders ? (
          <span class="hint">The queue runs on its own</span>
        ) : null}
      </header>
      {next.length > 0 ? (
        <div class="tablewrap">
        <table class="parts uptable">
          <thead>
            <tr><th scope="col">#</th><th scope="col">Movie</th><th scope="col">How it runs</th><th scope="col">When</th><th scope="col">On</th><th scope="col"><span class="sr">Order</span></th></tr>
          </thead>
          <tbody>
          {next.map(({ it, idx }, n) => {
            const w = waitIdx.indexOf(idx);
            return (
              <Row
                key={it.id}
                row={it}
                n={n + 1}
                running={running}
                canUp={w > 0}
                canDown={w >= 0 && w < waitIdx.length - 1}
                onMove={(dir) => void move.run(it.id, waitIdx[w + dir]!)}
              />
            );
          })}
          </tbody>
        </table>
        </div>
      ) : (
        <p class="hint">Nothing waiting.</p>
      )}
      {old.length > 0 && (
        <div class="stack">
          <div class="cluster fold">
            <span>Finished or failed · {old.length}</span>
            <span class="cluster">
              <Button kind="ghost" size="sm" icon={showOld ? 'up' : 'down'} ariaExpanded={showOld} onClick={() => setShowOld((v) => !v)}>{showOld ? 'Hide' : 'Show'}</Button>
              {old.some((i) => i.status === 'done') && <Button kind="ghost" size="sm" icon="x" busy={clear.busy} busyLabel="Clearing…" onClick={() => void clear.run()}>Clear finished</Button>}
            </span>
          </div>
          {showOld && (
            <ul class="queuelist">
              {old.map((it) => (
                <li key={it.id} class="queuerow">
                  <Pill tone={it.status === 'done' ? 'success' : 'error'} icon={it.status === 'done' ? 'check' : 'alert'}>{it.status === 'done' ? 'Done' : 'Failed'}</Pill>
                  <div class="grow">
                    <p class="title clamp">{it.title}</p>
                    <p class="sub">{queueBits(it).join(' · ') || (it.error ? lastLine(it.error) : '')}</p>
                  </div>
                  <Button kind="ghost" size="sm" href={`#movie/${it.videoId}`}>Open</Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <ErrorBox message={move.error || startQueue.error || clear.error} />
    </section>
  );
}
