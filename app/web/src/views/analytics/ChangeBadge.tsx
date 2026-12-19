import { changeWay, formatChange } from '../../logic/analytics.js';

// The change on the range before as a small pill: up, down or flat, never colour alone (the sign says it).
export function ChangeBadge({ change, against }: { change: number | null; against?: string | null }) {
  const text = formatChange(change);
  if (text === null) return <span class="ana-change">No earlier data</span>;
  return (
    <span class={`ana-change is-${changeWay(change)}`} title={against ? `Compared with ${against}` : undefined}>
      <span class="num">{text}</span>
      {against && <span class="sr"> compared with {against}</span>}
    </span>
  );
}
