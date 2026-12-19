import type { InsightsView, Platform } from '../../api/types.js';
import { compact, dayShort } from '../../logic/bestTimes.js';
import { hourLabel, PLATFORM_NAMES } from '../../logic/schedule.js';

export function PlatformCards({ ins, platforms }: { ins: InsightsView; platforms: Platform[] }) {
  return (
    <div class="bt-cards">
      {platforms.map((p) => {
        const b = ins.best[p];
        const top = b.hours[0]?.medianViews ?? 0;
        return (
          <section key={p} class="card bt-card">
            <header class="bt-card-head">
              <h2>{PLATFORM_NAMES[p]}</h2>
              <span class="hint mono">best hours</span>
            </header>
            {b.hours.length ? (
              <ol class="bt-hours">
                {b.hours.map((g, i) => (
                  <li key={g.value}>
                    <strong class="mono">{hourLabel(Number(g.value))}</strong>
                    <span class="bt-track"><span class={i === 0 ? 'is-top' : ''} style={{ width: `${top > 0 ? Math.round((g.medianViews / top) * 100) : 0}%` }} /></span>
                    <span class="hint mono">{compact(g.medianViews)} views · {g.n} posts</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p class="hint">Too few posts at any one hour to tell yet ({ins.minGroup} needed). Suggest times gives general advice until then.</p>
            )}
            <div class="bt-days">
              <span class="hint">Best days</span>
              {b.weekdays.length ? b.weekdays.map((g) => <span key={g.value} class="sch-chip mono">{dayShort(g.value)}</span>) : <span class="hint">not enough posts yet</span>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
