import type { Options } from '../../api/types.js';
import { KEY_LABELS, keyFor } from '../../logic/catalog.js';
import { shortLabel } from '../../logic/catalog.js';
import { Button } from '../../ui/Button.js';
import { Callout } from '../../ui/Callout.js';
import { dataStore } from '../../state/data.js';
import { useStore } from '../../state/store.js';

export function KeyStatus({ options }: { options: Options }) {
  const keys = useStore(dataStore, (s) => s.keys);
  if (!keys) return null;
  return (
    <>
      {keyFor(options).map((k) => {
        const label = shortLabel(KEY_LABELS[k]);
        if (keys[k].fromEnv) return <p key={k} class="hint">{label} key set in the environment ✓</p>;
        return keys[k].saved ? (
          <p key={k} class="hint">{label} key saved ✓</p>
        ) : (
          <Callout key={k} tone="warn" actions={<Button icon="key" href="#settings/keys">Add a key</Button>}>
            No {label} key saved in this app. The key set in the pyVideoTrans app is used if there is one; otherwise this part stops at Translate.
          </Callout>
        );
      })}
    </>
  );
}
