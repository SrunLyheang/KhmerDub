const COUNT = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
const COMPACT = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const DAY = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function formatValue(value: number | null | undefined, kind: 'count' | 'percent' = 'count', compact = false): string {
  if (value === null || value === undefined) return '–';
  if (kind === 'percent') return `${(value * 100).toFixed(1)}%`;
  return (compact ? COMPACT : COUNT).format(value);
}

export function formatChange(change: number | null | undefined): string | null {
  if (change === null || change === undefined) return null;
  const pct = Math.round(change * 100);
  return `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)}%`;
}
export const changeWay = (change: number | null | undefined): 'up' | 'down' | 'flat' | null =>
  change === null || change === undefined ? null : Math.round(change * 100) > 0 ? 'up' : Math.round(change * 100) < 0 ? 'down' : 'flat';

export const formatDay = (iso: string): string => DAY.format(new Date(`${iso}T00:00:00Z`));
export function shiftDay(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function geometry(values: number[], n: number, width: number) {
  const height = 240, top = 12, bottom = 28, left = 48, right = 12;
  const steps = 4;
  const rough = Math.max(1, ...values) / steps;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? 10 * magnitude;
  const max = step * steps;
  const x = (i: number) => left + (n > 1 ? (i * (width - left - right)) / (n - 1) : (width - left - right) / 2);
  const y = (v: number) => top + (1 - v / max) * (height - top - bottom);
  const path = (vs: number[]) => vs.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const labelled = n > 2 ? [0, Math.floor((n - 1) / 2), n - 1] : [...Array(n).keys()];
  return { height, top, bottom, left, right, x, y, path, labelled, ticks: [...Array(steps + 1).keys()].map((k) => k * step) };
}

export function digest(b: { metrics: { id: string; value: number | null; change: number | null }[]; topPosts: { topic: string; platformName: string; views: number }[]; platforms: { name: string; views: number }[] }): string[] {
  const views = b.metrics.find((m) => m.id === 'views');
  const posts = b.metrics.find((m) => m.id === 'posts');
  const best = b.topPosts[0];
  const bestPlatform = [...b.platforms].sort((x, y) => y.views - x.views)[0];
  const n = (v: number) => Math.round(v).toLocaleString('en');
  const lines: string[] = [];
  if (views?.value != null) lines.push(`${n(views.value)} new views${views.change == null ? '' : ` (${views.change >= 0 ? 'up' : 'down'} ${Math.abs(Math.round(views.change * 100))}% on the period before)`}.`);
  if (posts?.value != null) lines.push(`${n(posts.value)} ${posts.value === 1 ? 'post' : 'posts'} published.`);
  if (best) lines.push(`Best post: “${best.topic}” on ${best.platformName}, ${n(best.views)} views.`);
  if (bestPlatform && bestPlatform.views > 0) lines.push(`Best platform: ${bestPlatform.name}, ${n(bestPlatform.views)} views.`);
  return lines;
}
