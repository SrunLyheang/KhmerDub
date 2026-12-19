import type { AnalyticsMetric } from '../../api/types.js';
import { formatValue } from '../../logic/analytics.js';
import { ChangeBadge } from './ChangeBadge.js';

export function MetricCard({ metric, against }: { metric: AnalyticsMetric; against: string | null }) {
  const parts = metric.breakdown ? Object.entries(metric.breakdown).map(([k, v]) => `${formatValue(v, 'count', true)} ${k}`).join(' · ') : null;
  return (
    <article class="ana-card" aria-label={metric.label}>
      <p class="ana-card-label">{metric.label}</p>
      <p class="ana-card-value num">{formatValue(metric.value, metric.kind, metric.kind === 'count' && (metric.value ?? 0) >= 100000)}</p>
      {against && <ChangeBadge change={metric.change} against={against} />}
      {parts && <p class="ana-card-meta num">{parts}</p>}
    </article>
  );
}
