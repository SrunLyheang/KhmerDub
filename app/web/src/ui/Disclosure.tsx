import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { prefs } from '../state/prefs.js';

export function Disclosure({ id, summary, children, label = 'More settings', forceOpen }: { id: string; summary?: string; children: ComponentChildren; label?: string; forceOpen?: boolean }) {
  const [open, setOpen] = useState(() => prefs.adv(id));
  return (
    <details class="disclosure" open={open || !!forceOpen} onToggle={(e) => {
      const now = (e.currentTarget as HTMLDetailsElement).open;
      if (now !== open) {
        setOpen(now);
        prefs.setAdv(id, now);
      }
    }}>
      <summary>
        <span class="disclosure-label">{label}</span>
        {summary && <span class="disclosure-summary">{summary}</span>}
      </summary>
      <div class="disclosure-body">{children}</div>
    </details>
  );
}
