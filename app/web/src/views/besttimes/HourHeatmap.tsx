import { useState } from 'preact/hooks';
import type { InsightsView, Platform } from '../../api/types.js';
import { axisHour, compact, hourCells, shortHour, type Cell } from '../../logic/bestTimes.js';
import { hourLabel, PLATFORM_NAMES } from '../../logic/schedule.js';
import { Card } from '../../ui/Card.js';

const HOURS = Array.from({ length: 24 }, (_, h) => h);

export function HourHeatmap({ ins, platforms }: { ins: InsightsView; platforms: Platform[] }) {
  const [picked, setPicked] = useState<{ p: Platform; c: Cell } | null>(null);
  const rows = platforms.map((p) => ({ p, cells: hourCells(ins.groups, p) }));
  const best = rows.flatMap((r) => r.cells.filter((c) => c.place === 1).map((c) => ({ p: r.p, c }))).sort((a, b) => b.c.median - a.c.median)[0];
  const say = (x: { p: Platform; c: Cell }) => `${PLATFORM_NAMES[x.p]} · ${hourLabel(Number(x.c.key))}`;
  const detail = (c: Cell) => (c.enough ? `${compact(c.median)} median views from ${c.n} posts${c.place ? ` · #${c.place} hour` : ''}` : `${c.n} ${c.n === 1 ? 'post' : 'posts'} so far, needs ${ins.minGroup - c.n} more to tell`);
  const shown = picked && platforms.includes(picked.p) ? picked : null;
  return (
    <Card title="Hour of the day" actions={<span class="hint">median views · each platform shaded on its own scale</span>}>
      <p class="bt-readout" aria-live="polite">
        {shown ? (
          <><strong class="mono">{say(shown)}</strong> <span class="hint">— {detail(shown.c)}</span></>
        ) : best ? (
          <><strong class="mono">Best: {say(best)}</strong> <span class="hint">— {detail(best.c)}. Hover a square for its numbers.</span></>
        ) : (
          <><strong>No hour has {ins.minGroup} posts yet.</strong> <span class="hint">Keep posting at the same times to build a pattern.</span></>
        )}
      </p>
      <div class="bt-scroll">
        <div class="bt-heat" onMouseLeave={() => setPicked(null)}>
          <span />
          {HOURS.map((h) => (
            <span key={h} class={`bt-axis mono${h % 6 === 0 ? ' is-major' : ''}${h === 12 ? ' is-noon' : ''}`}>{axisHour(h)}</span>
          ))}
          {rows.map((r) => {
            const top = r.cells.filter((c) => c.place).sort((a, b) => a.place - b.place).map((c) => shortHour(Number(c.key)));
            return [
              <span key={`${r.p}-name`} class="bt-rowname">
                <strong>{PLATFORM_NAMES[r.p]}</strong>
                <span class="hint mono">{top.length ? `best ${top.join(', ')}` : 'not enough posts'}</span>
              </span>,
              ...r.cells.map((c) => (
                <button
                  key={`${r.p}-${c.key}`}
                  type="button"
                  class={`bt-cell${c.enough ? ` l${c.level}` : ' is-thin'}${c.place ? ' is-top' : ''}${shown?.p === r.p && shown.c.key === c.key ? ' is-on' : ''}`}
                  aria-label={`${PLATFORM_NAMES[r.p]}, ${hourLabel(Number(c.key))}: ${detail(c)}`}
                  onMouseEnter={() => setPicked({ p: r.p, c })}
                  onFocus={() => setPicked({ p: r.p, c })}
                  onClick={() => setPicked({ p: r.p, c })}
                >
                  {c.enough ? compact(c.median) : ''}
                </button>
              )),
            ];
          })}
        </div>
      </div>
      <div class="bt-legend hint">
        <span>fewer views <span class="bt-ramp" aria-hidden="true">{[1, 2, 3, 4, 5, 6].map((l) => <i key={l} class={`l${l}`} />)}</span> more views</span>
        <span><i class="bt-swatch is-thin" aria-hidden="true" /> fewer than {ins.minGroup} posts, can't tell yet</span>
        <span><i class="bt-swatch l6 is-top" aria-hidden="true" /> outlined = top 3 hours</span>
      </div>
    </Card>
  );
}
