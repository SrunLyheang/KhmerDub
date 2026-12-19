import type { InsightsView, Platform } from '../../api/types.js';
import { compact, nearZero, nextTimes } from '../../logic/bestTimes.js';
import { DOW, PLATFORM_NAMES, timeOfDay } from '../../logic/schedule.js';
import { Card } from '../../ui/Card.js';

const TIPS: readonly [string, string][] = [
  ['7–10 PM', 'Main peak, after work and dinner'],
  ['11:30 AM–1 PM', 'Smaller peak'],
  ['6–8 AM', 'Commute scrolling, good for TikTok'],
  ['Fri–Sun evenings', 'Longer sessions, good for Facebook'],
  ['Khmer holidays', 'Post the day before'],
  ['2–4 PM', 'Usually weakest'],
];

export function SideColumn({ ins, platforms }: { ins: InsightsView; platforms: Platform[] }) {
  const next = nextTimes(ins, platforms);
  const quiet = platforms.filter((p) => !ins.best[p].next.length);
  const t = ins.trend;
  return (
    <aside class="bt-side">
      <Card title="Next good times">
        {next.length ? (
          <ol class="bt-next">
            {next.map((n) => {
              const d = new Date(n.at);
              return (
                <li key={`${n.platform}${n.at}`}>
                  <span class="bt-date mono"><small>{DOW[d.getDay()]}</small>{d.getDate()}</span>
                  <strong class="mono">{timeOfDay(d.getHours() * 60 + d.getMinutes())}</strong>
                  <span class="pill tone-muted">{PLATFORM_NAMES[n.platform]}</span>
                </li>
              );
            })}
          </ol>
        ) : null}
        {quiet.length > 0 && (
          <p class="hint">
            {quiet.map((p) => PLATFORM_NAMES[p]).join(', ')}: {quiet.some((p) => nearZero(ins, p)) ? 'views are near zero, so' : 'not enough posts yet, so'} no times to pick. Until then, Suggest times uses the rules of thumb below.
          </p>
        )}
      </Card>
      <details class="card bt-tips" open>
        <summary><h2>Cambodia rules of thumb</h2></summary>
        <ul>
          {TIPS.map(([time, why]) => (
            <li key={time}><strong class="mono">{time}</strong><span class="hint">{why}</span></li>
          ))}
        </ul>
        <p class="hint">Keep the same time each day. Your own results beat these.</p>
      </details>
      <div class="bt-notes hint">
        <p>A time counts only once it has {ins.minGroup} posts. Views are the middle value of those posts, so one viral post doesn't decide it.</p>
        {t && (
          <p class="num">
            Last 7 days: median {compact(t.recent)} views ({t.nRecent} posts) against {compact(t.before)} ({t.nBefore} posts) the 7 days before: {t.nRecent < ins.minGroup || t.nBefore < ins.minGroup ? 'too few to tell' : t.recent >= t.before ? 'up' : 'down'}.
          </p>
        )}
      </div>
    </aside>
  );
}
