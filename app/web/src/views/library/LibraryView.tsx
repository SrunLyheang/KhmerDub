import * as api from '../../api/client.js';
import { useMemo, useRef, useState } from 'preact/hooks';
import { movieStatus } from '../../logic/status.js';
import { planKey } from '../../logic/posted.js';
import { GROUP_LABEL, inShow, LIB_GROUPS, type LibGroup, libGroup, MARK_WORD, movieMarks, notPostedOn, partlyPosted, postedPlatforms, showCounts, SHOW_LABEL, type LibShow, type PartMark } from '../../logic/library.js';
import { addDays, isoDay, monday } from '../../logic/schedule.js';
import type { HistoryJob, Platform } from '../../api/types.js';
import { Confirm } from '../../ui/Confirm.js';
import { Button } from '../../ui/Button.js';
import { DiskLine } from '../../ui/DiskLine.js';
import { EmptyState } from '../../ui/EmptyState.js';
import { FilterChips, type Chip } from '../../ui/FilterChips.js';
import { Icon } from '../../ui/Icon.js';
import { Select } from '../../ui/Select.js';
import { Skeleton } from '../../ui/Skeleton.js';
import { plural } from '../../logic/format.js';
import { useAction } from '../../state/useAction.js';
import { dataStore, refreshLibrary } from '../../state/data.js';
import { liveStore } from '../../state/live.js';
import { scheduleStore, usePartMarks } from '../../state/schedule.js';
import { prefs } from '../../state/prefs.js';
import { useStore } from '../../state/store.js';
import { useInbox } from '../../state/useInbox.js';
import { MovieCard } from './MovieCard.js';
import { MovieRow } from './MovieRow.js';

type Sort = 'newest' | 'oldest' | 'title' | 'longest';
type View = 'grid' | 'list';

const SORTS: Record<Sort, (a: HistoryJob, b: HistoryJob) => number> = {
  newest: (a, b) => b.createdAt.localeCompare(a.createdAt),
  oldest: (a, b) => a.createdAt.localeCompare(b.createdAt),
  title: (a, b) => a.title.localeCompare(b.title),
  longest: (a, b) => b.durationSec - a.durationSec,
};
type NotOn = 'any' | 'partly' | Platform;
const PLATFORMS: Platform[] = ['tiktok', 'facebook', 'youtube'];
const NOT_ON_LABEL: Record<NotOn, string> = { any: 'Any', partly: 'Partly posted', tiktok: 'TikTok', facebook: 'Facebook', youtube: 'YouTube' };
const EMPTY_WORDS: Record<LibShow, string> = { all: '', needs: 'needing you', new: 'new', ready: 'ready to post', scheduled: 'scheduled', posted: 'fully posted', problems: 'with a problem' };

export function LibraryView() {
  const history = useStore(dataStore, (s) => s.history);
  const ready = useStore(dataStore, (s) => s.historyReady);
  const disk = useStore(dataStore, (s) => s.disk);
  const snap = useStore(liveStore, (s) => s.snap);
  const inbox = useInbox();
  const { plans, failedPosts } = usePartMarks();
  const posts = useStore(scheduleStore, (s) => s.data?.plan.posts);
  const postedOn = useMemo(() => postedPlatforms(posts ?? []), [posts]);
  const [q, setQ] = useState('');
  const [show, setShow] = useState<LibShow>('all');
  const [notOn, setNotOn] = useState<NotOn>('any');
  const [sort, setSort] = useState<Sort>('newest');
  const [closed, setClosed] = useState<ReadonlySet<LibGroup>>(new Set());
  const [view, setViewState] = useState<View>(() => (prefs.libraryView() === 'grid' ? 'grid' : 'list'));
  const titles = useStore(scheduleStore, (s) => s.data?.titles);
  const search = useRef<HTMLInputElement>(null);
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  const [askBulk, setAskBulk] = useState(false);
  const setView = (v: View) => {
    setViewState(v);
    prefs.setLibraryView(v);
  };

  const rows = useMemo(() => {
    const needs = new Set(inbox.map((i) => i.videoId));
    return history.map((job) => ({ job, marks: movieMarks(job, plans, failedPosts), needsYou: needs.has(job.videoId), notOn: PLATFORMS.filter((p) => notPostedOn(job, posts ?? [], p)), partly: partlyPosted(job, posts ?? []) }));
  }, [history, inbox, plans, failedPosts, posts]);
  const counts = useMemo(() => showCounts(rows), [rows]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => r.job.title.toLowerCase().includes(needle) && inShow(show, r.marks, r.needsYou) && (notOn === 'any' || (notOn === 'partly' ? r.partly : r.notOn.includes(notOn)))).sort((a, b) => SORTS[sort](a.job, b.job));
  }, [rows, q, show, notOn, sort]);
  const groups = useMemo(() => LIB_GROUPS.map((g) => ({ g, list: shown.filter((r) => libGroup(r.job, r.marks) === g) })).filter((x) => x.list.length > 0), [shown]);

  const visible = groups.filter(({ g }) => !closed.has(g)).flatMap(({ list }) => list);
  const picked = visible.filter((r) => sel.has(r.job.videoId)).map((r) => r.job.videoId);
  const pick = (id: string, on: boolean) => setSel((c) => { const n = new Set(c); if (on) n.add(id); else n.delete(id); return n; });
  const bulkDel = useAction(async () => {
    const failed: string[] = [];
    for (const id of picked) {
      try { await api.deleteMovie(id); } catch { failed.push(id); }
    }
    await refreshLibrary();
    setSel(new Set(failed));
    if (failed.length) throw new Error(`${plural(failed.length, 'movie')} could not be deleted. They are still ticked: try again.`);
    setAskBulk(false);
    return `Moved ${plural(picked.length, 'movie')} to the Trash: drag them back from Finder's Trash.`;
  });

  const chips: Chip<LibShow>[] = [
    { value: 'all', label: SHOW_LABEL.all, count: counts.all },
    ...(counts.needs > 0 ? [{ value: 'needs' as const, label: SHOW_LABEL.needs, count: counts.needs, tone: 'warn' as const }] : []),
    { value: 'new', label: SHOW_LABEL.new, count: counts.new },
    { value: 'ready', label: SHOW_LABEL.ready, count: counts.ready },
    { value: 'scheduled', label: SHOW_LABEL.scheduled, count: counts.scheduled },
    { value: 'posted', label: SHOW_LABEL.posted, count: counts.posted },
    ...(counts.problems > 0 ? [{ value: 'problems' as const, label: SHOW_LABEL.problems, count: counts.problems, tone: 'error' as const }] : []),
  ];
  const notOnChips: Chip<NotOn>[] = [{ value: 'any', label: NOT_ON_LABEL.any }, { value: 'partly', label: NOT_ON_LABEL.partly, count: rows.filter((r) => r.partly).length }, ...PLATFORMS.map((p) => ({ value: p, label: NOT_ON_LABEL[p], count: rows.filter((r) => r.notOn.includes(p)).length }))];
  const active: LibShow = chips.some((c) => c.value === show) ? show : 'all';

  // The totals bar: movies, parts ready to post, posts planned this week, movies with a problem. Each label names
  // what it counts (movies, parts or posts), so it never reads as the same number as a chip that counts movies.
  // "Planned" is every post on this week not yet out: drafts and held posts too, as the Schedule week shows them.
  const start = monday(new Date());
  const weekDays = new Set(Array.from({ length: 7 }, (_, i) => isoDay(addDays(start, i))));
  const plannedWeek = (posts ?? []).filter((p) => ['draft', 'hold', 'sending', 'scheduled'].includes(p.state) && weekDays.has(isoDay(new Date(p.at)))).length;
  const readyParts = rows.reduce((n, r) => n + r.marks.counts.ready, 0);
  const totals: [string, number, string][] = [['Movies', history.length, ''], ['Parts ready to post', readyParts, readyParts ? 'is-ok' : ''], ['Posts planned this week', plannedWeek, ''], ['Movies with a problem', counts.problems, counts.problems ? 'is-bad' : '']];
  const queue = snap?.queue.items ?? [];

  const toggle = (g: LibGroup) => setClosed((c) => { const n = new Set(c); if (!n.delete(g)) n.add(g); return n; });
  const jump = (g: LibGroup) => {
    setClosed((c) => { const n = new Set(c); n.delete(g); return n; });
    document.getElementById(`libgroup-${g}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const fold = (g: LibGroup, n: number) => (
    <button type="button" class="libfold" aria-expanded={!closed.has(g)} onClick={() => toggle(g)}>
      <Icon name="down" size={16} />{GROUP_LABEL[g]} <span class="mono">{plural(n, 'movie')}</span>
    </button>
  );

  const showAll = () => {
    setQ('');
    setShow('all');
    setNotOn('any');
    search.current?.focus();
  };

  const LEGEND: PartMark[] = ['posted', 'scheduled', 'drafted', 'ready', 'review', 'working', 'waiting', 'failed'];
  return (
    <>
      <div class="view-head lib-head">
        <h1 data-heading tabIndex={-1}>Library</h1>
        {history.length > 0 && (
          <div class="lib-tools">
            <div class="searchbox">
              <Icon name="search" size={18} />
              <input id="lib-search" type="search" ref={search} aria-label="Search titles" placeholder="Search titles" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
            </div>
            <Select id="lib-sort" ariaLabel="Sort" value={sort} onChange={(v) => setSort(v as Sort)} options={[
              { value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'title', label: 'Title A–Z' }, { value: 'longest', label: 'Longest first' },
            ]} />
            <div class="viewtoggle" role="group" aria-label="Layout">
              <button type="button" aria-pressed={view === 'list'} aria-label="List" title="List" onClick={() => setView('list')}><Icon name="list" size={18} /></button>
              <button type="button" aria-pressed={view === 'grid'} aria-label="Grid" title="Grid" onClick={() => setView('grid')}><Icon name="grid" size={18} /></button>
            </div>
            <Button kind="primary" icon="plus" href="#new">New movie</Button>
          </div>
        )}
      </div>
      {history.length > 0 && (
        <>
          <dl class="card libtotals">
            {totals.map(([k, n, cls]) => (
              <div key={k}><dt>{k}</dt><dd class={`mono ${cls}`}>{n}</dd></div>
            ))}
          </dl>
          <div class="libfilters">
            <FilterChips label="Show" value={active} options={chips} onChange={setShow} />
            <div class="libnoton"><span class="hint">Not on</span><FilterChips label="Not posted on" value={notOn} options={notOnChips} onChange={setNotOn} /></div>
            <ul class="liblegend hint" aria-label="What the part squares mean">
              {LEGEND.map((m) => <li key={m}><span class={`ps ps-${m}`} aria-hidden="true" />{MARK_WORD[m]}</li>)}
            </ul>
          </div>
          {groups.length > 1 && (
            <nav class="libjump" aria-label="Jump to a group">
              {groups.map(({ g, list }) => <button key={g} type="button" class="chip" onClick={() => jump(g)}>{GROUP_LABEL[g]} <span class="mono">{list.length}</span></button>)}
            </nav>
          )}
        </>
      )}
      {history.length > 0 && (
        <section class={`card lib is-${view}`} aria-label="Movies">
          {view === 'list' && picked.length > 0 && (
            <div class="libbulk">
              {askBulk ? (
                <Confirm text={`Delete ${plural(picked.length, 'movie')} and all their files? They go to the Trash. A render in progress is stopped first.`}
                  yesLabel={`Yes, delete ${picked.length}`} busyLabel="Deleting…" busy={bulkDel.busy} onYes={() => void bulkDel.run()} onNo={() => { setAskBulk(false); bulkDel.clearError(); }} error={bulkDel.error} />
              ) : (
                <>
                  <span class="mono">{picked.length} selected</span>
                  <Button kind="danger" icon="trash" onClick={() => setAskBulk(true)}>Delete {picked.length}</Button>
                  <Button icon="x" onClick={() => setSel(new Set())}>Clear</Button>
                </>
              )}
            </div>
          )}
          {shown.length > 0 && view === 'list' && (
            <div class="tablewrap">
              <table class="parts libtable">
                <thead>
                  <tr><th scope="col"><input type="checkbox" aria-label="Select all shown movies" checked={visible.length > 0 && picked.length === visible.length}
                    ref={(el) => { if (el) el.indeterminate = picked.length > 0 && picked.length < visible.length; }}
                    onChange={(e) => setSel(e.currentTarget.checked ? new Set(visible.map((r) => r.job.videoId)) : new Set())} /></th><th scope="col">Movie</th><th scope="col">State</th><th scope="col">Parts</th><th scope="col">TikTok</th><th scope="col">Facebook</th><th scope="col">YouTube</th><th scope="col">Length</th><th scope="col">Size</th><th scope="col">Added</th><th scope="col"><span class="sr">Actions</span></th></tr>
                </thead>
                {groups.map(({ g, list }) => (
                <tbody key={g} class={`libgroup is-${g}`}>
                  <tr class="libgroup-head"><th scope="colgroup" colSpan={11} id={`libgroup-${g}`}>{fold(g, list.length)}</th></tr>
                  {!closed.has(g) && list.map((r) => (
                    <MovieRow key={r.job.videoId} job={r.job} status={movieStatus(r.job, snap, inbox)} disk={disk} marks={r.marks} postedOn={postedOn.get(r.job.videoId) ?? []} plan={plans.get(planKey(r.job.videoId, 'full'))}
                      posts={posts ?? []} km={titles?.[r.job.videoId]?.km} checkPart1={inbox.some((i) => i.kind === 'part1' && !i.stopped && i.videoId === r.job.videoId)}
                      picked={sel.has(r.job.videoId)} onPick={(on) => pick(r.job.videoId, on)} runningThis={!!snap?.running && snap.videoId === r.job.videoId} queued={queue.some((i) => i.videoId === r.job.videoId && (i.status === 'waiting' || i.status === 'interrupted'))} />
                  ))}
                </tbody>
                ))}
              </table>
            </div>
          )}
          {shown.length > 0 && view === 'grid' && (
            groups.map(({ g, list }) => (
              <section key={g} class={`libgroup is-${g}`} aria-labelledby={`libgroup-${g}`}>
                <h2 class="libgroup-title" id={`libgroup-${g}`}>{fold(g, list.length)}</h2>
                {!closed.has(g) && <ul class="libgrid is-grid">
                  {list.map((r) => (
                    <MovieCard key={r.job.videoId} job={r.job} status={movieStatus(r.job, snap, inbox)} disk={disk} marks={r.marks} postedOn={postedOn.get(r.job.videoId) ?? []} plan={plans.get(planKey(r.job.videoId, 'full'))} />
                  ))}
                </ul>}
              </section>
            ))
          )}
          {shown.length === 0 && (
            <EmptyState
              icon="search"
              text={`No movie matches ${[q.trim() && `“${q.trim()}”`, EMPTY_WORDS[active], notOn === 'partly' ? 'partly posted' : notOn !== 'any' && `not on ${NOT_ON_LABEL[notOn]}`].filter(Boolean).join(', ')}.`}
              action={<Button icon="x" onClick={showAll}>Show all</Button>}
            />
          )}
        </section>
      )}
      {!ready ? (
        <Skeleton rows={4} />
      ) : history.length === 0 ? (
        <EmptyState text="Your finished movies appear here." action={<Button kind="primary" icon="plus" href="#new">New movie</Button>} />
      ) : null}
      <DiskLine />
    </>
  );
}

