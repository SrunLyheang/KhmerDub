import type { InsightsView, Platform } from '../../api/types.js';
import { compact, dayCells, dayShare, dayShort } from '../../logic/bestTimes.js';
import { PLATFORM_NAMES } from '../../logic/schedule.js';
import { Card } from '../../ui/Card.js';

export function DayRows({ ins, platforms }: { ins: InsightsView; platforms: Platform[] }) {
  return (
    <Card title="By day of the week" actions={<span class="hint">median views · blue = your 3 best days</span>}>
      <div class="bt-scroll">
        <div class="bt-dayrows">
          {platforms.map((p) => {
            const row = dayCells(ins.groups, p);
            return (
              <div key={p} class="bt-dayrow">
                <span class="bt-rowname">{PLATFORM_NAMES[p]}</span>
                {row.map((c) => (
                  <div key={c.key} class="bt-daycol" title={`${c.n} ${c.n === 1 ? 'post' : 'posts'}${c.enough ? '' : ', too few to tell'}`}>
                    <span class="mono">{c.n ? compact(c.median) : '–'}</span>
                    <div class="bt-daybox">
                      <span class={c.place ? 'is-top' : c.enough ? '' : 'is-thin'} style={{ height: `${Math.max(c.n ? 6 : 0, Math.round(dayShare(row, c) * 100))}%` }} />
                    </div>
                    <span class="mono hint">{dayShort(c.key)}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
