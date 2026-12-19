import type { RefObject } from 'preact';
import { useRef } from 'preact/hooks';
import type { Crop } from '../../api/types.js';
import { placeEdge, type Edge } from '../../logic/crop.js';

export function CropOverlay({ crop, frame, onChange, onStart, onEnd }: { crop: Crop; frame: RefObject<HTMLElement>; onChange: (c: Crop) => void; onStart: () => void; onEnd: () => void }) {
  const drag = useRef<{ edge: Edge; crop: Crop } | null>(null);

  const at = (edge: Edge, e: PointerEvent) => {
    const r = frame.current?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return 0;
    return edge === 'left' || edge === 'right' ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height;
  };
  const value = (edge: Edge) => (edge === 'left' ? crop.x : edge === 'top' ? crop.y : edge === 'right' ? crop.x + crop.w : crop.y + crop.h);

  const down = (edge: Edge) => (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { edge, crop };
    onStart();
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (d) onChange(placeEdge(d.edge, at(d.edge, e), d.crop));
  };
  const up = () => {
    if (!drag.current) return;
    drag.current = null;
    onEnd();
  };
  // Arrow keys move the edge by 1 % (Shift 5 %): Up/Left toward the top left, Down/Right toward the bottom right.
  const key = (edge: Edge) => (e: KeyboardEvent) => {
    const dir = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    onStart();
    onChange(placeEdge(edge, value(edge) + (e.shiftKey ? 0.05 : 0.01) * dir, crop));
    onEnd();
  };

  const handle = (edge: Edge) => (
    <div
      class={`crop-handle crop-${edge}`}
      role="slider"
      tabIndex={0}
      aria-label={`Picture ${edge} edge`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value(edge) * 100)}
      aria-valuetext={`${Math.round(value(edge) * 100)} %`}
      onPointerDown={down(edge)}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key(edge)}
    />
  );
  return (
    <div class="crop" style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}>
      {handle('left')}
      {handle('right')}
      {handle('top')}
      {handle('bottom')}
    </div>
  );
}
