import { useEffect, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import { prefs as stored } from '../../state/prefs.js';
import type { AnalyticsBoard, AnalyticsPage } from '../../api/types.js';
import { digest, formatDay, shiftDay } from '../../logic/analytics.js';
import { Button } from '../../ui/Button.js';
import { Callout } from '../../ui/Callout.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Icon } from '../../ui/Icon.js';
import { Segmented } from '../../ui/Segmented.js';
import { AnalyticsChart } from './AnalyticsChart.js';
import { InsightCard } from './InsightCard.js';
import { MetricCard } from './MetricCard.js';
import { PlatformBars } from './PlatformBars.js';
import { PostDetail } from './PostDetail.js';
import { PostsPager, PostsTable } from './PostsTable.js';

const PREFS = 'analytics'; // The range, the platform and the cards shown: preferences, never data
type Range = '7d' | '30d' | '90d' | 'all' | 'custom';
const RANGES: { value: Range; label: string }[] = [
  { value: '7d', label: '7 days' }, { value: '30d', label: '30 days' }, { value: '90d', label: '90 days' }, { value: 'all', label: 'All' }, { value: 'custom', label: 'Custom' },
];
const CARDS: Record<string, string> = { views: 'Views gained', interactions: 'Interactions', rate: 'Engagement rate', posts: 'Posts published' };
const UPDATED = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

interface Prefs {
  range: Range;
  platform: string;
  cards: string[];
  digestMin: boolean;
}
function loadPrefs(): Prefs {
  const d: Prefs = { range: '30d', platform: 'all', cards: Object.keys(CARDS), digestMin: false };
  const s = (stored.analytics(PREFS) ?? {}) as Partial<Prefs>;
  return {
    range: RANGES.some((r) => r.value === s.range) && s.range !== 'custom' ? s.range! : d.range,
    platform: typeof s.platform === 'string' ? s.platform : d.platform, // The server refuses one it doesn't know
    cards: Array.isArray(s.cards) ? s.cards.filter((c) => c in CARDS) : d.cards,
    digestMin: s.digestMin === true,
  };
}

const against = (b: AnalyticsBoard) => (b.range.id !== 'all' ? `${formatDay(b.range.previousStart)} – ${formatDay(b.range.previousEnd)}` : null);

export function AnalyticsView() {
  const [prefs, setPrefs] = useState(loadPrefs);
  const [custom, setCustom] = useState<{ start: string; end: string } | null>(null);
  const [cardsOpen, setCardsOpen] = useState(false);
  const [board, setBoard] = useState<AnalyticsBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [post, setPost] = useState<string | null>(null);
  const [page, setPage] = useState<{ n: number; data: AnalyticsPage | null; busy: boolean; error: string }>({ n: 1, data: null, busy: false, error: '' });
  const [refresh, setRefresh] = useState<{ busy: boolean; done: boolean; error: string }>({ busy: false, done: false, error: '' });
  const seq = useRef(0);

  useEffect(() => stored.setAnalytics(PREFS, prefs), [prefs]);

  const query = () => ({ range: prefs.range, platform: prefs.platform, start: custom?.start ?? null, end: custom?.end ?? null });

  async function load() {
    if (prefs.range === 'custom' && !custom) return setLoading(false);
    const mine = ++seq.current;
    setLoading(true);
    try {
      const b = await api.getAnalytics(query());
      if (mine !== seq.current) return;
      setBoard(b);
      setError('');
      setPage({ n: 1, data: null, busy: false, error: '' });
      setPost((cur) => (b.topPosts.some((p) => p.id === cur) ? cur : null));
    } catch (e) {
      if (mine !== seq.current) return;
      const err = e as api.ApiError;
      if (err.status === 422 && prefs.platform !== 'all' && /platform/.test(err.message)) return setPrefs({ ...prefs, platform: 'all' });
      setError(err.message);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }
  useEffect(() => void load(), [prefs.range, prefs.platform, custom?.start, custom?.end]);

  async function turnTo(n: number) {
    if (page.busy || !board) return;
    if (n === 1) return setPage({ n: 1, data: null, busy: false, error: '' });
    const mine = seq.current;
    setPage({ ...page, busy: true, error: '' });
    try {
      const data = await api.getAnalyticsPosts(n, query());
      if (mine !== seq.current) return;
      setPage({ n, data, busy: false, error: '' });
      if (!data.posts.some((p) => p.id === post)) setPost(null);
    } catch (e) {
      if (mine === seq.current) setPage({ ...page, busy: false, error: (e as Error).message });
    }
  }

  async function doRefresh() {
    if (refresh.busy) return;
    setRefresh({ busy: true, done: false, error: '' });
    try {
      await api.refreshAnalytics();
      setRefresh({ busy: false, done: true, error: '' });
      setTimeout(() => setRefresh((r) => ({ ...r, done: false })), 2500);
    } catch (e) {
      setRefresh({ busy: false, done: false, error: (e as Error).message });
    }
    void load();
  }

  const b = board;
  const rows = page.data?.posts ?? b?.topPosts ?? [];
  const selected = post ? rows.find((p) => p.id === post) : undefined;
  const scope = !b || prefs.platform === 'all' ? 'all platforms' : (b.platforms.find((p) => p.id === prefs.platform)?.name ?? '');
  const vs = b ? against(b) : null;
  const lines = b?.updated ? digest(b) : [];

  return (
    <div class="ana" aria-busy={loading}>
      <header class="ana-head">
        <div>
          <h1 data-heading tabIndex={-1}>Analytics</h1>
          <p class="hint" aria-live="polite">{loading ? 'Loading…' : b ? (vs ? `${b.range.label} · compared with ${vs}` : `${b.range.label} · since ${formatDay(b.range.start)}`) : ''}</p>
        </div>
        <div class="ana-refresh">
          <span class="hint" aria-live="polite">{refresh.busy ? 'Reading Zernio…' : b?.updated ? `Updated ${UPDATED.format(new Date(b.updated))}` : 'Not read yet'}</span>
          <Button icon={refresh.done ? 'check' : 'redo'} busy={refresh.busy} busyLabel="Reading…" onClick={() => void doRefresh()}>{refresh.done ? 'Updated' : 'Refresh'}</Button>
        </div>
      </header>

      <div class="ana-toolbar">
        <div class="ana-filter" role="radiogroup" aria-label="Platform">
          {[{ id: 'all', name: 'All platforms' }, ...(b?.platforms ?? [])].map((p) => (
            <button key={p.id} type="button" role="radio" aria-checked={prefs.platform === p.id} class={`ana-filter-chip is-${p.id}`} onClick={() => { setPost(null); setPrefs({ ...prefs, platform: p.id }); }}>
              {p.id !== 'all' && <span class="ana-dot-logo" aria-hidden="true" />}
              {p.name}
            </button>
          ))}
        </div>
        <div class="ana-toolbar-row">
          <Segmented name="ana-range" label="Time range" value={prefs.range} options={RANGES} onChange={(v) => {
            if (v === 'custom') setCustom(custom ?? (b ? { start: b.range.start, end: b.range.end } : null));
            setPrefs({ ...prefs, range: v });
          }} />
          <Button kind="ghost" icon="sliders" ariaExpanded={cardsOpen} onClick={() => setCardsOpen(!cardsOpen)}>Cards</Button>
        </div>
        {prefs.range === 'custom' && <CustomRange value={custom} max={b?.range.end} onApply={setCustom} />}
        {cardsOpen && (
          <fieldset class="ana-cards-pick">
            <legend class="label">Cards shown</legend>
            {Object.entries(CARDS).map(([id, label]) => (
              <label key={id} class="sch-check">
                <input type="checkbox" checked={prefs.cards.includes(id)} onChange={(e) => setPrefs({ ...prefs, cards: e.currentTarget.checked ? [...prefs.cards, id] : prefs.cards.filter((c) => c !== id) })} />
                {label}
              </label>
            ))}
          </fieldset>
        )}
      </div>

      {refresh.error && <Callout tone="warn">Couldn't refresh: {refresh.error}</Callout>}
      {error ? (
        <div class="btn-row"><ErrorBox message={error} /><Button icon="redo" onClick={() => void load()}>Try again</Button></div>
      ) : !b ? (
        <div class="ana-skeleton" aria-hidden="true"><span /><span /><span /><span /></div>
      ) : !b.updated ? (
        <Callout tone="info" title="No numbers yet" actions={<Button kind="link" href="#settings/keys">Zernio key</Button>}>
          Connect Facebook, TikTok and YouTube on zernio.com, add your Zernio key in Settings, then press Refresh.
        </Callout>
      ) : (
        <div class="ana-layout">
          <div class="ana-main">
            <p class="hint">Views are the new views your posts got on the days you picked, not their lifetime totals.</p>
            {b.metrics.some((m) => prefs.cards.includes(m.id)) && (
              <div class="ana-metrics">
                {b.metrics.filter((m) => prefs.cards.includes(m.id)).map((m) => <MetricCard key={m.id} metric={m} against={vs} />)}
              </div>
            )}
            <section class="card ana-box" aria-label={selected ? `${selected.topic}, views per day` : 'Views per day'}>
              {selected ? (
                <PostDetail post={selected} rangeLabel={b.range.label} onBack={() => setPost(null)} />
              ) : (
                <>
                  <h2 class="ana-box-title">Views per day, {scope}</h2>
                  <AnalyticsChart
                    label={`Views per day on ${scope}, ${b.range.label}${vs ? ', with the period before' : ''}`}
                    points={b.series.map((d) => ({ date: d.date, value: d.views }))}
                    previous={vs ? b.series.map((d, i) => ({ date: shiftDay(b.range.previousStart, i), value: d.previous })) : null}
                  />
                </>
              )}
            </section>
            <section class="card ana-box" aria-label="Posts in this range" aria-busy={page.busy}>
              <div class="ana-box-head">
                <h2 class="ana-box-title">Posts that gained views, most first</h2>
                <PostsPager page={page.n} pages={b.postsPages} total={b.postsTotal} loading={page.busy} onTurn={(n) => void turnTo(n)} />
              </div>
              <PostsTable posts={rows} first={(page.n - 1) * 8 + 1} selectedId={post} onPick={setPost} />
              <ErrorBox message={page.error && `Couldn't load that page: ${page.error}`} />
            </section>
            <p class="hint">
              These are the numbers Facebook, TikTok and YouTube report, read through Zernio, which updates them every so often, so they can run a little behind the apps. This page reads them again once a day; Refresh reads them now.
            </p>
          </div>
          <aside class="ana-side">
            <section class="card ana-panel" aria-label="Insights">
              <h2 class="ana-panel-title"><Icon name="sparkles" /> Insights</h2>
              {lines.length > 0 && (
                <div class="ana-digest">
                  <button type="button" class="ana-digest-head" aria-expanded={!prefs.digestMin} onClick={() => setPrefs({ ...prefs, digestMin: !prefs.digestMin })}>
                    <span>{b.range.id === '7d' ? 'Your week' : `Digest · ${b.range.label}`}</span>
                    <Icon name={prefs.digestMin ? 'down' : 'up'} size={14} />
                  </button>
                  {!prefs.digestMin && <ul class="ana-digest-list">{lines.map((l) => <li key={l}>{l}</li>)}</ul>}
                </div>
              )}
              {b.insights.length ? (
                <ol class="ana-insights">{b.insights.map((i) => <li key={i.id}><InsightCard insight={i} /></li>)}</ol>
              ) : (
                <p class="hint">Nothing stands out in this range yet. Try a longer range or all platforms.</p>
              )}
            </section>
            <section class="card ana-panel" aria-label="By platform">
              <h2 class="ana-panel-title"><Icon name="send" /> By platform</h2>
              <PlatformBars platforms={b.platforms} selected={prefs.platform} compare={!!vs} onPick={(id) => { setPost(null); setPrefs({ ...prefs, platform: id }); }} />
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}

function CustomRange({ value, max, onApply }: { value: { start: string; end: string } | null; max: string | undefined; onApply: (v: { start: string; end: string }) => void }) {
  const [start, setStart] = useState(value?.start ?? '');
  const [end, setEnd] = useState(value?.end ?? '');
  return (
    <form class="ana-custom" onSubmit={(e) => { e.preventDefault(); if (start && end) onApply({ start, end }); }}>
      <label class="field"><span class="label">From</span><input type="date" value={start} max={max} onInput={(e) => setStart(e.currentTarget.value)} /></label>
      <label class="field"><span class="label">To</span><input type="date" value={end} max={max} onInput={(e) => setEnd(e.currentTarget.value)} /></label>
      <Button kind="primary" type="submit" icon="check" disabled={!start || !end}>Apply</Button>
    </form>
  );
}
