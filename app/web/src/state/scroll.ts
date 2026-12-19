let pending: string | null = null;
export const scrollToSection = (id: string): void => void (pending = id);
export function takePendingSection(): string | null {
  const id = pending;
  pending = null;
  return id;
}

export const OPEN_SECTION = 'mt-open-section';
export function openSection(id: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_SECTION, { detail: id }));
  requestAnimationFrame(() => {
    const el = document.getElementById(`card-${id}`);
    if (el instanceof HTMLDetailsElement) el.open = true;
    el?.scrollIntoView({ block: 'start' });
  });
}
