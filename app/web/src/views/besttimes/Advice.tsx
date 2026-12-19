import * as api from '../../api/client.js';
import type { Advice, Platform, ScheduleData } from '../../api/types.js';
import { shortDate } from '../../logic/format.js';
import { ALL_PLATFORMS } from '../../logic/bestTimes.js';
import { groupSuggestions, PLATFORM_NAMES, shortWhen, whenText, type Suggestion } from '../../logic/schedule.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Pill } from '../../ui/Pill.js';
import { applySchedule } from '../../state/schedule.js';
import { useAction } from '../../state/useAction.js';

const ageText = (iso: string): string => {
  const h = Math.floor((Date.now() - Date.parse(iso)) / 3_600_000);
  return h < 1 ? 'written just now' : h < 24 ? `written ${h} h ago` : `written ${Math.floor(h / 24)} d ago`;
};
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function QueueCheck({ advice, data }: { advice: Advice; data: ScheduleData }) {
  const planned = data.plan.posts.filter((p) => p.state !== 'failed' && Date.parse(p.at) > Date.now());
  if (!planned.length || !advice.times.length) return null;
  const hit = (p: ScheduleData['plan']['posts'][number]) => {
    const d = new Date(p.at);
    return p.platforms.every((pl) => advice.times.some((t) => t.platform === pl && t.weekday === DAYS[d.getDay()] && t.hour === d.getHours()));
  };
  const off = planned.filter((p) => !hit(p));
  return (
    <p class="hint">
      {planned.length - off.length} of your {planned.length} planned posts are at a suggested time.
      {off.length > 0 && <> Not at one: {off.map((p) => `${p.title} · ${p.partTitle} (${whenText(new Date(p.at))})`).join(', ')}.</>}
    </p>
  );
}

export function AdviceBlock({ advice, data, platforms, onPlan }: { advice: Advice; data: ScheduleData; platforms: Platform[]; onPlan: (s: Suggestion) => Promise<void> }) {
  const part = (videoId: string, ep: string) => data.parts.find((p) => p.videoId === videoId && p.ep === ep);
  const planned = new Set(data.plan.posts.filter((p) => p.state !== 'failed').map((p) => `${p.videoId}/${p.ep}`));
  const stale = !!data.insights.readAt && Date.parse(data.insights.readAt) > Date.parse(advice.createdAt);
  const open = stale ? [] : groupSuggestions(advice.suggestions.filter((s) => platforms.includes(s.platform) && part(s.videoId, s.ep) && !planned.has(`${s.videoId}/${s.ep}`) && Date.parse(s.at) > Date.now()));
  const byKey = new Map<string, { names: string[]; times: Advice['times'] }>();
  for (const p of ALL_PLATFORMS.filter((x) => platforms.includes(x))) {
    const times = advice.times.filter((t) => t.platform === p);
    if (!times.length) continue;
    const key = times.map((t) => shortWhen(t.weekday, t.hour)).join('|');
    const g = byKey.get(key);
    if (g) g.names.push(PLATFORM_NAMES[p]);
    else byKey.set(key, { names: [PLATFORM_NAMES[p]], times });
  }
  const timeGroups = [...byKey.values()].map((g) => ({ names: g.names.join(' · '), times: g.times }));
  const movies = new Map<string, Suggestion[]>();
  for (const s of open) movies.set(s.videoId, [...(movies.get(s.videoId) ?? []), s]);
  return (
    <div class="sch-advice">
      <div class="sch-advice-head">
        <Pill tone={advice.basis === 'your data' ? 'success' : 'warn'} icon="sparkles">{advice.basis === 'your data' ? 'From your results' : 'General advice'}</Pill>
        {stale && <Pill tone="warn" icon="alert">Outdated</Pill>}
        <span class="hint">DeepSeek · {shortDate(advice.createdAt)} · {ageText(advice.createdAt)}</span>
      </div>
      <QueueCheck advice={advice} data={data} />
      {stale && <p class="hint">Your results were read again on {shortDate(data.insights.readAt!)}, after this advice was written. Press Suggest times for new advice and drafts.</p>}
      {timeGroups.length > 0 && (
        <div class="sch-advice-times">
          {timeGroups.map((g) => (
            <div key={g.names} class="sch-advice-platform">
              <span class="sch-advice-name">{g.names}</span>
              {g.times.some((t) => t.why) && (
                <ul class="sch-best-list">
                  {g.times.filter((t) => t.why).map((t, i) => (
                    <li key={i}><strong>{shortWhen(t.weekday, t.hour)}</strong> <span class="hint">· {t.why}</span></li>
                  ))}
                </ul>
              )}
              <ul class="sch-chips">
                {g.times.map((t, i) => (
                  <li key={i} class="sch-chip num" title={t.why || undefined}>
                    {shortWhen(t.weekday, t.hour)}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {advice.summary && (
        <details class="sch-advice-why">
          <summary>Why these times</summary>
          <p class="sch-advice-summary">{advice.summary}</p>
        </details>
      )}
      {open.length > 0 && (
        <>
          <h3 class="mono-label">Drafts for your parts</h3>
          {[...movies.values()].map((rows) => (
            <MovieGroup key={rows[0]!.videoId} rows={rows} movie={part(rows[0]!.videoId, rows[0]!.ep)!.title} part={(ep) => part(rows[0]!.videoId, ep)!.partTitle} onPlan={onPlan} />
          ))}
        </>
      )}
      <HiddenMovies data={data} />
    </div>
  );
}

// The movies the user said never to suggest again, each with Show again.
function HiddenMovies({ data }: { data: ScheduleData }) {
  const show = useAction(async (videoId: string) => applySchedule(await api.skipAdvice(videoId, false)));
  if (!data.adviceSkip.length) return null;
  const title = (id: string) => data.parts.find((p) => p.videoId === id)?.title ?? 'A deleted movie';
  return (
    <div class="sch-hidden">
      <span class="hint">Never suggested:</span>
      {data.adviceSkip.map((id) => (
        <span key={id} class="sch-chip is-muted">
          {title(id)}
          <Button kind="link" onClick={() => void show.run(id)}>Show again</Button>
        </span>
      ))}
      <ErrorBox message={show.error} />
    </div>
  );
}

function MovieGroup({ rows, movie, part, onPlan }: { rows: Suggestion[]; movie: string; part: (ep: string) => string; onPlan: (s: Suggestion) => Promise<void> }) {
  const addAll = useAction(async () => {
    for (const s of rows) await onPlan(s);
  });
  // The user's "never suggest again": the whole movie leaves the suggestions, now and in every later answer.
  const never = useAction(async () => {
    applySchedule(await api.skipAdvice(rows[0]!.videoId, true));
    return `“${movie}” won't be suggested again. Show it again under the suggestions.`;
  });
  return (
    <section class="sch-movie-group">
      <header class="sch-movie-head">
        <h4 class="sch-movie-title" title={movie}>{movie}</h4>
        <div class="btn-row">
          {rows.length > 1 && (
            <Button icon="plus" busy={addAll.busy} busyLabel="Adding…" onClick={() => void addAll.run()}>Add all {rows.length} drafts</Button>
          )}
          <Button kind="ghost" icon="ban" busy={never.busy} busyLabel="Hiding…" title={`Never suggest “${movie}” again`} onClick={() => void never.run()}>Never suggest this movie</Button>
        </div>
      </header>
      <ul class="sch-suggest">
        {rows.map((s) => (
          <SuggestionRow key={`${s.ep}/${s.at}`} s={s} partTitle={part(s.ep)} onPlan={onPlan} />
        ))}
      </ul>
      <ErrorBox message={addAll.error || never.error} />
    </section>
  );
}

function SuggestionRow({ s, partTitle, onPlan }: { s: Suggestion; partTitle: string; onPlan: (s: Suggestion) => Promise<void> }) {
  const add = useAction(() => onPlan(s));
  return (
    <li>
      <div class="sch-suggest-text">
        <span class="sch-suggest-meta">
          <strong>{partTitle}</strong>
          <span class="num">{whenText(new Date(s.at))}</span>
          {s.platforms.map((p) => (
            <span key={p} class="sch-chip">{PLATFORM_NAMES[p]}</span>
          ))}
        </span>
        {s.why && <span class="hint">{s.why}</span>}
      </div>
      <Button icon="plus" busy={add.busy} busyLabel="Adding…" onClick={() => void add.run()}>Add draft</Button>
      <ErrorBox message={add.error} />
    </li>
  );
}
