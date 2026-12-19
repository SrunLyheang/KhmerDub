import type { AnalyticsPostRow } from '../../api/types.js';
import { formatDay, formatValue } from '../../logic/analytics.js';
import { Button } from '../../ui/Button.js';
import { Icon } from '../../ui/Icon.js';
import { AnalyticsChart } from './AnalyticsChart.js';

export function PostDetail({ post, rangeLabel, onBack }: { post: AnalyticsPostRow; rangeLabel: string; onBack: () => void }) {
  const facts: [string, string][] = [['Views', formatValue(post.views)], ['Interactions', formatValue(post.interactions)], ['Engagement', formatValue(post.rate, 'percent')], ['Posted', formatDay(post.postedOn)]];
  return (
    <div class="ana-detail">
      <div class="ana-detail-head">
        <Button icon="left" ariaLabel="Back to all views" onClick={onBack} />
        <div class="ana-detail-title">
          <h3 class="km">{post.topic}</h3>
          <span class="hint">
            {post.platformName} · {rangeLabel}
            {post.url && (
              <>
                {' · '}
                <a href={post.url} target="_blank" rel="noopener">Open post <Icon name="link" size={12} /></a>
              </>
            )}
          </span>
        </div>
      </div>
      <dl class="ana-facts">
        {facts.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd class="num">{v}</dd></div>
        ))}
      </dl>
      <AnalyticsChart label={`Views per day for ${post.topic}`} points={post.series.map((d) => ({ date: d.date, value: d.views }))} currentName="Views" />
    </div>
  );
}
