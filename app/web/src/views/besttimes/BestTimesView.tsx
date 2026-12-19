import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { ScheduleData } from '../../api/types.js';
import { shownPlatforms, nextTimes, type PlatformFilter } from '../../logic/bestTimes.js';
import { shortDate } from '../../logic/format.js';
import { PLATFORM_NAMES, whenText, zoneText, type Suggestion } from '../../logic/schedule.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Segmented } from '../../ui/Segmented.js';
import { applySchedule, scheduleStore, useScheduleRefresh } from '../../state/schedule.js';
import { useStore } from '../../state/store.js';
import { toast } from '../../state/toast.js';
import { useAction } from '../../state/useAction.js';
import { AdviceBlock } from './Advice.js';
import { DayCharts } from './DayCharts.js';
import { DayRows } from './DayRows.js';
import { HourHeatmap } from './HourHeatmap.js';
import { PlatformCards } from './PlatformCards.js';
import { SideColumn } from './SideColumn.js';
import { Takeaways } from './Takeaways.js';
import { TopPostsTable } from './TopPostsTable.js';

const FILTERS: { value: PlatformFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'youtube', label: 'YouTube' },
];

function counts(data: ScheduleData): { planned: number; open: number } {
  const now = Date.now();
  const planned = data.plan.posts.filter((p) => ['draft', 'hold', 'scheduled'].includes(p.state) && Date.parse(p.at) > now).length;
  const taken = new Set(data.plan.posts.filter((p) => p.state !== 'failed').map((p) => `${p.videoId}/${p.ep}`));
  const open = data.parts.filter((p) => p.ready && !p.posted && !taken.has(`${p.videoId}/${p.ep}`)).length;
  return { planned, open };
}

export function BestTimesView() {
  const data = useStore(scheduleStore, (s) => s.data);
  const loadError = useStore(scheduleStore, (s) => s.error);
  const [filter, setFilter] = useState<PlatformFilter>('all');
  useScheduleRefresh();
  const refresh = useAction(async () => {
    applySchedule(await api.refreshInsights());
    return 'Results read again from Zernio.';
  });
  const ask = useAction(async () => {
    applySchedule(await api.askAdvice());
  });

  if (!data) {
    return (
      <>
        <h1 data-heading tabIndex={-1}>Best times to post</h1>
        {loadError ? <ErrorBox message={loadError} /> : <p class="muted" role="status">Loading…</p>}
      </>
    );
  }

  const fromAdvice = async (s: Suggestion) => {
    const pt = data.parts.find((p) => p.videoId === s.videoId && p.ep === s.ep);
    const d = await api.addPost(s.videoId, s.ep, { at: s.at, platforms: s.platforms });
    applySchedule(d);
    toast(`Draft added: ${pt ? pt.partTitle : s.ep}, ${whenText(new Date(s.at))}. Check it, then press Schedule.`, { actionHref: '#schedule', actionLabel: 'Open schedule' });
  };

  const ins = data.insights;
  const shown = shownPlatforms(filter);
  const c = counts(data);
  const next = nextTimes(ins, shown)[0];
  return (
    <div class="bt">
      <header class="bt-head">
        <div>
          <h1 data-heading tabIndex={-1}>Best times to post</h1>
          <p class="hint mono">{ins.readAt ? `${ins.posts} posts read · ${shortDate(ins.readAt)}` : 'Results not read yet'} · {zoneText()}</p>
        </div>
        <div class="btn-row">
          <Button icon="redo" busy={refresh.busy} busyLabel="Reading…" disabled={!data.setup.configured} onClick={() => void refresh.run()}>Refresh results</Button>
          <Button kind="primary" icon="sparkles" busy={ask.busy} busyLabel="Asking DeepSeek…" onClick={() => void ask.run()}>Suggest times</Button>
        </div>
      </header>
      <ErrorBox message={refresh.error || ask.error || ins.error || ''} />

      <Segmented name="bt-platform" label="Platform" value={filter} options={FILTERS} onChange={setFilter} />

      <div class="bt-tiles">
        <div class="bt-tile is-hero">
          <span class="mono-label">Next best time</span>
          <strong class="num">{next ? whenText(new Date(next.at)).replace(/^(\w+), \w+ \d+, /, '$1 ') : '—'}</strong>
          <span class="hint">{next ? `${PLATFORM_NAMES[next.platform]} · ${shortDate(next.at)}` : 'Not enough posts to tell yet'}</span>
        </div>
        <div class="bt-tile">
          <span class="mono-label">Planned posts</span>
          <strong class="num">{c.planned}</strong>
          <a class="hint" href="#schedule">Open schedule</a>
        </div>
        <div class="bt-tile">
          <span class="mono-label">Ready parts, no draft</span>
          <strong class="num">{c.open}</strong>
          {/* a hash link would change the route (only the skip link is intercepted), so scroll instead */}
          <Button kind="link" onClick={() => document.getElementById('card-bt-suggest')?.scrollIntoView({ block: 'start' })}>See suggestions</Button>
        </div>
        <div class="bt-tile">
          <span class="mono-label">Posts measured</span>
          <strong class="num">{ins.posts}</strong>
          <span class="hint">a time needs {ins.minGroup} posts to count</span>
        </div>
      </div>

      <div class="bt-body">
        <div class="bt-main">
          <Takeaways ins={ins} platforms={shown} />
          <PlatformCards ins={ins} platforms={shown} />
          <DayRows ins={ins} platforms={shown} />
          <HourHeatmap ins={ins} platforms={shown} />
          <DayCharts ins={ins} platforms={shown} />
          <Card id="bt-suggest" title="Suggested for your parts">
            {data.advice ? <AdviceBlock advice={data.advice} data={data} platforms={shown} onPlan={fromAdvice} /> : <p class="hint">No suggestions yet. Press Suggest times to ask DeepSeek for times and drafts.</p>}
          </Card>
          <TopPostsTable ins={ins} platforms={shown} />
        </div>
        <SideColumn ins={ins} platforms={shown} />
      </div>
    </div>
  );
}
