import type { RefObject } from 'preact';
import { useRef } from 'preact/hooks';

export interface Band {
  top: number;
  height: number;
}

const MIN_H = 0.03;
const MAX_H = 0.5;
const round = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function StripOverlay({ band, frame, onChange, onStart, onEnd, disabled }: { band: Band; frame: RefObject<HTMLElement>; onChange: (b: Band) => void; onStart: () => void; onEnd: () => void; disabled?: boolean }) {
  const drag = useRef<{ kind: 'top' | 'bottom' | 'body'; grab: number; band: Band } | null>(null);
  const bottom = band.top + band.height;

  const place = (kind: 'top' | 'bottom' | 'body', y: number, from: Band, grab: number): Band => {
    const end = from.top + from.height;
    if (kind === 'top') {
      const top = round(clamp(y, Math.max(0, end - MAX_H), end - MIN_H));
      return { top, height: round(end - top) };
    }
    if (kind === 'bottom') {
      const b = round(clamp(y, from.top + MIN_H, Math.min(1, from.top + MAX_H)));
      return { top: from.top, height: round(b - from.top) };
    }
    return { top: round(clamp(y - grab, 0, 1 - from.height)), height: from.height };
  };
  const fraction = (e: PointerEvent) => {
    const r = frame.current?.getBoundingClientRect();
    return r && r.height > 0 ? (e.clientY - r.top) / r.height : 0;
  };

  const down = (kind: 'top' | 'bottom' | 'body') => (e: PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { kind, grab: fraction(e) - band.top, band };
    onStart();
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    onChange(place(d.kind, fraction(e), d.band, d.grab));
  };
  const up = () => {
    if (!drag.current) return;
    drag.current = null;
    onEnd();
  };

  // Arrow keys: Up/Left moves the edge up the picture by 1 % (Shift 5 %), Down/Right moves it down.
  const key = (kind: 'top' | 'bottom') => (e: KeyboardEvent) => {
    const dir = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : 0;
    if (!dir || disabled) return;
    e.preventDefault();
    onStart();
    const step = (e.shiftKey ? 0.05 : 0.01) * dir;
    onChange(place(kind, (kind === 'top' ? band.top : bottom) + step, band, 0));
    onEnd();
  };

  const pct = (n: number) => Math.round(n * 100);
  return (
    <div class={`strip${disabled ? ' is-disabled' : ''}`} style={{ top: `${band.top * 100}%`, height: `${band.height * 100}%` }} onPointerDown={down('body')} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <div
        class="strip-handle strip-top"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="Strip top"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, pct(bottom) - 3)}
        aria-valuenow={pct(band.top)}
        aria-valuetext={`${pct(band.top)} %`}
        onPointerDown={down('top')}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={key('top')}
      />
      <div
        class="strip-handle strip-bottom"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="Strip bottom"
        aria-orientation="vertical"
        aria-valuemin={pct(band.top) + 3}
        aria-valuemax={Math.min(100, pct(band.top) + 50)}
        aria-valuenow={pct(bottom)}
        aria-valuetext={`${pct(bottom)} %`}
        onPointerDown={down('bottom')}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={key('bottom')}
      />
    </div>
  );
}
