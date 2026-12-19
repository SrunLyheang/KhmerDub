import { useEffect, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { KeyName } from '../../api/types.js';
import { KEY_LABELS, KEY_NAMES, KEY_SITES, keyFor } from '../../logic/catalog.js';
import { shortDate } from '../../logic/format.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { Confirm } from '../../ui/Confirm.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Pill } from '../../ui/Pill.js';
import { dataStore } from '../../state/data.js';
import { useStore } from '../../state/store.js';
import { toast } from '../../state/toast.js';
import { useAction } from '../../state/useAction.js';

// A key goes to the server once and never comes back: the page only knows its source and save time. The text lives in this
// component's state while it is typed, and is cleared on Save; it is never stored, logged or put in a toast.
function KeyRow({ name, used }: { name: KeyName; used: boolean }) {
  const info = useStore(dataStore, (s) => s.keys?.[name]);
  const label = KEY_LABELS[name];
  const site = KEY_SITES[name];
  const [form, setForm] = useState(false);
  const [text, setText] = useState('');
  const [show, setShow] = useState(false);
  const [ask, setAsk] = useState(false);
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const testBtn = useRef<HTMLElement | null>(null);
  const saved = !!info?.saved;
  const open = form;

  const reset = () => {
    setText('');
    setShow(false);
    setForm(false);
  };
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  const save = useAction(async () => {
    const keys = await api.putKey(name, text);
    dataStore.set({ keys });
    reset();
    setResult(null);
    requestAnimationFrame(() => testBtn.current?.focus());
    return `${label} key saved. Press Test to check it.`;
  });
  const test = useAction(async () => {
    const r = await api.testKey(name);
    setResult({ text: r, ok: r.startsWith('Working') });
  });
  const remove = useAction(async () => {
    dataStore.set({ keys: await api.deleteKey(name) });
    setAsk(false);
    setResult(null);
    return `${label} key removed from this app.`;
  });

  // One table row: the service and its site, where the key comes from, what happens with it, the buttons.
  const zernio = name === 'zernio' || name === 'zernio2';
  return (
    <tr class="keyrow">
      <th scope="row">
        <strong>{label}</strong>
        {used && <div><Pill tone="accent">Used by your last options</Pill></div>}
        <a class="keysite" href={site} target="_blank" rel="noopener">Get a key at {new URL(site).hostname}</a>
      </th>
      <td>{info?.fromEnv ? <Pill tone="success">Environment</Pill> : saved ? <Pill tone="success" icon="check">Saved here</Pill> : zernio ? <Pill>None</Pill> : <Pill>pyVideoTrans</Pill>}</td>
      <td class="keywhat">
      <p class="hint">
        {info?.fromEnv ? "Using DEEPSEEK_API_KEY. A key saved here takes priority." : zernio ? (saved ? `Saved ${info?.savedAt ? shortDate(info.savedAt) : ''}. Used by Schedule to post your parts${name === 'zernio2' ? ' to the accounts of this second login' : ''}.` : `No key saved yet. Add one so Schedule can post your parts${name === 'zernio2' ? ' to the accounts of this second login' : ''}.`) : saved ? `Saved ${info?.savedAt ? shortDate(info.savedAt) : ''}. Used from the next part that starts.` : "Not saved here: the key set in the pyVideoTrans app is used, if there is one."}
      </p>
      {result && <p class={result.ok ? 'keyok' : 'field-error'} role="status">{result.text}</p>}
      <ErrorBox message={save.error || test.error || remove.error} />
      </td>
      <td class="keyacts">
      {open ? (
        <form class="keyform" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
          <label class="sr" for={`key-${name}`}>{label} API key</label>
          <input id={`key-${name}`} ref={input} type={show ? 'text' : 'password'} autocomplete="off" spellcheck={false} placeholder="sk-…" value={text} onInput={(e) => setText(e.currentTarget.value)} />
          <Button icon={show ? 'eye-off' : 'eye'} ariaLabel="Show key" ariaPressed={show} onClick={() => setShow((v) => !v)} />
          <Button kind="primary" type="submit" icon="check" busy={save.busy} busyLabel="Saving…">Save</Button>
          <Button kind="ghost" icon="x" onClick={reset}>Cancel</Button>
        </form>
      ) : ask ? (
        <Confirm text={`Remove the ${label} key from this app? The pyVideoTrans app's own key is not touched.`} yesLabel="Yes, remove" busyLabel="Removing…" busy={remove.busy} onYes={() => void remove.run()} onNo={() => setAsk(false)} />
      ) : saved ? (
        <div class="btn-row">
          <Button size="sm" icon="check" busy={test.busy} busyLabel="Testing…" buttonRef={(el) => (testBtn.current = el)} onClick={() => void test.run()}>Test</Button>
          <Button size="sm" icon="redo" onClick={() => setForm(true)}>Replace</Button>
          <Button size="sm" kind="danger" icon="trash" onClick={() => setAsk(true)}>Remove</Button>
        </div>
      ) : (
        <div class="btn-row">
          <Button size="sm" icon="plus" onClick={() => setForm(true)}>Add key</Button>
        </div>
      )}
      </td>
    </tr>
  );
}

export function KeysSection() {
  const keys = useStore(dataStore, (s) => s.keys);
  const options = useStore(dataStore, (s) => s.settings?.options);
  const used = options ? keyFor(options) : [];
  return (
    <Card id="settings-keys" title="AI keys" tabbableHeading>
      <p class="hint">Keys for the AI services the page can use. A key is saved on this Mac only and never shown again.</p>
      {!keys ? (
        <p class="muted" role="status">Loading…</p>
      ) : (
        <div class="tablewrap">
          <table class="parts keytable">
            <thead>
              <tr><th scope="col">Service</th><th scope="col">Key comes from</th><th scope="col">What happens</th><th scope="col"><span class="sr">Actions</span></th></tr>
            </thead>
            <tbody>
              {KEY_NAMES.map((n) => (
                <KeyRow key={n} name={n} used={used.includes(n)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
