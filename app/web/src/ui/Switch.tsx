import type { ComponentChildren } from 'preact';

export function Switch({ checked, onChange, label, ariaLabel, hint, disabled, id, stateWord = true }: { checked: boolean; stateWord?: boolean; onChange: (v: boolean) => void; label?: ComponentChildren; ariaLabel?: string; hint?: ComponentChildren; disabled?: boolean; id?: string }) {
  return (
    <div class="switchwrap">
      <label class={`switch${disabled ? ' is-disabled' : ''}`}>
        <input type="checkbox" role="switch" id={id} checked={checked} disabled={disabled} aria-label={ariaLabel} aria-describedby={hint && id ? `${id}-hint` : undefined} onChange={(e) => onChange(e.currentTarget.checked)} />
        <span class="track" aria-hidden="true" />
        {stateWord && <span class="onoff" aria-hidden="true">{checked ? 'On' : 'Off'}</span>}
        {label && <span class="swlabel">{label}</span>}
      </label>
      {hint && (
        <p class="hint" id={id ? `${id}-hint` : undefined}>
          {hint}
        </p>
      )}
    </div>
  );
}
