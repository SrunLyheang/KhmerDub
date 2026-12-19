import type { ComponentChildren, RefObject } from 'preact';
import { fmtMs, type Grip } from '../../logic/partEdit.js';
import { trackDrag } from '../../logic/trackDrag.js';

// One block on a timeline track (a caption line or a text). Drag it to move it, drag its edges (when selected) to
// change its start or end; ← → move it by 0.1 s (Shift: 1 s). `first` is true for the first move of a drag, so the
// editor records one undo step per drag. `snap` is how far, in ms, a drag may jump to a snap point: 8 px worth, 0
// with Alt held or from the keys. Double-click opens the block's text.
export function TrackBlock({ start, end, from, to, lane, selected, edited, empty, label, ariaLabel, onSelect, onOpen, onMove, children }: {
  start: number;
  end: number;
  from: number;
  to: number;
  lane: RefObject<HTMLDivElement>;
  selected: boolean;
  edited?: boolean;
  empty?: boolean;
  label: string;
  ariaLabel: string;
  onSelect: () => void;
  onOpen?: () => void;
  onMove: (grip: Grip, to: number, first: boolean, snap: number) => void;
  children?: ComponentChildren;
}) {
  const pct = (ms: number) => ((ms - from) / (to - from)) * 100;
  const drag = (grip: Grip) => (ev: PointerEvent) => {
    ev.stopPropagation();
    if (ev.button !== 0) return;
    onSelect();
    const el = ev.currentTarget as HTMLElement;
    el.setPointerCapture(ev.pointerId);
    const x0 = ev.clientX;
    const perPx = (to - from) / lane.current!.getBoundingClientRect().width;
    const base = grip === 'end' ? end : start;
    let first = true;
    const move = (m: PointerEvent) => {
      if (first && Math.abs(m.clientX - x0) < 3) return;
      onMove(grip, base + (m.clientX - x0) * perPx, first, m.altKey ? 0 : 8 * perPx);
      first = false;
    };
    trackDrag(el, move);
  };
  const keys = (ev: KeyboardEvent) => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      onSelect();
      return;
    }
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    onSelect();
    onMove('both', start + (ev.key === 'ArrowLeft' ? -1 : 1) * (ev.shiftKey ? 1000 : 100), true, 0);
  };
  return (
    <div
      class={`ce-block${selected ? ' is-sel' : ''}${edited ? ' is-edited' : ''}${empty ? ' is-empty' : ''}`}
      style={{ left: `${pct(start)}%`, width: `${pct(end) - pct(start)}%` }}
      role="button"
      tabIndex={0}
      aria-label={`${ariaLabel}, ${fmtMs(start)} to ${fmtMs(end)}`}
      aria-pressed={selected}
      onPointerDown={drag('both')}
      onClick={(e) => e.stopPropagation()}
      onDblClick={onOpen}
      onKeyDown={keys}
    >
      <span class="ce-blabel">{label}</span>
      {children}
      {selected && (
        <>
          <span class="ce-grip start" aria-hidden="true" onPointerDown={drag('start')} />
          <span class="ce-grip end" aria-hidden="true" onPointerDown={drag('end')} />
        </>
      )}
    </div>
  );
}
