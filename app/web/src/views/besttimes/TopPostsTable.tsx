import { useState } from 'preact/hooks';
import type { InsightsView, Platform } from '../../api/types.js';
import { compact, rate, sortTop, type TopSort } from '../../logic/bestTimes.js';
import { PLATFORM_NAMES, whenText } from '../../logic/schedule.js';
import { Card } from '../../ui/Card.js';

const COLS: { by: TopSort | null; label: string }[] = [
  { by: 'views', label: 'Views' },
  { by: 'engagement', label: 'Likes, comments, shares, saves' },
  { by: 'rate', label: 'Per view' },
  { by: null, label: 'Where' },
  { by: null, label: 'Posted' },
  { by: null, label: 'Title' },
];

export function TopPostsTable({ ins, platforms }: { ins: InsightsView; platforms: Platform[] }) {
  const [by, setBy] = useState<TopSort>('views');
  const rows = sortTop(ins.top, platforms, by);
  const max = Math.max(1, ...rows.map((t) => t.views));
  return (
    <Card title="Your best posts" actions={<span class="hint">Click a column to sort</span>}>
      {rows.length ? (
        <div class="bt-scroll">
          <table class="bt-table">
            <thead>
              <tr>
                {COLS.map((c) => (
                  <th key={c.label} scope="col" aria-sort={c.by && c.by === by ? 'descending' : undefined}>
                    {c.by ? (
                      <button type="button" class={`bt-sort mono-label${c.by === by ? ' is-on' : ''}`} onClick={() => setBy(c.by!)}>
                        {c.label}{c.by === by ? ' ↓' : ''}
                      </button>
                    ) : (
                      <span class="mono-label">{c.label}</span>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((t, i) => (
                <tr key={i}>
                  <td>
                    <span class="bt-viewcell">
                      <strong class="mono">{compact(t.views)}</strong>
                      <span class="bt-track"><span class="is-top" style={{ width: `${Math.round((t.views / max) * 100)}%` }} /></span>
                    </span>
                  </td>
                  <td class="mono">{t.engagement.toLocaleString('en')}</td>
                  <td class="mono">{(rate(t) * 100).toFixed(1)}%</td>
                  <td>{PLATFORM_NAMES[t.platform]}</td>
                  <td class="mono hint">{t.postedAt ? whenText(new Date(t.postedAt)) : '–'}</td>
                  <td class="km bt-title" title={t.title}>{t.title || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p class="hint">No posts from {platforms.length === 1 ? PLATFORM_NAMES[platforms[0]!] : 'these platforms'} in your best posts yet.</p>
      )}
    </Card>
  );
}
