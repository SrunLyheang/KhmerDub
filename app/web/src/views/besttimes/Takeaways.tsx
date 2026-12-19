import type { InsightsView, Platform } from '../../api/types.js';
import { takeaway } from '../../logic/bestTimes.js';
import { PLATFORM_NAMES } from '../../logic/schedule.js';

export function Takeaways({ ins, platforms }: { ins: InsightsView; platforms: Platform[] }) {
  return (
    <section class="card bt-takeaways" aria-label="What your results say">
      {platforms.map((p) => {
        const t = takeaway(ins, p);
        return (
          <div key={p} class="bt-takeaway">
            <span class="mono-label">{PLATFORM_NAMES[p]}</span>
            <strong>{t.head}</strong>
            <span class="hint">{t.body}</span>
          </div>
        );
      })}
    </section>
  );
}
