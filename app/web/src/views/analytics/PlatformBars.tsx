import type { AnalyticsBoard } from '../../api/types.js';
import { formatValue } from '../../logic/analytics.js';
import { ChangeBadge } from './ChangeBadge.js';

export function PlatformBars({ platforms, selected, compare, onPick }: { platforms: AnalyticsBoard['platforms']; selected: string; compare: boolean; onPick: (id: string) => void }) {
  const most = Math.max(1, ...platforms.map((p) => p.views));
  return (
    <ul class="ana-bars" aria-label="Views by platform">
      {platforms.map((p) => {
        const on = selected === p.id;
        return (
          <li key={p.id}>
            <button type="button" class={`ana-bar is-${p.id}`} aria-pressed={on} title={on ? 'Show all platforms' : `Show only ${p.name}`} onClick={() => onPick(on ? 'all' : p.id)}>
              <span class="ana-bar-head">
                <span class="ana-dot-logo" aria-hidden="true" />
                <span class="ana-bar-name">{p.name}</span>
                <span class="ana-bar-value num">{formatValue(p.views, 'count', true)}</span>
                {compare && <ChangeBadge change={p.change} />}
              </span>
              <span class="ana-bar-track" aria-hidden="true"><span class="ana-bar-fill" style={{ width: `${Math.max(p.views > 0 ? 2 : 0, (p.views / most) * 100)}%` }} /></span>
              <span class="ana-bar-meta num">{formatValue(p.rate, 'percent')} engagement · {formatValue(p.interactions, 'count', true)} interactions</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
