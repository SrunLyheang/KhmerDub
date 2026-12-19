export function Slider({ id, min, max, step, value, onChange, format, disabled, ariaLabel, onPointerDown }: { id: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void; format: (v: number) => string; disabled?: boolean; ariaLabel?: string; onPointerDown?: () => void }) {
  return (
    <div class="slider">
      <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} aria-label={ariaLabel} aria-valuetext={format(value)} onInput={(e) => onChange(Number(e.currentTarget.value))} onPointerDown={onPointerDown} />
      <output for={id}>{format(value)}</output>
    </div>
  );
}
