export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}
export interface SelectGroup {
  label: string;
  options: SelectOption[];
}

export function Select({ id, value, onChange, options, groups, disabled, ariaLabel }: { id: string; value: string; onChange: (v: string) => void; options?: SelectOption[]; groups?: SelectGroup[]; disabled?: boolean; ariaLabel?: string }) {
  const opt = (o: SelectOption) => (
    <option key={o.value} value={o.value} disabled={o.disabled} selected={o.value === value}>
      {o.label}
    </option>
  );
  return (
    <select id={id} value={value} disabled={disabled} aria-label={ariaLabel} onChange={(e) => onChange(e.currentTarget.value)}>
      {options?.map(opt)}
      {groups?.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.options.map(opt)}
        </optgroup>
      ))}
    </select>
  );
}
