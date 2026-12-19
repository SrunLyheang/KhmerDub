import { useEffect, useRef, useState } from 'preact/hooks';
import { formatDay, formatValue, geometry } from '../../logic/analytics.js';

// Js AnalyticsChart: a line of one value per day. `previous` (same length): the range before, drawn dashed under it,
// with a legend. Hover, touch or the arrow keys show one day's numbers. It draws itself again when its width changes.
// A table of the same numbers is there for screen readers.
export function AnalyticsChart({ label, points, previous = null, currentName = 'This period', previousName = 'Period before' }: { label: string; points: { date: string; value: number }[]; previous?: { date: string; value: number }[] | null; currentName?: string; previousName?: string }) {
  const plot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const n = points.length;
  const g = width ? geometry([...points, ...(previous ?? [])].map((p) => p.value), n, width) : null;
  const nearest = (clientX: number) => {
    if (!g || !plot.current) return null;
    const box = plot.current.getBoundingClientRect();
    const step = n > 1 ? (width - g.left - g.right) / (n - 1) : 1;
    return Math.max(0, Math.min(n - 1, Math.round((clientX - box.left - g.left) / step)));
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') return setAt(null);
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setAt((cur) => (cur === null ? (step > 0 ? 0 : n - 1) : Math.max(0, Math.min(n - 1, cur + step))));
  };
  const flip = g && at !== null && g.x(at) > width / 2;
  return (
    <figure class="ana-chart">
      {previous && (
        <div class="ana-legend" aria-hidden="true">
          <span class="ana-key"><span class="ana-swatch" />{currentName}</span>
          <span class="ana-key"><span class="ana-swatch is-prev" />{previousName}</span>
        </div>
      )}
      <div
        ref={plot}
        class="ana-plot"
        tabIndex={0}
        role="img"
        aria-label={`${label}. Use the left and right arrow keys to read each day.`}
        onPointerMove={(e) => setAt(nearest(e.clientX))}
        onPointerDown={(e) => setAt(nearest(e.clientX))}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={key}
      >
        {g && (
          <svg width={width} height={g.height} viewBox={`0 0 ${width} ${g.height}`} aria-hidden="true">
            {g.ticks.map((t) => (
              <g key={t}>
                <line class="ana-grid" x1={g.left} x2={width - g.right} y1={g.y(t)} y2={g.y(t)} />
                <text class="ana-axis" x={g.left - 8} y={g.y(t) + 4} text-anchor="end">{formatValue(t, 'count', true)}</text>
              </g>
            ))}
            {g.labelled.map((i) => (
              <text key={i} class="ana-axis" x={g.x(i)} y={g.height - 8} text-anchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>{formatDay(points[i]!.date)}</text>
            ))}
            {previous && <path class="ana-line is-prev" d={g.path(previous.map((p) => p.value))} />}
            <path class="ana-line" d={g.path(points.map((p) => p.value))} />
            {n === 1 && <circle class="ana-dot" cx={g.x(0)} cy={g.y(points[0]!.value)} r={4} />}
            {at !== null && (
              <g>
                <line class="ana-cross" x1={g.x(at)} x2={g.x(at)} y1={g.top} y2={g.height - g.bottom} />
                {previous && <circle class="ana-dot is-prev" cx={g.x(at)} cy={g.y(previous[at]!.value)} r={4} />}
                <circle class="ana-dot" cx={g.x(at)} cy={g.y(points[at]!.value)} r={4} />
              </g>
            )}
          </svg>
        )}
        {g && at !== null && (
          <div class="ana-tip" aria-live="polite" style={flip ? { right: `${width - g.x(at) + 12}px` } : { left: `${g.x(at) + 12}px` }}>
            <span class="ana-tip-date">{formatDay(points[at]!.date)}</span>
            <span class="ana-tip-row num"><span class="ana-swatch" />{currentName}: {formatValue(points[at]!.value)}</span>
            {previous && (
              <span class="ana-tip-row num"><span class="ana-swatch is-prev" />{previousName} ({formatDay(previous[at]!.date)}): {formatValue(previous[at]!.value)}</span>
            )}
          </div>
        )}
      </div>
      <div class="sr">
        <table>
          <caption>{label}</caption>
          <thead><tr><th>Day</th><th>{currentName}</th>{previous && <th>{previousName}</th>}</tr></thead>
          <tbody>
            {points.map((p, i) => (
              <tr key={p.date}><td>{formatDay(p.date)}</td><td>{formatValue(p.value)}</td>{previous && <td>{formatValue(previous[i]!.value)}</td>}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
