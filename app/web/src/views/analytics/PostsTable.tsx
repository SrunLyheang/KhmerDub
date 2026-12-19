import type { AnalyticsPostRow } from '../../api/types.js';
import { formatDay, formatValue } from '../../logic/analytics.js';
import { Button } from '../../ui/Button.js';

export function PostsTable({ posts, first, selectedId, onPick }: { posts: AnalyticsPostRow[]; first: number; selectedId: string | null; onPick: (id: string) => void }) {
  if (!posts.length) return <p class="hint">No views in this range.</p>;
  const most = Math.max(1, ...posts.map((p) => p.views));
  return (
    <div class="ana-table-wrap">
      <table class="ana-table">
        <thead>
          <tr><th scope="col">Post</th><th scope="col" class="ana-col-platform">Platform</th><th scope="col">Views gained</th><th scope="col" class="ana-col-total">Total views</th><th scope="col" class="ana-col-rate">Engagement</th></tr>
        </thead>
        <tbody>
          {posts.map((p, i) => (
            <tr key={p.id} aria-selected={p.id === selectedId}>
              <td>
                <button type="button" class="ana-post" aria-label={`${p.topic}: show its views per day`} onClick={() => onPick(p.id)}>
                  <span class="ana-rank num">{first + i}</span>
                  <span class="ana-post-text">
                    <span class="ana-post-topic km">{p.topic}</span>
                    <span class="hint">Posted {formatDay(p.postedOn)}</span>
                  </span>
                </button>
              </td>
              <td class="ana-col-platform"><span class={`ana-platform is-${p.platform}`}><span class="ana-dot-logo" aria-hidden="true" />{p.platformName}</span></td>
              <td class="num">
                <div class="ana-vcell">
                  <span>{formatValue(p.views)}</span>
                  <span class="ana-bar-track" aria-hidden="true"><span class="ana-bar-fill" style={{ width: `${Math.max(2, (p.views / most) * 100)}%` }} /></span>
                </div>
              </td>
              <td class="num ana-col-total">{formatValue(p.totalViews)}</td>
              <td class="num ana-col-rate">{formatValue(p.rate, 'percent')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PostsPager({ page, pages, total, loading, onTurn }: { page: number; pages: number; total: number; loading: boolean; onTurn: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <nav class="ana-pager" aria-label="Post list pages">
      <Button icon="left" ariaLabel="Previous page" disabled={loading || page <= 1} onClick={() => onTurn(page - 1)} />
      <span class="hint num" aria-live="polite">Page {page} of {pages} · {formatValue(total)} posts</span>
      <Button icon="right" ariaLabel="Next page" disabled={loading || page >= pages} onClick={() => onTurn(page + 1)} />
    </nav>
  );
}
