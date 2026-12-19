import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { SavedPreset } from '../../api/types.js';
import { summaryRows } from '../../logic/options.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { Confirm } from '../../ui/Confirm.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Pill } from '../../ui/Pill.js';
import { navigate } from '../../router.js';
import { dataStore } from '../../state/data.js';
import { draftStore, setOptions } from '../../state/draft.js';
import { useStore } from '../../state/store.js';
import { toast } from '../../state/toast.js';
import { useAction } from '../../state/useAction.js';

function PresetRow({ preset }: { preset: SavedPreset }) {
  const [ask, setAsk] = useState(false);
  const presets = useStore(dataStore, (s) => s.settings?.presets);
  const del = useAction(async () => {
    dataStore.set({ presets: await api.deletePreset(preset.name) });
    return `Deleted preset “${preset.name}”. Movies made with it keep their options.`;
  });
  const stale = 'error' in preset;
  const use = () => {
    if (!('options' in preset)) return;
    draftStore.set({ rerunOf: null });
    setOptions(structuredClone(preset.options), `preset:${preset.name}`);
    toast(`Options set from “${preset.name}”.`);
    navigate({ name: 'new', step: 'look' });
  };
  return (
    <>
      <tr class="presetrow">
        <th scope="row">
          <strong>{preset.name}</strong>
          {stale && <Pill tone="warn" icon="alert">Needs updating</Pill>}
        </th>
        <td>
          {'error' in preset ? (
            <p class="hint">{preset.error}</p>
          ) : (
            <ul class="chips" aria-label={`Settings of ${preset.name}`}>
              {summaryRows(preset.options, { presets }).map((r) => (
                <li key={r.key} class="chip">{r.label}: {r.text}</li>
              ))}
            </ul>
          )}
        </td>
        <td class="presetrow-actions">
          {!ask && (
            <div class="btn-row">
              {'options' in preset && <Button size="sm" icon="arrow" onClick={use}>Use for a new movie</Button>}
              <Button size="sm" kind="danger" icon="trash" onClick={() => setAsk(true)}>Delete</Button>
            </div>
          )}
        </td>
      </tr>
      {(ask || del.error) && (
        <tr class="presetrow-more">
          <td colSpan={3}>
            {ask ? (
              <Confirm text={`Delete preset “${preset.name}”?`} yesLabel="Yes, delete" busyLabel="Deleting…" busy={del.busy} onYes={() => void del.run()} onNo={() => setAsk(false)} error={del.error} />
            ) : (
              <ErrorBox message={del.error} />
            )}
          </td>
        </tr>
      )}
    </>
  );
}

export function PresetsSection() {
  const presets = useStore(dataStore, (s) => s.presets);
  return (
    <Card id="settings-presets" title="Presets" tabbableHeading>
      {!presets ? (
        <p class="muted" role="status">Loading…</p>
      ) : presets.length === 0 ? (
        <p class="muted">No presets yet. Save one from New movie → Look & sound.</p>
      ) : (
        <div class="presettable">
          <table class="parts">
            <thead>
              <tr><th scope="col">Preset</th><th scope="col">Settings</th><th scope="col"><span class="sr">Actions</span></th></tr>
            </thead>
            <tbody>
              {presets.map((p) => (
                <PresetRow key={p.name} preset={p} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p class="hint">New movies start from the options you used last.</p>
    </Card>
  );
}
