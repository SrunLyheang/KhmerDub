import * as api from '../../api/client.js';
import { Button } from '../../ui/Button.js';
import { Callout } from '../../ui/Callout.js';
import { Card } from '../../ui/Card.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Switch } from '../../ui/Switch.js';
import { dataStore } from '../../state/data.js';
import { useStore } from '../../state/store.js';
import { useAction } from '../../state/useAction.js';

export function NotifySection() {
  const ui = useStore(dataStore, (s) => s.ui);
  const toggle = useAction(async (on: boolean) => {
    const next = await api.putUi({ notify: on });
    dataStore.set({ ui: next });
    return next.notify ? 'Notifications on.' : 'Notifications off.';
  });
  const test = useAction(async () => {
    const r = await api.notifyTest();
    const cur = dataStore.get().ui;
    if (cur) dataStore.set({ ui: { ...cur, blocked: r.blocked } });
    return r.blocked ? undefined : 'Sent a test notification.';
  });
  return (
    <Card id="settings-notifications" title="Notifications" tabbableHeading>
      {!ui ? (
        <p class="muted" role="status">Loading…</p>
      ) : !ui.supported ? (
        <Callout tone="info">Notifications are Mac-only. On this computer, check Home for movies that are done or need you.</Callout>
      ) : (
        <>
          <Switch id="notify" checked={ui.notify} disabled={toggle.busy} label="Notify me on this Mac" hint="When a movie is done or fails, when Part 1 or a translation waits for you, and when the queue is empty. Works with this page closed." onChange={(on) => void toggle.run(on)} />
          <div class="btn-row">
            <Button icon="bell" busy={test.busy} busyLabel="Sending…" onClick={() => void test.run()}>Send a test</Button>
          </div>
          {ui.blocked && <Callout tone="warn">Mac notifications are blocked: allow them for Terminal (or your editor) in System Settings → Notifications.</Callout>}
          <ErrorBox message={toggle.error || test.error} />
        </>
      )}
    </Card>
  );
}
