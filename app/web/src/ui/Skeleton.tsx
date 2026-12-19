export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div class="skeleton" role="status">
      <span class="sr">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} class="skeleton-row" aria-hidden="true" />
      ))}
    </div>
  );
}
