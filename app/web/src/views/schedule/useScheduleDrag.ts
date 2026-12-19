import { useEffect, useRef, useState } from 'preact/hooks';
import type { PlannedPost, PlanPart } from '../../api/types.js';
import { BANDS, cellOpen, timeOfDay, dropAt, dropTime, dropWanted, isoDay, minutesOf, openBand, type Band } from '../../logic/schedule.js';

export type Dragged = { kind: 'part'; part: PlanPart; label: string } | { kind: 'post'; post: PlannedPost; label: string };
export type DropTarget = { kind: 'slot'; day: string; band: Band; min: number; frac: number; wanted: number } | { kind: 'day'; day: string; min: number } | { kind: 'rail' };
export interface DragView {
  item: Dragged;
  x: number;
  y: number;
  target: DropTarget | null;
}

const START_PX = 5;
const DAY_MS = 86_400_000;

export function useScheduleDrag({ posts, daysAhead, onDrop }: { posts: PlannedPost[]; daysAhead: number; onDrop: (item: Dragged, target: DropTarget) => void }) {
  const [view, setView] = useState<DragView | null>(null);
  const pending = useRef<{ item: Dragged; x0: number; y0: number; pid: number; on: boolean } | null>(null);
  const justDropped = useRef(false);
  const latest = useRef({ posts, onDrop });
  latest.current = { posts, onDrop };

  function targetAt(x: number, y: number, item: Dragged): DropTarget | null {
    const node = document.elementFromPoint(x, y);
    const except = item.kind === 'post' ? item.post.id : null;
    const now = new Date();
    const cell = node?.closest<HTMLElement>('[data-drop-day][data-drop-band]');
    if (cell) {
      const day = cell.dataset.dropDay!;
      const band = BANDS.find((b) => b.id === cell.dataset.dropBand)!;
      if (!cellOpen(day, band, now)) return null;
      const r = cell.getBoundingClientRect();
      const frac = (y - r.top) / Math.max(1, r.height);
      return { kind: 'slot', day, band, frac, min: dropAt(latest.current.posts, day, band, frac, now, except), wanted: dropWanted(day, band, frac, now) };
    }
    const dayEl = node?.closest<HTMLElement>('[data-drop-day]');
    if (dayEl) {
      const day = dayEl.dataset.dropDay!;
      const band = openBand(day, now);
      return band ? { kind: 'day', day, min: dropTime(latest.current.posts, day, band, now, except) } : null;
    }
    if (item.kind === 'post' && node?.closest('[data-drop-rail]')) return { kind: 'rail' };
    return null;
  }

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = pending.current;
      if (!p || e.pointerId !== p.pid) return;
      if (!p.on) {
        if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < START_PX) return;
        p.on = true;
        document.body.classList.add('sch-dragging');
      }
      e.preventDefault();
      setView({ item: p.item, x: e.clientX, y: e.clientY, target: targetAt(e.clientX, e.clientY, p.item) });
    };
    const end = (e: PointerEvent | null) => {
      const p = pending.current;
      if (!p || (e && e.pointerId !== p.pid)) return;
      pending.current = null;
      document.body.classList.remove('sch-dragging');
      if (p.on) {
        justDropped.current = true;
        setTimeout(() => (justDropped.current = false), 0);
        const t = e ? targetAt(e.clientX, e.clientY, p.item) : null;
        if (t) latest.current.onDrop(p.item, t);
      }
      setView(null);
    };
    const up = (e: PointerEvent) => end(e);
    const cancel = () => end(null);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && pending.current?.on && end(null);
    document.addEventListener('pointermove', move, { passive: false });
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      document.removeEventListener('keydown', key);
      document.body.classList.remove('sch-dragging');
    };
  }, []);

  const source = (item: Dragged) => (e: PointerEvent) => {
    if (e.button !== 0) return;
    const el = e.target as HTMLElement;
    const grip = !!el.closest('[data-grip]');
    if (!grip && el.closest('button, a, input, select, textarea')) return;
    const touch = e.pointerType !== 'mouse';
    if (touch && !grip) return;
    pending.current = { item, x0: e.clientX, y0: e.clientY, pid: e.pointerId, on: false };
    if (touch) {
      e.preventDefault();
      pending.current.on = true;
      document.body.classList.add('sch-dragging');
      setView({ item, x: e.clientX, y: e.clientY, target: null });
    }
  };

  const label = (v: DragView): string => {
    const t = v.target;
    if (!t) return '';
    if (t.kind === 'rail') return 'Take off the week';
    const stays = v.item.kind === 'post' && isoDay(new Date(v.item.post.at)) === t.day && minutesOf(new Date(v.item.post.at)) === t.min;
    if (stays) return 'Stays here';
    const at = new Date(`${t.day}T00:00`);
    at.setMinutes(t.min);
    return `${timeOfDay(t.min)}${at.getTime() - Date.now() > daysAhead * DAY_MS ? ' · waits' : ''}`;
  };

  // Why the drop is not where the pointer is: the time asked for is taken ("6:00 PM is taken").
  const why = (v: DragView): string => (v.target?.kind === 'slot' && v.target.wanted !== v.target.min ? `${timeOfDay(v.target.wanted)} is taken` : '');

  return { view, source, label, why, wasDrag: () => justDropped.current };
}
