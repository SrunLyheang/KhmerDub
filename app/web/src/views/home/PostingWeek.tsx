import type { PlannedPost, PostState } from '../../api/types.js';
import { addDays, DOW, isoDay, minutesOf, monday, PLATFORM_NAMES, STATE_WORD, stateCounts, timeOfDay } from '../../logic/schedule.js';
import { scheduleStore } from '../../state/schedule.js';
import { useStore } from '../../state/store.js';
import { PostStatePill } from '../../ui/PostStatePill.js';

const KIND: Record<PostState, string> = { posted: 'p', scheduled: 's', sending: 's', draft: 'dr', hold: 'dr', failed: 'f' };
const LEGEND: PostState[] = ['posted', 'scheduled', 'draft', 'failed'];

function platformsText(p: PlannedPost): string {
  if (p.platforms.length === 0) return 'No platform yet';
  return p.platforms.map((x) => (x === 'tiktok' && p.tiktok === 'draft' ? 'TikTok draft' : x === 'tiktok' && p.tiktok ? 'TikTok public' : PLATFORM_NAMES[x])).join(', ');
}

export function PostingWeek() {
  const data = useStore(scheduleStore, (s) => s.data);
  if (!data) return null;
  const now = new Date();
  const start = monday(now);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const byDay = new Map(days.map((d) => [isoDay(d), [] as PlannedPost[]]));
  for (const p of [...data.plan.posts].sort((a, b) => a.at.localeCompare(b.at))) byDay.get(isoDay(new Date(p.at)))?.push(p);
  const week = [...byDay.values()].flat();
  const c = stateCounts(week);
  const n = (s: PostState) => c[s] + (s === 'scheduled' ? c.sending : s === 'draft' ? c.hold : 0);
  const today = byDay.get(isoDay(now)) ?? [];
  const summary = LEGEND.map((s) => `${n(s)} ${STATE_WORD[s].toLowerCase()}`).join(', ');
  return (
    <section class="card week" aria-labelledby="week-h">
      <header class="card-head">
        <h2 id="week-h">Posting this week</h2>
        <a href="#schedule">Open schedule</a>
      </header>
      <div class="week-days" role="img" aria-label={`This week: ${summary}`}>
        {days.map((d) => {
          const posts = byDay.get(isoDay(d)) ?? [];
          const isToday = isoDay(d) === isoDay(now);
          return (
            <div key={isoDay(d)} class={`week-day${isToday ? ' is-today' : ''}`}>
              <span class="mono">{DOW[d.getDay()]!.toUpperCase()}</span>
              <span class="week-col">
                {posts.map((p) => <i key={p.id} class={`week-post ${KIND[p.state]}`} title={`${timeOfDay(minutesOf(new Date(p.at)))} · ${p.title} · ${p.partTitle}: ${STATE_WORD[p.state]}`} />)}
              </span>
            </div>
          );
        })}
      </div>
      <ul class="week-legend hint">
        {LEGEND.map((s) => <li key={s}><i class={`week-post ${KIND[s]}`} aria-hidden="true" />{STATE_WORD[s]} <span class="num">{n(s)}</span></li>)}
      </ul>
      <div class="week-today">
        <p class="mono-label">Today</p>
        {today.length === 0 ? (
          <p class="hint">Nothing planned today.</p>
        ) : (
          <ul>
            {today.map((p) => (
              <li key={p.id} class="week-row">
                <span class="mono">{timeOfDay(minutesOf(new Date(p.at)))}</span>
                <span class="week-row-what">
                  <b class="clamp">{p.title} · {p.partTitle}</b>
                  <span class="hint">{platformsText(p)}</span>
                </span>
                <PostStatePill state={p.state} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
