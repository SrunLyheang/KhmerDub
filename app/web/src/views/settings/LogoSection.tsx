import { useEffect, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import { uploadLogo } from '../../api/upload.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { useAction } from '../../state/useAction.js';

export function LogoSection() {
  const [version, setVersion] = useState<number | null>(null); // null = no logo saved
  const pick = useRef<HTMLInputElement>(null);
  useEffect(() => void api.head('/files/logo.png').then((r) => setVersion(r.ok ? Date.now() : null), () => setVersion(null)), []);
  const upload = useAction(async (file?: File) => {
    if (!file) return;
    await uploadLogo(file);
    setVersion(Date.now());
    return 'Logo saved.';
  });
  const remove = useAction(async () => {
    await api.deleteLogo();
    setVersion(null);
    return 'Logo removed.';
  });
  const busy = upload.busy || remove.busy;
  return (
    <Card id="settings-logo" title="Your logo" tabbableHeading>
      <p class="hint">A PNG with a see-through background, under 5 MB. It goes in a corner of every part when you turn on "Your logo" for a movie, and on the covers.</p>
      {version !== null ? <img class="logo-preview" src={`/files/logo.png?v=${version}`} alt="Your logo" /> : <p class="muted">No logo yet.</p>}
      <input ref={pick} type="file" accept="image/png" hidden onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void upload.run(f); }} />
      <div class="btn-row">
        <Button icon="upload" busy={upload.busy} busyLabel="Saving…" disabled={busy} onClick={() => pick.current?.click()}>{version !== null ? 'Replace' : 'Upload'}</Button>
        {version !== null && <Button kind="ghost" icon="trash" busy={remove.busy} disabled={busy} onClick={() => void remove.run()}>Remove</Button>}
      </div>
      {(upload.error || remove.error) && <ErrorBox message={upload.error || remove.error} />}
    </Card>
  );
}
