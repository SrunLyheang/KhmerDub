export function trackDrag(el: EventTarget, move: (e: PointerEvent) => void): void {
  const end = () => {
    el.removeEventListener('pointermove', move as EventListener);
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.removeEventListener(t, end);
  };
  el.addEventListener('pointermove', move as EventListener);
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, end);
}
