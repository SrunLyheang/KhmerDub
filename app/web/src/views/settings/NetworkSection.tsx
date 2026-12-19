import { useEffect, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { Field } from '../../ui/Field.js';
import { dataStore } from '../../state/data.js';
import { useStore } from '../../state/store.js';
import { useAction } from '../../state/useAction.js';

export function NetworkSection() {
  const proxy = useStore(dataStore, (s) => s.ui?.proxy);
  const [text, setText] = useState('');
  useEffect(() => setText(proxy ?? ''), [proxy]);
  const save = useAction(async () => {
    const ui = await api.putUi({ proxy: text });
    dataStore.set({ ui });
    setText(ui.proxy);
    return ui.proxy ? 'Proxy saved.' : 'Proxy off.';
  });
  return (
    <Card id="settings-network" title="Network" tabbableHeading>
      <form onSubmit={(e) => { e.preventDefault(); void save.run(); }} class="stack">
        <Field id="proxy" label="Proxy" error={save.error} hint="Used for YouTube downloads and pyVideoTrans. Leave empty if you don't need one. Not saved with a movie.">
          <input id="proxy" type="text" inputMode="url" placeholder="http://127.0.0.1:7890" autocomplete="off" spellcheck={false} value={text} aria-invalid={save.error ? 'true' : undefined} aria-describedby="proxy-hint" onInput={(e) => setText(e.currentTarget.value)} />
        </Field>
        <div class="btn-row">
          <Button type="submit" icon="check" busy={save.busy} busyLabel="Saving…">Save</Button>
        </div>
      </form>
    </Card>
  );
}
