export interface SegOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export function Segmented<T extends string>({ name, value, options, onChange, label, disabled }: { name: string; value: T | null; options: SegOption<T>[]; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  return (
    <div class="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} class={o.disabled || disabled ? 'is-disabled' : ''}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} disabled={disabled || o.disabled} onChange={() => onChange(o.value)} />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  );
}
