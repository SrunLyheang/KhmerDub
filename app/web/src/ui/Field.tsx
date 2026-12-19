import type { ComponentChildren } from 'preact';
import { Icon } from './Icon.js';

export function Field({ label, jargon, hint, error, id, children, class: cls, group }: { label: ComponentChildren; jargon?: string; hint?: ComponentChildren; error?: string; id: string; children: ComponentChildren; class?: string; group?: boolean }) {
  return (
    <div class={`field ${cls ?? ''}`.trim()}>
      {group ? (
        <span class="label">
          {label}
          {jargon && <span class="jargon"> · {jargon}</span>}
        </span>
      ) : (
        <label for={id}>
          {label}
          {jargon && <span class="jargon"> · {jargon}</span>}
        </label>
      )}
      {children}
      {hint && (
        <p class="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p class="field-error" id={`${id}-err`} role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
    </div>
  );
}
