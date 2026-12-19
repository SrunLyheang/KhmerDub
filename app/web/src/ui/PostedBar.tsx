import { postedText, type PostedCount } from '../logic/posted.js';

export function PostedBar({ count, compact }: { count: PostedCount; compact?: boolean }) {
  const text = postedText(count);
  if (!text) return null;
  const pct = (n: number) => `${(100 * Math.min(n, count.total)) / count.total}%`;
  const done = count.posted >= count.total;
  return (
    <span class={`postedbar${compact ? ' is-compact' : ''}${done ? ' is-done' : ''}`}>
      <span class="postedbar-track" aria-hidden="true">
        <span class="postedbar-posted" style={{ width: pct(count.posted) }} />
        <span class="postedbar-planned" style={{ width: pct(count.planned) }} />
        <span class="postedbar-drafted" style={{ width: pct(count.drafted) }} />
      </span>
      <span class="postedbar-text num">{text}</span>
    </span>
  );
}
