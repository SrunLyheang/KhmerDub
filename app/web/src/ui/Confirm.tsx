import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { Button } from './Button.js';
import { ErrorBox } from './ErrorBox.js';

export function Confirm({ text, yesLabel, busyLabel, onYes, onNo, busy, error }: { text: ComponentChildren; yesLabel: string; busyLabel?: string; onYes: () => void; onNo: () => void; busy?: boolean; error?: string }) {
  const no = useRef<HTMLElement | null>(null);
  useEffect(() => no.current?.focus(), []);
  return (
    <div class="confirm" role="group" aria-label="Please confirm">
      <p>{text}</p>
      <div class="confirm-actions">
        <Button kind="danger" icon="trash" busy={busy} busyLabel={busyLabel} onClick={onYes}>
          {yesLabel}
        </Button>
        <Button icon="x" onClick={onNo} buttonRef={(el) => (no.current = el)}>
          No
        </Button>
      </div>
      {error && <ErrorBox message={error} />}
    </div>
  );
}
