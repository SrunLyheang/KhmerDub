import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import { ApiError } from '../../api/client.js';
import { Button } from '../../ui/Button.js';
import { Confirm } from '../../ui/Confirm.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';
import { Select } from '../../ui/Select.js';
import { dataStore } from '../../state/data.js';
import { draftStore, pickStartFrom, startFromChoices } from '../../state/draft.js';
import { useStore } from '../../state/store.js';
import { toast } from '../../state/toast.js';
import { useAction } from '../../state/useAction.js';

export function PresetBar() {
  const settings = useStore(dataStore, (s) => s.settings);
  const presets = useStore(dataStore, (s) => s.presets) ?? [];
  const options = useStore(draftStore, (s) => s.options);
  const startFrom = useStore(draftStore, (s) => s.startFrom);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [replace, setReplace] = useState<string | null>(null);

  const save = useAction(async (overwrite: boolean) => {
    try {
      const list = await api.putPreset(name.trim(), options!, overwrite);
      dataStore.set({ presets: list });
      const saved = list.find((p) => p.name.toLowerCase() === name.trim().toLowerCase())?.name ?? name.trim();
      draftStore.set({ startFrom: `preset:${saved}` });
      setNaming(false);
      setReplace(null);
      return `Saved preset “${saved}”.`;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return void setReplace(/“(.*)”/.exec(e.message)?.[1] ?? name.trim());
      throw e;
    }
  });

  if (!settings || !options) return null;
  const choose = (v: string) => {
    const from = pickStartFrom(v);
    if (from) toast(`Options set from “${from}”.`);
  };
  const cancel = () => {
    setNaming(false);
    setReplace(null);
    save.clearError();
  };
  return (
    <div class="presetbar">
      <Field id="start-from" label="Start from" class="presetbar-select">
        <Select
          id="start-from"
          value={startFrom}
          onChange={choose}
          options={startFromChoices(startFrom)}
        />
      </Field>
      {naming ? (
        <div class="presetname">
          <Field id="preset-name" label="Preset name">
            <input id="preset-name" type="text" maxLength={40} placeholder="Short drama" autocomplete="off" value={name} onInput={(e) => { setName(e.currentTarget.value); setReplace(null); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save.run(false); } if (e.key === 'Escape') cancel(); }} />
          </Field>
          {replace ? (
            <Confirm text={`Replace “${replace}”?`} yesLabel="Yes, replace" busyLabel="Saving…" busy={save.busy} onYes={() => void save.run(true)} onNo={() => setReplace(null)} />
          ) : (
            <div class="btn-row">
              <Button kind="primary" icon="check" busy={save.busy} busyLabel="Saving…" onClick={() => void save.run(false)}>Save</Button>
              <Button kind="ghost" icon="x" onClick={cancel}>Cancel</Button>
            </div>
          )}
        </div>
      ) : (
        <div class="btn-row presetbar-actions">
          <Button icon="bookmark" onClick={() => { setName(startFrom.startsWith('preset:') ? startFrom.slice(7) : ''); setNaming(true); }}>Save as preset</Button>
          <Button kind="link" href="#settings/presets">Manage presets</Button>
        </div>
      )}
      <ErrorBox message={save.error} />
    </div>
  );
}
