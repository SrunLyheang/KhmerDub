import type { ComponentChildren } from 'preact';
import { Icon } from './Icon.js';

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
  art?: ComponentChildren;
  disabled?: boolean;
}

// The same native radio group as Segmented, drawn as tiles with a picture. The chosen tile also shows a check, so
// colour is never the only signal.
export function Choice<T extends string>({ name, value, options, onChange, label, disabled }: { name: string; value: T | null; options: ChoiceOption<T>[]; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  return (
    <div class="choices" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} class={`choice${o.disabled || disabled ? ' is-disabled' : ''}`}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} disabled={disabled || o.disabled} onChange={() => onChange(o.value)} />
          <span class="choice-body">
            {o.art && <span class="choice-art" aria-hidden="true">{o.art}</span>}
            <b>{o.label}</b>
            {o.hint && <small>{o.hint}</small>}
          </span>
          <span class="choice-tick" aria-hidden="true">
            <Icon name="check" size={12} />
          </span>
        </label>
      ))}
    </div>
  );
}
