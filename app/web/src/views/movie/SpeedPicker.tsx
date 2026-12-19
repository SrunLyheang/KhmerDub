import { useState } from 'preact/hooks';
import { Field } from '../../ui/Field.js';
import { Select } from '../../ui/Select.js';
import { SPEEDS } from '../../state/prefs.js';
import { playerStore, setPlayerSpeed } from '../../state/player.js';
import { useStore } from '../../state/store.js';

// "2.5" is refused; "1.2" becomes "1.20" and "1" the normal file (the server's parseSpeed, library.ts). max: 2 for
// the speed copies (one atempo step); the part editor passes 4.
export function normalSpeed(text: string, max = 2): string | null {
  const n = Number(text);
  if (text.trim() === '' || !Number.isFinite(n) || n < 0.5 || n > max) return null;
  return n === 1 ? '1' : n.toFixed(2);
}

export function SpeedPicker() {
  const speed = useStore(playerStore, (s) => s.speed);
  const listed = (SPEEDS as readonly string[]).includes(speed);
  const [custom, setCustom] = useState(!listed);
  const [text, setText] = useState(listed ? '' : String(Number(speed)));
  const [error, setError] = useState('');
  return (
    <div class="speedpicker">
      <Field id="speed" label="Speed" hint="Other speeds are made on the first download (picture, voice and subtitles together) and kept.">
        <Select
          id="speed"
          value={custom ? 'custom' : speed}
          options={[...SPEEDS.map((s) => ({ value: s, label: `${Number(s)}×` })), { value: 'custom', label: 'Custom…' }]}
          onChange={(v) => {
            setError('');
            if (v === 'custom') return setCustom(true);
            setCustom(false);
            setPlayerSpeed(v);
          }}
        />
      </Field>
      {custom && (
        <Field id="speed-custom" label="Custom speed" error={error}>
          <input
            id="speed-custom"
            type="number"
            min={0.5}
            max={2}
            step={0.05}
            inputMode="decimal"
            value={text}
            aria-invalid={error ? 'true' : undefined}
            onInput={(e) => {
              const t = e.currentTarget.value;
              setText(t);
              const n = normalSpeed(t);
              if (n) {
                setError('');
                setPlayerSpeed(n);
              } else setError('Pick a speed from 0.50 to 2.00');
            }}
          />
        </Field>
      )}
    </div>
  );
}
