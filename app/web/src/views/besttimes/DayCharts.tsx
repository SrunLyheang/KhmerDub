import { useState } from 'preact/hooks';
import type { InsightsView, Platform } from '../../api/types.js';
import { compact, dayCells, dayShare, dayShort, nearZero } from '../../logic/bestTimes.js';
import { PLATFORM_NAMES, WEEKDAY_NAMES } from '../../logic/schedule.js';
import { Card } from '../../ui/Card.js';

export function DayCharts({ ins, platforms }: { ins: InsightsView; platforms: Platform[] }) {
  const [picked, setPicked] = useState<Partial<Record<Platform, string>>>({});
  return (
    <Card title="Day of the week" actions={<span class="hint">median views · darker bars are the 3 best days</span>}>
      <div class="bt-multiples">
        {platforms.map((p) => {
          const row = dayCells(ins.groups, p);
          const thin = row.every((c) => !c.enough);
          const on = row.find((c) => c.key === picked[p]);
          const best = row.find((c) => c.place === 1);
          return (
            <div key={p} class="bt-multiple">
              <div class="bt-multiple-head">
                <strong>{PLATFORM_NAMES[p]}</strong>
                <span class="hint mono" aria-live="polite">{on ? `${dayShort(on.key)} · ${on.n ? compact(on.median) : '–'} · ${on.n} posts` : best ? `best ${WEEKDAY_NAMES[best.key]}` : 'not enough posts'}</span>
              </div>
              <div class="bt-bars">
                {row.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    class="bt-bar"
                    aria-label={`${PLATFORM_NAMES[p]}, ${WEEKDAY_NAMES[c.key]}: ${c.n ? `${compact(c.median)} median views, ` : ''}${c.n} posts${c.enough ? '' : ', too few to tell'}`}
                    onMouseEnter={() => setPicked({ ...picked, [p]: c.key })}
                    onFocus={() => setPicked({ ...picked, [p]: c.key })}
                    onClick={() => setPicked({ ...picked, [p]: c.key })}
                  >
                    <span class="mono">{c.place ? compact(c.median) : ''}</span>
                    <i class={`${thin || !c.enough ? 'is-thin' : c.place ? 'is-top' : ''}${on?.key === c.key ? ' is-on' : ''}`} style={{ height: `${Math.max(c.n ? 4 : 0, Math.round(dayShare(row, c) * 100))}%` }} />
                  </button>
                ))}
              </div>
              <div class="bt-bar-days">{row.map((c) => <span key={c.key} class="mono hint">{dayShort(c.key)}</span>)}</div>
              {thin && <p class="bt-warn">{nearZero(ins, p) ? 'Views are near zero and no day has' : 'No day has'} {ins.minGroup} posts yet, so these days can't be trusted.</p>}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
