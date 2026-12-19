export interface Chip<T extends string> {
  value: T;
  label: string;
  count?: number;
  tone?: 'warn' | 'error';
}

export function FilterChips<T extends string>({ value, options, onChange, label }: { value: T; options: Chip<T>[]; onChange: (v: T) => void; label: string }) {
  return (
    <div class="chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" class={`chip${o.tone ? ` tone-${o.tone}` : ''}`} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count !== undefined && <span class="chip-n num">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}
