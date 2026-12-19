import { size } from '../logic/format.js';
import { dataStore } from '../state/data.js';
import { useStore } from '../state/store.js';
import { Button } from './Button.js';
import { Callout } from './Callout.js';

export const LOW_DISK = 20 * 2 ** 30;

// How much room the movies take; a warning when the disk is nearly full. In the Library and in Settings → Disk space.
export function DiskLine() {
  const disk = useStore(dataStore, (s) => s.disk);
  if (!disk) return null;
  const text = `Movies use ${size(disk.totalBytes)} · ${size(disk.freeBytes)} free on this disk`;
  const manage = <Button kind="link" href="#settings/disk">Manage space</Button>;
  return disk.freeBytes < LOW_DISK ? (
    <Callout tone="warn" actions={manage}>
      <span class="num">{text}: a long movie can need several GB</span>
    </Callout>
  ) : (
    <p class="diskline hint">
      <span class="num">{text}</span> {manage}
    </p>
  );
}
